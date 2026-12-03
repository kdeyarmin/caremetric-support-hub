// Disposable loopback database only. No websites or mail are contacted.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { growthStore } from './growth/store.mjs';
const url = new URL(process.env.HUB_TEST_DATABASE_URL);
assert.equal(url.hostname, '127.0.0.1'); assert.equal(url.port, '54322');
const admin = new pg.Pool({ connectionString: url.href });
await admin.query("alter role hub_app_server login password 'ephemeral-test-only'");
url.username = 'hub_app_server'; url.password = 'ephemeral-test-only';
const pool = new pg.Pool({ connectionString: url.href }), store = growthStore(pool);
const orgs = [], run = randomUUID().slice(0,8);
const row = async (sql,args=[]) => (await admin.query(sql,args)).rows[0];
const seed = async (name, days) => {
 const id=randomUUID(); orgs.push(id);
 await admin.query("insert into private.growth_organizations(id,name,domain,discovered_at) values($1,$2,$3,now()-$4*interval '1 day')",[id,name,`${name}-${run}.example.org`,days]);
 await admin.query("insert into private.growth_opportunities(organization_id,product) values($1,'caremetric-intel')",[id]);
 return id;
};
const listed = async () => (await store.contactCandidates(20)).map(item=>item.id);
try {
 const gate=await readFile(new URL('../supabase/migrations/20261203162946_growth_contact_retry_contract.sql',import.meta.url),'utf8');
 await admin.query(gate);
 const drift=await admin.connect();
 try {
  await drift.query('begin');
  await drift.query('grant execute on function private.growth_record_contact_search(uuid,text,text,text) to service_role');
  await assert.rejects(drift.query(gate),error=>error.code==='55000');
 } finally { await drift.query('rollback'); drift.release(); }
 const failed=await seed('failed',10), fresh=await seed('fresh',1), empty=await seed('empty',2);
 assert.deepEqual(await store.recordContactSearch(failed,null,null,'unreachable'),{found:false,retrying:true});
 let state=await row('select contact_searched_at,contact_search_retry_at from private.growth_organizations where id=$1',[failed]);
 assert.equal(state.contact_search_retry_at-state.contact_searched_at,86400000);
 assert.ok(!(await listed()).includes(failed)); assert.ok((await listed()).includes(fresh));
 assert.equal((await row('select count(*)::int n from private.growth_contacts where organization_id=$1',[failed])).n,0);
 await admin.query("update private.growth_organizations set contact_search_retry_at=now()-interval '1 second' where id=$1",[failed]);
 const candidates=await listed(); assert.ok(candidates.includes(failed)); assert.ok(candidates.indexOf(fresh)<candidates.indexOf(failed),'unsearched business comes before a retry');
 await store.recordContactSearch(empty,null,null,'complete');
 assert.ok(!(await listed()).includes(empty),'completed empty search keeps normal cooldown');
 assert.equal((await row('select contact_search_retry_at from private.growth_organizations where id=$1',[empty])).contact_search_retry_at,null);
 await assert.rejects(store.recordContactSearch(failed,'info@example.org',null,'unreachable'),error=>error.code==='22023');
 await assert.rejects(store.recordContactSearch(failed,null,null,'invented'),error=>error.code==='22023');
 // The legacy writer also completes a retry, for rollback compatibility and other callers.
 await store.recordContact(failed,null,null);
 assert.ok(!(await listed()).includes(failed));
 assert.equal((await row('select contact_search_retry_at from private.growth_organizations where id=$1',[failed])).contact_search_retry_at,null);
 // A successful retry keeps the usual provenance/permission path and clears its retry marker.
 await store.recordContactSearch(failed,null,null,'unreachable');
 const foundDomain=`failed-${run}.example.org`;
 const found=await store.recordContactSearch(failed,`info@${foundDomain}`,`https://${foundDomain}/contact`,'complete');
 assert.equal(found.found,true);
 assert.deepEqual(await row('select contact_id from private.growth_opportunities where organization_id=$1',[failed]),{contact_id:found.contactId});
 assert.deepEqual(await row('select eligibility,source_kind from private.growth_contacts where id=$1',[found.contactId]),{eligibility:'permitted',source_kind:'role_address'});
 assert.equal((await row('select contact_search_retry_at from private.growth_organizations where id=$1',[failed])).contact_search_retry_at,null);
 assert.ok(!(await listed()).includes(failed),'a found contact is not a missing-contact retry');
 // A pending re-ask also retries an unreadable site tomorrow, without changing its address verification or weekly completed-search rule.
 const reask=await seed('reask',200), reaskDomain=`reask-${run}.example.org`;
 const prior=await store.recordContact(reask,`info@${reaskDomain}`,`https://${reaskDomain}/contact`);
 await admin.query("update private.growth_contacts set verified_at=now()-interval '90 days' where id=$1",[prior.contactId]);
 const oldVerified=(await row('select verified_at from private.growth_contacts where id=$1',[prior.contactId])).verified_at;
 const opportunity=await row("update private.growth_opportunities set stage='qualified',memory=jsonb_build_object('reengagedAt',now()-interval '1 day','touchesBefore',3) where organization_id=$1 returning id",[reask]);
 await admin.query("insert into private.growth_evidence(opportunity_id,source_url,claim,confidence,observed_at) values($1,$2,'Synthetic current business evidence','high',now())",[opportunity.id,`https://${reaskDomain}/`]);
 await admin.query("update private.growth_organizations set contact_searched_at=now()-interval '8 days' where id=$1",[reask]);
 assert.ok((await listed()).includes(reask),'stale role address needs refreshing for the pending re-ask');
 await store.recordContactSearch(reask,null,null,'unreachable');
 assert.ok(!(await listed()).includes(reask),'a re-ask respects the one-day retry delay');
 assert.equal((await row('select verified_at from private.growth_contacts where id=$1',[prior.contactId])).verified_at.getTime(),oldVerified.getTime(),'failed reads do not re-verify addresses');
 await admin.query("update private.growth_organizations set contact_search_retry_at=now()-interval '1 second' where id=$1",[reask]);
 assert.ok((await listed()).includes(reask),'re-ask retry becomes eligible before the usual week');
 await store.recordContact(reask,null,null);
 assert.ok(!(await listed()).includes(reask),'a completed empty re-ask search restores the weekly cooldown');
 assert.equal((await row('select contact_search_retry_at from private.growth_organizations where id=$1',[reask])).contact_search_retry_at,null);
 await admin.query("update private.growth_organizations set contact_searched_at=now()-interval '8 days' where id=$1",[reask]);
 assert.ok((await listed()).includes(reask),'an empty completed re-ask is eligible again after a week');
 const refreshed=await store.recordContactSearch(reask,`info@${reaskDomain}`,`https://${reaskDomain}/contact`,'complete');
 assert.equal(refreshed.contactId,prior.contactId,'finding the same address refreshes the existing contact');
 assert.ok((await row('select verified_at from private.growth_contacts where id=$1',[prior.contactId])).verified_at>oldVerified);
 await admin.query("update private.growth_organizations set contact_searched_at=now()-interval '8 days' where id=$1",[reask]);
 assert.ok(!(await listed()).includes(reask),'current contact and evidence no longer need the re-ask finder');
 for(const role of ['anon','authenticated','service_role'])assert.equal((await row('select has_function_privilege($1,$2,\'execute\') ok',[role,'private.growth_record_contact_search(uuid,text,text,text)'])).ok,false);
 console.log('Contact retry integration passed: cooldown, fairness, truthful absence, compatibility, successful finds, re-ask verification and restricted writer.');
} finally {
 await admin.query('delete from private.growth_evidence where opportunity_id in (select id from private.growth_opportunities where organization_id=any($1::uuid[]))',[orgs]);
 await admin.query('delete from private.growth_opportunities where organization_id=any($1::uuid[])',[orgs]);
 await admin.query('delete from private.growth_contacts where organization_id=any($1::uuid[])',[orgs]);
 await admin.query("delete from private.audit_events where action='growth.role_contact_found' and entity_id=any($1::uuid[])",[orgs]);
 await admin.query('delete from private.growth_organizations where id=any($1::uuid[])',[orgs]);
 await pool.end(); await admin.end();
}
