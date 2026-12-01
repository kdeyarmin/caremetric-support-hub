// Migrated DDL and synthetic evidence use the existing disposable PostgreSQL fixture
// and its actual hub_app_server login. Do not impersonate session_user via SET ROLE
// or SET SESSION AUTHORIZATION: hosted-compatible postgres need not be a superuser.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { intelFeatureEvidence } from './agents/analytics.mjs';
async function featureMigration(name){
 const directory=new URL('../supabase/migrations/',import.meta.url);
 const files=(await readdir(directory)).filter(file=>file.endsWith(`_${name}.sql`));
 assert.equal(files.length,1,`one canonical ${name} migration`);
 return readFile(new URL(files[0],directory),'utf8');
}
export async function testIntelFeatureEvidence({admin,pool,tenant,account,billingCustomer,billingSub,keyHash,otherProduct,run}){
 const url=new URL(process.env.HUB_TEST_DATABASE_URL);
 assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'54322');
 const q=(sql,args=[])=>admin.query(sql,args);
 const row=async(sql,args=[])=> (await q(sql,args)).rows[0];
 // Stripe subscription suffixes are strictly alphanumeric, including synthetic IDs.
 const tiedSub=billingSub.replace(/^sub_/,'sub_0');
 assert.match(tiedSub,/^sub_[A-Za-z0-9]{1,250}$/);
 assert.ok(tiedSub<billingSub,'fixture must sort before the original subscription');
 const otherHash=createHash('sha256').update('synthetic-other-feature-'+run).digest('hex');
 const result=recorded=>({accepted:true,recorded});
 const receive=async(data,key=keyHash)=>(await pool.query('select private.intel_feature_evidence_receive($1,$2::jsonb) as result',[key,JSON.stringify(data)])).rows[0].result;
 const reject=async(data,key,code)=>assert.rejects(checkedReceive(data,key),e=>{assert.equal(e.code,code,e.message);return true;});
 const timestamp=async()=> (await row('select clock_timestamp() as instant')).instant.toISOString();
 const counts=async()=>row(`select
 (select count(*)::integer from private.customer_activity_events where organization_id in(select id from private.growth_organizations where tenant_id=$1)) as activity,
 (select count(*)::integer from private.growth_billing_outbox where tenant_id=$1) as billing,
 (select count(*)::integer from private.agent_actions where kind='email.send' and target_id=(select slug from hub.tenants where id=$1)) as emails`,[tenant]);
 // Measure each receipt against the actual surrounding state, including rejections.
 // Fixture subscription writes intentionally fire the real trial-start trigger;
 // they are not receipt side effects and must remain enabled.
 const checkedReceive=async(data,key=keyHash)=>{
  const beforeReceipt=await counts();
  try{return await receive(data,key);}
  finally{assert.deepEqual(await counts(),beforeReceipt,'feature receipt must not change lifecycle activity, billing or email actions');}
 };
 const initial=await row('select email from private.billing_customers where stripe_customer_id=$1',[billingCustomer]);
 assert.ok(initial);
 assert.equal((await pool.query('select session_user as login')).rows[0].login,'hub_app_server');
 assert.deepEqual(await row(`select to_regclass('private.intel_feature_evidence_days') is not null as days_installed,
 to_regclass('private.intel_feature_evidence_config') is not null as config_installed,
 to_regprocedure('private.intel_feature_evidence_receive(text,jsonb)') is not null as fn_installed`),
 {days_installed:true,config_installed:true,fn_installed:true},'versioned migrations must install the receiver before application startup');
 const wrapperSignature='private.agent_lifecycle_snapshot(integer,text,text,integer)';
 const wrapperDefinition=async()=> (await row('select pg_get_functiondef($1::regprocedure) as v',[wrapperSignature])).v;
 const priorWrapper=await wrapperDefinition();
 const contractDefinition=async()=> (await row("select pg_get_functiondef('hub.get_backend_contract()'::regprocedure) as v")).v;
 const readContract=async()=> (await row('select hub.get_backend_contract() as v')).v;
 const priorContract=await readContract(),priorContractDefinition=await contractDefinition();
 const contractGate=await featureMigration('intel_feature_evidence_contract');
 const feature='platform.agents.intel-feature-evidence.v1';
 assert.equal(priorContract.features.includes(feature),true,'versioned contract migration must advertise the installed receiver');
 const rejectGate=async()=>{
  await assert.rejects(q(contractGate),e=>e.code==='55000');
  assert.deepEqual(await readContract(),priorContract,'failed declaration must preserve metadata');
 };
 const readOwner=async(args=[200,null,'caremetric-intel',0])=>(await pool.query(
  'select private.agent_lifecycle_snapshot($1::integer,$2::text,$3::text,$4::integer) as v',args)).rows[0].v;
 const priorOwner=await readOwner();
 assert.ok(Object.hasOwn(priorOwner,'intelGrowthEvidence'),'must preserve existing attribution snapshot');
 assert.equal(Object.hasOwn(priorOwner,'intelFeatureEvidence'),true,'actual application login must read the migrated aggregate');
 assert.ok(intelFeatureEvidence(priorOwner),'installed receiver must expose valid coverage-aware evidence');
 const installedAt=(await row('select installed_at from private.intel_feature_evidence_config where singleton')).installed_at;
 const featureLine="    snapshot:=snapshot || jsonb_build_object('intelFeatureEvidence',private.intel_feature_evidence_snapshot());\n";
 const legacyWrapper=priorWrapper.replace(featureLine,'');
 assert.notEqual(legacyWrapper,priorWrapper,'derive the legacy wrapper without changing its existing guard or growth evidence');
 let otherKey=false;
 try{
  assert.equal((await row("select hub.get_backend_contract()->'features' ? 'platform.agents.intel-feature-evidence.v1' as advertised")).advertised,true);
  for(const role of ['anon','authenticated','service_role','hub_app_server']){
   for(const table of ['private.intel_feature_evidence_days','private.intel_feature_evidence_config']){
    assert.equal((await row("select has_table_privilege($1,$2,'select,insert,update,delete,truncate') as allowed",[role,table])).allowed,false);
   }
   assert.equal((await row("select has_function_privilege($1,'private.intel_feature_evidence_receive(text,jsonb)','execute') as allowed",[role])).allowed,role==='hub_app_server');
  }
  // A partially installed owner wrapper and either table/column access or
  // public function execution must prevent feature advertisement. Restore each
  // synthetic permission change before continuing to the valid declaration.
  const integratedWrapper=await wrapperDefinition();
  try{
   await q(legacyWrapper);
   const legacyOwner=await readOwner();
   assert.equal(Object.hasOwn(legacyOwner,'intelFeatureEvidence'),false);
   assert.equal(intelFeatureEvidence(legacyOwner),null,'legacy rollback must withhold unavailable evidence');
   await rejectGate();
  }finally{await q(integratedWrapper);}
  try{await q('grant select(utc_day) on private.intel_feature_evidence_days to hub_app_server');await rejectGate();}
  finally{await q('revoke select(utc_day) on private.intel_feature_evidence_days from hub_app_server');}
  try{await q('grant execute on function private.intel_feature_evidence_snapshot() to authenticated');await rejectGate();}
  finally{await q('revoke execute on function private.intel_feature_evidence_snapshot() from authenticated');}
  try{await q('alter table private.intel_feature_evidence_config disable row level security');await rejectGate();}
  finally{await q('alter table private.intel_feature_evidence_config enable row level security');}
  await q(contractGate);
  const expectedContract=priorContract;
  assert.deepEqual(await readContract(),expectedContract);
  await q(contractGate);
  assert.deepEqual(await readContract(),expectedContract,'declaration replay must not duplicate features');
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
  const beforeFixture=await counts();
  const snapshot=async()=> (await row('select private.intel_feature_evidence_snapshot() as v')).v;
  const empty=await snapshot();
  const ownerEmpty=await readOwner();
  assert.ok(Object.hasOwn(ownerEmpty,'intelGrowthEvidence'));
  assert.ok(Object.hasOwn(ownerEmpty,'intelFeatureEvidence'));
  assert.equal(Date.parse(ownerEmpty.intelFeatureEvidence.asOf),Date.parse(ownerEmpty.generatedAt),'same transaction timestamp');
  const withoutTime=({asOf,...rest})=>rest;
  assert.deepEqual(withoutTime(ownerEmpty.intelFeatureEvidence),withoutTime(empty));
  const validatedEmpty=intelFeatureEvidence(ownerEmpty);
  assert.ok(validatedEmpty,'actual empty receipt snapshot must pass the dashboard validator');
  assert.equal(validatedEmpty.currentTrials,empty.currentTrials);
  assert.equal(validatedEmpty.anyObservedAccounts,0);
  assert.equal(validatedEmpty.anyUnknownAccounts,empty.currentTrials);
  assert.deepEqual(validatedEmpty.metrics,empty.metrics);
  // No change to the existing owner snapshot's filter boundaries or legacy fields.
  for(const scope of [[199,null,'caremetric-intel',0],[200,null,'caremetric-intel',1],
    [200,'not-a-real-tenant','caremetric-intel',0],[200,null,'carebase',0],[200,null,null,0]]){
    const scoped=await readOwner(scope);
    assert.equal(Object.hasOwn(scoped,'intelFeatureEvidence'),false);
    assert.equal(Object.hasOwn(scoped,'intelGrowthEvidence'),false);
  }
  await assert.rejects(pool.query('select private.intel_feature_evidence_snapshot()'),e=>e.code==='42501');
  assert.equal((await row("select has_function_privilege('hub_app_server',$1,'execute') as allowed",[wrapperSignature])).allowed,true);
  for(const role of ['anon','authenticated','service_role'])
   assert.equal((await row("select has_function_privilege($1,$2,'execute') as allowed",[role,wrapperSignature])).allowed,false);
  assert.equal(empty.state,'receipts_only');
  assert.ok(empty.currentTrials>0);
  assert.equal(empty.anyObservedAccounts,0);
  assert.equal(empty.anyUnknownAccounts,empty.currentTrials);
  assert.equal(empty.recentUnknownAccounts,empty.currentTrials);
  for(const m of empty.metrics){
   assert.equal(m.observedAccounts,0);
   assert.equal(m.unknownAccounts,empty.currentTrials);
  }
  for(const role of ['anon','authenticated','service_role','hub_app_server'])
   assert.equal((await row("select has_function_privilege($1,'private.intel_feature_evidence_snapshot()','execute') as allowed",[role])).allowed,false);
  // Equal Stripe creation times must select the same latest subscription in
  // admission and aggregation. The lexically smaller ID wins in both, matching Owner Analytics.
  await q(`insert into private.billing_subscriptions(stripe_subscription_id,tenant_id,stripe_customer_id,product_id,status,collection_method,livemode,stripe_created,seen_at,trial_start,trial_end)
   select $2,tenant_id,stripe_customer_id,product_id,'canceled',collection_method,livemode,stripe_created,clock_timestamp(),trial_start,trial_end
   from private.billing_subscriptions where stripe_subscription_id=$1`,[billingSub,tiedSub]);
  await reject(payload,keyHash,'P0002');
  const tiedCanceled=await snapshot();
  assert.equal(tiedCanceled.currentTrials,empty.currentTrials-1);
  assert.equal(tiedCanceled.anyUnknownAccounts,tiedCanceled.currentTrials);
  await q("update private.billing_subscriptions set status='trialing' where stripe_subscription_id=$1",[tiedSub]);
  assert.equal((await snapshot()).currentTrials,empty.currentTrials);
  const afterFixture=await counts();
  assert.equal(afterFixture.activity,beforeFixture.activity);
  assert.equal(afterFixture.emails,beforeFixture.emails);
  assert.equal(afterFixture.billing,beforeFixture.billing+1,'the synthetic tied trial itself queues one trial-start receipt');
  assert.equal((await row("select count(*)::integer as n from private.growth_billing_outbox where tenant_id=$1 and subscription_id=$2 and kind='trial_started'",[tenant,tiedSub])).n,1);
  assert.deepEqual(await checkedReceive(payload),result(true));
  await q('delete from private.billing_subscriptions where stripe_subscription_id=$1',[tiedSub]);
  await q('delete from private.growth_billing_outbox where tenant_id=$1 and subscription_id=$2',[tenant,tiedSub]);
  const beforeRemaining=await counts();
  assert.deepEqual(await checkedReceive(payload),result(false));
  for(const metric of ['referral_research','crm_outreach_completed'])assert.deepEqual(await checkedReceive({...payload,metric}),result(true));
  assert.equal((await row('select count(*)::integer as n from private.intel_feature_evidence_days where tenant_id=$1',[tenant])).n,3);
  assert.deepEqual(await counts(),beforeRemaining,'feature receipts never change lifecycle activity, billing or email actions');
  const observed=await snapshot();
  assert.equal(observed.state,'receipts_only');
  assert.equal(observed.currentTrials,empty.currentTrials);
  assert.equal(observed.anyObservedAccounts,1);
  assert.equal(observed.anyUnknownAccounts,empty.currentTrials-1);
  assert.equal(observed.recentObservedAccounts,1);
  assert.equal(observed.recentUnknownAccounts,empty.currentTrials-1);
  assert.deepEqual(observed.metrics.map(m=>m.metric),['report_generated','referral_research','crm_outreach_completed']);
  for(const m of observed.metrics){
   assert.equal(m.observedAccounts,1);
   assert.equal(m.unknownAccounts,empty.currentTrials-1);
   assert.equal(m.recentObservedAccounts,1);
   assert.equal(m.recentUnknownAccounts,empty.currentTrials-1);
  }
  const ownerObserved=await readOwner();
  assert.deepEqual(withoutTime(ownerObserved.intelFeatureEvidence),withoutTime(observed));
  assert.equal(Date.parse(ownerObserved.intelFeatureEvidence.asOf),Date.parse(ownerObserved.generatedAt));
  assert.ok(Object.hasOwn(ownerObserved,'intelGrowthEvidence'));
  const validatedObserved=intelFeatureEvidence(ownerObserved);
  assert.ok(validatedObserved,'actual populated receipt snapshot must pass the dashboard validator');
  assert.deepEqual(validatedObserved,{
   asOf:new Date(ownerObserved.intelFeatureEvidence.asOf).toISOString(),
   receiverInstalledAt:new Date(observed.receiverInstalledAt).toISOString(),
   currentTrials:observed.currentTrials,indeterminateWindows:observed.indeterminateWindows,
   anyObservedAccounts:1,anyUnknownAccounts:observed.currentTrials-1,
   recentObservedAccounts:1,recentUnknownAccounts:observed.currentTrials-1,
   metrics:observed.metrics
  });
  assert.ok(!JSON.stringify(validatedObserved).includes(tenant));
  assert.ok(!JSON.stringify(validatedObserved).includes(account));
  assert.ok(!JSON.stringify(ownerObserved.intelFeatureEvidence).includes(tenant));
  assert.ok(!JSON.stringify(ownerObserved.intelFeatureEvidence).includes(account));
  assert.ok(!JSON.stringify(observed).includes(tenant));
  assert.ok(!JSON.stringify(observed).includes(account));
  // A stale day outside the prospective installation window is not a proven receipt.
  await q("update private.intel_feature_evidence_days set first_at=first_at-interval '90 days',last_at=last_at-interval '90 days',utc_day=utc_day-90 where tenant_id=$1 and metric='report_generated'",[tenant]);
  const stale=await snapshot();
  assert.equal(stale.metrics[0].observedAccounts,0);
  assert.equal(stale.metrics[0].unknownAccounts,empty.currentTrials);
  assert.equal(stale.anyObservedAccounts,1);
  await q("update private.intel_feature_evidence_days set first_at=first_at+interval '90 days',last_at=last_at+interval '90 days',utc_day=utc_day+90 where tenant_id=$1 and metric='report_generated'",[tenant]);
  await q("update private.billing_settings set livemode=false");
  assert.deepEqual(await snapshot(),{state:'unavailable'});
  const unavailableOwner=await readOwner();
  assert.deepEqual(unavailableOwner.intelFeatureEvidence,{state:'unavailable'});
  assert.equal(intelFeatureEvidence(unavailableOwner),null,'non-live evidence must remain unavailable to the dashboard');
  await q("update private.billing_settings set livemode=true");
  const beforeInternal=await row('select max(last_at)::text as last,count(*)::integer as n from private.intel_feature_evidence_days where tenant_id=$1',[tenant]);
  await q("update private.billing_customers set email='synthetic-fixture@caremetricintel.com' where stripe_customer_id=$1",[billingCustomer]);
  await q('select pg_sleep(0.02)');
  assert.deepEqual(await checkedReceive({...payload,occurredAt:await timestamp()}),result(false));
  assert.deepEqual(await row('select max(last_at)::text as last,count(*)::integer as n from private.intel_feature_evidence_days where tenant_id=$1',[tenant]),beforeInternal);
  const excluded=await snapshot();
  assert.equal(excluded.currentTrials,empty.currentTrials-1);
  assert.equal(excluded.anyObservedAccounts,0);
  assert.equal(excluded.anyUnknownAccounts,excluded.currentTrials);
  await q('update private.billing_app_keys set revoked_at=now() where key_hash=$1',[keyHash]);
  await reject(payload,keyHash,'28000');
  // This is the existing disposable industry fixture, at the end of its tests.
  await q('delete from private.federated_tenants where hub_tenant_id=$1',[tenant]);
  assert.equal((await row('select count(*)::integer as n from private.intel_feature_evidence_days where tenant_id=$1',[tenant])).n,0);
  console.log('Migrated feature evidence: actual server login, grants, live admission, strict payload, retries, lifecycle isolation and binding cleanup passed.');
 }finally{
  try{
   await q("update private.billing_subscriptions set livemode=true,status='trialing' where stripe_subscription_id=$1",[billingSub]);
   await q("update private.billing_settings set livemode=true");
   await q('update private.billing_app_keys set revoked_at=null where key_hash=$1',[keyHash]);
   await q('update private.billing_customers set email=$2 where stripe_customer_id=$1',[billingCustomer,initial.email]);
   await q('delete from private.billing_subscriptions where stripe_subscription_id=$1',[tiedSub]);
   await q('delete from private.growth_billing_outbox where tenant_id=$1 and subscription_id=$2',[tenant,tiedSub]);
   if(otherKey)await q('delete from private.billing_app_keys where key_hash=$1',[otherHash]);
  }finally{
    await q(priorContractDefinition);
    assert.deepEqual(await readContract(),priorContract,'restore exact previous feature metadata');
    await q(priorWrapper);
    assert.equal(await wrapperDefinition(),priorWrapper,'restore the exact prior wrapper before fixture teardown');
    const restoredOwner=await readOwner();
    assert.equal(Object.hasOwn(restoredOwner,'intelFeatureEvidence'),true);
    assert.ok(intelFeatureEvidence(restoredOwner),'fixture teardown must preserve the installed receiver');
    assert.deepEqual((await row('select installed_at from private.intel_feature_evidence_config where singleton')).installed_at,installedAt,'repeated fixtures must preserve the original installation watermark');
  }
 }
}
