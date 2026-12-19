import { describe, expect, it, vi } from 'vitest';
import { chainPerson, countyNamed, noCountyWords, launchExecutors, launchHandlers, stateLaunchAutoStartFeature, stateLaunchControlsFeature, stateLaunches, stateLaunchesFeature, stateLaunchInstantlyFeature, webhookEvents } from './launch.mjs';
import { hunterMisses } from './supersearch.mjs';
import { webhookHeader, webhookKeyFor } from './webhook.mjs';
import { repliesFeature } from './replies.mjs';

const signingKey = 'k'.repeat(40);
const campaignIds = ['01a22025-ddd5-70e2-97ec-decc9bca9484', '01a22041-dcaa-750b-a51e-3c80d6742fbf', '01a22053-bc99-7100-b2a6-6290fcca0fdc'];
const order = t => (t.segment === 'chain' ? 0 : t.segment === 'regional' ? 1 : t.segment === 'local' ? 2 : 3);

// The database's functions, in memory, as 20261128100000_state_launches.sql defines them.
function memoryStore({ blocked = new Set() } = {}) {
  const launches = new Map(); const targets = []; const forbidden = new Set();
  const copy = value => structuredClone(value);
  return {
    launches, targets, forbidden,
    queue(state) { const id = `00000000-0000-4000-8000-00000000000${launches.size + 1}`; launches.set(id, { id, state, status: 'queued', stage: 'gather', progress: {}, campaigns: {}, summary: {} }); return id; },
    next: async () => {
      const open = [...launches.values()].filter(l => ['queued', 'building', 'launching'].includes(l.status)).sort((a, b) => Number(b.status === 'launching') - Number(a.status === 'launching'));
      const l = open[0];
      if (!l) return null;
      if (l.status === 'queued') Object.assign(l, { status: 'building', stage: 'gather' });
      return copy({ id: l.id, state: l.state, status: l.status, stage: l.stage, progress: l.progress, campaigns: l.campaigns });
    },
    save: async (id, patch) => {
      const l = launches.get(id);
      if (!['building', 'launching'].includes(l.status)) return false;
      for (const key of ['status', 'stage', 'progress', 'summary', 'campaigns', 'error']) if (patch[key] !== undefined) l[key] = copy(patch[key]);
      return true;
    },
    addTargets: async (id, rows) => { for (const row of rows) targets.push({ ...copy(row), id: `t${targets.length + 1}`, launchId: id, status: row.hold ? 'held' : 'pending', note: row.hold ?? null }); return rows.length; },
    pending: async (id, limit) => copy(targets.filter(t => t.launchId === id && t.status === 'pending').sort((a, b) => order(a) - order(b) || (a.size ?? 1e9) - (b.size ?? 1e9)).slice(0, limit)),
    targetSave: async (tid, patch) => { const t = targets.find(x => x.id === tid); Object.assign(t, copy(patch)); if (patch.status !== 'not_found') t.note = null; return true; },
    leads: async id => copy(targets.filter(t => t.launchId === id && t.status === 'found').sort((a, b) => order(a) - order(b))
      .map(t => ({ ...t, blocked: blocked.has(t.email) || forbidden.has(t.email) ? 'do_not_contact' : null }))),
    mark: async (ids, status, note, campaign) => { for (const t of targets) if (ids.includes(t.id) && t.status === 'found') Object.assign(t, { status, note, campaignId: campaign }); return ids.length; },
    event: async (campaign, email, kind) => {
      if (kind === 'opted_out') forbidden.add(email);
      const t = targets.find(x => x.email === email);
      if (!t) return { target: null };
      t.status = kind === 'opted_out' ? 'opted_out' : kind === 'bounced' ? 'bounced' : 'replied';
      return { target: { ...copy(t), reportSent: Boolean(t.reportSentAt), state: launches.get(t.launchId).state } };
    },
    reportClaim: async tid => { const t = targets.find(x => x.id === tid); if (t.reportSentAt) return false; t.reportSentAt = 'now'; return true; },
    reportRelease: async tid => { const t = targets.find(x => x.id === tid); const had = Boolean(t?.reportSentAt); if (t) t.reportSentAt = null; return had; },
    usedDomains: async id => [...new Set(targets.filter(t => t.launchId === id && t.status === 'added' && t.email).map(t => t.email.split('@')[1]))],
    // Instantly's people search, as 20261208020000_state_launch_instantly.sql defines it.
    used: 0,
    async instantlyUsed() { return this.used; },
    returnMisses: async id => { let n = 0; for (const t of targets) if (t.launchId === id && t.status === 'pending' && hunterMisses.includes(t.note)) { t.status = 'not_found'; n += 1; } return n; },
    lookUp: async (token, id) => {
      const l = launches.get(id);
      if (!['ready', 'launched'].includes(l.status)) throw Object.assign(new Error('Only a ready or launched state can look for more people; refresh it'), { code: '40001' });
      for (const t of targets) if (t.launchId === id && t.status === 'not_found' && hunterMisses.includes(t.note)) t.status = 'pending';
      Object.assign(l, { status: 'building', stage: 'contacts', progress: { ...l.progress, passSearches: 0, passInstantlyFound: 0 } });
      return { id, status: 'building' };
    },
  };
}

const cmsRows = [
  { cms_certification_number_ccn: '365001', provider_name: 'EDITH LANE OF CINCINNATI', citytown: 'CINCINNATI', state: 'OH', zip_code: '45211', countyparish: 'Hamilton',
    ownership_type: 'For profit - Corporation', number_of_certified_beds: '167', provider_resides_in_hospital: 'N', chain_name: 'ARCADIA CARE', chain_id: '42', number_of_facilities_in_chain: '25' },
  { cms_certification_number_ccn: '365002', provider_name: 'MAPLE GROVE NURSING', citytown: 'AKRON', state: 'OH', zip_code: '44301', countyparish: 'Summit',
    ownership_type: 'Non profit - Church related', number_of_certified_beds: '60', provider_resides_in_hospital: 'N', chain_name: '', chain_id: '', number_of_facilities_in_chain: '' },
  { cms_certification_number_ccn: '365003', provider_name: 'GENERAL HOSPITAL TCU', citytown: 'AKRON', state: 'OH', zip_code: '44301', countyparish: 'Summit',
    ownership_type: 'Non profit - Other', number_of_certified_beds: '20', provider_resides_in_hospital: 'Y' },
];
const feed = {
  configured: true, paceMs: 0,
  counties: vi.fn(async () => ({ counties: [{ county_fips: '39061', county_name: 'Hamilton County', state: 'OH' }, { county_fips: '39153', county_name: 'Summit County', state: 'OH' }] })),
  roster: vi.fn(async () => ({ items: [
    { ccn: '367001', name: 'VALLEY HOSPICE', setting: 'hospice', city: 'Akron', state: 'OH', zip: '44301', county_fips: '39153', control_type: 'Proprietary', signals: [], volume: { medicare_patients: 40 } },
    { ccn: '367002', name: 'BAYADA HOME HEALTH CARE', setting: 'home_health', city: 'Akron', state: 'OH', zip: '44301', county_fips: '39153', control_type: 'Proprietary', signals: [] },
  ], next_cursor: null })),
  agencyFacts: vi.fn(async () => ({ agencies: [] })),
};
const person = (value, position) => { const [first, last] = value.split('@')[0].split('.'); return { value, type: 'personal', confidence: 96, first_name: first, last_name: last, position, verification: { status: 'valid' } }; };
const directory = {
  'Arcadia Care': { result: 'found', domain: 'arcadiacare.com', organization: 'Arcadia Care', charged: 1, emails: [person('lee.vance@arcadiacare.com', 'VP of Business Development')] },
  'Maple Grove Nursing': { result: 'found', domain: 'maplegrovenursing.org', organization: 'Maple Grove', charged: 1, emails: [person('ann.adams@maplegrovenursing.org', 'Administrator')] },
  'Valley Hospice': { result: 'found', domain: 'valleyhospice.com', organization: 'Valley Hospice', charged: 1, emails: [person('mary.smith@valleyhospice.com', 'Owner')] },
};
const hunter = () => ({ configured: true, company: vi.fn(async ({ name }) => directory[name] ?? { result: 'not_found', charged: 0 }), person: vi.fn(async () => ({ result: 'not_found', charged: 0 })) });
function instantlyFake() {
  let made = 0;
  return { configured: true, created: [], leads: [], activated: [], hooks: [],
    async createCampaign(body) { const id = campaignIds[made++]; this.created.push({ id, ...body }); return { id, name: body.name }; },
    async addLeads(id, leads) { this.leads.push({ id, leads }); return { uploaded: leads.length, skipped: 0, remaining: 300, created: leads.map(lead => lead.email) }; },
    async activate(id) { this.activated.push(id); return {}; },
    statuses: {},
    async campaignStatus(id) { return this.statuses[id] ?? 0; },
    async webhooks() { return this.hooks; },
    async createWebhook(body) { this.hooks.push({ ...body, status: 1 }); return {}; },
  };
}
// `report` is read at each call, so a test can let Intel answer again (or refuse) between tries.
const fetchFor = (calls = [], report = {}) => vi.fn(async (url, init) => {
  calls.push([String(url), init]);
  if (String(url).startsWith('https://data.cms.gov/')) return { ok: true, status: 200, text: async () => JSON.stringify({ count: cmsRows.length, results: cmsRows }) };
  if (report.reportTimeout && String(url).includes('county-report')) throw new DOMException('The operation timed out.', 'TimeoutError');
  if (report.reportOk === false && String(url).includes('county-report')) return { ok: false, status: report.reportStatus ?? 503, body: null };
  return { ok: true, status: 200, body: null };
});
const notifierFake = () => ({ sent: [], send: vi.fn(async function (message) { this.sent.push(message); return { delivery: 'sent' }; }) });

function setup({ senders = ['kevin@getcaremetricintel.com'], hunterPerLaunch = 400, blocked, guards = false, reportOk = true, reportTimeout = false, reportStatus = 503,
  retries = false, foundersOffered = () => true, reportSecret = 'x'.repeat(32), microsoftHold = null } = {}) {
  const store = memoryStore({ blocked });
  // The Marketing Manager's queue for one more try at a report (store.mjs enqueueReport): null for a request key already queued.
  if (retries) {
    Object.assign(store, { enqueued: [], stopped: new Map() });
    store.enqueueReport = async (key, payload, dueAt) => { if (store.enqueued.some(e => e.key === key)) return null; store.enqueued.push({ key, payload, dueAt }); return 'task-id'; };
    store.emailStopped = async email => store.stopped.get(email) ?? null;
  }
  const report = { reportOk, reportTimeout, reportStatus };
  const instantly = instantlyFake();
  const calls = [];
  const features = new Set([stateLaunchesFeature, ...(guards ? ['platform.agents.outreach-guards.v1'] : [])]);
  const launches = stateLaunches({ store, feed, hunter: hunter(), instantly, features, senders, signingKey,
    publicOrigin: 'https://hub.example.com', fetchImpl: fetchFor(calls, report), sleep: async () => {}, paceMs: 0, hunterPerLaunch, foundersOffered,
    reportSecret, microsoftHold });
  const notifier = notifierFake();
  const handlers = launchHandlers({ launches, notifier });
  const run = () => handlers['outreach.launch']({ agentKey: 'marketing_manager', id: 'task-1', agent: { autonomy: 'act' } });
  return { store, instantly, launches, notifier, run, calls, report, handlers };
}

// Owner, 2026-12-06: "this software is designed for home health, hospice, nursing homes, personal care and assisted living. Make sure
// marketing to all entities - not just home health and hospice", then "We aren't sending emails to pch's right now" and "You can do
// assisted living"; 2026-12-08: "Also do personal care homes".
describe('assisted living and personal care homes in a state launch', () => {
  const home = (key, market, name, extra = {}) => ({ key: `license:OH|${market}|${key}`, market, source: 'state_licensing', name, operator: null,
    chain_id: null, category: market, city: 'Akron', state: 'OH', zip: '44301', county_fips: '39153', phone: null, ccn: null, license_number: key,
    source_issues: [], as_of: '2026-11-19', use: 'permitted', ...extra });
  const directoryFeed = (pages, summary = { listed: 2, withheld: [], sources: [] }) => ({ ...feed, roster: vi.fn(feed.roster.getMockImplementation()),
    companyDirectory: vi.fn(async ({ market }) => ({ items: pages[market] ?? [], next_cursor: null, summary })) });
  const build = ({ feedWith, covered = null }) => {
    const store = memoryStore();
    if (covered) store.covered = vi.fn(async () => covered);
    const notifier = notifierFake();
    const launches = stateLaunches({ store, feed: feedWith, hunter: hunter(), instantly: instantlyFake(), features: new Set([stateLaunchesFeature]),
      senders: ['kevin@getcaremetricintel.com'], signingKey, publicOrigin: 'https://hub.example.com', fetchImpl: fetchFor(), sleep: async () => {},
      paceMs: 0, foundersOffered: () => true });
    const run = () => launchHandlers({ launches, notifier })['outreach.launch']({ agentKey: 'marketing_manager', id: 'task-1', agent: { autonomy: 'act' } });
    return { store, notifier, run };
  };

  // Owner, 2026-12-08: "Don't search any assisted living/personal care under 40 beds", then "Also do personal care homes".
  it('gathers the state\'s assisted living and personal care homes beside its nursing homes and agencies, each in its own campaign', async () => {
    const feedWith = directoryFeed({ personal_care: [home('P1', 'personal_care', 'MAPLE RIDGE PERSONAL CARE', { beds: 64 }),
      home('P2', 'personal_care', 'LITTLE OAK HOME', { beds: 12 })],
    assisted_living: [home('A1', 'assisted_living', 'BROOK HOLLOW ASSISTED LIVING', { beds: 90 }), home('A2', 'assisted_living', 'ELSEWHERE', { state: 'PA' }),
      home('A3', 'assisted_living', 'QUIET PINES', { beds: null })] });
    const { store, run } = build({ feedWith });
    store.queue('OH');
    expect((await run()).result).toMatchObject({ stage: 'gather', gathered: 9 });
    expect(feedWith.companyDirectory).toHaveBeenCalledWith(expect.objectContaining({ market: 'assisted_living', states: ['OH'] }));
    expect(feedWith.companyDirectory).toHaveBeenCalledWith(expect.objectContaining({ market: 'personal_care', states: ['OH'] }));
    const homes = store.targets.filter(t => t.segment === 'residential' || t.segment === 'personal_care');
    expect(homes.map(t => [t.name, t.setting, t.segment, t.size, t.hold ?? null])).toEqual([
      ['Brook Hollow Assisted Living', 'assisted_living', 'residential', 90, null],
      ['Little Oak Home', 'personal_care', 'personal_care', 12, 'too_few_beds'],
      ['Maple Ridge Personal Care', 'personal_care', 'personal_care', 64, null],
      ['Quiet Pines', 'assisted_living', 'residential', null, 'beds_unknown'],
    ]);
    for (const t of homes) expect(t.ccn).toMatch(/^L[0-9A-Z]{9}$/);
    expect([...store.launches.values()][0].progress.gathered).toMatchObject({ nursing_home: 3, home_health: 1, hospice: 1, assisted_living: 2, personal_care: 2 });
  });

  it('chosen again after its assisted living campaign, a state gathers its personal care homes alone', async () => {
    const feedWith = directoryFeed({ personal_care: [home('P1', 'personal_care', 'MAPLE RIDGE PERSONAL CARE', { beds: 64 })],
      assisted_living: [home('A1', 'assisted_living', 'BROOK HOLLOW ASSISTED LIVING', { beds: 90 })] });
    const { store, run } = build({ feedWith, covered: ['agency', 'snf', 'local', 'chain', 'regional', 'residential'] });
    store.queue('OH');
    await run();
    expect(feedWith.companyDirectory).not.toHaveBeenCalledWith(expect.objectContaining({ market: 'assisted_living' }));
    expect(store.targets.map(t => [t.setting, t.segment])).toEqual([['personal_care', 'personal_care']]);
  });

  it('chosen again, a state gathers only the kinds of organization no earlier launch of it reached', async () => {
    const feedWith = directoryFeed({ assisted_living: [home('A1', 'assisted_living', 'BROOK HOLLOW ASSISTED LIVING', { beds: 90 })] });
    const { roster } = feedWith;
    const { store, run } = build({ feedWith, covered: ['agency', 'snf', 'local', 'chain', 'regional'] });
    store.queue('OH');
    expect((await run()).result).toMatchObject({ stage: 'gather', gathered: 1 });
    expect(store.targets.map(t => t.setting)).toEqual(['assisted_living']);
    expect(roster).not.toHaveBeenCalled();
    expect([...store.launches.values()][0].progress.covered).toEqual(expect.arrayContaining(['nursing_home', 'home_health', 'hospice']));
  });

  it('tells the owner when the state\'s list may not be used this way, and builds the other kinds', async () => {
    const feedWith = directoryFeed({}, { listed: 0, withheld: [{ reason: 'source_unreviewed', count: 812 }], sources: [] });
    const { store, notifier, run } = build({ feedWith });
    store.queue('OH');
    expect((await run()).result).toMatchObject({ stage: 'gather', gathered: 5 });
    const notice = notifier.sent.find(message => /assisted living and personal care homes left out/.test(message.subject));
    // Both markets' homes are held back (the fake answers each market with the same summary).
    expect(notice.body).toContain('1624 assisted living and personal care homes');
  });
});

