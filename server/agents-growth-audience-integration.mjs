// Websites for the LinkedIn company lists through the real roles (20261205150000_growth_audience.sql, owner decision 2026-12-05): Intel's
// directory pages saved and a completed read retiring what it no longer lists; the next providers handed out within the owner's daily
// number, nursing home chains first (one facility standing for its chain), never a CCN the roster looks up, a facility of a chain already
// confirmed or a record the lists leave out anyway; a chain's site shared by its facilities; a host collecting providers refused without a
// telephone match; a search that could not run tried again in an hour; the owner's read in the list builder's shape; the run itself with
// stand-ins for the feed, Brave and the contact finder; not one organization, opportunity, contact or message created; and the gate's drift
// checks, including a recorder that names an outreach table. Disposable loopback database only; nothing is fetched, searched or sent.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { digest, withSession } from './sms-auth.mjs';
import { growthStore } from './growth/store.mjs';
import { audienceHandlers, audienceRow, growthAudienceFeature } from './growth/audience.mjs';
import { buildLinkedinCohorts } from './growth/linkedin-cohorts.mjs';
import { testPhones } from './test-phones.mjs';
const phones = testPhones(import.meta.url);

const databaseUrl = process.env.HUB_TEST_DATABASE_URL;
const local = new URL(databaseUrl);
assert.equal(local.hostname, '127.0.0.1'); assert.equal(local.port, '54322');
const admin = new pg.Pool({ connectionString: databaseUrl });
await admin.query("alter role hub_app_server login password 'ephemeral-test-only'");
const appUrl = new URL(databaseUrl); appUrl.username = 'hub_app_server'; appUrl.password = 'ephemeral-test-only';
const pool = new pg.Pool({ connectionString: appUrl.href });
const store = growthStore(pool);
const run = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase(), owner = randomUUID(), token = `growth-audience-${randomUUID()}`;
const ccn = n => `Q${run}${String(n).padStart(2, '0')}`;
const key = n => `ccn:${ccn(n)}`;
const chain = `C${run}`;
const domainOf = label => `${label}-${run.toLowerCase()}.example.org`;
const row = async (sql, values = []) => (await admin.query(sql, values)).rows[0];
const refused = code => error => error?.code === code;
const target = n => row('select * from private.growth_audience_targets where key=$1', [key(n)]);
const gate = await readFile(new URL('../supabase/migrations/20261205150100_growth_audience_contract.sql', import.meta.url), 'utf8');
const seedSync = (await admin.query('select * from private.growth_audience_sync')).rows;
const day = (await row('select private.growth_audience_day() as d')).d;
const seedUsage = await row('select * from private.growth_audience_usage where day=$1', [day]);
const outreachCounts = async () => row(`select (select count(*) from private.growth_organizations)::int as orgs, (select count(*) from private.growth_opportunities)::int as opps,
  (select count(*) from private.growth_contacts)::int as contacts, (select count(*) from private.growth_messages)::int as messages`);
// Two made-up states, so only this run's records are ever handed out.
const states = ['ZZ', 'ZY'];
const facility = (n, extra = {}) => ({ key: key(n), market: 'skilled_nursing', source: 'cms_nursing_home_directory', name: `Synthetic Manor ${n}`,
  operator: null, chain_id: null, category: 'Nursing home', city: 'Testville', state: 'ZZ', zip: '00001', county_fips: null, phone: '4125550100',
  ccn: ccn(n), license_number: null, source_issues: [], as_of: '2026-11-01', use: 'permitted', ...extra });
const chained = (n, extra = {}) => facility(n, { operator: 'Synthetic Evergreen Group', chain_id: chain, ...extra });
const pages = {
  skilled_nursing: [chained(1), chained(2), chained(3, { state: 'ZY' }), facility(4), facility(5), facility(6), facility(7), facility(8),
    facility(9, { source_issues: ['listed_twice'] })],
  home_health: [facility(10, { market: 'home_health', source: 'cms_provider_of_services', category: 'Home health agency' }),
    facility(11, { market: 'home_health', source: 'cms_provider_of_services', category: 'Home health agency' })],
};
let ownerOrg = null;
const usage = async () => (await store.audienceState()).usage;

