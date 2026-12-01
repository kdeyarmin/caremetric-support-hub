// Staged DDL and synthetic evidence use the existing disposable PostgreSQL fixture
// and its actual hub_app_server login. Do not impersonate session_user via SET ROLE
// or SET SESSION AUTHORIZATION: hosted-compatible postgres need not be a superuser.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
export async function testIntelFeatureEvidence({admin,pool,tenant,account,billingCustomer,billingSub,keyHash,otherProduct,run}){
 const url=new URL(process.env.HUB_TEST_DATABASE_URL);
 assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'54322');
 const q=(sql,args=[])=>admin.query(sql,args);
 const row=async(sql,args=[])=> (await q(sql,args)).rows[0];
 const otherHash=createHash('sha256').update('synthetic-other-feature-'+run).digest('hex');
 const result=recorded=>({accepted:true,recorded});
 const receive=async(data,key=keyHash)=>(await pool.query('select private.intel_feature_evidence_receive($1,$2::jsonb) as result',[key,JSON.stringify(data)])).rows[0].result;
 const reject=async(data,key,code)=>assert.rejects(receive(data,key),e=>{assert.equal(e.code,code,e.message);return true;});
 const timestamp=async()=> (await row('select clock_timestamp() as instant')).instant.toISOString();
 const counts=async()=>row(`select
 (select count(*)::integer from private.customer_activity_events where organization_id in(select id from private.growth_organizations where tenant_id=$1)) as activity,
 (select count(*)::integer from private.growth_billing_outbox where tenant_id=$1) as billing,
 (select count(*)::integer from private.agent_actions where kind='email.send' and target_id=(select slug from hub.tenants where id=$1)) as emails`,[tenant]);
 const initial=await row('select email from private.billing_customers where stripe_customer_id=$1',[billingCustomer]);
 assert.ok(initial);
 assert.equal((await pool.query('select session_user as login')).rows[0].login,'hub_app_server');
 assert.deepEqual(await row(`select to_regclass('private.intel_feature_evidence_days') is null as days_absent,
 to_regclass('private.intel_feature_evidence_config') is null as config_absent,
 to_regprocedure('private.intel_feature_evidence_receive(text,jsonb)') is null as fn_absent`),{days_absent:true,config_absent:true,fn_absent:true});
 let installed=false,otherKey=false;
 try{
  // Apply only in isolated CI; commit so the separate real login can see it.
  await q(await readFile(new URL('../scripts/migrations/intel_feature_evidence.sql',import.meta.url),'utf8'));
  installed=true;
  assert.equal((await row("select hub.get_backend_contract()->'features' ? 'platform.agents.intel-feature-evidence.v1' as advertised")).advertised,false);
  for(const role of ['anon','authenticated','service_role','hub_app_server']){
   for(const table of ['private.intel_feature_evidence_days','private.intel_feature_evidence_config']){
    assert.equal((await row("select has_table_privilege($1,$2,'select,insert,update,delete,truncate') as allowed",[role,table])).allowed,false);
   }
   assert.equal((await row("select has_function_privilege($1,'private.intel_feature_evidence_receive(text,jsonb)','execute') as allowed",[role])).allowed,role==='hub_app_server');
  }
  await q('insert into private.billing_app_keys(product_id,key_hash,key_hint) values($1,$2,$3)',[otherProduct,otherHash,run.slice(0,4)]);
  otherKey=true;
  const payload={account,metric:'report_generated',occurredAt:await timestamp()};
  await assert.rejects(q('select private.intel_feature_evidence_receive($1,$2::jsonb)',[keyHash,JSON.stringify(payload)]),e=>e.code==='42501');
  await reject(payload,otherHash,'42501');
  await reject(payload,'f'.repeat(64),'28000');
  for(const bad of [{...payload,metric:'heartbeat'},{...payload,metric:'report_viewed'},{...payload,account:'0'.repeat(24)},{...payload,details:'private'}, {...payload,occurredAt:'2026-02-30T00:00:00.000Z'},{...payload,occurredAt:'2026-01-01T00:00:00.000Z'},{...payload,occurredAt:'2099-01-01T00:00:00.000Z'}])await reject(bad,keyHash,'22023');
  await reject({...payload,account:'f'.repeat(24)},keyHash,'P0002');
  await q("update private.billing_subscriptions set livemode=false where stripe_subscription_id=$1",[billingSub]);
  await reject(payload,keyHash,'P0002');
  await q("update private.billing_subscriptions set livemode=true,status='canceled' where stripe_subscription_id=$1",[billingSub]);
  await reject(payload,keyHash,'P0002');
  await q("update private.billing_subscriptions set status='trialing' where stripe_subscription_id=$1",[billingSub]);
  await q("update private.billing_settings set livemode=false");
  await reject(payload,keyHash,'P0002');
  await q("update private.billing_settings set livemode=true");
  const before=await counts();
  assert.deepEqual(await receive(payload),result(true));
  assert.deepEqual(await receive(payload),result(false));
  for(const metric of ['referral_research','crm_outreach_completed'])assert.deepEqual(await receive({...payload,metric}),result(true));
  assert.equal((await row('select count(*)::integer as n from private.intel_feature_evidence_days where tenant_id=$1',[tenant])).n,3);
  assert.deepEqual(await counts(),before,'feature receipts never change lifecycle activity, billing or email actions');
  const beforeInternal=await row('select max(last_at)::text as last,count(*)::integer as n from private.intel_feature_evidence_days where tenant_id=$1',[tenant]);
  await q("update private.billing_customers set email='synthetic-fixture@caremetricintel.com' where stripe_customer_id=$1",[billingCustomer]);
  await q('select pg_sleep(0.02)');
  assert.deepEqual(await receive({...payload,occurredAt:await timestamp()}),result(false));
  assert.deepEqual(await row('select max(last_at)::text as last,count(*)::integer as n from private.intel_feature_evidence_days where tenant_id=$1',[tenant]),beforeInternal);
  await q('update private.billing_app_keys set revoked_at=now() where key_hash=$1',[keyHash]);
  await reject(payload,keyHash,'28000');
  // This is the existing disposable industry fixture, at the end of its tests.
  await q('delete from private.federated_tenants where hub_tenant_id=$1',[tenant]);
  assert.equal((await row('select count(*)::integer as n from private.intel_feature_evidence_days where tenant_id=$1',[tenant])).n,0);
  console.log('Staged feature evidence: actual server login, grants, live admission, strict payload, retries, lifecycle isolation and binding cleanup passed.');
 }finally{
  try{
   await q("update private.billing_subscriptions set livemode=true,status='trialing' where stripe_subscription_id=$1",[billingSub]);
   await q("update private.billing_settings set livemode=true");
   await q('update private.billing_app_keys set revoked_at=null where key_hash=$1',[keyHash]);
   await q('update private.billing_customers set email=$2 where stripe_customer_id=$1',[billingCustomer,initial.email]);
   if(otherKey)await q('delete from private.billing_app_keys where key_hash=$1',[otherHash]);
  }finally{
   if(installed)await q('drop function private.intel_feature_evidence_receive(text,jsonb); drop table private.intel_feature_evidence_days; drop table private.intel_feature_evidence_config;');
  }
 }
}
