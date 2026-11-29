// Disposable loopback DB only; fixture body is the public reviewed revision 2.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { digest, withSession } from './sms-auth.mjs';
import { gateway } from './gateway.mjs';
import { testPhones, removeTestIdentities } from './test-phones.mjs';

const url = new URL(process.env.HUB_TEST_DATABASE_URL);
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.port, '54322');
const admin = new pg.Pool({ connectionString: url.href });
await admin.query("alter role hub_app_server login password 'ephemeral-test-only'");
const appUrl = new URL(url); appUrl.username = 'hub_app_server'; appUrl.password = 'ephemeral-test-only';
const pool = new pg.Pool({ connectionString: appUrl.href });
const api = gateway(pool);
const phones = testPhones(import.meta.url);
const owner = randomUUID(), customer = randomUUID();
const ownerToken = randomUUID(), customerToken = randomUUID(), passwordToken = randomUUID();
const ownerSession = randomUUID(), customerSession = randomUUID(), passwordSession = randomUUID();
const item = randomUUID(), previous = randomUUID(), first = randomUUID(), publication = randomUUID();
const key = "home-health-referral-marketing-focused-outreach-plan";
const oldSha = 'f09ecf90e52d10be95c1652eab2ac1f9d12f7d9471a51d05526af4a554b2176c';
const newSha = '16e800cabf7bd657d75bc9b68f9a34debe0bdf4ba7b4065be613d8bacd203719';
const oldBody = "**In short:** A focused home health marketing plan follows five steps: research the territory, build a focused list, assign and prepare outreach, record activity, and review recorded referrals. Medicare data shows where to look, not who referred.\n\nMost home health agencies do not lack effort in marketing. They lack a sequence. Visits happen, notes get scattered, and nobody can say later why a given physician or hospital was on the list. A focused plan fixes that by putting the work in a clear order.\n\nThe order is simple: research the territory, build a focused account list, assign and prepare outreach, record activity and follow-up, then review recorded referrals and admissions.\n\n## Step 1: Research the territory\n\nBefore you pick names, look at the market you already serve. Which counties matter most? Which agencies compete there? Which hospitals do residents use?\n\nCMS publishes provider data about home health services at data.cms.gov. It is a good place to see how agencies and services are reported. Note the reporting period of any figure you use, and note which population it covers. Medicare fee-for-service figures leave out people in Medicare Advantage plans.\n\n## Step 2: Build a focused account list\n\nTurn the research into a short list of physicians, hospitals and facilities. Each name should have a reason you can say in one sentence, such as a physician who certifies home health patients in your county or a hospital with discharges you are not yet reaching.\n\nA shorter list with reasons beats a long list with none.\n\n## Step 3: Assign and prepare outreach\n\nGive every account one owner. Decide how often each account should be visited. Then prepare before each visit: what happened last time, what is open, and what you want from this stop.\n\nA visit with a purpose and a next step is easier to follow up on than a drop-in.\n\n## Step 4: Record activity and follow-up\n\nLog each visit and call soon after it happens, with a dated next step. Record the contact by role, such as discharge planner or case manager. If someone leaves the team, the history should stay with the account, not with the person.\n\n## Step 5: Review recorded referrals and admissions\n\nRecord referrals on the account they came from, and note whether each was admitted and, if not, why. Review this beside your visits and calls. Managers can then see which sources are growing, which are slipping and where the team's time is going.\n\n## What Medicare data can and cannot tell you\n\nMedicare data can show where to look. It can point to physicians, hospitals and competitors worth a closer look. It does not confirm a referral. Confirmed referrals are the ones your agency records itself, so treat these figures as research signals and your own records as the results.\n\n## Where CareMetric Intel fits\n\nYou can run this sequence with spreadsheets and discipline. CareMetric Intel puts it in one workspace: territory and competitor research from Medicare and Census data, a marketing book of accounts, visit planning and logging from a phone, and referral and admission tracking. To see your own market first, request the free market report for your agency, or start the 30-day free trial.\n\n## Frequently asked questions\n\n### What is a focused home health marketing plan?\n\nIt is a plan that follows one sequence: research the territory, build a focused account list, assign and prepare outreach, record activity and follow-up, then review recorded referrals and admissions.\n\n### Does Medicare data show who referred a patient?\n\nNo. Medicare data can show where to look, such as which physicians and agencies are active in a county. It does not confirm a referral. Confirmed referrals are the ones your agency records itself.\n\n### Where can I find data on home health services?\n\nCMS publishes provider data about home health services at data.cms.gov. Check the reporting period of each figure and which population it covers before you rely on it.\n\n## Sources\n\n- [CMS provider data: home health services](https://data.cms.gov/provider-data/topics/home-health-services)\n- [CMS data catalog (data.cms.gov)](https://data.cms.gov/)\n\n## Learn more\n\n- [Free market report for your agency (CareMetric Intel)](https://www.caremetricintel.com/market-review?utm_source=help_center&utm_medium=article&utm_campaign=content-intel)\n- [A practical framework for targeted healthcare marketing](https://www.caremetricintel.com/resources/targeted-healthcare-marketing-framework?utm_source=help_center&utm_medium=article&utm_campaign=content-intel)\n- [CareMetric Intel plans and pricing](https://www.caremetricintel.com/?utm_source=help_center&utm_medium=article&utm_campaign=content-intel#pricing)";
const corrected = oldBody
  .replace('To see your own market first, request the free market report for your agency, or start the 30-day free trial.',
    'Request a free county market report to research the healthcare market in your selected county. No account is required for the report. You can also start a 30-day free trial.')
  .replace('[Free market report for your agency (CareMetric Intel)](https://www.caremetricintel.com/market-review?utm_source=help_center&utm_medium=article&utm_campaign=content-intel)',
    '[Free county market report (CareMetric Intel)](https://www.caremetricintel.com/county-report?utm_source=help_center&utm_medium=article&utm_campaign=content-intel)');