try {
  // ---- 1. Only the Hub server runs the audience's functions; the tables are closed ----------------------------------------------------
  for (const fn of ['private.growth_audience_state()', 'private.growth_audience_save_page(text,jsonb,jsonb)',
    'private.growth_audience_next(text,text[],integer,integer,integer)', 'private.growth_audience_resolved(text,jsonb)']) {
    assert.equal((await row("select has_function_privilege('hub_app_server',$1,'execute') as ok", [fn])).ok, true, `the server runs ${fn}`);
    for (const role of ['anon', 'authenticated', 'service_role']) assert.equal((await row('select has_function_privilege($1,$2,\'execute\') as ok', [role, fn])).ok, false, `${role} never runs ${fn}`);
  }
  await assert.rejects(admin.query('select private.growth_audience_state()'), refused('42501'), 'only the Hub server\'s session reads the state');
  await assert.rejects(pool.query('select * from private.growth_audience_targets'), refused('42501'));
  await assert.rejects(store.audienceNext('dialysis', states, 1, 10, 10), refused('22023'));
  await assert.rejects(store.audienceNext('skilled_nursing', ['Texas'], 1, 10, 10), refused('22023'));
  await assert.rejects(store.audienceSavePage('skilled_nursing', [{ ...facility(1), use: 'restricted' }], { cursor: '', complete: false, restart: true }), refused('22023'),
    'a record whose source does not allow advertising use is refused, never assumed');
  await assert.rejects(store.audienceSavePage('skilled_nursing', [{ ...facility(1), market: 'hospice' }], { cursor: '', complete: false, restart: true }), refused('22023'));
  await assert.rejects(store.audienceResolved(key(1), { outcome: 'unresolved', reason: 'no_site' }), refused('22023'), 'a provider never handed out is not recorded');

  // ---- 2. The roster already looks up one of the home health CCNs ----------------------------------------------------------------------
  await admin.query(`insert into private.growth_roster_targets (ccn, name, setting, city, state, period, claim, status)
    values ($1, 'SYNTHETIC AGENCY 10', 'home_health', 'Testville', 'ZZ', '2099Q4', 'CMS Provider of Services file: a synthetic agency.', 'new')`, [ccn(10)]);
  const before = await outreachCounts();

  // ---- 3. The run itself, with stand-ins: the directory is saved, a chain is looked up once and its facilities share its site ----------
  const feed = { configured: true, paceMs: 0, companyDirectory: async ({ market }) => ({ items: pages[market] ?? [], next_cursor: null,
    summary: { listed: (pages[market] ?? []).length, withheld: [{ reason: 'source_terms', count: 2 }], sources: [] } }) };
  const research = { configured: true, paceMs: 0, search: async (_product, { query }) => (query.startsWith('synthetic evergreen group')
    ? [{ domain: domainOf('syntheticevergreen'), url: `https://${domainOf('syntheticevergreen')}/`, name: 'Synthetic Evergreen Group | nursing homes', claim: 'Skilled nursing.' }]
    : []) };
  const contacts = { configured: true, find: async domain => ({ phoneSeen: false, email: `info@${domain}`,
    site: { url: `https://${domain}/`, claim: 'Synthetic Evergreen Group runs skilled nursing and rehabilitation centers.' } }) };
  const startUsage = (await usage()).today;
  const audience = { feed, enabled: () => true, markets: () => ['skilled_nursing'], states: () => states, daily: () => startUsage + 3, monthly: () => 20000,
    hunterMonthly: () => 0, keepLowYield: () => [] };
  const handlers = audienceHandlers({ growth: { store, research, contacts, sites: { configured: false }, audience }, features: new Set([growthAudienceFeature]),
    marketed: ['caremetric-intel'] });
  const task = { id: randomUUID(), agentKey: 'marketing_manager', agent: { autonomy: 'act' } };
  const first = (await handlers['growth.audience'](task)).result;
  assert.deepEqual(first.read, { skilled_nursing: 1, home_health: 1, hospice: 1, personal_care: 1, assisted_living: 1 }, 'every market\'s directory is read');
  assert.equal((await target(1)).listed, true);
  assert.equal((await row('select summary from private.growth_audience_sync where market=$1', ['skilled_nursing'])).summary.withheld[0].reason, 'source_terms');
  // The chain first: one facility stands for it; the domain carries its name, so its site confirms by name.
  const rep = (await admin.query('select key from private.growth_audience_targets where chain_id=$1 and chain_lookup', [chain])).rows.map(r => r.key);
  assert.equal(rep.length, 1, 'one facility stands for the chain');
  const members = (await admin.query('select key, status, domain, found_by, confirmation from private.growth_audience_targets where chain_id=$1 order by key', [chain])).rows;
  assert.ok(members.every(m => m.status === 'confirmed' && m.domain === domainOf('syntheticevergreen') && m.confirmation === 'name'), 'every facility of the chain shares its site');
  assert.deepEqual(members.map(m => m.found_by).sort(), ['chain', 'chain', 'search']);
  assert.equal(first.confirmed, 1);
  assert.equal(first.chainFacilities, 2);
  // Two independents were looked up and not found: three look-ups, the day's number.
  assert.equal(first.looked, 3);
  assert.equal((await usage()).today - startUsage, 3, 'each look-up that searched is counted');
  assert.deepEqual(await outreachCounts(), before, 'no organization, opportunity, contact or message was created');
  assert.equal((await row('select count(*)::int as n from private.growth_organizations where domain=$1', [domainOf('syntheticevergreen')])).n, 0);

  // ---- 4. The day's number holds; the next day hands out the rest, never the roster's CCN or an unclear record --------------------------
  assert.deepEqual(await store.audienceNext('skilled_nursing', states, 5, startUsage + 3, 20000), { targets: [], capped: 'daily' });
  const today = (await usage()).today;
  const next = (await store.audienceNext('skilled_nursing', states, 5, today + 5, 20000)).targets;
  const handed = next.map(t => t.key).sort();
  assert.equal(handed.length, 3, 'the three independents not looked up yet');
  assert.ok(!handed.includes(key(9)), 'a record the source lists twice is never looked up');
  assert.ok(!handed.some(k => [key(1), key(2), key(3)].includes(k)), 'no facility of a confirmed chain is looked up');
  assert.ok(next.every(t => t.chainLookup === false && t.chainStates === null));
  const hh = (await store.audienceNext('home_health', states, 5, today + 10, 20000)).targets.map(t => t.key);
  assert.deepEqual(hh, [key(11)], 'a CCN the roster looks up is never looked up twice');

  // ---- 5. A host that already serves three providers outside one chain takes another only on a telephone match -------------------------
  const shared = domainOf('shared');
  const [a, b, c] = next.map(t => t.key);
  for (const k of [a, b, c]) {
    const answer = await store.audienceResolved(k, { outcome: 'confirmed', domain: shared, confirmation: 'name', foundBy: 'search', searched: true });
    assert.equal(answer.confirmed, true);
  }
  assert.equal(await store.audienceResolved(key(11), { outcome: 'confirmed', domain: shared, confirmation: 'name', foundBy: 'search', searched: true })
    .then(r => r.reason), 'shared_host', 'a fourth by name alone is refused');
  const refusedOne = await row('select * from private.growth_audience_targets where key=$1', [key(11)]);
  assert.deepEqual([refusedOne.status, refusedOne.reason], ['unresolved', 'shared_host']);
  await assert.rejects(store.audienceResolved(key(11), { outcome: 'confirmed', domain: shared, confirmation: 'phone', foundBy: 'search' }), refused('22023'),
    'a provider not being looked up is not recorded');
  await admin.query("update private.growth_audience_targets set resolve_after = now() - interval '1 minute' where key=$1", [key(11)]);
  const again = (await store.audienceNext('home_health', states, 1, (await usage()).today + 1, 20000)).targets;
  assert.deepEqual(again.map(t => t.key), [key(11)]);
  await assert.rejects(store.audienceResolved(key(11), { outcome: 'confirmed', domain: 'not a domain', confirmation: 'name', foundBy: 'search' }), refused('22023'));
  await assert.rejects(store.audienceResolved(key(11), { outcome: 'confirmed', domain: shared, confirmation: 'phone', foundBy: 'chain' }), refused('22023'),
    'only the database marks a facility as confirmed by its chain');
  assert.equal((await store.audienceResolved(key(11), { outcome: 'confirmed', domain: shared, confirmation: 'phone', foundBy: 'phone_search', searched: true })).confirmed, true,
    'its CMS telephone number on the site confirms it');

  // ---- 6. A search that could not run is tried again in an hour, and a chain try that could not run is no try ---------------------------
  await admin.query("update private.growth_audience_targets set status='new', domain=null, confirmation=null, found_by=null, chain_lookup=false where chain_id=$1", [chain]);
  const [chainRep] = (await store.audienceNext('skilled_nursing', states, 1, (await usage()).today + 1, 20000)).targets;
  assert.equal(chainRep.chainLookup, true);
  assert.deepEqual(chainRep.chainStates, ['ZY', 'ZZ'], 'a chain\'s look-up knows every state where it runs a facility');
  assert.deepEqual(await store.audienceResolved(chainRep.key, { outcome: 'unresolved', reason: 'retry', searched: false }), { confirmed: false, reason: 'retry' });
  const retried = await row('select * from private.growth_audience_targets where key=$1', [chainRep.key]);
  assert.equal(retried.chain_lookup, false);
  assert.ok(retried.resolve_after > new Date() && retried.resolve_after < new Date(Date.now() + 2 * 3600_000), 'tried again in an hour');

  // ---- 7. A completed read retires what the directory no longer lists ----------------------------------------------------------------
  await store.audienceSavePage('home_health', [audienceRow(pages.home_health[1])], { cursor: '', complete: true, restart: true, summary: null });
  assert.equal((await target(10)).listed, false, 'a provider the directory no longer lists is on no list');
  assert.equal((await target(11)).listed, true);
  assert.equal((await target(11)).domain, shared, 'a confirmed site is kept across reads');

  // ---- 8. The owner's read, in the shape the list builder reads ---------------------------------------------------------------------
  await admin.query('insert into auth.users(id,email,is_anonymous) values($1,$2,false)', [owner, `growth-audience-owner-${run}@test.invalid`]);
  await admin.query("insert into private.staff_permissions(user_id,permission) values($1,'platform.admin')", [owner]);
  await admin.query('insert into private.sms_identities(user_id,phone_e164,verified_at) values($1,$2,now())', [owner, phones.owner]);
  await admin.query("insert into private.sms_sessions(id,token_hash,user_id,identity_version,expires_at) select $1,$2,user_id,identity_version,now()+interval '1 hour' from private.sms_identities where user_id=$3", [randomUUID(), digest(token), owner]);
  // A business the Hub already knows on that website is the same company, and an internal one stays off every list.
  ownerOrg = (await row('insert into private.growth_organizations(name,domain,internal) values($1,$2,true) returning id', [`Synthetic Shared ${run}`, shared])).id;
  await assert.rejects(pool.query('select hub.growth_linkedin_audience_rows()'), error => ['42501', '28000', 'P0001'].includes(error?.code) || /auth|admin|session/i.test(error?.message));
  const rows = (await withSession(pool, token, async db => (await db.query('select hub.growth_linkedin_audience_rows() as r')).rows[0].r))
    .filter(r => r.key.startsWith(`ccn:Q${run}`));
  assert.ok(!rows.some(r => r.key === key(10)), 'a record no longer listed is not read');
  const sharedRows = rows.filter(r => r.domain === shared);
  assert.ok(sharedRows.length === 4 && sharedRows.every(r => r.status === 'graduated' && r.organizationId === ownerOrg && r.internal === true));
  assert.ok(rows.filter(r => r.status !== 'graduated').every(r => r.organizationId === null && r.domain === null));
  const built = buildLinkedinCohorts([], { directory: rows });
  assert.equal(built.cohorts.reduce((n, list) => n + list.count, 0), 0, 'the internal business is on no list; the rest are unverified');
  assert.ok(built.omitted.some(o => o.reason === 'internal' && o.count === 4));
  await admin.query('update private.growth_organizations set internal=false where id=$1', [ownerOrg]);
  const after = (await withSession(pool, token, async db => (await db.query('select hub.growth_linkedin_audience_rows() as r')).rows[0].r)).filter(r => r.key.startsWith(`ccn:Q${run}`));
  const lists = buildLinkedinCohorts([], { directory: after }).cohorts;
  assert.deepEqual(lists.find(l => l.market === 'all_markets').companies.map(c => c.domain), [shared], 'a business in two markets is on the multi-market list, once');

  // ---- 9. The gate: idempotent, and it refuses drift --------------------------------------------------------------------------------
  const gateClient = await admin.connect();
  const rewrite = (signature, from, to) => `do $$ declare d text := pg_get_functiondef('${signature}'::regprocedure); begin
    if position($q$${from}$q$ in d) = 0 then raise exception 'fixture text missing'; end if; execute replace(d, $q$${from}$q$, $q$${to}$q$); end $$`;
  try {
    await gateClient.query('begin'); await gateClient.query(gate); await gateClient.query(gate); await gateClient.query('rollback');
    const drifts = [
      'alter table private.growth_audience_targets disable row level security',
      'grant select on private.growth_audience_usage to hub_app_server',
      'grant execute on function private.growth_audience_next(text,text[],integer,integer,integer) to authenticated',
      'revoke execute on function private.growth_audience_resolved(text,jsonb) from hub_app_server',
      rewrite('private.growth_audience_state()', 'perform private.require_hub_app_server();', 'perform 1;'),
      rewrite('private.growth_audience_resolved(text,jsonb)', "return jsonb_build_object('confirmed', false, 'reason', v_reason);",
        "perform 1 from private.growth_organizations limit 1; return jsonb_build_object('confirmed', false, 'reason', v_reason);"),
      rewrite('hub.growth_linkedin_audience_rows()', 'perform hub.authorize_app_admin();', 'perform 1;'),
      "delete from private.hub_settings where key = 'growth.audience_monthly'",
      "delete from private.agent_schedules where agent_key = 'marketing_manager' and task_kind = 'growth.audience'",
    ];
    for (const drift of drifts) {
      await gateClient.query('begin');
      try { await gateClient.query(drift); await assert.rejects(gateClient.query(gate), refused('55000'), `the gate refuses: ${drift.slice(0, 90)}`); }
      finally { await gateClient.query('rollback'); }
    }
  } finally { gateClient.release(); }

  console.log('LinkedIn audience integration passed: closed tables and server-only functions; every market\'s directory saved and a completed read retiring what it no longer lists; the day\'s number held; a chain looked up once and its site shared by its facilities; never the roster\'s CCN, an unclear record or a confirmed chain\'s facility; a host collecting providers refused without a telephone match; a search that could not run tried again in an hour; the owner\'s read in the list builder\'s shape; no organization, opportunity, contact or message created; and 9 kinds of gate drift. Nothing was fetched, searched or sent.');
} finally {
  await admin.query('delete from private.growth_audience_targets where key like $1', [`ccn:Q${run}%`]);
  for (const sync of seedSync) {
    await admin.query('update private.growth_audience_sync set cursor=$2,complete=$3,started_at=$4,synced_at=$5,pages=$6,rows=$7,summary=$8 where market=$1',
      [sync.market, sync.cursor, sync.complete, sync.started_at, sync.synced_at, sync.pages, sync.rows, sync.summary]);
  }
  if (seedUsage) await admin.query('update private.growth_audience_usage set lookups=$2,hunter=$3 where day=$1', [day, seedUsage.lookups, seedUsage.hunter]);
  else await admin.query('delete from private.growth_audience_usage where day=$1', [day]);
  await admin.query('delete from private.growth_roster_targets where ccn=$1', [ccn(10)]);
  if (ownerOrg) await admin.query('delete from private.growth_organizations where id=$1', [ownerOrg]);
  await admin.query('delete from private.sms_sessions where user_id=$1', [owner]);
  await admin.query('delete from private.sms_identities where user_id=$1', [owner]);
  await admin.query('delete from private.staff_permissions where user_id=$1', [owner]);
  await admin.query('delete from hub.profiles where id=$1', [owner]);
  await admin.query('delete from auth.users where id=$1', [owner]);
  await pool.end(); await admin.end();
}