describe('a state launch, from the owner\'s choice to Launch', () => {
  it('names the permanent starting price in every launch sequence', async () => {
    for (const offered of [true, false]) {
      const { store, instantly, run } = setup({ foundersOffered: () => offered });
      store.queue('OH');
      await run(); await run(); await run();
      expect(instantly.created.length).toBeGreaterThan(0);
      for (const campaign of instantly.created) {
        const text = JSON.stringify(campaign.sequences);
        expect(text.includes('Plans start at $99 a month.'), campaign.name).toBe(true);
        expect(text).not.toMatch(/buildings? get discounts/);
      }
    }
  });

  it('builds the state in Instantly the way Pennsylvania was built, and sends nothing until Launch', async () => {
    const { store, instantly, notifier, run } = setup({ blocked: new Set(['ann.adams@maplegrovenursing.org']) });
    const id = store.queue('OH');

    expect((await run()).result).toMatchObject({ state: 'OH', stage: 'gather', gathered: 5 });
    const by = Object.fromEntries(store.targets.map(t => [t.ccn, t]));
    expect(by['365001']).toMatchObject({ segment: 'chain', status: 'pending', countyFips: '39061', county: 'Hamilton' });
    expect(by['365003']).toMatchObject({ status: 'held', note: 'hospital_based' });
    expect(by['367002']).toMatchObject({ status: 'held', note: 'national_chain' });
    expect(store.launches.get(id).stage).toBe('contacts');

    expect((await run()).result).toMatchObject({ stage: 'contacts', looked: 3 });
    expect(by['365001']).toBeDefined();
    expect(store.targets.find(t => t.ccn === '365001')).toMatchObject({ status: 'found', email: 'lee.vance@arcadiacare.com', firstName: 'Lee', title: 'VP of Business Development' });
    expect(store.launches.get(id)).toMatchObject({ stage: 'campaigns', progress: { hunterSearches: 3, found: 3 } });

    expect((await run()).result).toMatchObject({ stage: 'campaigns', ready: 2 });
    expect(instantly.created.map(c => c.name)).toEqual(['Ohio – Home health & hospice owners', 'Ohio – Chains – corporate']);
    const agencyCampaign = instantly.created[0];
    expect(agencyCampaign).toMatchObject({ email_list: ['kevin@getcaremetricintel.com'], daily_limit: 30, campaign_schedule: { schedules: [{ timezone: 'America/Detroit' }] } });
    expect(JSON.stringify(agencyCampaign.sequences)).toContain('utm_campaign=oh-starter');
    expect(instantly.leads.flatMap(batch => batch.leads.map(lead => lead.email))).toEqual(['mary.smith@valleyhospice.com', 'lee.vance@arcadiacare.com']);
    // Each lead carries its own link to its county's report, signed for the facility's county (county-link.mjs; owner, 2026-12-08).
    for (const lead of instantly.leads.flatMap(batch => batch.leads)) {
      const target = store.targets.find(t => t.email === lead.email);
      expect(target?.countyFips, lead.email).toMatch(/^\d{5}$/);
      expect(lead.custom_variables.report_path, lead.email).toMatch(/^\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);
      expect(JSON.parse(Buffer.from(lead.custom_variables.report_path.slice(1).split('.')[0], 'base64url').toString()).f, lead.email).toBe(target.countyFips);
    }
    // The do-not-contact list wins over a person Hunter found.
    expect(store.targets.find(t => t.ccn === '365002')).toMatchObject({ status: 'skipped', note: 'do_not_contact' });
    expect(store.launches.get(id)).toMatchObject({ status: 'ready', summary: { leads: 2, skipped: { do_not_contact: 1 }, pendingLeft: false, hunterCredits: 3, creditsSaved: 0 } });
    expect(instantly.activated).toEqual([]);
    expect(notifier.sent.at(-1)).toMatchObject({ subject: 'Ohio is ready to launch (2 people)', attention: 'decision' });
    expect(notifier.sent.at(-1).body).toContain('Nothing is sent until you open State launches and click Launch.');

    // Nothing else happens until the owner clicks Launch.
    expect((await run()).result).toEqual({ idle: true });
    store.launches.get(id).status = 'launching';
    // The owner already started one in Instantly himself: it is left as it is.
    instantly.statuses[campaignIds[1]] = 1;
    expect((await run()).result).toMatchObject({ stage: 'launch', launched: 2 });
    expect(instantly.activated).toEqual([campaignIds[0]]);
    expect(store.launches.get(id).status).toBe('launched');
  });

  it('subscribes Instantly\'s webhook once, with the key made from the growth signing key', async () => {
    const { store, instantly, run } = setup();
    store.queue('OH');
    await run(); await run();
    expect(instantly.hooks.map(hook => hook.event_type)).toEqual([...webhookEvents]);
    expect(instantly.hooks[0]).toMatchObject({ target_hook_url: 'https://hub.example.com/api/growth/instantly', headers: { [webhookHeader]: webhookKeyFor(signingKey) } });
  });

  it('stops looking people up at the state\'s Hunter searches, and says the rest is left', async () => {
    const { store, run } = setup({ hunterPerLaunch: 1 });
    const id = store.queue('OH');
    await run(); await run();
    expect(store.launches.get(id)).toMatchObject({ stage: 'campaigns', progress: { stoppedAt: 'search_limit', hunterSearches: 1 } });
    await run();
    expect(store.launches.get(id)).toMatchObject({ status: 'ready', summary: { leads: 1, pendingLeft: true } });
  });

  it('waits, and says why once, without mailboxes', async () => {
    const { store, instantly, notifier, run } = setup({ senders: [] });
    const id = store.queue('OH');
    await run(); await run();
    expect((await run()).result).toMatchObject({ waiting: 'senders' });
    expect((await run()).result).toMatchObject({ waiting: 'senders' });
    expect(instantly.created).toEqual([]);
    expect(notifier.sent.filter(message => message.subject === 'Ohio is waiting for Instantly')).toHaveLength(1);
    expect(store.launches.get(id).status).toBe('building');
  });

  it('marks a run that cannot go on as failed, with nothing sent', async () => {
    const { store, launches, notifier } = setup();
    const id = store.queue('OH');
    const broken = stateLaunches({ store, feed, hunter: hunter(), instantly: instantlyFake(), features: [stateLaunchesFeature], senders: ['a@b.com'], signingKey,
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => 'not json' }), sleep: async () => {} });
    broken.useNotifier(notifier);
    expect((await broken.run({ agentKey: 'marketing_manager' })).result).toMatchObject({ failed: 'cms_invalid' });
    expect(store.launches.get(id)).toMatchObject({ status: 'failed' });
    expect(notifier.sent.at(-1).subject).toBe('The Ohio launch stopped');
    expect(launches.declared()).toBe(true);
  });
});

describe('the next state on its own (Settings → Customer growth → States to build next)', () => {
  // Pennsylvania launched and nothing open, as on December 6, 2026. The database's own rules (one open launch, a state that had a launch
  // is skipped) are tested in supabase/tests/999_state_launch_next_states.test.sql; here the fake answers as that function does.
  function auto({ nextStates = ['TX', 'FL', 'CA'], verified = ['FL', 'CA'], answer = null, autoNext = true, clock = null, readiness = null } = {}) {
    const store = memoryStore();
    store.launches.set('pa', { id: 'pa', state: 'PA', status: 'launched', stage: 'done', progress: {}, campaigns: {}, summary: {} });
    store.autoRequest = vi.fn(async (wanted, ok) => {
      if (answer instanceof Error) throw answer;
      if (answer) return answer;
      const had = new Set([...store.launches.values()].map(l => l.state));
      const state = wanted.find(code => ok.includes(code) && !had.has(code));
      const left = wanted.filter(code => !had.has(code)).length;
      return state ? { id: store.queue(state), state, left: left - 1 } : { left };
    });
    const stateReadiness = readiness ?? vi.fn(async () => ({ states: { TX: { status: 'needs_review', gaps: ['review'] },
      ...Object.fromEntries(verified.map(code => [code, { status: 'verified', gaps: [] }])) } }));
    const instantly = instantlyFake();
    const launches = stateLaunches({ store, feed: { ...feed, stateReadiness }, hunter: hunter(), instantly, features: new Set([stateLaunchesFeature]),
      senders: ['kevin@getcaremetricintel.com'], signingKey, publicOrigin: 'https://hub.example.com', fetchImpl: fetchFor(), sleep: async () => {}, paceMs: 0,
      nextStates: () => nextStates, autoNext: () => autoNext, ...(clock ? { now: clock } : {}) });
    const notifier = notifierFake();
    const handlers = launchHandlers({ launches, notifier });
    const run = () => handlers['outreach.launch']({ agentKey: 'marketing_manager', id: 'task-1', agent: { autonomy: 'act' } });
    return { store, notifier, run, stateReadiness, instantly };
  }

  it('queues the first listed state Intel verified, tells the owner, and leaves Launch to him', async () => {
    const { store, notifier, run, instantly } = auto();
    const { result } = await run();
    expect(result).toMatchObject({ idle: true, queued: 'FL' });
    // Texas is first in the list, but Intel has not verified it.
    expect(store.autoRequest).toHaveBeenCalledWith(['TX', 'FL', 'CA'], ['FL', 'CA']);
    expect([...store.launches.values()].find(l => l.state === 'FL')).toMatchObject({ status: 'queued' });
    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0]).toMatchObject({ subject: 'Building Florida on its own', dedupeKey: expect.stringMatching(/^state-launch:auto:/) });
    expect(notifier.sent[0].body).toContain('Nothing is sent until you open State launches and click Launch.');
    expect(instantly.activated).toEqual([]);
  });

  it('does nothing with an empty list, and asks Intel nothing', async () => {
    const { store, notifier, run, stateReadiness } = auto({ nextStates: [] });
    expect((await run()).result).toEqual({ idle: true });
    expect(store.autoRequest).not.toHaveBeenCalled();
    expect(stateReadiness).not.toHaveBeenCalled();
    expect(notifier.sent).toEqual([]);
  });

  it('does nothing once the owner turns the switch off, whatever the list holds', async () => {
    const { store, notifier, run, stateReadiness } = auto({ autoNext: false });
    expect((await run()).result).toEqual({ idle: true });
    expect(store.autoRequest).not.toHaveBeenCalled();
    expect(stateReadiness).not.toHaveBeenCalled();
    expect(notifier.sent).toEqual([]);
  });

  it('never queues on a verdict Intel gave before it became unreachable', async () => {
    // Florida was verified yesterday; today Intel cannot be asked. The page still shows yesterday's answer; a build does not start on it.
    let at = Date.parse('2026-12-07T13:00:00Z');
    let reachable = true;
    const readiness = vi.fn(async () => { if (!reachable) throw Object.assign(new Error('unreachable'), { code: 'intel_unreachable' }); return { states: { FL: { status: 'verified', gaps: [] } } }; });
    const { store, notifier, run } = auto({ nextStates: ['FL'], answer: { open: 'OH' }, clock: () => at, readiness });
    await run();
    expect(store.autoRequest).toHaveBeenCalledTimes(1);
    at += 86_400_000;
    reachable = false;
    expect((await run()).result).toMatchObject({ idle: true });
    expect(readiness).toHaveBeenCalledTimes(2);
    expect(store.autoRequest).toHaveBeenCalledTimes(1);
    expect(notifier.sent).toEqual([]);
  });

  it('queues nothing, and says nothing, while a state is open or none is verified', async () => {
    for (const answer of [{ open: 'OH' }, { left: 3 }]) {
      const { notifier, run } = auto({ answer });
      expect((await run()).result).toEqual({ idle: true });
      expect(notifier.sent).toEqual([]);
    }
  });

  it('stops asking once every listed state has had a launch, until the list changes', async () => {
    let nextStates = ['FL'];
    const { store } = auto({ answer: { left: 0 } });
    const launches = stateLaunches({ store, feed: { ...feed, stateReadiness: async () => ({ states: { FL: { status: 'verified' } } }) }, hunter: hunter(),
      instantly: instantlyFake(), features: new Set([stateLaunchesFeature]), senders: ['kevin@getcaremetricintel.com'], fetchImpl: fetchFor(), sleep: async () => {},
      paceMs: 0, nextStates: () => nextStates });
    const handlers = launchHandlers({ launches, notifier: notifierFake() });
    const go = () => handlers['outreach.launch']({ agentKey: 'marketing_manager', id: 'task-2', agent: { autonomy: 'act' } });
    await go(); await go();
    expect(store.autoRequest).toHaveBeenCalledTimes(1);
    nextStates = ['FL', 'CA'];
    await go();
    expect(store.autoRequest).toHaveBeenCalledTimes(2);
  });

  it('lets a launch the owner opened in the same moment win, and waits for its migration', async () => {
    for (const code of ['23505', '42883']) {
      const { notifier, run } = auto({ answer: Object.assign(new Error('refused'), { code }) });
      expect((await run()).result).toEqual({ idle: true });
      expect(notifier.sent).toEqual([]);
    }
  });
});

