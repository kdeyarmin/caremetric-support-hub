// CI only: secrets generated in this process, no real Stripe or customer credential.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { bootstrap, bootstrapConfig } from './billing-acceptance-db.mjs';
import pg from 'pg';
const secret=()=>randomBytes(32).toString('base64url');
const env={
  BILLING_ACCEPTANCE_MODE:'local',
  BILLING_ACCEPTANCE_CONFIRM_FRESH_DB:'true',
  BILLING_ACCEPTANCE_RUN_ID:'cifreshbilling01',
  BILLING_ACCEPTANCE_ADMIN_DB_URL:'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
  BILLING_ACCEPTANCE_DB_PASSWORD:secret(),
  BILLING_ACCEPTANCE_APP_KEY:'cmb_'+secret()
};
assert.throws(()=>bootstrapConfig({...env,BILLING_ACCEPTANCE_CONFIRM_FRESH_DB:'false'}));
assert.throws(()=>bootstrapConfig({...env,BILLING_ACCEPTANCE_ADMIN_DB_URL:'postgresql://postgres:fixture@db.xgauehtwksmnoqhgqegm.supabase.co:5432/postgres'}));
assert.throws(()=>bootstrapConfig({...env,STRIPE_SECRET_KEY:'sk_live_fixture'}));
const a=await bootstrap(env);
assert.deepEqual(a,{marker:true,restrictedRole:true,application:'caremetric-intel',entitlement:'none',providerCalls:0});
assert.deepEqual(await bootstrap(env),a,'same-run bootstrap is idempotent');
await assert.rejects(bootstrap({...env,BILLING_ACCEPTANCE_RUN_ID:'anotherfresh01'}));
await assert.rejects(bootstrap({...env,BILLING_ACCEPTANCE_APP_KEY:'cmb_'+secret()}));
const c=bootstrapConfig(env);
const db=new pg.Pool({connectionString:c.runtime.href});
try{
  await assert.rejects(db.query('select * from private.billing_app_keys'), e=>e.code==='42501');
  await assert.rejects(db.query("update private.billing_acceptance_identity set run_id='changed'"),e=>e.code==='42501');
  const marker=(await db.query('select run_id from private.billing_acceptance_identity')).rows[0];
  assert.equal(marker.run_id,env.BILLING_ACCEPTANCE_RUN_ID);
}finally{await db.end();}
console.log('ISOLATED_DB_ACCEPTANCE: real Hub migrations, restricted login, marker, synthetic app credential, fail-closed entitlement, idempotency and refusal checks passed; provider calls: 0');
