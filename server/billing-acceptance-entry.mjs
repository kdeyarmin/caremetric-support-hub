// Isolated acceptance entrypoint. Never use server/main.mjs in this test deployment.
// It calls the reviewed billing implementation and real HTTP routes, not a fake provider.
import pg from 'pg';
import { platformBilling } from './billing.mjs';
import { appServer } from './http.mjs';
import { gateway } from './gateway.mjs';
import { HttpError, transaction } from './sms-auth.mjs';
import { stripeClient, verifyStripeSignature, normalizers } from './stripe.mjs';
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
  let bootstrapping = true;
  // Time travel for designated synthetic personas only (an email whose persona part starts with "clock"): the Hub's own
  // customer creation for that trial gets a Sandbox test clock, so the 30-day trial end and the 12-month anniversary
  // are reached through Stripe's real billing engine and its signed events. Nothing else about the request changes.
  const clockPersona = email => isSyntheticEmail(email, c.run) && email.toLowerCase().startsWith('billing-acceptance-' + c.run + '-clock');
  const providerFetch = async (url, opts) => {
    if (bootstrapping && (opts?.method ?? 'GET') !== 'GET') throw new Error('Catalog bootstrap permits provider reads only');
    const target = new URL(url);
    if (c.testClocks && opts?.method === 'POST' && target.pathname === '/v1/customers' && typeof opts.body === 'string') {
      const params = new URLSearchParams(opts.body);
      const email = params.get('email');
      if (clockPersona(email) && !params.has('test_clock')) {
        const name = 'billing-acceptance-' + c.run + '-' + email.split('@')[0].slice(('billing-acceptance-' + c.run + '-').length);
        const clockResponse = await stripeOnlyFetch('https://api.stripe.com/v1/test_helpers/test_clocks', { method: 'POST',
          headers: { ...opts.headers, 'Idempotency-Key': 'billing-acceptance-clock-' + name },
          body: new URLSearchParams({ frozen_time: String(Math.floor(Date.now() / 1000)), name }).toString(), signal: AbortSignal.timeout(20000) });
        const clock = await clockResponse.json();
        if (!clockResponse.ok || clock.livemode !== false || !/^clock_[A-Za-z0-9]+$/.test(clock.id ?? '')) throw new Error('Sandbox test clock unavailable');
        params.set('test_clock', clock.id);
        console.info(JSON.stringify({ acceptance: 'test_clock_attached', persona: name, clock: clock.id }));
        return stripeOnlyFetch(url, { ...opts, body: params.toString() });
      }
    }
    return stripeOnlyFetch(url, opts);
  };
  const billing = platformBilling({ pool, secretKey: c.secretKey, accountId: SANDBOX_ACCOUNT,
    webhookSecrets: [c.webhookSecret], publicOrigin: c.publicOrigin, fetchImpl: providerFetch, features,
    intelFixedIntroEnabled: () => true, customerPurchasingEnabled: true });
  if (!await billing.start()) throw new Error('Sandbox billing initialization failed');

  // Existing Sandbox catalog must be checked separately for preexisting non-fixture
  // subscriptions and validated prices. The provider fetch guard permits only GET
  // during boot even if the production catalog code attempts a provider mutation.
  if (!c.catalogSync) throw new Error('Sandbox catalog preflight has not been authorized');
  const url = c.intelOrigin + '/api/billing/catalog';
  const sync = await billing.syncAppCatalog('caremetric-intel', {
    url, fetchCatalog: (target, opts) => {
      if (String(target) !== url) throw new Error('non-test catalog refused');
      return fetch(target, { ...opts, redirect: 'error' });
    }
  });
  if (sync?.ok !== true) throw new Error('Sandbox catalog synchronization incomplete');
  // An unchanged catalog may not have been mirrored by sync. Populate only the
  // isolated database with verified Intel products and prices, never customer data.
  const products = await provider.list('/v1/products', {}, 1000);
  if (products.truncated) throw new Error('Incomplete Sandbox catalog');
  for (const product of products.filter(p => normalizers.product(p).app === 'caremetric-intel')) {
    if (product.livemode !== false) throw new Error('Non-Sandbox product refused');
    await transaction(pool, db => billing.invitationStripe.mirror(db, provider, 'product', product));
    const prices = await provider.list('/v1/prices', { product: product.id }, 1000);
    if (prices.truncated) throw new Error('Incomplete Sandbox prices');
    for (const price of prices) {
      if (price.livemode !== false) throw new Error('Non-Sandbox price refused');
      await transaction(pool, db => billing.invitationStripe.mirror(db, provider, 'price', price));
    }
  }
  bootstrapping = false;
  // reconcile() is intentionally not called: it would import unrelated customers.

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
} catch (startupError) {
  // Provider errors and URL parser errors may include secrets. Never print them.
  console.error('Sandbox acceptance startup refused. Check the isolated database marker, existing test credential, webhook secret, and approved catalog readiness.');
  // Local mode only: the Stripe credential here is a placeholder the runtime's egress proxy replaces, so a
  // message cannot carry it. Railway mode keeps the message out of the log.
  if (process.env.BILLING_ACCEPTANCE_MODE === 'local') console.error('Reason (local mode): ' + String(startupError?.message ?? '').slice(0, 300));
  if (pool) await pool.end().catch(() => {});
  process.exitCode = 1;
}