describe('Instantly\'s webhook', () => {
  async function built(options = {}) {
    const context = setup(options);
    context.store.queue('OH');
    await context.run(); await context.run(); await context.run();
    return context;
  }
  const headers = { [webhookHeader]: webhookKeyFor(signingKey) };
  const reply = (email, text) => JSON.stringify({ event_type: 'reply_received', lead_email: email, campaign_id: campaignIds[0], campaign_name: 'Ohio – Home health & hospice owners', reply_text: text });

  it('refuses a request without the key', async () => {
    const { launches } = await built();
    await expect(launches.event(reply('mary.smith@valleyhospice.com', 'yes'), {})).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(launches.event('not json', headers)).rejects.toMatchObject({ code: 'invalid' });
  });

  it('sends the county report once for a yes, and tells the owner', async () => {
    const { launches, notifier, calls } = await built();
    expect(await launches.event(reply('mary.smith@valleyhospice.com', 'Yes please!'), headers)).toEqual({ accepted: 1, recorded: 'report_sent' });
    const report = calls.find(([url]) => url.includes('county-report'));
    expect(JSON.parse(report[1].body)).toMatchObject({ state: 'OH', county_fips: '39153', email: 'mary.smith@valleyhospice.com', attribution: { utmCampaign: 'oh-starter' } });
    expect(notifier.sent.at(-1).subject).toBe('Mary Smith (Valley Hospice, Summit County) asked for the county report: sent');
    expect(await launches.event(reply('mary.smith@valleyhospice.com', 'yes'), headers)).toEqual({ accepted: 1, recorded: 'reply' });
    expect(calls.filter(([url]) => url.includes('county-report'))).toHaveLength(1);
  });

  // Codex on #333: a yes that names another county got the report for the county on file, and its claim kept the right one from going.
  it('leaves a yes that asks for another county to the owner, and sends nothing', async () => {
    const { launches, notifier, calls } = await built();
    expect(await launches.event(reply('mary.smith@valleyhospice.com', 'Yes, please send Franklin County instead'), headers)).toEqual({ accepted: 1, recorded: 'reply' });
    expect(calls.filter(([url]) => url.includes('county-report'))).toHaveLength(0);
    expect(notifier.sent.at(-1).subject).toBe('Reply from Mary Smith (Valley Hospice, Summit County)');
  });

  // Phase 1 review, November 28, 2026: a report that could not be sent kept its claim, so a later "yes" was dropped without a word.
  it('gives a report that could not be sent its claim back, so the next "yes" asks Intel again', async () => {
    const { launches, calls, notifier } = await built({ guards: true, reportOk: false });
    expect(await launches.event(reply('mary.smith@valleyhospice.com', 'Yes please!'), headers)).toEqual({ accepted: 1, recorded: 'report_failed' });
    expect(notifier.sent.at(-1).subject).toBe('Mary Smith (Valley Hospice, Summit County) asked for the county report');
    expect(await launches.event(reply('mary.smith@valleyhospice.com', 'yes'), headers)).toEqual({ accepted: 1, recorded: 'report_failed' });
    expect(calls.filter(([url]) => url.includes('county-report')).length).toBeGreaterThanOrEqual(2);
  });

  // Review of the free reports, December 15, 2026: a report Intel could not send was left to the owner at once, even for an address
  // Intel never emails, with "Send it from Intel".
  describe('a report Intel could not send', () => {
    const targetId = '0193bbbb-0000-4000-8000-000000000001';
    const email = 'mary.smith@valleyhospice.com';
    async function failing(options = {}) {
      const context = await built({ guards: true, reportOk: false, retries: true, ...options });
      context.store.targets.find(t => t.email === email).id = targetId;
      return context;
    }
    const retryTask = (context, attempts) => ({ id: 'task-r', agentKey: 'marketing_manager', kind: 'outreach.report', attempts, payload: context.store.enqueued[0].payload });
    const sentTo = calls => calls.filter(([url]) => url.includes('county-report')).length;

    it('is asked for again 15 minutes later, with its claim given back, and the owner told only that', async () => {
      const context = await failing();
      const before = Date.now();
      expect(await context.launches.event(reply(email, 'Yes please!'), headers)).toEqual({ accepted: 1, recorded: 'report_retrying' });
      expect(context.store.enqueued).toHaveLength(1);
      const [queued] = context.store.enqueued;
      expect(queued.key).toMatch(new RegExp(`^outreach:report:${targetId}:[0-9a-f]{24}$`));
      expect(queued.payload).toMatchObject({ targetId, email, state: 'OH', countyFips: '39153', county: 'Summit' });
      expect(queued.dueAt.getTime() - before).toBeGreaterThanOrEqual(15 * 60_000);
      expect(queued.dueAt.getTime() - before).toBeLessThan(15 * 60_000 + 5_000);
      expect(context.store.targets.find(t => t.id === targetId).reportSentAt).toBeNull();
      expect(context.notifier.sent.at(-1)).toMatchObject({ attention: 'update', subject: 'Mary Smith (Valley Hospice, Summit County) asked for the county report' });
      expect(context.notifier.sent.at(-1).body).toContain('the Hub asks again over the next few hours and tells you only if it still can\'t');
      // Instantly delivering the same reply twice queues one try.
      await context.launches.event(reply(email, 'Yes please!'), headers);
      expect(context.store.enqueued).toHaveLength(1);
    });

    it('is asked for again an hour and then two hours later, and left to the owner after the fourth try', async () => {
      const context = await failing();
      await context.launches.event(reply(email, 'Yes please!'), headers);
      for (const [attempts, minutes] of [[1, 60], [2, 120]]) {
        const before = Date.now();
        const outcome = await context.handlers['outreach.report'](retryTask(context, attempts));
        expect(outcome).toMatchObject({ status: 'queued', result: { outcome: 'report_retrying' } });
        expect(outcome.retryAt.getTime() - before).toBeGreaterThanOrEqual(minutes * 60_000);
        expect(outcome.retryAt.getTime() - before).toBeLessThan(minutes * 60_000 + 5_000);
      }
      expect(context.notifier.sent.filter(m => m.attention === 'now')).toHaveLength(0);
      expect(await context.handlers['outreach.report'](retryTask(context, 3))).toEqual({ result: { outcome: 'report_failed' } });
      expect(context.notifier.sent.at(-1)).toMatchObject({ attention: 'now', agentKey: 'marketing_manager', taskId: 'task-r' });
      expect(context.notifier.sent.at(-1).body).toContain('Intel could not be reached or could not send it, also when asked again over a few hours. Send it from Intel');
      expect(sentTo(context.calls)).toBe(4);
      expect(context.store.targets.find(t => t.id === targetId).reportSentAt).toBeNull();
    });

    it('goes on a later try once Intel answers, and the owner hears it was sent', async () => {
      const context = await failing();
      await context.launches.event(reply(email, 'Yes please!'), headers);
      context.report.reportOk = true;
      expect(await context.handlers['outreach.report'](retryTask(context, 1))).toEqual({ result: { outcome: 'report_sent' } });
      expect(context.notifier.sent.at(-1)).toMatchObject({ attention: 'update', subject: 'Mary Smith (Valley Hospice, Summit County) asked for the county report: sent' });
      expect(context.notifier.sent.at(-1).body).toContain('on a later try');
      // The claim is held: a later "yes" sends nothing more.
      expect(await context.launches.event(reply(email, 'yes'), headers)).toEqual({ accepted: 1, recorded: 'reply' });
      expect(sentTo(context.calls)).toBe(2);
    });

    it('is not asked for again once the address opted out or the report went another way', async () => {
      const stopped = await failing();
      await stopped.launches.event(reply(email, 'Yes please!'), headers);
      stopped.store.stopped.set(email, 'do_not_contact');
      expect(await stopped.handlers['outreach.report'](retryTask(stopped, 1))).toEqual({ result: { outcome: 'skipped', reason: 'do_not_contact' } });
      expect(sentTo(stopped.calls)).toBe(1);
      const claimed = await failing();
      await claimed.launches.event(reply(email, 'Yes please!'), headers);
      claimed.store.targets.find(t => t.id === targetId).reportSentAt = 'now';
      expect(await claimed.handlers['outreach.report'](retryTask(claimed, 1))).toEqual({ result: { outcome: 'skipped', reason: 'already_sent' } });
      expect(sentTo(claimed.calls)).toBe(1);
      expect(await claimed.handlers['outreach.report']({ id: 'task-x', attempts: 1, payload: { targetId: 't1', email } })).toEqual({ result: { outcome: 'skipped', reason: 'invalid_payload' } });
    });

    it('is not asked for again for an address Intel will not email, and the owner is not told to send it from Intel', async () => {
      const context = await failing({ reportStatus: 409 });
      expect(await context.launches.event(reply(email, 'Yes please!'), headers)).toEqual({ accepted: 1, recorded: 'report_suppressed' });
      expect(context.store.enqueued).toHaveLength(0);
      expect(context.notifier.sent.at(-1).attention).toBe('now');
      expect(context.notifier.sent.at(-1).body).toContain('Intel won\'t email that address: it bounced, complained or unsubscribed from Intel\'s email before, so no report was sent.');
      expect(context.notifier.sent.at(-1).body).not.toContain('Send it from Intel');
    });
  });

  // Cross-app contracts review of November 29, 2026, 5: Intel keeps working after the Hub stops waiting, so the report may have
  // gone. Giving the claim back sent a second one on the next "yes".
  it('keeps the claim on a report Intel didn\'t answer for in time, and tells the owner it may be on its way', async () => {
    const { launches, calls, notifier } = await built({ guards: true, reportTimeout: true });
    expect(await launches.event(reply('mary.smith@valleyhospice.com', 'Yes please!'), headers)).toEqual({ accepted: 1, recorded: 'report_unconfirmed' });
    expect(notifier.sent.at(-1).body).toContain('may already be on its way. Check in Intel before sending it again');
    expect(await launches.event(reply('mary.smith@valleyhospice.com', 'yes'), headers)).toEqual({ accepted: 1, recorded: 'reply' });
    expect(calls.filter(([url]) => url.includes('county-report'))).toHaveLength(1);
  });

  it('puts a "no thanks" and an unsubscribe on the do-not-contact list, from any campaign', async () => {
    const { launches, store } = await built();
    expect(await launches.event(reply('mary.smith@valleyhospice.com', 'No thanks.'), headers)).toEqual({ accepted: 1, recorded: 'opted_out' });
    expect(store.forbidden.has('mary.smith@valleyhospice.com')).toBe(true);
    // A Pennsylvania campaign built by hand: the address still goes on the list.
    expect(await launches.event(JSON.stringify({ event_type: 'lead_unsubscribed', lead_email: 'someone@pa-agency.org', campaign_id: 'f00275f1-631f-4b7f-94e2-c121f78014a8' }), headers))
      .toEqual({ accepted: 1, recorded: 'opted_out' });
    expect(store.forbidden.has('someone@pa-agency.org')).toBe(true);
    expect(await launches.event(JSON.stringify({ event_type: 'email_opened', lead_email: 'x@y.org' }), headers)).toEqual({ accepted: 0 });
  });

  it('tells the owner about every other reply, once each, without quoting it', async () => {
    const { launches, notifier } = await built();
    await launches.event(reply('lee.vance@arcadiacare.com', 'What does it cost for 25 buildings?'), headers);
    expect(notifier.sent.at(-1)).toMatchObject({ subject: 'Reply from Lee Vance (Edith Lane Of Cincinnati, Hamilton County)', attention: 'now' });
    // An alert never quotes what someone wrote to us (agents/notify.mjs): the words stay in Instantly.
    expect(notifier.sent.at(-1).body).not.toContain('25 buildings');
    expect(notifier.sent.at(-1).body).toContain("Instantly's Unibox");
    // The same delivery twice is one alert; a second question in the same thread is a new one.
    const first = notifier.sent.at(-1).dedupeKey;
    await launches.event(reply('lee.vance@arcadiacare.com', 'What does it cost for 25 buildings?'), headers);
    expect(notifier.sent.at(-1).dedupeKey).toBe(first);
    await launches.event(reply('lee.vance@arcadiacare.com', 'And is there a contract?'), headers);
    expect(notifier.sent.at(-1).dedupeKey).not.toBe(first);
    const before = notifier.sent.length;
    expect(await launches.event(reply('mary.smith@valleyhospice.com', 'I am out of the office until Monday.'), headers)).toEqual({ accepted: 1, recorded: 'auto_reply' });
    expect(await launches.event(JSON.stringify({ event_type: 'lead_interested', lead_email: 'lee.vance@arcadiacare.com', campaign_id: campaignIds[0] }), headers))
      .toEqual({ accepted: 1, recorded: 'interested' });
    expect(notifier.sent.length).toBe(before);
  });

  it('hands every reply to the Sales Executive while the AI team answers them, a yes included, and tells the owner nothing itself', async () => {
    const store = memoryStore();
    store.replyContext = async () => null;
    store.enqueueReply = vi.fn(async () => 'task');
    const calls = [];
    const launches = stateLaunches({ store, feed, instantly: instantlyFake(), features: new Set([stateLaunchesFeature, repliesFeature]), signingKey,
      publicOrigin: 'https://hub.example.com', fetchImpl: fetchFor(calls) });
    const notifier = notifierFake();
    launches.useNotifier(notifier);
    const id = '0193aaaa-0000-7000-8000-00000000000a';
    expect(await launches.event(JSON.stringify({ event_type: 'reply_received', lead_email: 'owner@pa-agency.org', campaign_id: 'f00275f1-631f-4b7f-94e2-c121f78014a8',
      reply_text: 'Yes please', email_id: id }), headers)).toEqual({ accepted: 1, recorded: 'answering' });
    expect(store.enqueueReply).toHaveBeenCalledWith(`outreach:reply:${id}`, expect.objectContaining({ lead: 'owner@pa-agency.org', emailId: id }));
    expect(await launches.event(JSON.stringify({ event_type: 'lead_interested', lead_email: 'owner@pa-agency.org', campaign_id: 'f00275f1-631f-4b7f-94e2-c121f78014a8' }), headers))
      .toEqual({ accepted: 1, recorded: 'interested' });
    // Opt-outs still go straight on the list.
    expect(await launches.event(reply('mary.smith@valleyhospice.com', 'No thanks.'), headers)).toEqual({ accepted: 1, recorded: 'opted_out' });
    expect(calls.filter(([url]) => url.includes('county-report'))).toHaveLength(0);
    expect(notifier.sent).toHaveLength(0);
    expect(store.enqueueReply).toHaveBeenCalledTimes(1);
  });

  it('tells the owner about a reply to a campaign built by hand, as Pennsylvania\'s were', async () => {
    const { launches, notifier, calls } = await built();
    const pa = (email, text, extra = {}) => JSON.stringify({ event_type: 'reply_received', lead_email: email, campaign_id: 'f00275f1-631f-4b7f-94e2-c121f78014a8',
      campaign_name: 'PA home health & hospice – owners, wave 1 (draft)', reply_text: text, timestamp: '2026-12-01T15:04:00.000Z', ...extra });
    expect(await launches.event(pa('owner@pa-agency.org', 'Tell me more', { unibox_url: 'https://app.instantly.ai/app/unibox?thread=abc' }), headers))
      .toEqual({ accepted: 1, recorded: 'reply' });
    expect(notifier.sent.at(-1)).toMatchObject({ subject: 'Reply from owner@pa-agency.org', attention: 'now' });
    expect(notifier.sent.at(-1).body).toContain('https://app.instantly.ai/app/unibox?thread=abc');
    expect(notifier.sent.at(-1).body).not.toContain('Tell me more');
    // A "yes": that campaign's own Instantly workflow sends the report; the Hub only tells the owner, and sends nothing itself.
    expect(await launches.event(pa('owner2@pa-agency.org', 'Yes please'), headers)).toEqual({ accepted: 1, recorded: 'reply_yes' });
    expect(notifier.sent.at(-1)).toMatchObject({ subject: 'owner2@pa-agency.org replied yes to the county report', attention: 'update' });
    expect(calls.filter(([url]) => url.includes('county-report'))).toHaveLength(0);
    // A link that is not Instantly's own is never put in the owner's email.
    await launches.event(pa('owner3@pa-agency.org', 'Who are you?', { unibox_url: 'https://evil.example.com/app.instantly.ai/' }), headers);
    expect(notifier.sent.at(-1).body).not.toContain('evil.example.com');
  });
});

