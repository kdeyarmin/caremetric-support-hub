// Disposable loopback only. Synthetic data and its staged SQL roll back.
// A second, schema-only smoke uses the actual test login, then restores the original function.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
const url=new URL(process.env.HUB_TEST_DATABASE_URL);
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'54322');
const pool=new pg.Pool({connectionString:url.href});
const db=await pool.connect();
const row=async(sql,params=[])=>(await db.query(sql,params)).rows[0];
const stagedSql=await readFile(new URL('../scripts/migrations/intel_growth_evidence.sql',import.meta.url),'utf8');
let schemaApplied=false, originalSnapshot;
try {
 originalSnapshot=(await row("select pg_get_functiondef('private.agent_lifecycle_snapshot(integer,text,text,integer)'::regprocedure) as definition")).definition;
 await db.query('BEGIN');
 await db.query(stagedSql);
 const p=(await row("select id from hub.products where slug='caremetric-intel'")).id;
 await db.query('update private.billing_settings set livemode=true');
 await db.query("update private.growth_lifecycle_start set started_at=now()-interval '60 days'");
 const before=(await row('select private.intel_growth_evidence() as v')).v;
 assert.equal(before.attribution.state,'observed');assert.equal(before.conversion.state,'observed');
 const tenant=randomUUID(),suffix=tenant.replaceAll('-','').slice(0,12),stripe='cus_evidence'+suffix,sub='sub_evidence'+suffix;
 const native=String(1000000000+Math.floor(Math.random()*1000000000));
 await db.query('insert into hub.tenants(id,slug,name) values($1,$2,$3)',[tenant,'growth-evidence-'+suffix,'Synthetic growth evidence']);
 await db.query('insert into private.billing_customers(tenant_id,stripe_customer_id,email,livemode,seen_at) values($1,$2,$3,true,now())',[tenant,stripe,'fixture-'+suffix+'@agency.example.org']);
 await db.query("insert into private.billing_subscriptions(stripe_subscription_id,tenant_id,stripe_customer_id,product_id,status,collection_method,livemode,stripe_created,seen_at,trial_start,trial_end) values($1,$2,$3,$4,'trialing','charge_automatically',true,now()-interval '3 days',now(),now()-interval '3 days',now()+interval '27 days')",[sub,tenant,stripe,p]);
 await db.query("insert into private.federated_tenants(issuer_id,external_tenant_hash,hub_tenant_id) values(private.billing_issuer($1),private.support_identity_hash(lpad(to_hex($2::bigint),24,'0')),$3)",[p,native,tenant]);
 await db.query("insert into private.leads(source,kind,external_id,occurred_at,contact_email,product_id,utm_medium) values('intel','trial_signup',$1,now()-interval '3 days',$2,$3,'cpc')",[native,'fixture-'+suffix+'@agency.example.org',p]);
 const during=(await row('select private.intel_growth_evidence() as v')).v;
 assert.equal(during.attribution.currentTrials,before.attribution.currentTrials+1);
 assert.equal(during.attribution.uniqueSignupMatches,before.attribution.uniqueSignupMatches+1);
 assert.equal(during.attribution.matchesWithRecordedTags,before.attribution.matchesWithRecordedTags+1);
 assert.equal(during.conversion.inFlight,before.conversion.inFlight+1);
 assert.equal(during.conversion.verifiedSameTrialPayment,before.conversion.verifiedSameTrialPayment);
 await db.query("insert into private.billing_invoices(stripe_invoice_id,tenant_id,stripe_customer_id,stripe_subscription_id,product_id,status,currency,total,subtotal,amount_due,amount_paid,amount_remaining,livemode,stripe_created,seen_at) values($1,$2,$3,$4,$5,'paid','usd',19900,19900,19900,19900,0,true,now()-interval '1 day',now())",['in_evidence'+suffix,tenant,stripe,sub,p]);
 const pending=(await row('select private.intel_growth_evidence() as v')).v;
 assert.equal(pending.conversion.unresolvedPaymentEvidence,before.conversion.unresolvedPaymentEvidence+1);
 // Synthetic processed receipt in the rollback-only test, never in production.
 const processed=await db.query("update private.growth_billing_outbox set processed_at=now() where tenant_id=$1 and subscription_id=$2 and kind='paid'",[tenant,sub]);
 assert.equal(processed.rowCount,1);
 const paid=(await row('select private.intel_growth_evidence() as v')).v;
 assert.equal(paid.conversion.verifiedSameTrialPayment,before.conversion.verifiedSameTrialPayment+1);
 assert.equal(paid.conversion.unresolvedPaymentEvidence,before.conversion.unresolvedPaymentEvidence);
 assert.equal(paid.conversion.inFlight,before.conversion.inFlight+1);
 assert.equal((await row("select has_function_privilege('hub_app_server','private.intel_growth_evidence()','execute') as allowed")).allowed,false);
 // Non-superuser migration owner is not the authenticated app server.
 // Keep this transaction rollback-only; do not weaken require_hub_app_server.
 await db.query('SAVEPOINT owner_refusal');
 await assert.rejects(row("select private.agent_lifecycle_snapshot(200,null,'caremetric-intel',0) as v"),e=>e.code==='42501');
 await db.query('ROLLBACK TO SAVEPOINT owner_refusal');
 await db.query('RELEASE SAVEPOINT owner_refusal');
 await db.query('update private.billing_settings set livemode=false');
 const withheld=(await row('select private.intel_growth_evidence() as v')).v;
 assert.equal(withheld.attribution.state,'unavailable');assert.equal(withheld.conversion.state,'unavailable');
 // Remove every synthetic row and all staged DDL before testing the real login.
 await db.query('ROLLBACK');
 assert.equal((await row("select to_regprocedure('private.intel_growth_evidence()') is null as absent")).absent,true);
 // The earlier disposable trial-path fixture prepares this existing login.
 // Temporarily commit only the staged DDL, with no synthetic customer data,
 // so the separately authenticated connection can see it.
 await db.query(stagedSql);
 schemaApplied=true;
 const appUrl=new URL(url.href);appUrl.username='hub_app_server';appUrl.password='ephemeral-test-only';
 const app=new pg.Pool({connectionString:appUrl.href});
 try {
   const session=await app.query('select session_user as login');
   assert.equal(session.rows[0].login,'hub_app_server');
   const snapshot=(await app.query("select private.agent_lifecycle_snapshot(200,null,'caremetric-intel',0) as v")).rows[0].v;
   assert.ok(snapshot.intelGrowthEvidence);
   assert.equal(Date.parse(snapshot.intelGrowthEvidence.asOf),Date.parse(snapshot.generatedAt));
   assert.ok(['observed','unavailable'].includes(snapshot.intelGrowthEvidence.attribution.state));
   assert.ok(['observed','unavailable'].includes(snapshot.intelGrowthEvidence.conversion.state));
   for(const args of ["200,null,null,0","199,null,'caremetric-intel',0","200,null,'caremetric-intel',1"]){
     const other=(await app.query(`select private.agent_lifecycle_snapshot(${args}) as v`)).rows[0].v;
     assert.equal(Object.hasOwn(other,'intelGrowthEvidence'),false);
   }
   await assert.rejects(app.query('select private.intel_growth_evidence()'),e=>e.code==='42501');
 } finally {await app.end();}
 console.log('Intel growth evidence: real server login, scoped snapshot, canonical tagged signup, invoice-only vs processed paid evidence, in-flight cohort and live-mode refusal passed.');
} finally {
 try {
   await db.query('ROLLBACK');
   if(schemaApplied){
     await db.query('BEGIN');
     try {
       await db.query(originalSnapshot);
       await db.query('DROP FUNCTION private.intel_growth_evidence()');
       await db.query('COMMIT');
     } catch(error){await db.query('ROLLBACK');throw error;}
     assert.equal((await row("select pg_get_functiondef('private.agent_lifecycle_snapshot(integer,text,text,integer)'::regprocedure) as definition")).definition,originalSnapshot);
     assert.equal((await row("select to_regprocedure('private.intel_growth_evidence()') is null as absent")).absent,true);
   }
 } finally {db.release();await pool.end();}
}