const hash = value => createHash('sha256').update(value).digest('hex');
const title = "Home health referral marketing: a focused outreach plan";
const summary = "A practical sequence for home health referral marketing, from territory research to recorded referrals, and what Medicare data can and cannot tell you.";
const date = '2026-11-17 20:31:15.730473+00';
const row = async (query, args = []) => (await admin.query(query, args)).rows[0];
const preview = { p_key: key, p_publish: false };
const publish = { p_key: key, p_publish: true, p_expected_revision: 2, p_expected_body_sha256: oldSha };
const call = (args, token = ownerToken) => api.rpc('review_article_correction', args, token);
const count = async () => Number((await row('select count(*) from hub.content_revisions where item_id=$1',[item])).count);
const audit = async () => Number((await row("select count(*) from private.audit_events where entity_id=$1 and action='content.revision_published'",[item])).count);

try {
  assert.equal(hash(oldBody), oldSha);
  assert.equal(hash(corrected), newSha);
  assert.equal((await row('select count(*) from hub.content_items where content_key=$1',[key])).count, '0', 'migration must not create or publish content');
  const intel = (await row("select id from hub.products where slug='caremetric-intel'")).id;
  const carebase = (await row("select id from hub.products where slug='carebase'")).id;
  for (const [user, phone] of [[owner, phones.owner], [customer, phones.customer]]) {
    await admin.query('insert into auth.users(id,email,is_anonymous) values($1,$2,false)', [user, user+'@test.invalid']);
    await admin.query('insert into private.sms_identities(user_id,phone_e164,verified_at) values($1,$2,now())',[user,phone]);
  }
  await admin.query("insert into private.staff_permissions(user_id,permission) values($1,'platform.admin')",[owner]);
  await admin.query("insert into private.password_credentials(user_id,identity_version,username,password_hash) select user_id,identity_version,$2,$3 from private.sms_identities where user_id=$1",
    [owner, owner+'@test.invalid', 'scrypt$32768$8$3$'+'a'.repeat(32)+'$'+'b'.repeat(64)]);
  for (const [id, user, token] of [[ownerSession,owner,ownerToken],[customerSession,customer,customerToken]])
    await admin.query("insert into private.sms_sessions(id,token_hash,user_id,identity_version,created_at,expires_at) select $1,$2,user_id,identity_version,now(),now()+interval '1 hour' from private.sms_identities where user_id=$3",[id,digest(token),user]);
  await admin.query("insert into private.sms_sessions(id,token_hash,user_id,identity_version,created_at,expires_at,auth_method,credential_version) select $1,$2,i.user_id,i.identity_version,now(),now()+interval '1 hour','password',c.credential_version from private.sms_identities i join private.password_credentials c on c.user_id=i.user_id where i.user_id=$3",[passwordSession,digest(passwordToken),owner]);
  await admin.query("insert into hub.content_items(id,content_key,kind,status,access_level,owner_product_id,owner_team,source_system,created_by) values($1,$2,'article','published','public',$3,'CareMetric Marketing','support_hub',$4)",[item,key,intel,owner]);
  await admin.query("insert into hub.content_revisions(id,item_id,revision_no,title,summary,body_markdown,variables,review_state,created_by,approved_by,approved_at) values($1,$2,1,$3,$4,'Historical fixture','{}','approved',$5,$5,$6::timestamptz - interval '1 day')",[first,item,title,summary,owner,date]);
  await admin.query("insert into hub.content_revisions(id,item_id,revision_no,title,summary,body_markdown,variables,source_hash,source_version,review_state,created_by,approved_by,approved_at) values($1,$2,2,$3,$4,$5,$6::jsonb,$7,'agent:content.4','approved',$8,$8,$9)",[previous,item,title,summary,oldBody,JSON.stringify({author:'content_marketer',kind:'marketing',topic:'home-health-referral-marketing',action:'original-action',approval:'owner',previousRevision:1}),oldSha,owner,date]);
  await admin.query("insert into hub.content_publications(id,item_id,revision_id,product_id,published_at,published_by) values($1,$2,$3,$4,$5,$6)",[publication,item,previous,intel,date,owner]);

  const prior = (await admin.query('select to_jsonb(r) as value from hub.content_revisions r where item_id=$1 order by revision_no',[item])).rows;
  const placement = await row("select to_jsonb(p)-'revision_id' as value from hub.content_publications p where id=$1",[publication]);
  await assert.rejects(call(preview,null));
  await assert.rejects(call(preview,customerToken));
  await assert.rejects(call(publish,customerToken));
  await assert.rejects(call(publish,passwordToken), error => error.status === 403 && error.code === 'step_up_required');
  assert.equal((await call(preview,passwordToken)).status,'ready','password session can preview');
  await assert.rejects(call({...publish,p_expected_body_sha256:'0'.repeat(64)}));
  await assert.rejects(call({...publish,p_expected_revision:1}));
  await assert.rejects(call({...preview,p_key:'another-article'}));
  await assert.rejects(call({...preview,p_publish:null}));
  await assert.rejects(call({...publish,p_expected_revision:null}));
  await assert.rejects(call({...publish,p_expected_body_sha256:null}));

  const forged = await admin.connect();
  try {
    await forged.query('begin');
    await forged.query('set local role authenticated');
    await forged.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:owner,role:'authenticated',sms_session_id:ownerSession})]);
    await assert.rejects(forged.query("select hub.review_article_correction($1,false)",[key]), error => error.code==='28000');
  } finally { await forged.query('rollback'); forged.release(); }

  const draft = randomUUID();
  await admin.query("insert into hub.content_revisions(id,item_id,revision_no,title,summary,body_markdown) values($1,$2,3,'Unreviewed draft','Draft','Draft')",[draft,item]);
  await assert.rejects(call(preview));
  await assert.rejects(call(publish));
  await admin.query('delete from hub.content_revisions where id=$1',[draft]);
  const extra = randomUUID();
  await admin.query("insert into hub.content_publications(id,item_id,revision_id,product_id,published_at) values($1,$2,$3,$4,$5)",[extra,item,previous,carebase,date]);
  await assert.rejects(call(publish));
  await admin.query('delete from hub.content_publications where id=$1',[extra]);
  assert.equal(await count(),2); assert.equal(await audit(),0);

  const reviewed = await call(preview);
  assert.equal(reviewed.status,'ready');
  assert.equal(reviewed.expectedBodySha256,oldSha);
  assert.equal(reviewed.bodySha256,newSha);
  assert.equal(reviewed.correctedMarkdown,corrected);
  assert.equal(await count(),2);
  await admin.query("update private.staff_permissions set revoked_at=now() where user_id=$1",[owner]);
  await assert.rejects(call(publish));
  await admin.query("update private.staff_permissions set revoked_at=null where user_id=$1",[owner]);
  await admin.query("update private.sms_sessions set stepped_up_at=now() where id=$1",[passwordSession]);

  // An audit failure must roll back the new revision and publication pointer.
  await admin.query("create function private.fixture_article_audit_failure() returns trigger language plpgsql as $$ begin if new.action='content.revision_published' then raise exception 'fixture audit failure'; end if; return new; end $$");
  await admin.query('create trigger fixture_article_audit_failure before insert on private.audit_events for each row execute function private.fixture_article_audit_failure()');
  try {
    await assert.rejects(call(publish));
    assert.equal(await count(),2);
    assert.equal((await row('select revision_id from hub.content_publications where id=$1',[publication])).revision_id,previous);
    assert.equal(await audit(),0);
  } finally {
    await admin.query('drop trigger fixture_article_audit_failure on private.audit_events');
    await admin.query('drop function private.fixture_article_audit_failure()');
  }

  // Two concurrent approvals create one successor and one receipt.
  const receipts = await Promise.all([call(publish,passwordToken),call(publish)]);
  assert.deepEqual(receipts.map(r=>r.status).sort(),['already_published','published']);
  assert.equal(receipts[0].revisionId,receipts[1].revisionId);
  assert.equal(await count(),3); assert.equal(await audit(),1);
  assert.equal((await call(preview)).status,'already_published');
  assert.deepEqual((await admin.query('select to_jsonb(r) as value from hub.content_revisions r where item_id=$1 and revision_no<=2 order by revision_no',[item])).rows,prior);
  assert.deepEqual(await row("select to_jsonb(p)-'revision_id' as value from hub.content_publications p where id=$1",[publication]),placement);
  const live = await row('select r.* from hub.content_publications p join hub.content_revisions r on r.id=p.revision_id where p.id=$1',[publication]);
  assert.equal(live.body_markdown,corrected);
  assert.equal(live.created_by,owner); assert.equal(live.approved_by,owner);
  assert.equal(live.source_hash,newSha); assert.equal(live.variables.editorialCorrection.previousRevisionId,previous);
  assert.equal(live.variables.editorialCorrection.sourceAction,'original-action');
  assert.equal(live.variables.action,undefined);
  const feed = (await pool.query("select private.public_articles('caremetric-intel') as articles")).rows[0].articles.find(a=>a.key===key);
  assert.equal(feed.revision,3); assert.equal(feed.markdown,corrected);
  assert.equal(Date.parse(feed.publishedAt),Date.parse(date));
  assert.ok(Date.parse(feed.updatedAt)>Date.parse(feed.publishedAt));
  await admin.query('update private.sms_sessions set revoked_at=now() where id=$1',[ownerSession]);
  await assert.rejects(call(publish));
  await assert.rejects(withSession(pool,null,db=>db.query('select hub.review_article_correction($1,false)',[key]),false));
  assert.equal(await audit(),1);
  console.log('Reviewed article correction: owner/session/step-up, exact source, stale and shared scope refusal, rollback, immutable history, concurrency, audit, and public feed passed.');
} finally {
  await admin.query('delete from private.audit_events where entity_id=$1 or actor_id=any($2::uuid[])',[item,[owner,customer]]);
  await admin.query('delete from hub.content_publications where item_id=$1',[item]);
  await admin.query('delete from hub.content_revisions where item_id=$1',[item]);
  await admin.query('delete from hub.content_items where id=$1',[item]);
  await removeTestIdentities(admin,[owner,customer],{also:['delete from private.password_credentials where user_id=any($1::uuid[])']});
  await pool.end(); await admin.end();
}