describe('replies waiting for the owner in Instantly', () => {
  const hour = 3_600_000;
  const start = Date.parse('2026-12-02T15:00:00.000Z');
  const email = (id, fields) => ({ id, thread_id: `th-${id}`, campaign_id: 'f00275f1-631f-4b7f-94e2-c121f78014a8', ue_type: 2, is_auto_reply: 0, ...fields });
  function unibox(inbox, threads = {}) {
    const asked = [];
    return { asked, async unibox(query) { asked.push(query);
      if (query.email_type === 'received') return { items: inbox, next: null };
      return { items: threads[String(query.search ?? '').replace('thread:', '')] ?? [], next: null }; } };
  }
  function watcher(instantly, clock) {
    const notifier = notifierFake();
    const launches = stateLaunches({ store: memoryStore(), instantly: { ...instantlyFake(), ...instantly }, features: new Set([stateLaunchesFeature]), senders: ['kevin@getcaremetricintel.com'],
      signingKey, publicOrigin: 'https://hub.example.com', fetchImpl: fetchFor(), sleep: async () => {}, paceMs: 0, now: () => clock.now });
    const handlers = launchHandlers({ launches, notifier });
    return { notifier, run: () => handlers['outreach.launch']({ agentKey: 'marketing_manager', id: 'task-1', agent: { autonomy: 'act' } }) };
  }

  it('reminds the owner of every reply with no answer after four hours, and of nothing else', async () => {
    const at = offset => new Date(start - offset).toISOString();
    const inbox = [
      email('q1', { lead: 'jane@valley.org', timestamp_email: at(6 * hour), body: { text: 'What does it cost?' } }),
      email('q2', { lead: 'lee@arcadia.com', timestamp_email: at(5 * hour), body: { text: 'Can you send pricing for 3 buildings?' } }),
      email('q3', { lead: 'ann@maple.org', timestamp_email: at(1 * hour), body: { text: 'Who are you?' } }),
      email('no', { lead: 'bob@river.org', timestamp_email: at(9 * hour), body: { text: 'No thanks' } }),
      email('yes', { lead: 'sue@lake.org', timestamp_email: at(9 * hour), body: { text: 'Yes please' } }),
      email('ooo', { lead: 'tim@hill.org', timestamp_email: at(9 * hour), is_auto_reply: 1, body: { text: 'Back Monday' } }),
      email('warm', { lead: null, campaign_id: null, timestamp_email: at(9 * hour), body: { text: 'A warm-up note' } }),
    ];
    // Lee's question was answered from the Unibox an hour later.
    const threads = { 'th-q2': [{ ue_type: 3, timestamp_email: at(4 * hour) }, inbox[1]] };
    const clock = { now: start };
    const { notifier, run } = watcher(unibox(inbox, threads), clock);
    const { result } = await run();
    expect(result.replies).toEqual({ checked: 3, waiting: 2, reminded: true });
    const reminder = notifier.sent.at(-1);
    expect(reminder).toMatchObject({ subject: 'A reply in Instantly is waiting for your answer', attention: 'now', severity: 'warning' });
    expect(reminder.body).toContain('jane@valley.org');
    for (const left of ['lee@arcadia.com', 'ann@maple.org', 'bob@river.org', 'sue@lake.org', 'tim@hill.org', 'What does it cost']) expect(reminder.body).not.toContain(left);
    // The next run inside the half hour reads nothing; the next one after it sends nothing new for the same list today.
    const sent = notifier.sent.length;
    expect((await run()).result.replies).toBeUndefined();
    clock.now += 31 * 60_000;
    await run();
    expect(notifier.sent.at(-1).dedupeKey).toBe(reminder.dedupeKey);
    expect(notifier.sent.length).toBe(sent + 1);
  });

  it('takes a question that an automatic reply came after, and a "no thanks" that came after a question', async () => {
    const at = offset => new Date(start - offset).toISOString();
    const thread = (id, lead, mails) => mails.map((m, i) => email(`${id}${i}`, { thread_id: `th-${id}`, lead, ...m }));
    const inbox = [
      ...thread('a', 'jane@valley.org', [{ timestamp_email: at(8 * hour), body: { text: 'Is it HIPAA compliant?' } }, { timestamp_email: at(7 * hour), is_auto_reply: 1, body: { text: 'Out of office' } }]),
      ...thread('b', 'lee@arcadia.com', [{ timestamp_email: at(8 * hour), body: { text: 'What is this?' } }, { timestamp_email: at(7 * hour), body: { text: 'Never mind, not interested' } }]),
    ];
    const clock = { now: start };
    const { notifier, run } = watcher(unibox(inbox), clock);
    expect((await run()).result.replies).toMatchObject({ waiting: 1 });
    expect(notifier.sent.at(-1).body).toContain('jane@valley.org');
    expect(notifier.sent.at(-1).body).not.toContain('lee@arcadia.com');
  });

  // December 7 to 10, 2026: a polite no the Hub's words missed ("at this time, we are no interested"), which the Sales Executive had
  // already read and opted out, and a retirement notice were listed twice a day as waiting for the owner's answer.
  it('leaves out a reply Instantly reads as not interested and a notice that the person has gone, but not a later question', async () => {
    const at = offset => new Date(start - offset).toISOString();
    const inbox = [
      email('polite', { lead: 'pat@cove.org', timestamp_email: at(30 * hour), ai_interest_value: -1, i_status: -1,
        body: { text: 'It is great to see your accomplishments. I appreciate you reaching out but at this time, we are no interested.' } }),
      email('gone', { lead: 'cathy@palms.org', timestamp_email: at(20 * hour), ai_interest_value: -2, i_status: -2,
        body: { text: 'As of March 2025 Cathy retired from Park of the Palms. Please visit our website to update your contact appropriately.' } }),
      // A lead marked not interested who then asks something: the email's own reading comes first.
      email('later', { lead: 'lee@arcadia.com', timestamp_email: at(6 * hour), ai_interest_value: 1, i_status: -1, body: { text: 'Actually, what does it cost?' } }),
    ];
    const clock = { now: start };
    const { notifier, run } = watcher(unibox(inbox), clock);
    expect((await run()).result.replies).toMatchObject({ waiting: 1 });
    const reminder = notifier.sent.at(-1);
    expect(reminder.body).toContain('lee@arcadia.com');
    for (const left of ['pat@cove.org', 'cathy@palms.org']) expect(reminder.body).not.toContain(left);
  });

  it('carries on with the launch when the Unibox cannot be read, and reads it again on the next run', async () => {
    const clock = { now: start };
    let reads = 0;
    const { run } = watcher({ async unibox() { reads++; throw Object.assign(new Error('Instantly answered 429'), { code: 'instantly_limited' }); } }, clock);
    expect((await run()).result).toEqual({ idle: true, replies: { error: 'instantly_limited' } });
    // Phase 1 review, November 28, 2026: a failed read waited half an hour.
    clock.now += 60_000;
    await run();
    expect(reads).toBe(2);
  });

  // Phase 1 review, November 28, 2026: once the ten oldest were answered, newer replies were never read.
  it('does not read a reply it found answered again, so newer ones are read', async () => {
    const at = offset => new Date(start - offset).toISOString();
    const inbox = Array.from({ length: 12 }, (_, i) => email(`r${i}`, { lead: `p${i}@agency${i}.org`, timestamp_email: at((20 - i) * hour), body: { text: 'What does it cost?' } }));
    const threads = Object.fromEntries(inbox.slice(0, 10).map(reply => [`th-${reply.id}`, [{ ue_type: 3, timestamp_email: at(1 * hour) }, reply]]));
    const clock = { now: start };
    const box = unibox(inbox, threads);
    const { run } = watcher(box, clock);
    expect((await run()).result.replies).toMatchObject({ checked: 10, waiting: 0 });
    clock.now += 31 * 60_000;
    expect((await run()).result.replies).toMatchObject({ checked: 2, waiting: 2 });
  });

  // Phase 1 review, batch 3, November 29, 2026: ten replies left unanswered stayed the oldest, so a newer question was never read.
  it('reads the threads read longest ago, so ten replies left unanswered do not hide a newer one, and keeps listing them', async () => {
    const at = offset => new Date(start - offset).toISOString();
    const inbox = Array.from({ length: 12 }, (_, i) => email(`w${i}`, { lead: `p${i}@agency${i}.org`, timestamp_email: at((20 - i) * hour), body: { text: 'What does it cost?' } }));
    const clock = { now: start };
    const box = unibox(inbox);
    const { notifier, run } = watcher(box, clock);
    expect((await run()).result.replies).toMatchObject({ checked: 10, waiting: 10 });
    clock.now += 31 * 60_000;
    // The two never read come first; the ten already found waiting stay on the list without being read again this run.
    const second = (await run()).result.replies;
    expect(second).toMatchObject({ checked: 10, waiting: 12 });
    const read = box.asked.filter(query => query.search).map(query => query.search);
    expect(read.slice(10, 12)).toEqual(['thread:th-w10', 'thread:th-w11']);
    expect(notifier.sent.at(-1).body).toContain('p11@agency11.org');
  });

  it('tells the owner once when Instantly\'s events could not be subscribed three times in a row', async () => {
    const clock = { now: start };
    const failing = { async unibox() { return { items: [], next: null }; }, async webhooks() { throw Object.assign(new Error('down'), { code: 'instantly_unavailable' }); } };
    const { notifier, run } = watcher(failing, clock);
    for (let i = 0; i < 4; i++) { const { result } = await run(); expect(result.subscribeError).toBe('instantly_unavailable'); }
    const told = notifier.sent.filter(message => message.subject === 'Instantly is not sending the Hub its replies');
    expect(told).toHaveLength(1);
    expect(told[0].body).toMatch(/three times in a row \(instantly_unavailable\)/);
  });
});

describe('the reminder itself', () => {
  it('waits for the day, and lists only what has waited four hours', async () => {
    const { waitingReminder } = await import('./unanswered.mjs');
    const waiting = [{ id: 'a', email: 'jane@valley.org', at: '2026-12-02T12:00:00.000Z' }, { id: 'b', email: 'lee@arcadia.com', at: '2026-12-02T21:00:00.000Z' }];
    // 18:00 Eastern: Jane has waited eleven hours, Lee two.
    const evening = waitingReminder(waiting, { now: Date.parse('2026-12-02T23:00:00.000Z') });
    expect(evening.body).toContain('jane@valley.org');
    expect(evening.body).not.toContain('lee@arcadia.com');
    expect(evening.dedupeKey).toBe('instantly-waiting:2026-12-02:a');
    // 23:30 Eastern: nothing until the morning.
    expect(waitingReminder(waiting, { now: Date.parse('2026-12-03T04:30:00.000Z') })).toBeNull();
    const morning = waitingReminder(waiting, { now: Date.parse('2026-12-03T12:05:00.000Z') });
    expect(morning.subject).toBe('2 replies in Instantly are waiting for your answer');
    expect(morning.dedupeKey).toBe('instantly-waiting:2026-12-03:b');
    expect(waitingReminder([], { now: Date.parse('2026-12-03T12:05:00.000Z') })).toBeNull();
  });
});

