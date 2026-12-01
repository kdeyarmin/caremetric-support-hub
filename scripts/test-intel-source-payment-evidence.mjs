// Read-only synthetic CTE test of the exact downstream source classification and ledger checks.
// The upstream invoice/receipt classifier is tested by the #371 disposable integration.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
const path=new URL('./audit-intel-source-payment-evidence.sql',import.meta.url);
const sql=await readFile(path,'utf8');
const anchor='), matches AS (';
assert.equal(sql.split(anchor).length,2);
const fixture="WITH bounds AS (SELECT '2026-12-01T00:00:00Z'::timestamptz AS as_of,'2026-11-11T00:00:00Z'::timestamptz AS since,true AS live,true AS coverage_known),\nproduct AS (SELECT 1 AS id),\nclassification AS (\n SELECT i AS tenant_id,\n CASE WHEN i=9 THEN b.as_of-interval '23 hours' ELSE b.as_of-interval '10 days' END AS trial_start,\n CASE WHEN i=1 OR i=11 THEN b.as_of-interval '2 days' WHEN i=2 THEN b.as_of-interval '9 days 23 hours' END AS verified_paid_at,\n CASE WHEN i=12 THEN 'indeterminate' WHEN i IN (1,2,11) THEN 'elapsed' ELSE 'in_flight' END AS trial_window,\n CASE WHEN i IN (1,2,11) THEN 'verified_same_trial_payment' WHEN i=3 THEN 'unresolved_payment_evidence' WHEN i=12 THEN 'indeterminate' ELSE 'no_observed_payment' END AS payment_evidence\n FROM generate_series(1,12) i CROSS JOIN bounds b\n), mapped AS (\n SELECT c.tenant_id*10+n AS id,c.tenant_id,c.trial_start+CASE WHEN c.tenant_id=2 THEN interval '2 hours' ELSE interval '0 hours' END AS occurred_at,\n c.tenant_id=5 AS utm_tag,c.tenant_id IN (1,4,10) AS google_click,c.tenant_id IN (2,4) AS meta_click,c.tenant_id=3 AS linkedin_click\n FROM classification c CROSS JOIN generate_series(1,2) n WHERE c.tenant_id<>7 AND (n=1 OR c.tenant_id=8)\n), fixture_ads AS (\n SELECT 11 AS lead_id,'google' AS platform,'sent' AS status,b.as_of-interval '9 days' AS recorded_at FROM bounds b\n UNION ALL SELECT 21,'meta','failed',b.as_of-interval '9 days' FROM bounds b\n UNION ALL SELECT 31,'google','sent',b.as_of-interval '9 days' FROM bounds b\n UNION ALL SELECT 101,'google','sent',b.as_of+interval '1 day' FROM bounds b\n";
const query=fixture+anchor+sql.split(anchor)[1].replace('private.ads_conversions a','fixture_ads a');
const url=new URL(process.env.HUB_TEST_DATABASE_URL);
assert.equal(url.hostname,'127.0.0.1');
assert.equal(url.port,'54322');
const pool=new pg.Pool({connectionString:url.href});
try {
 const {rows}=await pool.query(query);
 const result=rows[0].evidence;
 const expected={"google_click_id":[2,1,1,1,0],"meta_click_id":[1,1,0,0,1],"linkedin_click_id":[1,0,0,0,0],"multiple_click_ids":[1,0,null,0,0],"utm_only":[1,0,null,0,0],"unknown_source":[2,1,null,1,0],"no_signup_match":[1,0,null,0,0],"ambiguous_signup":[1,0,null,0,0],"incomplete_window":[2,0,null,0,0]};
 const by=Object.fromEntries(result.sources.map(x=>[x.source,x]));
 assert.equal(result.cohortAccounts,12);
 assert.equal(result.sources.length,Object.keys(expected).length);
 for(const [key,values] of Object.entries(expected)){
   const x=by[key];
   assert.deepEqual([x.accounts,x.verifiedPaidEvidence,x.signupReportedToPlatform,x.paidReceiptAtOrAfterSignup,x.paidReceiptBeforeSignup],values,key);
   assert.equal(x.elapsed+x.inFlight+x.indeterminate,x.accounts);
   assert.equal(x.verifiedPaidEvidence+x.unresolvedPayment+x.noObservedPayment+x.indeterminatePayment,x.accounts);
 }
 assert.equal(result.sources.reduce((n,x)=>n+x.accounts,0),12);
 assert.equal(by.linkedin_click_id.unresolvedPayment,1);
 assert.equal(by.incomplete_window.indeterminate,1);
 // Execute the complete operator query against the isolated database too, alongside
 // the authoritative installed migration, in a single transaction/snapshot.
 const full=sql.trim().replace(/;$/,'');
 const check=await pool.query(`select x.evidence as audit, private.intel_growth_evidence()->'conversion' as dashboard from (${full}) x`);
 const {audit,dashboard}=check.rows[0];
 assert.equal(audit.state,dashboard.state);
 if(audit.state==='observed'){
   assert.equal(audit.cohortAccounts,dashboard.observedFirstTrialAccounts);
   const sum=key=>audit.sources.reduce((n,x)=>n+x[key],0);
   assert.equal(sum('accounts'),dashboard.observedFirstTrialAccounts);
   assert.equal(sum('elapsed'),dashboard.elapsed);
   assert.equal(sum('inFlight'),dashboard.inFlight);
   assert.equal(sum('indeterminate'),dashboard.indeterminate);
   assert.equal(sum('verifiedPaidEvidence'),dashboard.verifiedSameTrialPayment);
   assert.equal(sum('unresolvedPayment'),dashboard.unresolvedPaymentEvidence);
   assert.equal(sum('noObservedPayment'),dashboard.noObservedPayment);
 } else assert.equal(audit.state,'unavailable');
 console.log('Matched signup/payment evidence: 12 synthetic accounts, nine buckets, correct partitions, receipt order and matching platform submissions.');
} finally {await pool.end();}
