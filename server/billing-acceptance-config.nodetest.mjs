import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptanceConfig, acceptanceRoute, isSyntheticEmail, stripeEventCustomer, stripeOnlyFetch,
  SANDBOX_ACCOUNT, SANDBOX_PROJECT, SANDBOX_ENVIRONMENT } from './billing-acceptance-config.mjs';

const good = {
  BILLING_ACCEPTANCE_MODE: 'railway', RAILWAY_PROJECT_ID: SANDBOX_PROJECT, RAILWAY_ENVIRONMENT_ID: SANDBOX_ENVIRONMENT,
  BILLING_ACCEPTANCE_RUN_ID: 'synthetic1234', BILLING_ACCEPTANCE_DB_URL: 'postgresql://hub_app_server:fixture@hub-db.railway.internal:5432/postgres',
  BILLING_ACCEPTANCE_STRIPE_ACCOUNT: SANDBOX_ACCOUNT, BILLING_ACCEPTANCE_STRIPE_KEY: 'rk_test_fixtureonly',
  BILLING_ACCEPTANCE_WEBHOOK_SECRET: 'whsec_fixtureonly', RAILWAY_PUBLIC_DOMAIN: 'hub-test.up.railway.app',
  BILLING_ACCEPTANCE_HUB_ORIGIN: 'https://hub-test.up.railway.app', BILLING_ACCEPTANCE_INTEL_ORIGIN: 'https://intel-test.up.railway.app',
};
test('isolated configuration does not authorize catalog writes by default', () => {
  assert.equal(acceptanceConfig(good).catalogSync, false);
  assert.equal(acceptanceConfig({ ...good, BILLING_ACCEPTANCE_CATALOG_SYNC: 'true' }).catalogSync, true);
});
test('refuses production, missing credential, wrong role and wrong account before any I/O', () => {
  const cases = [
    { BILLING_ACCEPTANCE_MODE: undefined }, { RAILWAY_PROJECT_ID: 'wrong' }, { RAILWAY_ENVIRONMENT_ID: 'wrong' },
    { HUB_DATABASE_URL: 'set' }, { STRIPE_SECRET_KEY: 'set' }, { STRIPE_WEBHOOK_SECRET: 'set' },
    { INTEL_FIXED_INTRO_ENABLED: 'false' }, { BILLING_ACCEPTANCE_STRIPE_KEY: 'sk_live_fixture' },
    { BILLING_ACCEPTANCE_STRIPE_KEY: undefined }, { BILLING_ACCEPTANCE_WEBHOOK_SECRET: undefined },
    { BILLING_ACCEPTANCE_STRIPE_ACCOUNT: 'acct_wrong' }, { BILLING_ACCEPTANCE_RUN_ID: '../unsafe' },
    { BILLING_ACCEPTANCE_DB_URL: 'postgresql://hub_app_server:fixture@db.xgauehtwksmnoqhgqegm.supabase.co:5432/postgres' },
    { BILLING_ACCEPTANCE_DB_URL: 'postgresql://postgres:fixture@hub-db.railway.internal:5432/postgres' },
    { BILLING_ACCEPTANCE_DB_URL: good.BILLING_ACCEPTANCE_DB_URL + '?sslmode=disable' },
    { BILLING_ACCEPTANCE_HUB_ORIGIN: 'https://support-hub-web-production.up.railway.app' },
    { BILLING_ACCEPTANCE_INTEL_ORIGIN: 'https://caremetricintel.com' }, { BILLING_ACCEPTANCE_INTEL_ORIGIN: good.BILLING_ACCEPTANCE_HUB_ORIGIN },
    { BILLING_ACCEPTANCE_HUB_ORIGIN: 'https://wrong-test.up.railway.app' },
  ];
  for (const patch of cases) assert.throws(() => acceptanceConfig({ ...good, ...patch }), /Billing acceptance refused/);
});
test('local mode is permitted only for the disposable local Supabase database', () => {
  const local = { ...good, BILLING_ACCEPTANCE_MODE: 'local', RAILWAY_PROJECT_ID: undefined, RAILWAY_ENVIRONMENT_ID: undefined,
    BILLING_ACCEPTANCE_DB_URL: 'postgresql://hub_app_server:fixture@127.0.0.1:54322/postgres',
    BILLING_ACCEPTANCE_HUB_ORIGIN: 'http://127.0.0.1:8080', BILLING_ACCEPTANCE_INTEL_ORIGIN: 'http://127.0.0.1:5000' };
  assert.equal(acceptanceConfig(local).mode, 'local');
  assert.throws(() => acceptanceConfig({ ...local, RAILWAY_PROJECT_ID: SANDBOX_PROJECT }));
  assert.throws(() => acceptanceConfig({ ...local, BILLING_ACCEPTANCE_DB_URL: local.BILLING_ACCEPTANCE_DB_URL.replace('54322','5432') }));
});
test('only synthetic test emails and billing routes are accepted', () => {
  assert.equal(isSyntheticEmail('billing-acceptance-synthetic1234-owner@test.invalid', 'synthetic1234'), true);
  for (const email of ['owner@caremetric.ai', 'billing-acceptance-oldrun-owner@test.invalid','billing-acceptance-synthetic1234-owner@test.invalid.evil']) assert.equal(isSyntheticEmail(email, 'synthetic1234'), false);
  assert.equal(acceptanceRoute('/api/webhooks/stripe'), true);
  assert.equal(acceptanceRoute('/api/apps/trials'), true);
  for (const path of ['/api/admin','/api/auth/login','/api/growth/instantly','/','/api/billing/command']) assert.equal(acceptanceRoute(path), false);
});
test('only Sandbox customer-bearing events can reach the provider-scope check', () => {
  const event = { livemode: false, data: { object: { customer: 'cus_fixture' } } };
  assert.equal(stripeEventCustomer(event), 'cus_fixture');
  assert.equal(stripeEventCustomer({ ...event, livemode: true }), null);
  assert.equal(stripeEventCustomer({ ...event, account: 'acct_wrong' }), null);
  assert.equal(stripeEventCustomer({ ...event, data: { object: {} } }), null);
  assert.throws(() => stripeOnlyFetch('https://caremetricintel.com/api/billing/catalog'), /unapproved/);
});