describe('State launches: the board and the campaign controls', () => {
  const live = { status: 1, leads: 272, contacted: 40, sent: 40, replies: 2, autoReplies: 1, bounced: 0, unsubscribed: 0, completed: 0 };
  function boardSetup({ controls = true, optOuts = null, intel = async () => ({ checkedAt: '2026-11-28T18:00:00Z', verified: 1, total: 1, unreadable: false, states: { OH: { status: 'verified', gaps: [] } } }) } = {}) {
    const store = memoryStore();
    const launch = { id: '00000000-0000-4000-8000-000000000009', state: 'OH', status: 'launched', stage: 'done', progress: {}, summary: { leads: 3 },
      campaigns: { agency: { id: campaignIds[0], name: 'Ohio – Home health & hospice owners', leads: 3, started: true } }, createdAt: '2026-11-28T06:00:00Z' };
    store.list = async token => { if (token !== 'owner') throw new Error('not the owner'); return { enabled: true, launches: [launch] }; };
    store.campaign = vi.fn(async (token, id, campaign, action) => ({ id, state: 'OH', campaign, action }));
    const instantly = { ...instantlyFake(), paused: [], analytics: vi.fn(async () => ({ [campaignIds[0]]: live })),
      mailboxes: vi.fn(async emails => emails.map(email => ({ email, found: true, status: 1, warmup: true, warmupStartedAt: '2026-11-01T00:00:00Z', dailyLimit: 30, health: 99 }))),
      async pause(id) { this.paused.push(id); return {}; } };
    const launches = stateLaunches({ store, feed: { ...feed, stateReadiness: vi.fn(intel) }, hunter: hunter(), instantly, features: new Set([stateLaunchesFeature, ...(controls ? [stateLaunchControlsFeature] : [])]),
      senders: ['kevin@getcaremetricintel.com'], signingKey, publicOrigin: 'https://hub.example.com', fetchImpl: fetchFor(), sleep: async () => {}, paceMs: 0,
      now: () => Date.parse('2026-11-28T18:00:00Z'), intelWaitMs: 20, optOuts });
    return { store, instantly, launches, launch };
  }

  it('puts Instantly\'s figures on each campaign, the mailboxes\' warm-up and every state\'s next step', async () => {
    const { launches, instantly } = boardSetup();
    const answer = await launches.list('owner');
    expect(answer.launches[0].campaigns.agency.live).toEqual({ ...live, words: 'Sending' });
    expect(answer.mailboxes).toMatchObject({ ready: true, mailboxes: [{ email: 'kevin@getcaremetricintel.com', ready: true, days: 27 }] });
    expect(answer.board.find(row => row.code === 'OH')).toMatchObject({ release: 'released', intel: { status: 'verified' } });
    expect(answer.board.find(row => row.code === 'TX')).toMatchObject({ release: 'not_ready', intel: { status: 'not_listed' } });
    expect(answer.reads).toMatchObject({ instantly: 'ok', mailboxes: 'ok', intel: 'ok', intelCheckedAt: '2026-11-28T18:00:00Z' });
    expect(answer.services).toMatchObject({ controls: true, warmupDays: 14 });
    // Read at most once a minute, whoever opens the page.
    await launches.list('owner');
    expect(instantly.analytics).toHaveBeenCalledTimes(1);
  });

  it('answers at once while Intel is still checking, and says so', async () => {
    const { launches } = boardSetup({ intel: () => new Promise(() => {}) });
    const answer = await launches.list('owner');
    expect(answer.reads.intel).toBe('checking');
    expect(answer.board.find(row => row.code === 'TX')).toMatchObject({ release: 'can_build', next: { warnings: ['intel_unchecked'] } });
  });

  it('pauses and resumes a launched state\'s campaign after the database checks the owner', async () => {
    const { launches, store, instantly, launch } = boardSetup();
    expect(await launches.campaign('owner', launch.id, campaignIds[0], 'pause')).toMatchObject({ action: 'pause' });
    expect(store.campaign).toHaveBeenCalledWith('owner', launch.id, campaignIds[0], 'pause');
    expect(instantly.paused).toEqual([campaignIds[0]]);
    await launches.campaign('owner', launch.id, campaignIds[0], 'resume');
    expect(instantly.activated).toEqual([campaignIds[0]]);
    // The database refuses first (not the owner, not launched, not its campaign): Instantly is never asked.
    store.campaign.mockRejectedValueOnce(Object.assign(new Error('That campaign is not one of this launch\'s'), { code: '22023' }));
    await expect(launches.campaign('owner', launch.id, campaignIds[1], 'pause')).rejects.toMatchObject({ code: '22023' });
    expect(instantly.paused).toHaveLength(1);
  });

  it('says how many opt-outs Instantly has, and leaves the line out when it cannot be read', async () => {
    const counts = { on: true, blocked: 6, waiting: 0, failing: 0 };
    expect((await boardSetup({ optOuts: { summary: async () => counts } }).launches.list('owner')).services.optOuts).toEqual(counts);
    expect((await boardSetup({ optOuts: { summary: async () => { throw new Error('down'); } } }).launches.list('owner')).services.optOuts).toBeNull();
    expect((await boardSetup().launches.list('owner')).services.optOuts).toBeNull();
  });

  it('offers no controls until the database declares them', async () => {
    const { launches } = boardSetup({ controls: false });
    expect(launches.controls()).toBe(false);
    await expect(launches.campaign('owner', 'x', campaignIds[0], 'pause')).rejects.toMatchObject({ code: 'not_declared' });
    expect((await launches.list('owner')).services.controls).toBe(false);
  });
});

// Review of November 29, 2026 (AI team runtime 1): an answer approved automatically is sent only while the Sales Executive still has
// replies handed over, read just before it goes.
describe('an automatically approved answer to an Instantly reply', () => {
  const launchesWith = replyExecutor => ({ declared: () => true, replies: { declared: () => true, replyExecutor } });
  const answer = { id: 'a7', kind: 'outreach.reply', autoApproved: true, execution: 2, input: {} };
  it('waits for the owner once replies are no longer handed over, and goes while they are', async () => {
    const replyExecutor = vi.fn(async () => ({ sent: true }));
    const held = launchExecutors({ launches: launchesWith(replyExecutor), store: { actionTrusted: vi.fn(async () => false) } });
    await expect(held['outreach.reply'](answer)).rejects.toMatchObject({ code: 'approval_required' });
    await expect(launchExecutors({ launches: launchesWith(replyExecutor) })['outreach.reply'](answer)).rejects.toMatchObject({ code: 'approval_required' });
    expect(replyExecutor).not.toHaveBeenCalled();
    const store = { actionTrusted: vi.fn(async () => true) };
    expect(await launchExecutors({ launches: launchesWith(replyExecutor), store })['outreach.reply'](answer)).toEqual({ sent: true });
    expect(store.actionTrusted).toHaveBeenCalledWith('a7', 2);
    // The owner's own approval needs no check.
    expect(await launchExecutors({ launches: launchesWith(replyExecutor) })['outreach.reply']({ ...answer, autoApproved: false })).toEqual({ sent: true });
  });
});

// Owner, 2026-12-08: "is there a way to find more email addresses? 10-20% is way too small of a sample", then "Ok" to Instantly's people
// search with a monthly limit.
describe('Instantly\'s people search for the facilities Hunter could not place', () => {
  // Hunter knows Arcadia Care and Valley Hospice, not Maple Grove.
  const hunterWithout = () => ({ configured: true, person: vi.fn(async () => ({ result: 'not_found', charged: 0 })),
    company: vi.fn(async ({ name }) => (name === 'Maple Grove Nursing' ? { result: 'not_found', charged: 0 } : directory[name] ?? { result: 'not_found', charged: 0 })) });
  const ann = { status: 'found', domain: 'maplegrovesenior.org', email: 'ann.lee@maplegrovesenior.org', personName: 'Ann Lee', firstName: 'Ann', lastName: 'Lee',
    title: 'Administrator', source: 'instantly_search', lookups: 1 };
  function build({ lookups = 300, used = 0, declared = true, find } = {}) {
    const store = memoryStore();
    store.used = used;
    const instantly = instantlyFake();
    const hunterFake = hunterWithout();
    const peopleSearch = { configured: true, find: vi.fn(find ?? (async target => (target.ccn === '365002' ? ann : { status: 'not_found', note: 'instantly_none', lookups: 0 }))) };
    const features = new Set([stateLaunchesFeature, ...(declared ? [stateLaunchInstantlyFeature] : [])]);
    const launches = stateLaunches({ store, feed, hunter: hunterFake, instantly, peopleSearch, instantlyLookups: lookups, features, senders: ['kevin@getcaremetricintel.com'],
      signingKey, publicOrigin: 'https://hub.example.com', fetchImpl: fetchFor(), sleep: async () => {}, paceMs: 0 });
    const notifier = notifierFake();
    const handlers = launchHandlers({ launches, notifier });
    const run = () => handlers['outreach.launch']({ agentKey: 'marketing_manager', id: 'task-1', agent: { autonomy: 'act' } });
    return { store, instantly, hunter: hunterFake, peopleSearch, launches, notifier, run };
  }
  const maple = store => store.targets.find(t => t.ccn === '365002');

  it('asks Instantly about a facility Hunter missed during a build, and its person joins the campaigns', async () => {
    const { store, instantly, peopleSearch, launches, run } = build();
    const id = store.queue('OH');
    await run(); await run();
    expect(peopleSearch.find).toHaveBeenCalledTimes(1);
    expect(peopleSearch.find.mock.calls[0][0]).toMatchObject({ name: 'Maple Grove Nursing' });
    expect(maple(store)).toMatchObject({ status: 'found', email: 'ann.lee@maplegrovesenior.org', source: 'instantly_search' });
    expect(store.launches.get(id).progress).toMatchObject({ found: 3, notFound: 0, instantlyLookups: 1, instantlyFound: 1 });
    await run();
    expect(instantly.leads.flatMap(batch => batch.leads.map(lead => lead.email))).toContain('ann.lee@maplegrovesenior.org');
    expect(launches.readiness().people).toBe(true);
  });

  it('asks Instantly nothing once the month\'s lookups are used, or before its migration', async () => {
    for (const options of [{ lookups: 5, used: 5 }, { declared: false }, { lookups: 0 }]) {
      const { store, peopleSearch, launches, run } = build(options);
      store.queue('OH');
      await run(); await run();
      expect(peopleSearch.find).not.toHaveBeenCalled();
      expect(maple(store)).toMatchObject({ status: 'not_found', note: 'no_domain' });
      expect(launches.readiness().people).toBe(options.lookups !== 0 && options.declared !== false);
    }
  });

  it('looks a launched state\'s Hunter misses up in Instantly without spending Hunter searches, and keeps it sending', async () => {
    const { store, instantly, hunter: hunterFake, peopleSearch, launches, notifier, run } = build({ used: 300 });
    const id = store.queue('OH');
    await run(); await run(); await run();
    store.launches.get(id).status = 'launching';
    await run();
    expect(store.launches.get(id).status).toBe('launched');
    expect(maple(store)).toMatchObject({ status: 'not_found', note: 'no_domain' });
    // The nursing homes' campaign is already sending (made by hand here, as Pennsylvania's were).
    store.launches.get(id).campaigns.snf = { id: campaignIds[2], name: 'Ohio – Nursing homes', leads: 0, started: true };
    store.used = 0;
    const searched = hunterFake.company.mock.calls.length;
    expect(await launches.lookUp('owner-token', id)).toEqual({ id, status: 'building' });
    await run();
    expect(hunterFake.company.mock.calls.length).toBe(searched);
    expect(peopleSearch.find).toHaveBeenCalledTimes(1);
    expect(store.launches.get(id).progress).toMatchObject({ looked: 3, found: 3, notFound: 0, passInstantlyFound: 1 });
    expect((await run()).result).toMatchObject({ stage: 'campaigns', added: 1 });
    expect(instantly.created).toHaveLength(2);
    expect(instantly.leads.at(-1)).toMatchObject({ id: campaignIds[2] });
    expect(store.launches.get(id).status).toBe('launched');
    expect(notifier.sent.at(-1)).toMatchObject({ subject: 'Ohio: 1 more people from Instantly', attention: 'update' });
    expect(instantly.activated).toHaveLength(2);
  });

  it('leaves a new kind of campaign for the owner\'s Launch click', async () => {
    const { store, instantly, launches, run } = build({ used: 300 });
    const id = store.queue('OH');
    await run(); await run(); await run();
    store.launches.get(id).status = 'launching';
    await run();
    store.used = 0;
    await launches.lookUp('owner-token', id);
    await run(); await run();
    expect(instantly.created).toHaveLength(3);
    expect(instantly.leads.at(-1)).toMatchObject({ id: campaignIds[2] });
    expect(store.launches.get(id).status).toBe('ready');
    expect(instantly.activated).toHaveLength(2);
  });

  it('puts the facilities it could not ask about back as Hunter left them once the month\'s lookups run out', async () => {
    // Each answer here asked Instantly for an address.
    const { store, peopleSearch, launches, run } = build({ lookups: 1, used: 1, find: async () => ({ status: 'not_found', note: 'instantly_no_email', lookups: 1 }) });
    const id = store.queue('OH');
    await run(); await run(); await run();
    // Valley Hospice was missed too, in this telling.
    Object.assign(store.targets.find(t => t.ccn === '367001'), { status: 'not_found', note: 'no_person' });
    store.used = 0;
    await launches.lookUp('owner-token', id);
    await run();
    expect(peopleSearch.find).toHaveBeenCalledTimes(1);
    expect(store.launches.get(id)).toMatchObject({ stage: 'campaigns', progress: { stoppedAt: 'lookup_limit' } });
    const notes = store.targets.filter(t => t.status === 'not_found').map(t => t.note).sort();
    expect(notes).toHaveLength(2);
    expect(notes).toContain('instantly_no_email');
    expect(hunterMisses).toContain(notes.find(note => note !== 'instantly_no_email'));
  });

  it('waits when Instantly is slow, and tells the owner once when it is out of credits', async () => {
    const slow = build({ used: 300, find: async () => { throw Object.assign(new Error('slow'), { code: 'instantly_limited' }); } });
    const id = slow.store.queue('OH');
    await slow.run(); await slow.run(); await slow.run();
    slow.store.used = 0;
    await slow.launches.lookUp('owner-token', id);
    expect((await slow.run()).result).toMatchObject({ waiting: 'instantly_limited' });
    expect(maple(slow.store).status).toBe('pending');
    expect(slow.store.launches.get(id).status).toBe('building');

    const spent = build({ find: async () => { throw Object.assign(new Error('no credits'), { code: 'instantly_plan' }); } });
    spent.store.queue('OH');
    await spent.run(); await spent.run();
    expect(maple(spent.store)).toMatchObject({ status: 'not_found', note: 'no_domain' });
    expect(spent.notifier.sent.filter(m => m.subject === 'Instantly\'s people search stopped for Ohio')).toHaveLength(1);
  });

  it('looks up no second person at a business it already found someone at, in this run or a later one', async () => {
    // Instantly finds Maple Grove Senior Living's administrator for any home asked about, as it found Providence Place's for four homes.
    const find = async (target, { taken }) => (taken('Maple Grove  Senior Living') ? { status: 'not_found', note: 'instantly_same_business', lookups: 0 }
      : { ...ann, business: 'Maple Grove Senior Living' });
    const { store, peopleSearch, launches, run } = build({ used: 300, find });
    const id = store.queue('OH');
    await run(); await run(); await run();
    // Valley Hospice was missed too, in this telling.
    Object.assign(store.targets.find(t => t.ccn === '367001'), { status: 'not_found', note: 'no_person' });
    store.used = 0;
    await launches.lookUp('owner-token', id);
    await run();
    expect(peopleSearch.find).toHaveBeenCalledTimes(2);
    const both = store.targets.filter(t => t.ccn === '365002' || t.ccn === '367001');
    const first = both.find(t => t.status === 'found');
    const second = both.find(t => t !== first);
    expect(first).toMatchObject({ email: 'ann.lee@maplegrovesenior.org', source: 'instantly_search' });
    expect(first).not.toHaveProperty('business');
    expect(second).toMatchObject({ status: 'not_found', note: 'instantly_same_business' });
    expect(store.launches.get(id).progress).toMatchObject({ instantlyLookups: 1, instantlyFound: 1, instantlySameBusiness: 1,
      instantlyBusinesses: ['maple grove senior living'] });

    // A later pass remembers it.
    Object.assign(second, { status: 'not_found', note: 'no_person' });
    store.launches.get(id).status = 'ready';
    await launches.lookUp('owner-token', id);
    await run();
    expect(second).toMatchObject({ status: 'not_found', note: 'instantly_same_business' });
    expect(store.launches.get(id).progress).toMatchObject({ instantlyLookups: 1, instantlySameBusiness: 2 });
  });

  it('keeps Hunter\'s notes and tells the owner once when Instantly hides the state\'s people', async () => {
    const hidden = async () => { throw Object.assign(new Error('hidden'), { code: 'instantly_redacted' }); };
    const { store, peopleSearch, launches, notifier, run } = build({ used: 300, find: hidden });
    const id = store.queue('OH');
    await run(); await run(); await run();
    store.launches.get(id).status = 'launching';
    await run();
    Object.assign(store.targets.find(t => t.ccn === '367001'), { status: 'not_found', note: 'no_person' });
    store.used = 0;
    await launches.lookUp('owner-token', id);
    await run();
    expect(peopleSearch.find).toHaveBeenCalledTimes(1);
    expect(store.targets.filter(t => t.status === 'not_found').map(t => t.note).sort()).toEqual(['no_domain', 'no_person']);
    expect(store.launches.get(id)).toMatchObject({ stage: 'campaigns', progress: { stoppedAt: 'people_hidden' } });
    await run();
    expect(store.launches.get(id).status).toBe('launched');
    expect(notifier.sent.filter(m => m.subject === 'Instantly\'s people search stopped for Ohio')).toHaveLength(1);
    expect(notifier.sent.find(m => m.subject === 'Instantly\'s people search stopped for Ohio').body).toMatch(/hides them all/);
  });

  it('refuses "Find people with Instantly" while the people search is off', async () => {
    const { launches } = build({ declared: false });
    expect(() => launches.lookUp('owner-token', 'x')).toThrow(/people search is off/);
  });
});

