// TEST-ONLY. The production startup and database/account guards are unchanged.
export const SANDBOX_ACCOUNT = 'acct_1UVIE766OwFQY1wC';
export const SANDBOX_PROJECT = '62022a9b-336a-406f-be44-923d53afb6bf';
export const SANDBOX_ENVIRONMENT = '45269b87-9682-4f0b-9ac4-d74a1ab992c2';
const fail = message => { throw new Error('Billing acceptance refused: ' + message); };

export function acceptanceConfig(env = process.env) {
  const mode = env.BILLING_ACCEPTANCE_MODE;
  if (!['local', 'railway'].includes(mode)) fail('explicit test mode required');
  if (env.HUB_DATABASE_URL || env.STRIPE_SECRET_KEY || env.STRIPE_WEBHOOK_SECRET || env.INTEL_FIXED_INTRO_ENABLED)
    fail('production variable names must be absent');
  if (mode === 'railway' && (env.RAILWAY_PROJECT_ID !== SANDBOX_PROJECT || env.RAILWAY_ENVIRONMENT_ID !== SANDBOX_ENVIRONMENT))
    fail('wrong Railway project or environment');
  if (mode === 'local' && (env.RAILWAY_PROJECT_ID || env.RAILWAY_ENVIRONMENT_ID)) fail('local mode cannot run in Railway');
  const run = env.BILLING_ACCEPTANCE_RUN_ID;
  if (!/^[a-z0-9]{8,32}$/.test(run ?? '')) fail('unique synthetic run identifier required');
  let db;
  try { db = new URL(env.BILLING_ACCEPTANCE_DB_URL); } catch { fail('isolated database connection required'); }
  const target = mode === 'railway' ? 'hub-db.railway.internal' : '127.0.0.1';
  const port = mode === 'railway' ? '5432' : '54322';
  if (!['postgresql:', 'postgres:'].includes(db.protocol) || db.hostname !== target ||
      db.port !== port || db.pathname !== '/postgres' || db.username !== 'hub_app_server' ||
      !db.password || db.search || db.hash) fail('wrong isolated database target or runtime role');
  const secretKey = env.BILLING_ACCEPTANCE_STRIPE_KEY;
  if (!/^(sk|rk|rkcs)_test_[A-Za-z0-9_]+$/.test(secretKey ?? '')) fail('existing test-only Stripe credential required');
  const webhookSecret = env.BILLING_ACCEPTANCE_WEBHOOK_SECRET;
  if (!/^whsec_[A-Za-z0-9_]+$/.test(webhookSecret ?? '')) fail('Sandbox endpoint signing secret required');
  if (env.BILLING_ACCEPTANCE_STRIPE_ACCOUNT !== SANDBOX_ACCOUNT) fail('wrong Stripe Sandbox account');
  const origin = (value, own) => {
    let url;
    try { url = new URL(value); } catch { fail('explicit isolated application origin required'); }
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) fail('origin must have no credentials or path');
    if (mode === 'railway') {
      if (url.protocol !== 'https:' || !url.hostname.endsWith('.up.railway.app') ||
          /production|support-hub-web-production/i.test(url.hostname)) fail('Railway test origin required');
      if (own && url.hostname !== env.RAILWAY_PUBLIC_DOMAIN) fail('receiver must use its own test domain');
    } else if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)) fail('local origin required');
    return url.origin;
  };
  const publicOrigin = origin(env.BILLING_ACCEPTANCE_HUB_ORIGIN, true);
  const intelOrigin = origin(env.BILLING_ACCEPTANCE_INTEL_ORIGIN, false);
  if (publicOrigin === intelOrigin) fail('distinct test applications required');
  return { mode, run, db, secretKey, webhookSecret, publicOrigin, intelOrigin,
    catalogSync: env.BILLING_ACCEPTANCE_CATALOG_SYNC === 'true', testClocks: env.BILLING_ACCEPTANCE_TEST_CLOCKS === 'true' };
}

export function isSyntheticEmail(email, run) {
  return typeof email === 'string' && email.toLowerCase().startsWith('billing-acceptance-' + run + '-') &&
    email.toLowerCase().endsWith('@test.invalid') && /^[a-z0-9._+-]+@test\.invalid$/i.test(email);
}

const routes = new Set(['/api/health', '/api/webhooks/stripe', '/api/apps/entitlements',
  '/api/apps/trials', '/api/apps/portal', '/api/apps/billing', '/api/apps/addons', '/api/apps/usage']);
export const acceptanceRoute = path => routes.has(path);

export function stripeOnlyFetch(url, options) {
  const target = new URL(url);
  if (target.origin !== 'https://api.stripe.com' || !target.pathname.startsWith('/v1/') || target.username || target.password)
    fail('unapproved external provider destination');
  return fetch(url, { ...options, redirect: 'error' });
}

export function stripeEventCustomer(event) {
  if (event?.livemode !== false || (event.account && event.account !== SANDBOX_ACCOUNT)) return null;
  const object = event.data?.object;
  const customer = object?.object === 'customer' ? object.id :
    typeof object?.customer === 'string' ? object.customer : object?.customer?.id;
  return /^cus_[A-Za-z0-9]+$/.test(customer ?? '') ? customer : null;
}
