// Test-only database bootstrap. Never invoke against a hosted production database.
// Expects the real Hub migrations to have already been applied to a fresh database.
// Does not contact Stripe, send messages, or use/create a Stripe credential.
import pg from 'pg';
import { createHash } from 'node:crypto';
import { SANDBOX_PROJECT, SANDBOX_ENVIRONMENT } from './billing-acceptance-config.mjs';
import { gateway } from './gateway.mjs';
import { platformBilling } from './billing.mjs';
const refuse = message => { throw new Error('Acceptance database bootstrap refused: ' + message); };
const hash = value => createHash('sha256').update(value).digest('hex');

export function bootstrapConfig(env) {
  const mode = env.BILLING_ACCEPTANCE_MODE;
  if (!['local','railway'].includes(mode)) refuse('explicit isolated mode required');
  if (env.HUB_DATABASE_URL || env.STRIPE_SECRET_KEY || env.STRIPE_WEBHOOK_SECRET || env.INTEL_FIXED_INTRO_ENABLED)
    refuse('production variables forbidden');
  if (mode === 'railway' && (env.RAILWAY_PROJECT_ID !== SANDBOX_PROJECT || env.RAILWAY_ENVIRONMENT_ID !== SANDBOX_ENVIRONMENT))
    refuse('wrong Railway environment');
  if (mode === 'local' && (env.RAILWAY_PROJECT_ID || env.RAILWAY_ENVIRONMENT_ID)) refuse('local mode cannot run on Railway');
  if (env.BILLING_ACCEPTANCE_CONFIRM_FRESH_DB !== 'true') refuse('fresh database authorization required');
  const run = env.BILLING_ACCEPTANCE_RUN_ID;
  const password = env.BILLING_ACCEPTANCE_DB_PASSWORD;
  const appKey = env.BILLING_ACCEPTANCE_APP_KEY;
  if (!/^[a-z0-9]{8,32}$/.test(run ?? '') || !/^[A-Za-z0-9_-]{32,128}$/.test(password ?? '') ||
      !/^cmb_[A-Za-z0-9_-]{43}$/.test(appKey ?? '')) refuse('isolated run, runtime password and synthetic app credential required');
  let admin;
  try { admin = new URL(env.BILLING_ACCEPTANCE_ADMIN_DB_URL); } catch { refuse('admin database connection required'); }
  const hostname = mode === 'railway' ? 'hub-db.railway.internal' : '127.0.0.1';
  const port = mode === 'railway' ? '5432' : '54322';
  if (!['postgres:','postgresql:'].includes(admin.protocol) || admin.hostname !== hostname || admin.port !== port ||
      admin.pathname !== '/postgres' || admin.username !== 'postgres' || !admin.password || admin.search || admin.hash)
    refuse('wrong isolated admin database');
  const runtime = new URL(admin.href);
  runtime.username = 'hub_app_server'; runtime.password = password;
  return { admin, runtime, run, password, appKey };
}