// Owner, December 8, 2026: "There's something wrong with the tools or process. I could google it and get more than 50 contacts that I
// need". Hunter, asked by name, gave no website for any of North Carolina's 175 misses.
describe('the facility\'s website by a web search where Hunter gives none', () => {
  const site = { confirm: vi.fn(async () => 'confirmed'), identify: vi.fn(async () => 'confirmed') };
  const ann = person('ann.adams@maplegrove-akron.org', 'Administrator');
  const hunterByDomain = () => ({ configured: true, person: vi.fn(async () => ({ result: 'not_found', charged: 0 })),
    company: vi.fn(async ({ name }) => (name === 'Maple Grove Nursing' ? { result: 'not_found', charged: 0 } : directory[name] ?? { result: 'not_found', charged: 0 })),
    domain: vi.fn(async ({ domain }) => (domain === 'maplegrove-akron.org' ? { result: 'found', domain, emails: [ann], charged: 1 } : { result: 'found', domain, emails: [], charged: 0 })) });
  const research = rows => ({ configured: true, search: vi.fn(async () => rows) });
  const mapleSite = { domain: 'maplegrove-akron.org', url: 'https://maplegrove-akron.org/', name: 'Maple Grove Nursing | Akron', claim: 'Skilled nursing and rehab in Akron, Ohio.' };
  function build({ rows = [mapleSite] } = {}) {
    const store = memoryStore();
    const instantly = instantlyFake();
    const hunterFake = hunterByDomain();
    const search = research(rows);
    const peopleSearch = { configured: true, find: vi.fn(async () => ({ status: 'not_found', note: 'instantly_none', lookups: 1 })) };
    const launches = stateLaunches({ store, feed, hunter: hunterFake, site, research: search, instantly, peopleSearch, instantlyLookups: 300,
      features: new Set([stateLaunchesFeature, stateLaunchInstantlyFeature]), senders: ['kevin@getcaremetricintel.com'], signingKey,
      publicOrigin: 'https://hub.example.com', fetchImpl: fetchFor(), sleep: async () => {}, paceMs: 0 });
    const run = () => launchHandlers({ launches, notifier: notifierFake() })['outreach.launch']({ agentKey: 'marketing_manager', id: 'task-1', agent: { autonomy: 'act' } });
    return { store, instantly, hunter: hunterFake, search, peopleSearch, run };
  }
  const maple = store => store.targets.find(t => t.ccn === '365002');

  // Owner, December 10, 2026: "I added Brave credits." The search account had run out, every search was turned away, and each facility
  // was saved as having no website: New York's 620 lookups found no website through the search.
  it('waits when the web search is turned away, saves nothing for the facility, tells the owner once, and goes on when it answers', async () => {
    const store = memoryStore();
    const hunterFake = hunterByDomain();
    let down = true;
    const search = { configured: true, search: vi.fn(async () => {
      if (down) throw Object.assign(new Error('Research unavailable'), { code: 'research_unavailable', status: 402 });
      return [mapleSite];
    }) };
    const notifier = notifierFake();
    const launches = stateLaunches({ store, feed, hunter: hunterFake, site, research: search, instantly: instantlyFake(), features: new Set([stateLaunchesFeature]),
      senders: ['kevin@getcaremetricintel.com'], signingKey, publicOrigin: 'https://hub.example.com', fetchImpl: fetchFor(), sleep: async () => {}, paceMs: 0 });
    const run = () => launchHandlers({ launches, notifier })['outreach.launch']({ agentKey: 'marketing_manager', id: 'task-1', agent: { autonomy: 'act' } });
    const waiting = () => notifier.sent.filter(message => /waiting for the web search/.test(message.subject));
    const id = store.queue('OH');
    await run();
    await run();
    // The head office is asked by its company name first, so it is looked up. The facilities are not: the same one is asked again, then left.
    expect(store.launches.get(id)).toMatchObject({ status: 'building', stage: 'contacts', progress: { waiting: 'web_search', searchRefused: 1 } });
    expect(maple(store)).toMatchObject({ status: 'pending' });
    expect(store.targets.filter(t => t.status === 'not_found' && t.note === 'no_domain')).toEqual([]);
    expect(hunterFake.company).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'Maple Grove Nursing' }));
    expect(waiting()).toHaveLength(0);
    await run();
    expect(waiting()).toHaveLength(0);
    await run();
    expect(store.launches.get(id).progress).toMatchObject({ waiting: 'web_search', searchRefused: 3 });
    expect(waiting()).toHaveLength(1);
    expect(waiting()[0].body).toContain('none is marked as having no website');
    await run();
    expect(waiting()).toHaveLength(1);
    expect(maple(store)).toMatchObject({ status: 'pending' });
    down = false;
    await run();
    expect(maple(store)).toMatchObject({ status: 'found', domain: 'maplegrove-akron.org', email: 'ann.adams@maplegrove-akron.org' });
    expect(store.launches.get(id).progress).toMatchObject({ waiting: null, searchRefused: 0, webSites: 1, webFound: 1 });
  });

  it('finds the website, asks Hunter for its people, and the person joins the campaigns', async () => {
    const { store, instantly, hunter: hunterFake, search, peopleSearch, run } = build();
    const id = store.queue('OH');
    await run(); await run();
    expect(search.search).toHaveBeenCalledWith('caremetric-intel', expect.objectContaining({ query: 'maple grove nursing Akron OH' }));
    expect(hunterFake.domain).toHaveBeenCalledWith(expect.objectContaining({ domain: 'maplegrove-akron.org' }));
    expect(maple(store)).toMatchObject({ status: 'found', domain: 'maplegrove-akron.org', email: 'ann.adams@maplegrove-akron.org', source: 'hunter_domain' });
    expect(maple(store)).not.toHaveProperty('web');
    expect(peopleSearch.find).not.toHaveBeenCalled();
    expect(store.launches.get(id).progress).toMatchObject({ found: 3, notFound: 0, webSites: 1, webFound: 1 });
    await run();
    expect(instantly.leads.flatMap(batch => batch.leads.map(lead => lead.email))).toContain('ann.adams@maplegrove-akron.org');
  });

  it('looks a facility Instantly already answered for up again on the web, and does not ask Instantly again', async () => {
    const { store, peopleSearch, run } = build({ rows: [] });
    const id = store.queue('OH');
    await run(); await run();
    expect(maple(store)).toMatchObject({ status: 'not_found', note: 'instantly_none' });
    expect(peopleSearch.find).toHaveBeenCalledTimes(1);
    // Put back to be looked up with the web search: still no website, so Instantly's answer stays and Instantly is not asked again.
    Object.assign(maple(store), { status: 'pending' });
    Object.assign(store.launches.get(id), { status: 'building', stage: 'contacts' });
    await run();
    expect(maple(store)).toMatchObject({ status: 'not_found', note: 'instantly_none' });
    expect(peopleSearch.find).toHaveBeenCalledTimes(1);
  });
});

// Owner, 2026-12-08: "yes chain and group", to emailing each chain or group building's administrator beside the head office.
describe('a chain\'s or group\'s buildings in the campaigns', () => {
  // "ann.one@…" is Ann One.
  const nameOf = email => {
    const [first, last] = email.split('@')[0].split('.').map(part => part[0].toUpperCase() + part.slice(1));
    return { personName: `${first} ${last}`, firstName: first, lastName: last };
  };

  it('keeps each building\'s administrator, on the chain\'s domain too, and one person per business elsewhere', async () => {
    const { store, instantly, run } = setup();
    const id = store.queue('OH');
    Object.assign(store.launches.get(id), { status: 'building', stage: 'campaigns' });
    const add = (ccn, email, extra = {}) => store.targets.push({ id: `t${store.targets.length + 1}`, launchId: id, ccn, setting: 'nursing_home', name: `Home ${ccn}`,
      city: 'Akron', county: 'Summit', countyFips: '39153', segment: 'snf', status: 'found', email, domain: email.split('@')[1],
      ...nameOf(email), title: 'Administrator', chainName: null, size: 100, ...extra });
    add('360010', 'lee.vance@arcadiacare.com', { segment: 'chain', chainName: 'Arcadia Care', title: 'VP of Business Development' });
    add('360011', 'ann.one@arcadiacare.com', { chainName: 'Arcadia Care' });
    add('360012', 'bo.two@arcadiacare.com', { chainName: 'Arcadia Care' });
    add('360013', 'lee.vance@arcadiacare.com', { chainName: 'Arcadia Care' });
    add('360014', 'cy.three@valleycare.org');
    add('360015', 'di.four@valleycare.org');
    await run();
    const added = instantly.leads.flatMap(batch => batch.leads.map(lead => lead.email));
    expect(added).toEqual(expect.arrayContaining(['lee.vance@arcadiacare.com', 'ann.one@arcadiacare.com', 'bo.two@arcadiacare.com', 'cy.three@valleycare.org']));
    expect(added.filter(email => email === 'lee.vance@arcadiacare.com')).toHaveLength(1);
    expect(added).not.toContain('di.four@valleycare.org');
    expect(store.targets.find(t => t.ccn === '360013')).toMatchObject({ status: 'skipped', note: 'same_person' });
    expect(store.targets.find(t => t.ccn === '360015')).toMatchObject({ status: 'skipped', note: 'same_business' });
  });

  it('writes to the same person at a chain\'s other buildings once, whatever the address, and tells two people of one name apart by chain', async () => {
    const { store, instantly, run } = setup();
    const id = store.queue('OH');
    Object.assign(store.launches.get(id), { status: 'building', stage: 'campaigns' });
    const add = (ccn, email, extra = {}) => store.targets.push({ id: `t${store.targets.length + 1}`, launchId: id, ccn, setting: 'nursing_home', name: `Home ${ccn}`,
      city: 'Akron', county: 'Summit', countyFips: '39153', segment: 'snf', status: 'found', email, domain: email.split('@')[1], personName: 'Craig Neis',
      firstName: 'Craig', lastName: 'Neis', title: 'Authorized Agent', chainName: 'Lifeworks Rehab', size: 100, ...extra });
    add('360020', 'cneis@kinghealth.com');
    add('360021', 'craig@lenoirhealth.com');
    add('360022', 'craig@perrycreekhealth.com', { personName: 'Craig Neis, MHA', firstName: null, lastName: null });
    add('360023', 'craig.neis@othercare.com', { chainName: 'Other Care' });
    await run();
    const added = instantly.leads.flatMap(batch => batch.leads.map(lead => lead.email));
    expect(added).toEqual(expect.arrayContaining(['cneis@kinghealth.com', 'craig.neis@othercare.com']));
    expect(added).not.toEqual(expect.arrayContaining(['craig@lenoirhealth.com']));
    expect(added).not.toContain('craig@perrycreekhealth.com');
    for (const ccn of ['360021', '360022']) expect(store.targets.find(t => t.ccn === ccn)).toMatchObject({ status: 'skipped', note: 'same_person' });
  });

  it('reads a chain\'s person by first and last name, letters only', () => {
    expect(chainPerson({ chainName: 'Lifeworks Rehab', firstName: 'Craig', lastName: 'Neis' })).toBe('lifeworks rehab|craig neis');
    expect(chainPerson({ chainName: 'Liberty Senior Living', personName: 'Sarah Dison, MHA' })).toBe('liberty senior living|sarah dison');
    expect(chainPerson({ chainName: null, personName: 'Ann Bee' })).toBeNull();
    expect(chainPerson({ chainName: 'Arcadia Care', personName: 'Cher' })).toBeNull();
  });
});

