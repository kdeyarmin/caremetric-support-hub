// Isolated acceptance entrypoint. Never use server/main.mjs in this test deployment.
// It calls the reviewed billing implementation and real HTTP routes, not a fake provider.
import pg from 'pg';
import { platformBilling } from './billing.mjs';
import { appServer } from './http.mjs';
import { gateway } from './gateway.mjs';
import { HttpError } from './sms-auth.mjs';
import { stripeClient, verifyStripeSignature } from './stripe.mjs';
import { acceptanceConfig, acceptanceRoute, isSyntheticEmail, stripeEventCustomer, stripeOnlyFetch, SANDBOX_ACCOUNT, SANDBOX_PROJECT, SANDBOX_ENVIRONMENT } from './billing-acceptance-config.mjs';

let pool;
try {
  const c = acceptanceConfig();
  // Exact dedicated host and restricted role were validated before opening any socket.
  pool = new pg.Pool({ connectionString: c.db.href, max: 4, connectionTimeoutMillis: 10000 });
  const marker = await pool.query('select project_id, environment_id, run_id from private.billing_acceptance_identity');
  if (marker.rowCount !== 1 || marker.rows[0].project_id !== SANDBOX_PROJECT ||
      marker.rows[0].environment_id !== SANDBOX_ENVIRONMENT || marker.rows[0].run_id !== c.run)
    throw new Error('isolated database identity is absent or wrong');
  const role = (await pool.query('select rolsuper, rolbypassrls from pg_roles where rolname=current_user')).rows[0];
  if (!role || role.rolsuper || role.rolbypassrls) throw new Error('restricted runtime role required');

  const provider = stripeClient({ secretKey: c.secretKey, fetchImpl: stripeOnlyFetch });
  if (provider.mode !== 'test' || (await provider.get('/v1/account')).id !== SANDBOX_ACCOUNT)
    throw new Error('Stripe Sandbox identity did not match');
  const api = gateway(pool);
  const contract = await api.rpc('get_backend_contract', {});
  const features = new Set(contract.features);
  if (!features.has('billing.platform.v1')) throw new Error('migrated billing contract required');
  const billing = platformBilling({ pool, secretKey: c.secretKey, accountId: SANDBOX_ACCOUNT,
    webhookSecrets: [c.webhookSecret], publicOrigin: c.publicOrigin, fetchImpl: stripeOnlyFetch, features,
    intelFixedIntroEnabled: () => true, customerPurchasingEnabled: true });
  if (!await billing.start()) throw new Error('Sandbox billing initialization failed');

  // Deliberately not automatic: the Sandbox catalog must be checked separately for
  // preexisting non-fixture subscriptions and validated prices before authorizing sync.
  if (!c.catalogSync) throw new Error('Sandbox catalog preflight has not been authorized');
  const url = c.intelOrigin + '/api/billing/catalog';
  const sync = await billing.syncAppCatalog('caremetric-intel', {
    url, fetchCatalog: (target, opts) => {
      if (String(target) !== url) throw new Error('non-test catalog refused');
      return fetch(target, { ...opts, redirect: 'error' });
    }
  });
  if (sync?.ok !== true) throw new Error('Sandbox catalog synchronization incomplete');
  // Read catalog into this fresh test database without importing other customers.
  // syncAppCatalog mirrors catalog changes; reconcile() is intentionally not called.

  const scoped = {
    ...billing,
    trial: (auth, input) => {
      if (!isSyntheticEmail(input?.email, c.run)) throw new HttpError(403, 'Synthetic test contact required.');
      return billing.trial(auth, input);
    },
    webhook: async (raw, signature) => {
      if (!verifyStripeSignature(raw, signature, [c.webhookSecret])) throw new HttpError(400, 'Invalid signature.');
      let event;
      try { event = JSON.parse(raw.toString('utf8')); } catch { throw new HttpError(400, 'Invalid event.'); }
      if (event.livemode !== false || (event.account && event.account !== SANDBOX_ACCOUNT))
        throw new HttpError(400, 'Non-Sandbox event refused.');
      const id = stripeEventCustomer(event);
      if (!id) return { received: true, ignored: 'outside_acceptance_scope' };
      const customer = await provider.get('/v1/customers/' + id);
      if (customer.deleted || customer.livemode !== false || !isSyntheticEmail(customer.email, c.run) ||
          !customer.metadata?.hub_tenant_id)
        return { received: true, ignored: 'outside_acceptance_scope' };
      return billing.webhook(raw, signature);
    },
  };
  const server = appServer({ billing: scoped, gateway: api, origins: [c.publicOrigin, c.intelOrigin],
    health: () => pool.query('select 1') });
  const listener = server.listeners('request')[0];
  if (typeof listener !== 'function') throw new Error('application HTTP handler unavailable');
  server.removeAllListeners('request');
  server.on('request', (req, res) => {
    let path;
    try { path = new URL(req.url, c.publicOrigin).pathname; } catch { res.writeHead(400); return res.end(); }
    if (!acceptanceRoute(path)) { res.writeHead(404, { 'Cache-Control': 'no-store' }); return res.end(); }
    return listener(req, res);
  });
  server.listen(Number(process.env.PORT || 8080), '0.0.0.0', () => console.info('Sandbox billing HTTP receiver ready; no production workers started.'));
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close(() => pool.end().finally(() => process.exit(0))));
} catch {
  // Provider errors and URL parser errors may include secrets. Never print them.
  console.error('Sandbox acceptance startup refused. Check the isolated database marker, existing test credential, webhook secret, and approved catalog readiness.');
  if (pool) await pool.end().catch(() => {});
  process.exitCode = 1;
}