export async function bootstrap(env) {
  const c = bootstrapConfig(env);
  const admin = new pg.Pool({ connectionString: c.admin.href, max: 1 });
  let runtime;
  try {
    const db = await admin.connect();
    try {
      await db.query('begin');
      await db.query("select pg_advisory_xact_lock(hashtextextended('billing_acceptance_bootstrap',0))");
      const role = (await db.query("select rolsuper, rolbypassrls from pg_roles where rolname='hub_app_server'")).rows[0];
      if (!role || role.rolsuper || role.rolbypassrls) refuse('expected restricted Hub role missing');
      const contract = (await db.query('select hub.get_backend_contract() as data')).rows[0].data;
      if (!contract?.features?.includes('billing.platform.v1')) refuse('full Hub migrations required');
      const settings = (await db.query('select livemode,stripe_account_id from private.billing_settings')).rows;
      if (settings.some(s => s.livemode !== null || s.stripe_account_id !== null)) refuse('database already bound to Stripe');
      for (const table of ['billing_customers','billing_subscriptions','billing_invoices','billing_webhook_events','billing_products','billing_prices','billing_account_links']) {
        if ((await db.query('select exists(select 1 from private.'+table+') as used')).rows[0].used)
          refuse('database is not an unused acceptance database');
      }
      const keys = (await db.query('select key_hash,revoked_at from private.billing_app_keys')).rows;
      if (keys.some(k => k.key_hash !== hash(c.appKey) || k.revoked_at)) refuse('unrelated app credential present');
      const exists = (await db.query("select to_regclass('private.billing_acceptance_identity') as marker")).rows[0].marker;
      if (exists) {
        const rows = (await db.query('select project_id,environment_id,run_id from private.billing_acceptance_identity')).rows;
        if (rows.length !== 1 || rows[0].project_id !== SANDBOX_PROJECT || rows[0].environment_id !== SANDBOX_ENVIRONMENT || rows[0].run_id !== c.run)
          refuse('existing database identity differs');
      } else {
        if (keys.length) refuse('unmarked database contains credentials');
        await db.query("create table private.billing_acceptance_identity (singleton boolean primary key default true check(singleton), project_id text not null, environment_id text not null, run_id text not null)");
        await db.query('alter table private.billing_acceptance_identity enable row level security');
        await db.query('revoke all on private.billing_acceptance_identity from public,anon,authenticated,hub_app_server');
        await db.query('create policy acceptance_runtime_read on private.billing_acceptance_identity for select to hub_app_server using (true)');
        await db.query('grant select on private.billing_acceptance_identity to hub_app_server');
        await db.query('insert into private.billing_acceptance_identity(project_id,environment_id,run_id) values($1,$2,$3)', [SANDBOX_PROJECT,SANDBOX_ENVIRONMENT,c.run]);
      }
      const products = (await db.query("select id from hub.products where slug='caremetric-intel' and status<>'retired'")).rows;
      if (products.length !== 1) refuse('expected single Intel product');
      // Only strictly validated random base64url characters enter this DDL;
      // SQL parameters cannot be used in ALTER ROLE PASSWORD.
      await db.query("alter role hub_app_server login password '"+c.password+"'");
      await db.query('commit');
      runtime = new pg.Pool({connectionString:c.runtime.href,max:2});
      const marker = await runtime.query('select project_id,environment_id,run_id from private.billing_acceptance_identity');
      if (marker.rowCount !== 1 || marker.rows[0].run_id !== c.run) refuse('runtime marker unreadable');
      let authenticated = (await runtime.query('select private.billing_authenticate_app($1) as app',[hash(c.appKey)])).rows[0].app;
      if (!authenticated) {
        await runtime.query('select private.billing_issue_app_key(null,$1,$2,$3)',[products[0].id,hash(c.appKey),c.appKey.slice(-4)]);
        authenticated = (await runtime.query('select private.billing_authenticate_app($1) as app',[hash(c.appKey)])).rows[0].app;
      }
      if (authenticated?.slug !== 'caremetric-intel' || authenticated.product_id !== products[0].id)
        refuse('synthetic application scope mismatch');
      const runtimeContract = await gateway(runtime).rpc('get_backend_contract',{});
      if (!runtimeContract?.features?.includes('billing.platform.v1')) refuse('runtime contract unavailable');
      // Actual entitlement implementation on the migrated database, deliberately
      // WITHOUT a Stripe client. An unlinked account must fail closed.
      const billing = platformBilling({pool:runtime,features:new Set(runtimeContract.features)});
      const response = await billing.entitlements('Bearer '+c.appKey,{account:'0000000000000000000a11ce'});
      if (response.linked !== false || response.entitled !== false || response.status !== 'none')
        refuse('unexpected unlinked entitlement');
      return {marker:true, restrictedRole:true, application:'caremetric-intel', entitlement:'none', providerCalls:0};
    } catch (e) {
      await db.query('rollback').catch(()=>{});
      throw e;
    } finally { db.release(); }
  } finally {
    if(runtime) await runtime.end().catch(()=>{});
    await admin.end().catch(()=>{});
  }
}
if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  try { console.log(JSON.stringify(await bootstrap(process.env))); }
  catch { console.error('Isolated Hub database initialization refused; check migration state, target, permissions and synthetic fixture configuration.'); process.exitCode=1; }
}