// Every email names the reader's county: nine leads of Florida's, Texas's and New York's launches had none on December 12, 2026, and their
// first email would have read "referral sources in  County".
describe('a person whose facility has no county', () => {
  it('is left out of the campaigns, and the notice says how many and why', async () => {
    const { store, instantly, notifier, run } = setup();
    const id = store.queue('OH');
    Object.assign(store.launches.get(id), { status: 'building', stage: 'campaigns' });
    const add = (ccn, email, extra = {}) => store.targets.push({ id: `t${store.targets.length + 1}`, launchId: id, ccn, setting: 'home_health', name: `Agency ${ccn}`,
      city: 'Akron', county: 'Summit', countyFips: '39153', segment: 'agency', status: 'found', email, domain: email.split('@')[1],
      personName: 'Ann Bee', firstName: 'Ann', lastName: 'Bee', title: 'Administrator', chainName: null, size: 100, ...extra });
    add('367101', 'ann@summitcare.example');
    add('367102', 'bo@nocounty.example', { county: null, countyFips: null, city: null });
    add('367103', 'cy@blankcounty.example', { county: '  ', countyFips: null });
    await run();
    const added = instantly.leads.flatMap(batch => batch.leads.map(lead => lead.email));
    expect(added).toEqual(['ann@summitcare.example']);
    expect(instantly.leads.flatMap(batch => batch.leads).every(lead => lead.custom_variables.county === 'Summit')).toBe(true);
    for (const ccn of ['367102', '367103']) expect(store.targets.find(t => t.ccn === ccn)).toMatchObject({ status: 'skipped', note: 'no_county' });
    expect(store.launches.get(id).summary.skipped).toMatchObject({ no_county: 2 });
    expect(notifier.sent.at(-1).body).toContain('2 people were left out because the launch has no county for their facilities');
  });
});

// Until December 15, 2026 every email wrote "{{county}} County": a Louisiana parish read "Orleans County" and a Virginia city "Richmond city
// County". Each lead now carries its county named whole from Intel's Census names (`place`, places.mjs), beside its bare word.
describe('a county that is not called a county', () => {
  const launchIn = (state, targets) => {
    const ctx = setup();
    const id = ctx.store.queue(state);
    Object.assign(ctx.store.launches.get(id), { status: 'building', stage: 'campaigns' });
    for (const [ccn, email, county, countyFips] of targets) ctx.store.targets.push({ id: `t${ctx.store.targets.length + 1}`, launchId: id, ccn, setting: 'home_health',
      name: `Agency ${ccn}`, city: 'Town', county, countyFips, segment: 'agency', status: 'found', email, domain: email.split('@')[1], personName: 'Ann Bee',
      firstName: 'Ann', lastName: 'Bee', title: 'Administrator', chainName: null, size: 100 });
    return { ...ctx, id };
  };
  const variables = instantly => Object.fromEntries(instantly.leads.flatMap(batch => batch.leads).map(lead => [lead.email, lead.custom_variables]));

  it('names a parish and an independent city whole in the leads and the copy', async () => {
    feed.counties.mockImplementationOnce(async () => ({ counties: [{ county_fips: '22071', county_name: 'Orleans Parish', state: 'LA' },
      { county_fips: '22033', county_name: 'East Baton Rouge Parish', state: 'LA' }] }));
    const { instantly, run } = launchIn('LA', [['197101', 'ann@river.example', 'Orleans', '22071'], ['197102', 'bo@capital.example', 'East Baton Rouge', '22033']]);
    expect((await run()).result).toMatchObject({ stage: 'campaigns', ready: 2 });
    const byEmail = variables(instantly);
    expect(byEmail['ann@river.example']).toMatchObject({ county: 'Orleans', place: 'Orleans Parish' });
    expect(byEmail['ann@river.example'].report_lead).toMatch(/^Want a free Orleans Parish report\?/);
    expect(byEmail['ann@river.example'].county_fact).toBe('I looked at the Medicare data for Orleans Parish.');
    expect(byEmail['bo@capital.example'].place).toBe('East Baton Rouge Parish');
    const copy = JSON.stringify(instantly.created[0].sequences);
    expect(copy).toContain('referral sources in {{place}}');
    expect(copy).not.toContain('{{county}}');
  });

  it('names a Virginia city from its county code when Intel\'s names can\'t be read', async () => {
    feed.counties.mockImplementationOnce(async () => { throw Object.assign(new Error('down'), { code: 'intel_unavailable' }); });
    const { instantly, run } = launchIn('VA', [['497101', 'cy@james.example', 'Richmond city', '51760'], ['497102', 'di@county.example', 'Richmond', '51159']]);
    expect((await run()).result).toMatchObject({ stage: 'campaigns', ready: 2 });
    expect(variables(instantly)['cy@james.example'].place).toBe('Richmond City');
    expect(variables(instantly)['di@county.example'].place).toBe('Richmond County');
  });

  it('waits for Intel in Alaska, whose boroughs, census areas and cities only Intel\'s names tell apart', async () => {
    feed.counties.mockImplementationOnce(async () => { throw Object.assign(new Error('down'), { code: 'intel_unavailable' }); });
    const { store, instantly, run, id } = launchIn('AK', [['027101', 'ed@tundra.example', 'Bethel', '02050'], ['027102', 'fy@capital.example', 'Juneau', '02110']]);
    expect((await run()).result).toMatchObject({ state: 'AK', retry: 'intel_counties' });
    expect(instantly.created).toEqual([]);
    expect(instantly.leads).toEqual([]);
    expect(store.launches.get(id)).toMatchObject({ stage: 'campaigns', progress: { lastError: 'intel_counties' } });
    feed.counties.mockImplementationOnce(async () => ({ counties: [{ county_fips: '02050', county_name: 'Bethel Census Area', state: 'AK' },
      { county_fips: '02110', county_name: 'Juneau City and Borough', state: 'AK' }] }));
    expect((await run()).result).toMatchObject({ stage: 'campaigns', ready: 2 });
    expect(variables(instantly)['ed@tundra.example'].place).toBe('Bethel Census Area');
    expect(variables(instantly)['fy@capital.example'].place).toBe('Juneau');
  });

  it('names a county by its letters, and words the notice for one person or none', () => {
    expect(countyNamed({ county: 'St. Lucie' })).toBe(true);
    expect(countyNamed({ county: 'Doña Ana' })).toBe(true);
    for (const county of [null, undefined, '', '   ', '-']) expect(countyNamed({ county })).toBe(false);
    expect(noCountyWords(0)).toBe('');
    expect(noCountyWords(undefined)).toBe('');
    expect(noCountyWords(1)).toBe(' 1 person was left out because the launch has no county for that facility, and every email names the reader\'s county. State launches lists it as left out: No county on file.');
  });
});

// The website pass (owner, 2026-12-08): web search first, Hunter only on a confirmed domain, and a saved website waits once the cap is spent.
describe('the website pass over facilities already gathered', () => {
  it('does not ask Hunter by company name, and parks a saved website so the rest of the pass still reads pages', async () => {
    const store = memoryStore();
    const id = store.queue('NC');
    Object.assign(store.launches.get(id), { status: 'building', stage: 'contacts', progress: { websitePass: 'done', passSearches: 0 } });
    store.targets.push(
      { id: 't-saved', launchId: id, ccn: '450010', setting: 'assisted_living', name: 'Quiet Pines', city: 'Austin', zip: '78701', segment: 'residential', status: 'pending', note: 'site_found', domain: 'quietpines.example', size: 40 },
      { id: 't-web', launchId: id, ccn: '450011', setting: 'assisted_living', name: 'Brookstone Living Of Pembroke', city: 'Pembroke', zip: '28372', segment: 'residential', status: 'pending', note: 'website_pass', domain: null, size: 40 },
    );
    const hunterFake = { configured: true, company: vi.fn(), domain: vi.fn(), person: vi.fn() };
    const research = { configured: true, search: vi.fn(async () => [{ domain: 'brookstoneliving.com', url: 'https://brookstoneliving.com/', name: 'Brookstone Living of Pembroke | Assisted Living', claim: 'Assisted living in Pembroke, North Carolina.' }]) };
    const site = { confirm: vi.fn(async () => 'confirmed'), identify: vi.fn(async () => 'confirmed') };
    const launches = stateLaunches({ store, hunter: hunterFake, site, research, instantly: { configured: false }, features: new Set([stateLaunchesFeature]),
      hunterPerLaunch: 0, sleep: async () => {}, paceMs: 0 });
    await launchHandlers({ launches, notifier: notifierFake() })['outreach.launch']({ agentKey: 'marketing_manager', id: 'task-1', agent: { autonomy: 'act' } });
    expect(hunterFake.company).not.toHaveBeenCalled();
    expect(hunterFake.domain).not.toHaveBeenCalled();
    expect(store.targets.find(t => t.id === 't-saved')).toMatchObject({ status: 'not_found', note: 'site_found', domain: 'quietpines.example' });
    expect(store.targets.find(t => t.id === 't-web')).toMatchObject({ status: 'not_found', note: 'site_found', domain: 'brookstoneliving.com' });
    expect(research.search).toHaveBeenCalled();
  });
});

// Hunter's 429 is its usage limit, not a rate (owner, 2026-12-19: California's launch waited "for the rate" from December 14 with its searches
// used up, told no one, and its people found never reached a campaign).
describe('a launch whose Hunter searches run out', () => {
  it('says so once, goes on without Hunter, and moves on to the campaigns', async () => {
    const store = memoryStore();
    const id = store.queue('NC');
    Object.assign(store.launches.get(id), { status: 'building', stage: 'contacts', progress: { websitePass: 'done', passSearches: 0 } });
    const row = (n, name) => ({ id: `t-${n}`, launchId: id, ccn: `45001${n}`, setting: 'assisted_living', name, city: 'Pembroke', zip: '28372', segment: 'residential',
      status: 'pending', note: 'website_pass', domain: null, size: 40 });
    store.targets.push(row(1, 'Brookstone Living Of Pembroke'), row(2, 'Pembroke Gardens Assisted Living'));
    const hunterFake = { configured: true, company: vi.fn(), domain: vi.fn(async () => ({ result: 'exhausted', charged: 0 })), person: vi.fn(async () => ({ result: 'exhausted', charged: 0 })) };
    const research = { configured: true, search: vi.fn(async (source, { query } = {}) => (/gardens/i.test(String(query))
      ? [{ domain: 'pembrokegardens.com', url: 'https://pembrokegardens.com/', name: 'Pembroke Gardens Assisted Living', claim: 'Assisted living in Pembroke, North Carolina.' }]
      : [{ domain: 'brookstoneliving.com', url: 'https://brookstoneliving.com/', name: 'Brookstone Living of Pembroke | Assisted Living', claim: 'Assisted living in Pembroke, North Carolina.' }])) };
    // Pembroke Gardens publishes its administrator's address on its own site: found with no Hunter search.
    const site = { confirm: vi.fn(), identify: vi.fn(async () => 'confirmed'),
      team: vi.fn(async domain => (domain === 'pembrokegardens.com'
        ? { people: [{ name: 'Dana Reyes', title: 'Administrator' }], addresses: [{ email: 'dana.reyes@pembrokegardens.com' }] }
        : { people: [{ name: 'Sam Ortiz', title: 'Executive Director' }], addresses: [] })) };
    const notifier = notifierFake();
    const launches = stateLaunches({ store, hunter: hunterFake, site, research, instantly: { configured: false }, features: new Set([stateLaunchesFeature]),
      hunterPerLaunch: 400, sleep: async () => {}, paceMs: 0 });
    const result = (await launchHandlers({ launches, notifier })['outreach.launch']({ agentKey: 'marketing_manager', id: 'task-1', agent: { autonomy: 'act' } })).result;
    expect(result).not.toMatchObject({ waiting: 'hunter_rate' });
    // The first facility asked Hunter once, was told the searches are used up, and was looked up again without it; the second never asked.
    expect(hunterFake.person.mock.calls.length + hunterFake.domain.mock.calls.length).toBe(1);
    expect(store.targets.find(t => t.id === 't-1')).toMatchObject({ status: 'not_found', note: 'site_found', domain: 'brookstoneliving.com' });
    expect(store.targets.find(t => t.id === 't-2')).toMatchObject({ status: 'found', email: 'dana.reyes@pembrokegardens.com' });
    expect(store.launches.get(id)).toMatchObject({ stage: 'campaigns' });
    expect(notifier.sent.filter(message => message.subject === 'Hunter is out of searches')).toHaveLength(1);
  });
});

