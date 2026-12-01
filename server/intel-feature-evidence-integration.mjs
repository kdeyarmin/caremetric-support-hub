// Real PostgreSQL, isolated loopback fixture. All DDL and data roll back.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
const url=new URL(process.env.HUB_TEST_DATABASE_URL);
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'54322');
const client=new pg.Client({connectionString:url.href});
await client.connect();
const q=(sql,args=[])=>client.query(sql,args);
const row=async(sql,args=[])=> (await q(sql,args)).rows[0];
const run=randomUUID().replaceAll('-','').slice(0,12),tenant=randomUUID(),account='000000000000'+run;
const hash=createHash('sha256').update('synthetic-feature-'+run).digest('hex');
const billingCustomer='cus_feature'+run,billingSub='sub_feature'+run;
const result=recorded=>({accepted:true,recorded});
async function receive(data,key=hash,code=null){
 await q('SAVEPOINT feature_call');
 try{
  await q('SET LOCAL SESSION AUTHORIZATION hub_app_server');
  const value=(await row('select private.intel_feature_evidence_receive($1,$2::jsonb) as result',[key,JSON.stringify(data)])).result;
  await q('RESET SESSION AUTHORIZATION');
  assert.equal(code,null,'expected receiver rejection');
  await q('RELEASE SAVEPOINT feature_call');
  return value;
 }catch(e){
  await q('ROLLBACK TO SAVEPOINT feature_call');await q('RELEASE SAVEPOINT feature_call');
  if(code){assert.equal(e.code,code);return;}throw e;
 }
}
try{
 await q('BEGIN');
 await q(await readFile(new URL('../scripts/migrations/intel_feature_evidence.sql',import.meta.url),'utf8'));
 assert.equal((await row("select hub.get_backend_contract()->'features' ? 'platform.agents.intel-feature-evidence.v1' as advertised")).advertised,false);
 for(const role of ['anon','authenticated','service_role','hub_app_server']){
  for(const table of ['private.intel_feature_evidence_days','private.intel_feature_evidence_config']){
   assert.equal((await row("select has_table_privilege($1,$2,'select,insert,update,delete,truncate') as allowed", [role,table])).allowed,false);
  }
  assert.equal((await row("select has_function_privilege($1,'private.intel_feature_evidence_receive(text,jsonb)','execute') as allowed",[role])).allowed,role==='hub_app_server');
 }
 const product=(await row("select id from hub.products where slug='caremetric-intel'")).id;
 const otherProduct=(await row("select id from hub.products where slug='carebase'")).id;
 const otherHash=createHash('sha256').update('synthetic-other-'+run).digest('hex');
 await q('update private.billing_settings set livemode=true');
 await q('insert into private.billing_app_keys(product_id,key_hash,key_hint) values($1,$2,$3),($4,$5,$3)',[product,hash,run.slice(0,4),otherProduct,otherHash]);
 await q('insert into hub.tenants(id,slug,name) values($1,$2,$3)',[tenant,'feature-'+run,'Synthetic feature fixture']);
 await q('insert into private.billing_customers(tenant_id,stripe_customer_id,email,livemode,seen_at) values($1,$2,$3,true,now())',[tenant,billingCustomer,'']);
 await q('insert into private.federated_tenants(issuer_id,external_tenant_hash,hub_tenant_id) values(private.billing_issuer($1),private.support_identity_hash($2),$3)',[product,account,tenant]);
 const timestamp=async()=> (await row("select clock_timestamp() as instant")).instant.toISOString();
 const payload={account,metric:'report_generated',occurredAt:await timestamp()};
 await receive(payload,hash,'P0002');
 await q(`insert into private.billing_subscriptions(stripe_subscription_id,tenant_id,stripe_customer_id,product_id,status,collection_method,livemode,stripe_created,seen_at,trial_start,trial_end)
 values($1,$2,$3,$4,'trialing','charge_automatically',true,now()-interval '1 day',now(),now()-interval '1 day',now()+interval '14 days')`,[billingSub,tenant,billingCustomer,product]);
 const counts=async()=>row(`select
 (select count(*)::integer from private.customer_activity_events where organization_id in(select id from private.growth_organizations where tenant_id=$1)) as activity,
 (select count(*)::integer from private.growth_billing_outbox where tenant_id=$1) as billing,
 (select count(*)::integer from private.agent_actions where kind='email.send' and target_id=(select slug from hub.tenants where id=$1)) as emails`,[tenant]);
 await receive(payload,otherHash,'42501');
 await receive(payload,'f'.repeat(64),'28000');
 for(const bad of [{...payload,metric:'heartbeat'},{...payload,metric:'report_viewed'},{...payload,account:'0'.repeat(24)},{...payload,details:'private'},{...payload,occurredAt:'2026-02-30T00:00:00.000Z'},{...payload,occurredAt:'2026-01-01T00:00:00.000Z'},{...payload,occurredAt:'2099-01-01T00:00:00.000Z'}])await receive(bad,hash,'22023');
 await receive({...payload,account:'f'.repeat(24)},hash,'P0002');
 await q("update private.billing_subscriptions set livemode=false where stripe_subscription_id=$1",[billingSub]);
 await receive(payload,hash,'P0002');
 await q("update private.billing_subscriptions set livemode=true,status='canceled' where stripe_subscription_id=$1",[billingSub]);
 await receive(payload,hash,'P0002');
 await q("update private.billing_subscriptions set status='trialing' where stripe_subscription_id=$1",[billingSub]);
 await q("update private.billing_settings set livemode=false");
 await receive(payload,hash,'P0002');
 await q("update private.billing_settings set livemode=true");
 const before=await counts();
 assert.deepEqual(await receive(payload),result(true));
 assert.deepEqual(await receive(payload),result(false));
 for(const metric of ['referral_research','crm_outreach_completed'])assert.deepEqual(await receive({...payload,metric}),result(true));
 assert.equal((await row('select count(*)::integer as n from private.intel_feature_evidence_days where tenant_id=$1',[tenant])).n,3);
 assert.deepEqual(await counts(),before,'feature receipts never change lifecycle activity, billing or email actions');
 // Internal exclusion must apply even to new, otherwise valid completion evidence.
 const beforeInternal=await row('select max(last_at)::text as last,count(*)::integer as n from private.intel_feature_evidence_days where tenant_id=$1',[tenant]);
 await q("update private.billing_customers set email='synthetic-fixture@caremetricintel.com' where stripe_customer_id=$1",[billingCustomer]);
 await q('select pg_sleep(0.02)');
 assert.deepEqual(await receive({...payload,occurredAt:await timestamp()}),result(false));
 assert.deepEqual(await row('select max(last_at)::text as last,count(*)::integer as n from private.intel_feature_evidence_days where tenant_id=$1',[tenant]),beforeInternal);
 await q('update private.billing_app_keys set revoked_at=now() where key_hash=$1',[hash]);
 await receive(payload,hash,'28000');
 await q('delete from private.federated_tenants where hub_tenant_id=$1',[tenant]);
 assert.equal((await row('select count(*)::integer as n from private.intel_feature_evidence_days where tenant_id=$1',[tenant])).n,0);
 console.log('Staged feature evidence: grants, live admission, strict payload, retries, lifecycle isolation and binding cleanup passed.');
}finally{await q('ROLLBACK');await client.end();}