describe('open tracking on campaigns the Hub already built', () => {
  it('turns it on where it is off, leaves a campaign that already matches, and does not patch again until the setting changes', async () => {
    const off = '01a22025-ddd5-70e2-97ec-decc9bca9484';
    const on = '01a22041-dcaa-750b-a51e-3c80d6742fbf';
    const store = memoryStore();
    store.campaignIds = async () => [{ id: off, name: 'PA home health' }, { id: on, name: 'PA chains' }];
    const instantly = { configured: true,
      campaign: vi.fn(async id => ({ open_tracking: id === on })),
      setOpenTracking: vi.fn(async () => ({})),
      webhooks: async () => [], createWebhook: async () => {}, unibox: async () => ({ items: [] }) };
    const log = vi.fn();
    let track = true;
    const launches = stateLaunches({ store, instantly, features: new Set([stateLaunchesFeature]), openTracking: () => track, log, sleep: async () => {}, paceMs: 0 });
    const run = () => launchHandlers({ launches, notifier: notifierFake() })['outreach.launch']({ agentKey: 'marketing_manager', id: 'task-1', agent: { autonomy: 'act' } });
    expect((await run()).result.openTracking.updated).toEqual(['PA home health']);
    expect(instantly.setOpenTracking).toHaveBeenCalledTimes(1);
    expect(instantly.setOpenTracking).toHaveBeenCalledWith(off, true, expect.anything());
    expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({ event: 'instantly_open_tracking', campaign: off, name: 'PA home health', open_tracking: true });
    await run();
    expect(instantly.setOpenTracking).toHaveBeenCalledTimes(1);
    track = false;
    expect((await run()).result.openTracking.updated).toEqual(['PA chains']);
    expect(instantly.setOpenTracking).toHaveBeenLastCalledWith(on, false, expect.anything());
  });

  it('turns it off where it is on when the setting was never switched on', async () => {
    const tracked = '01a22041-dcaa-750b-a51e-3c80d6742fbf';
    const untracked = '01a22025-ddd5-70e2-97ec-decc9bca9484';
    const store = memoryStore();
    store.campaignIds = async () => [{ id: tracked, name: 'PA chains' }, { id: untracked, name: 'PA home health' }];
    const instantly = { configured: true,
      campaign: vi.fn(async id => ({ open_tracking: id === tracked })),
      setOpenTracking: vi.fn(async () => ({})),
      webhooks: async () => [], createWebhook: async () => {}, unibox: async () => ({ items: [] }) };
    const launches = stateLaunches({ store, instantly, features: new Set([stateLaunchesFeature]), log: vi.fn(), sleep: async () => {}, paceMs: 0 });
    const run = () => launchHandlers({ launches, notifier: notifierFake() })['outreach.launch']({ agentKey: 'marketing_manager', id: 'task-1', agent: { autonomy: 'act' } });
    expect((await run()).result.openTracking.updated).toEqual(['PA chains']);
    expect(instantly.setOpenTracking).toHaveBeenCalledTimes(1);
    expect(instantly.setOpenTracking).toHaveBeenCalledWith(tracked, false, expect.anything());
  });
});

// Owner, 2026-12-11: "yes" to taking the people on Microsoft out of every campaign (microsoft-hold.mjs, on its own timer in main.mjs).
describe('people on Microsoft held out of the campaigns', () => {
  it('has each campaign it adds people to looked at on the hold\'s next run', async () => {
    const microsoftHold = { touched: vi.fn(), run: vi.fn() };
    const { store, instantly, run } = setup({ microsoftHold });
    store.queue('OH');
    await run(); await run(); await run();
    expect(instantly.leads.length).toBeGreaterThan(0);
    expect(microsoftHold.touched.mock.calls.map(call => call[0])).toEqual(instantly.leads.map(batch => batch.id));
    // The hold runs on its own timer, whether or not the AI team runs: never from the launch task.
    expect(microsoftHold.run).not.toHaveBeenCalled();
  });
});

// Owner, 2026-12-09: "Auto for launched states". A later batch in a state he launched before starts after the Launch button's checks;
// a new state still waits for his click.
describe('later batches in a state the owner already launched', () => {
  function autoSetup({ declared = true, warm = true, intel = 'verified' } = {}) {
    const store = memoryStore({ blocked: new Set(['ann.adams@maplegrovenursing.org']) });
    // The database's rule (20261210110000_state_launch_auto_start.sql): the states with a launch the owner approved that reached launched.
    store.ownerLaunched = new Set();
    store.autoCandidate = vi.fn(async () => {
      const l = [...store.launches.values()].find(x => x.status === 'ready' && Object.keys(x.campaigns).length);
      if (!l || !store.ownerLaunched.has(l.state)) return null;
      const sending = [...store.launches.values()].filter(x => x.state === l.state).flatMap(x => Object.values(x.campaigns).filter(c => c.started === true).map(c => c.id));
      return { id: l.id, state: l.state, waiting: l.progress.autoWaiting ?? null, sending };
    });
    store.autoStart = vi.fn(async (id, waiting) => {
      const l = store.launches.get(id);
      if (l.status !== 'ready') return { id, started: false, reason: 'not_ready' };
      if (!store.ownerLaunched.has(l.state)) return { id, started: false, reason: 'new_state' };
      if (waiting) { l.progress = { ...l.progress, autoWaiting: waiting }; return { id, started: false, reason: waiting }; }
      const progress = { ...l.progress, autoStarted: true };
      delete progress.autoWaiting;
      Object.assign(l, { status: 'launching', progress });
      return { id, started: true, status: 'launching' };
    });
    const instantly = instantlyFake();
    instantly.createCampaign = async function (body) { const id = crypto.randomUUID(); this.created.push({ id, ...body }); return { id, name: body.name }; };
    instantly.analytics = vi.fn(async () => Object.fromEntries(instantly.created.map(c => [c.id, { status: instantly.statuses[c.id] ?? (instantly.activated.includes(c.id) ? 1 : 0), sent: 0 }])));
    instantly.mailboxes = vi.fn(async emails => emails.map(email => ({ email, found: true, status: 1, warmup: true,
      warmupStartedAt: warm ? '2026-11-01T00:00:00Z' : '2026-12-08T00:00:00Z', dailyLimit: 30, health: 99 })));
    let clock = Date.parse('2026-12-10T15:00:00Z');
    const stateReadiness = vi.fn(async () => ({ checkedAt: '2026-12-10T15:00:00Z', unreadable: false, states: { OH: { status: intel, gaps: [] } } }));
    const launches = stateLaunches({ store, feed: { ...feed, stateReadiness }, hunter: hunter(), instantly,
      features: new Set([stateLaunchesFeature, ...(declared ? [stateLaunchAutoStartFeature] : [])]), senders: ['kevin@getcaremetricintel.com'], signingKey,
      publicOrigin: 'https://hub.example.com', fetchImpl: fetchFor(), sleep: async () => {}, paceMs: 0, now: () => clock, intelWaitMs: 20 });
    const notifier = notifierFake();
    const handlers = launchHandlers({ launches, notifier });
    const run = () => handlers['outreach.launch']({ agentKey: 'marketing_manager', id: 'task-1', agent: { autonomy: 'act' } });
    // Ohio built, then launched by the owner's click.
    async function launched() {
      const id = store.queue('OH');
      await run(); await run(); await run();
      expect(store.launches.get(id).status).toBe('ready');
      expect(notifier.sent.at(-1)).toMatchObject({ subject: 'Ohio is ready to launch (2 people)', attention: 'decision' });
      store.launches.get(id).status = 'launching';
      await run();
      expect(store.launches.get(id).status).toBe('launched');
      store.ownerLaunched.add('OH');
      return id;
    }
    return { store, instantly, notifier, run, launched, tick: ms => { clock += ms; } };
  }

  it('starts the next batch after the Launch button\'s checks, and tells the owner once when it sends', async () => {
    const { store, instantly, notifier, run, launched } = autoSetup();
    await launched();
    const next = store.queue('OH');
    await run(); await run();
    expect((await run()).result).toMatchObject({ stage: 'campaigns', ready: 2, autoStarted: true });
    expect(store.launches.get(next)).toMatchObject({ status: 'launching', progress: { autoStarted: true } });
    expect(notifier.sent.filter(message => message.attention === 'decision')).toHaveLength(1);
    expect(store.autoStart).toHaveBeenCalledWith(next, null);

    expect((await run()).result).toMatchObject({ state: 'OH', stage: 'launch', launched: 2, autoStarted: true });
    expect(store.launches.get(next).status).toBe('launched');
    expect(store.launches.get(next).progress.autoStarted).toBeUndefined();
    expect(instantly.activated).toHaveLength(4);
    expect(notifier.sent.at(-1)).toMatchObject({ subject: 'Ohio: the next batch is sending', attention: 'update' });
    expect(notifier.sent.at(-1).body).toContain('You launched Ohio before');
  });

  it('waits while one of the state\'s campaigns is paused, says why once, and starts once it is resumed', async () => {
    const { store, instantly, notifier, run, launched, tick } = autoSetup();
    await launched();
    instantly.statuses[instantly.activated[0]] = 2;
    const next = store.queue('OH');
    await run(); await run();
    expect((await run()).result).toMatchObject({ stage: 'campaigns', waiting: 'paused' });
    expect(store.launches.get(next)).toMatchObject({ status: 'ready', progress: { autoWaiting: 'paused' } });
    expect(notifier.sent.at(-1)).toMatchObject({ subject: 'Ohio: 2 more people are ready', attention: 'decision' });
    expect(notifier.sent.at(-1).body).toContain('starts sending on its own once none of the state\'s campaigns is paused');
    const told = notifier.sent.length;

    // Still paused: it waits, and nothing more is said or written.
    tick(61_000);
    const writes = store.autoStart.mock.calls.length;
    expect((await run()).result).toMatchObject({ idle: true, autoWaiting: 'paused' });
    expect(store.autoStart.mock.calls.length).toBe(writes);
    expect(notifier.sent).toHaveLength(told);

    // Instantly's own stop counts as a pause too; resumed, it starts on the next run and sends on the one after.
    instantly.statuses[instantly.activated[0]] = -2;
    tick(61_000);
    expect((await run()).result).toMatchObject({ idle: true, autoWaiting: 'paused' });
    instantly.statuses[instantly.activated[0]] = 1;
    tick(61_000);
    expect((await run()).result).toMatchObject({ autoStarted: 'OH' });
    expect(store.launches.get(next)).toMatchObject({ status: 'launching' });
    expect(store.launches.get(next).progress.autoWaiting).toBeUndefined();
    expect((await run()).result).toMatchObject({ stage: 'launch', autoStarted: true });
    expect(store.launches.get(next).status).toBe('launched');
  });

  it('waits on the owner\'s pause before the warm-up, and does not ask him to resume a state he paused', async () => {
    // Review 2026-12-10: Pennsylvania's batch read "starts on its own once every sending mailbox has finished its warm-up" while the owner had
    // paused every Pennsylvania campaign, so it would not have started then either.
    const { store, instantly, notifier, run, launched, tick } = autoSetup({ warm: false });
    await launched();
    for (const id of instantly.activated) instantly.statuses[id] = 2;
    const next = store.queue('OH');
    await run(); await run();
    expect((await run()).result).toMatchObject({ stage: 'campaigns', waiting: 'paused' });
    expect(store.launches.get(next)).toMatchObject({ status: 'ready', progress: { autoWaiting: 'paused' } });
    expect(notifier.sent.at(-1)).toMatchObject({ subject: 'Ohio: 2 more people are ready', attention: 'update' });
    expect(notifier.sent.at(-1).body).toContain('every one of its campaigns is paused in Instantly, so this batch waits with them');
    expect(notifier.sent.at(-1).body).toContain('Nothing is needed from you.');
    expect(notifier.sent.at(-1).body).not.toContain('warm-up');

    // Resumed, the batch then waits for the warm-up, which clears on its own.
    for (const id of instantly.activated) instantly.statuses[id] = 1;
    tick(61_000);
    expect((await run()).result).toMatchObject({ idle: true, autoWaiting: 'mailboxes' });
    expect(store.launches.get(next)).toMatchObject({ status: 'ready', progress: { autoWaiting: 'mailboxes' } });
  });

  it('waits for the mailboxes\' warm-up and for Intel, as the Launch button warns', async () => {
    for (const [options, reason, words] of [[{ warm: false }, 'mailboxes', 'every sending mailbox has finished its warm-up'], [{ intel: 'blocked' }, 'intel', 'Intel shows the state as ready again']]) {
      const { store, notifier, run, launched } = autoSetup(options);
      await launched();
      const next = store.queue('OH');
      await run(); await run();
      expect((await run()).result, reason).toMatchObject({ waiting: reason });
      expect(store.launches.get(next).status, reason).toBe('ready');
      expect(notifier.sent.at(-1).body, reason).toContain(words);
      // Both clear without the owner: he is told, not asked.
      expect(notifier.sent.at(-1), reason).toMatchObject({ attention: 'update' });
      expect(notifier.sent.at(-1).body, reason).toContain('Nothing is needed from you.');
    }
  });

  it('also waits for a mailbox added to the state\'s campaigns in Instantly, which the setting does not list', async () => {
    // Review 2026-12-19: mailboxes whose warm-up began on 2026-12-08 were added to every campaign in Instantly, outside the setting's list.
    const { store, instantly, notifier, run, launched, tick } = autoSetup();
    await launched();
    const added = 'kevin@caremetricintelhq.com';
    let warm = false;
    instantly.campaigns = vi.fn(async () => instantly.created.map(c => ({ id: c.id, name: c.name, status: 1, sequences: [], senders: [...c.email_list, added] })));
    instantly.mailboxes = vi.fn(async emails => emails.map(email => ({ email, found: true, status: 1, warmup: true,
      warmupStartedAt: email === added && !warm ? '2026-12-08T00:00:00Z' : '2026-11-01T00:00:00Z', dailyLimit: 30, health: 99 })));
    const next = store.queue('OH');
    await run(); await run();
    expect((await run()).result).toMatchObject({ stage: 'campaigns', waiting: 'mailboxes' });
    expect(store.launches.get(next)).toMatchObject({ status: 'ready', progress: { autoWaiting: 'mailboxes' } });
    expect(instantly.mailboxes).toHaveBeenCalledWith(expect.arrayContaining(['kevin@getcaremetricintel.com', added]));
    expect(notifier.sent.at(-1).body).toContain('every sending mailbox has finished its warm-up');

    // Its warm-up done, the batch starts on its own.
    warm = true;
    tick(301_000);
    expect((await run()).result).toMatchObject({ autoStarted: 'OH' });
    expect(store.launches.get(next)).toMatchObject({ status: 'launching' });
  });

  it('checks the setting\'s mailboxes alone when Instantly\'s campaign list cannot be read here', async () => {
    const { store, instantly, run, launched } = autoSetup();
    await launched();
    delete instantly.campaigns;
    const next = store.queue('OH');
    await run(); await run();
    expect((await run()).result).toMatchObject({ stage: 'campaigns', ready: 2, autoStarted: true });
    expect(store.launches.get(next)).toMatchObject({ status: 'launching' });
    expect(instantly.mailboxes).toHaveBeenLastCalledWith(['kevin@getcaremetricintel.com']);
  });

  it('leaves a new state, and every batch before the migration, to the owner\'s Launch click', async () => {
    const { store, notifier, run, launched } = autoSetup({ declared: false });
    await launched();
    const next = store.queue('OH');
    await run(); await run();
    expect((await run()).result).toEqual(expect.objectContaining({ stage: 'campaigns', ready: 2 }));
    expect(store.launches.get(next).status).toBe('ready');
    expect(store.autoCandidate).not.toHaveBeenCalled();
    expect(notifier.sent.at(-1)).toMatchObject({ subject: 'Ohio is ready to launch (2 people)', attention: 'decision' });
    expect((await run()).result).toEqual({ idle: true });
  });
});
