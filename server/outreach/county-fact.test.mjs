import { describe, expect, it } from 'vitest';
import { COUNTY_FACT, FIRST_QUESTIONS, countyFactCopy, launchSequences, segments, withCountyFact } from './copy.mjs';
import { countyAnswers, countyFactBackfill, countyFactSentence, factCountiesPerRequest, factKeptMs } from './county-fact.mjs';
import { handBuiltCampaigns } from './report-links.mjs';

const NOW = Date.parse('2026-12-13T18:00:00Z');
const asInstantly = sequences => sequences.map(sequence => ({ steps: sequence.steps.map(step => ({ ...step, delay_unit: 'days' })) }));
const hospital = (name, cases, share = null) => ({ ccn: '390110', name, cases, share, data_year: 2024, dataset: 'CMS Hospital Service Area' });
const oldest = value => ({ key: 'beneficiaries_85_plus', unit: 'count', value });
// A report link whose claims name a county, as link-refs.mjs reads it.
const pathFor = fips => `/${Buffer.from(JSON.stringify({ v: 1, f: fips, e: 1_900_000_000 })).toString('base64url')}.${'s'.repeat(22)}`;

describe('the county fact sentence', () => {
  it('names the hospital the county\'s residents use most, with its share only when Intel sends one', () => {
    expect(countyFactSentence({ county: 'Cambria', answer: { top_hospital: hospital('Conemaugh Memorial Medical Center', 5200) } }))
      .toBe("Conemaugh Memorial Medical Center treated more of Cambria County residents' Medicare hospital stays than any other hospital.");
    expect(countyFactSentence({ county: 'Cambria', answer: { top_hospital: hospital('Conemaugh Memorial Medical Center', 5200, 0.41) } }))
      .toBe("Conemaugh Memorial Medical Center treated more of Cambria County residents' Medicare hospital stays than any other hospital, about 4 in 10 of them.");
    expect(countyFactSentence({ county: 'Elk', answer: { top_hospital: hospital('Penn Highlands Elk', 900, 0.52) } })).toMatch(/, about half of them\.$/);
    expect(countyFactSentence({ county: 'Elk', answer: { top_hospital: hospital('Penn Highlands Elk', 900, 0.97) } })).toMatch(/, nearly all of them\.$/);
    // A share too small to say, or none at all, is left out.
    expect(countyFactSentence({ county: 'Allegheny', answer: { top_hospital: hospital('UPMC Presbyterian', 9000, 0.11) } })).toMatch(/than any other hospital\.$/);
  });

  it('falls back to the county\'s oldest beneficiaries, then to a sentence with no figure', () => {
    expect(countyFactSentence({ county: 'Erie', answer: { top_hospital: null, figures: [oldest(9876.4)] } }))
      .toBe('Erie County has 9,876 Medicare beneficiaries aged 85 and over.');
    expect(countyFactSentence({ county: 'Erie', answer: { top_hospital: hospital('', 10), figures: [oldest(0)] } })).toBe('I looked at the Medicare data for Erie County.');
    expect(countyFactSentence({ county: 'Erie' })).toBe('I looked at the Medicare data for Erie County.');
    expect(countyFactSentence({})).toBe('I looked at the Medicare data for your county.');
    // A lead added since December 15, 2026 carries its county named whole ("Orleans Parish", places.mjs): never "Orleans County".
    expect(countyFactSentence({ county: 'Orleans', place: 'Orleans Parish', answer: { top_hospital: null, figures: [oldest(12000)] } }))
      .toBe('Orleans Parish has 12,000 Medicare beneficiaries aged 85 and over.');
    expect(countyFactSentence({ county: 'Richmond city', place: 'Richmond City', answer: { top_hospital: hospital('VCU Medical Center', 4000) } }))
      .toBe("VCU Medical Center treated more of Richmond City residents' Medicare hospital stays than any other hospital.");
  });

  it('keeps markup out of what goes in the email', () => {
    expect(countyFactSentence({ county: 'Erie<b>', answer: { top_hospital: hospital('Saint <i>Vincent</i>', 10) } }))
      .toBe("Saint iVincent/i treated more of Erieb County residents' Medicare hospital stays than any other hospital.");
  });
});

describe('the first email\'s version B', () => {
  it('opens every launch segment\'s first email with the fact and changes nothing else', () => {
    for (const segment of segments) {
      const sequences = asInstantly(launchSequences('TX')[segment]);
      expect(countyFactCopy(sequences), segment).toBe('ready');
      const withFact = withCountyFact(sequences);
      const [a, b] = withFact[0].steps[0].variants;
      expect(a, segment).toEqual(sequences[0].steps[0].variants[0]);
      expect(b.subject, segment).toBe(a.subject);
      expect(b.body, segment).toContain(`<div>${COUNTY_FACT} `);
      expect(withFact[0].steps.slice(1), segment).toEqual(sequences[0].steps.slice(1));
      expect(countyFactCopy(withFact), segment).toBe('with');
      expect(withCountyFact(withFact), segment).toBe(withFact);
    }
    const snf = withCountyFact(asInstantly(launchSequences('TX').snf))[0].steps[0].variants[1].body;
    expect(snf).toContain(`<div>${COUNTY_FACT} Do you know how your building compares with the nursing homes around it?</div>`);
    expect(snf).not.toContain(FIRST_QUESTIONS.snf);
  });

  it('leaves copy that opens with none of the questions', () => {
    const other = [{ steps: [{ variants: [{ subject: 'Hi', body: '<div>Something else</div>' }] }] }];
    expect(withCountyFact(other)).toBe(other);
    expect(countyFactCopy(other)).toBe('other');
    expect(countyFactCopy(undefined)).toBe('other');
  });
});

function fakeFeed(answers, { fail = false } = {}) {
  const asked = [];
  return {
    asked, configured: true, paceMs: 5, fail,
    async countyFigures({ countyFips }) {
      asked.push([...countyFips]);
      if (this.fail) throw new Error('feed down');
      return { counties: countyFips.filter(fips => answers[fips]).map(fips => ({ county_fips: fips, ...answers[fips] })) };
    },
  };
}

describe('countyAnswers', () => {
  it('reads Intel fifty counties a request, keeps the answers, and asks again only once they are old', async () => {
    const fips = Array.from({ length: factCountiesPerRequest + 3 }, (_, n) => String(42001 + n * 2));
    const feed = fakeFeed(Object.fromEntries(fips.map(code => [code, { top_hospital: null, figures: [] }])));
    const cache = new Map(); let clock = NOW; const slept = [];
    const first = await countyAnswers({ feed, fipsList: [...fips, fips[0], 'nope'], cache, now: () => clock, sleep: async ms => { slept.push(ms); } });
    expect(first.size).toBe(fips.length);
    expect(feed.asked.map(batch => batch.length)).toEqual([factCountiesPerRequest, 3]);
    expect(slept).toEqual([5]);
    await countyAnswers({ feed, fipsList: fips, cache, now: () => clock, sleep: async () => {} });
    expect(feed.asked).toHaveLength(2);
    clock += factKeptMs + 1;
    await countyAnswers({ feed, fipsList: fips.slice(0, 1), cache, now: () => clock, sleep: async () => {} });
    expect(feed.asked.at(-1)).toEqual([fips[0]]);
  });

  it('leaves a county out when Intel can\'t answer, and never waits on a feed that fails', async () => {
    const feed = fakeFeed({ 42021: { top_hospital: null } });
    const failed = new Set();
    expect([...(await countyAnswers({ feed, fipsList: ['42021', '42027'], failed })).keys()]).toEqual(['42021']);
    // Intel answered without 42027: it has nothing for it, which is not a failure.
    expect([...failed]).toEqual([]);
    expect((await countyAnswers({ feed: fakeFeed({}, { fail: true }), fipsList: ['42021'], failed })).size).toBe(0);
    expect([...failed]).toEqual(['42021']);
    const unconfigured = new Set();
    expect((await countyAnswers({ feed: { configured: false }, fipsList: ['42021'], failed: unconfigured })).size).toBe(0);
    expect([...unconfigured]).toEqual(['42021']);
  });

  it('keeps no answer from a request that failed, so the next read asks Intel again', async () => {
    const feed = fakeFeed({ 42021: { top_hospital: hospital('Conemaugh Memorial Medical Center', 5200) } }, { fail: true });
    const cache = new Map();
    expect((await countyAnswers({ feed, fipsList: ['42021'], cache })).size).toBe(0);
    expect(cache.size).toBe(0);
    feed.fail = false;
    expect((await countyAnswers({ feed, fipsList: ['42021'], cache })).get('42021').top_hospital.name).toBe('Conemaugh Memorial Medical Center');
    expect(feed.asked).toEqual([['42021'], ['42021']]);
  });
});

function fakeInstantly(campaigns, leads) {
  const calls = [];
  return {
    calls, configured: true,
    async campaigns() { calls.push(['campaigns']); return campaigns.map(c => ({ id: c.id, name: c.name, status: c.status, sequences: structuredClone(c.sequences) })); },
    async campaign(campaignId) { calls.push(['campaign', campaignId]); return structuredClone(campaigns.find(c => c.id === campaignId)); },
    async campaignLeads(campaignId, { after = null } = {}) {
      calls.push(['leads', campaignId, after]);
      const all = leads.filter(lead => lead.campaign === campaignId);
      const from = after ? all.findIndex(lead => lead.id === after) + 1 : 0;
      const items = all.slice(from, from + 2).map(lead => structuredClone(lead));
      return { items, next: from + 2 < all.length ? items.at(-1).id : null };
    },
    async updateLeadVariables(leadId, variables) {
      calls.push(['lead', leadId]);
      const lead = leads.find(item => item.id === leadId);
      lead.payload = { firstName: lead.payload.firstName, ...variables };
    },
    async updateSequences(campaignId, sequences) { calls.push(['sequences', campaignId]); campaigns.find(c => c.id === campaignId).sequences = sequences; },
  };
}

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const leadId = n => `01a24ea7-7c0a-7e2e-ba8c-${String(n).padStart(12, '0')}`;

function setup({ answers = { 42021: { top_hospital: hospital('Conemaugh Memorial Medical Center', 5200) }, 42049: { top_hospital: null, figures: [oldest(7300)] } }, maxLeads = 150 } = {}) {
  const copy = asInstantly(launchSequences('PA').agency);
  const handBuilt = [...handBuiltCampaigns][0];
  const campaigns = [
    { id: id(1), name: 'Pennsylvania – Home health & hospice owners', status: 1, sequences: structuredClone(copy) },
    { id: handBuilt, name: 'PA home health & hospice – owners, wave 1', status: 1, sequences: structuredClone(copy) },
    { id: id(3), name: 'Texas – Finished', status: 3, sequences: structuredClone(copy) },
    { id: id(4), name: 'Owner\'s own', status: 1, sequences: [{ steps: [{ variants: [{ subject: 'Hi', body: '<div>Something else</div>' }] }] }] },
    // A copy of a launch's campaign that no launch lists: the same opening question, someone else's campaign.
    { id: id(5), name: 'Copied by hand', status: 1, sequences: structuredClone(copy) },
  ];
  const lead = (n, campaign, extra = {}) => ({ id: leadId(n), campaign, status: 1, email: `${n}@agency.org`,
    payload: { firstName: 'Pat', email: `${n}@agency.org`, county: 'Cambria', state: 'PA', setting: 'home_health', title: 'Owner', report_path: pathFor('42021'), ...extra } });
  const leads = [
    lead(1, id(1)), lead(2, id(1), { county: 'Erie', report_path: pathFor('42049') }), lead(3, id(1), { county: 'Elk', report_path: '?state=PA' }),
    lead(4, id(1), { county_fact: 'Already set.' }), lead(5, id(1), { status: undefined }), lead(6, id(1)),
    lead(7, handBuilt), lead(8, id(3)), lead(9, id(4)), lead(10, id(5)), lead(11, id(5), { county: 'Erie', report_path: pathFor('42049') }),
  ];
  leads[5].status = 3; // completed: nothing more to send
  const instantly = fakeInstantly(campaigns, leads);
  const feed = fakeFeed(answers);
  const asked = [];
  const store = {
    async replyContext(campaign, email) {
      asked.push([campaign, email]);
      return campaign === id(1) ? { launchId: 'launch', state: 'PA', segment: 'agency', reportSent: false, target: null } : null;
    },
  };
  const job = countyFactBackfill({ instantly, feed, store, now: () => NOW, maxLeads, sleep: async () => {} });
  return { job, instantly, feed, store, asked, campaigns, leads, copy };
}

describe('countyFactBackfill', () => {
  it('gives each lead still being written to its county\'s fact, then adds version B, and leaves every other campaign', async () => {
    const { job, instantly, campaigns, leads, copy, asked } = setup();
    expect(await job.run()).toEqual({ leads: 4, versions: ['Pennsylvania – Home health & hospice owners'], waiting: 0 });
    expect(leads[0].payload.county_fact).toBe("Conemaugh Memorial Medical Center treated more of Cambria County residents' Medicare hospital stays than any other hospital.");
    expect(leads[1].payload.county_fact).toBe('Erie County has 7,300 Medicare beneficiaries aged 85 and over.');
    expect(leads[2].payload.county_fact).toBe('I looked at the Medicare data for Elk County.');
    expect(leads[3].payload.county_fact).toBe('Already set.');
    // A lead's other variables are sent back with its fact.
    expect(leads[0].payload).toMatchObject({ county: 'Cambria', state: 'PA', setting: 'home_health', title: 'Owner', report_path: pathFor('42021') });
    expect(leads[5].payload.county_fact).toBeUndefined();
    expect(campaigns[0].sequences).toEqual(withCountyFact(copy));
    for (const n of [1, 2, 4]) expect(campaigns[n].sequences, campaigns[n].name).toEqual(copy);
    for (const lead of leads.slice(6)) expect(lead.payload.county_fact, lead.id).toBeUndefined();
    expect(instantly.calls.some(call => call[1] === [...handBuiltCampaigns][0])).toBe(false);
    expect(instantly.calls.filter(call => call[0] === 'sequences')).toEqual([['sequences', id(1)]]);
    // The launch's campaign and the copy are each asked about once, with their first lead; the copy is asked nothing more, and Intel
    // isn't asked about its counties.
    expect(asked).toEqual([[id(1), '1@agency.org'], [id(5), '10@agency.org']]);
    expect(instantly.calls.filter(call => call[1] === id(5))).toEqual([['leads', id(5), null]]);
    instantly.calls.length = 0;
    expect(await job.run()).toBeNull();
    expect(instantly.calls).toEqual([['campaigns']]);
  });

  it('leaves a campaign no launch lists as it is, though it opens with the same question', async () => {
    const { job, instantly, campaigns, leads, copy } = setup();
    await job.run();
    expect(campaigns[4].sequences).toEqual(copy);
    expect(countyFactCopy(campaigns[4].sequences)).toBe('ready');
    expect(leads[9].payload.county_fact).toBeUndefined();
    expect(leads[10].payload.county_fact).toBeUndefined();
    expect(instantly.calls.filter(call => (call[0] === 'lead' && [leads[9].id, leads[10].id].includes(call[1])) || (call[0] === 'sequences' && call[1] === id(5)))).toEqual([]);
  });

  it('asks again with the next lead when the database refuses an address, and stops at any other error', async () => {
    const { job, store, asked, leads } = setup();
    const original = store.replyContext;
    store.replyContext = async (campaign, email) => {
      if (email === '1@agency.org') { asked.push([campaign, email]); throw Object.assign(new Error('Invalid address'), { code: '22023' }); }
      return original(campaign, email);
    };
    expect(await job.run()).toEqual({ leads: 4, versions: ['Pennsylvania – Home health & hospice owners'], waiting: 0 });
    expect(asked.slice(0, 2)).toEqual([[id(1), '1@agency.org'], [id(1), '2@agency.org']]);
    expect(leads[0].payload.county_fact).toMatch(/^Conemaugh/);

    const other = setup();
    other.store.replyContext = async () => { throw Object.assign(new Error('database down'), { code: '08006' }); };
    await expect(other.job.run()).rejects.toMatchObject({ code: '08006' });
    expect(other.instantly.calls.filter(call => call[0] === 'lead' || call[0] === 'sequences')).toEqual([]);
  });

  it('leaves leads whose county Intel didn\'t answer for until it does, and keeps version A meanwhile', async () => {
    const { job, instantly, campaigns, leads, copy, feed } = setup();
    feed.fail = true;
    expect(await job.run()).toEqual({ leads: 0, versions: [], waiting: 1, intel: 'unavailable' });
    expect(leads[0].payload.county_fact).toBeUndefined();
    expect(leads[1].payload.county_fact).toBeUndefined();
    expect(campaigns[0].sequences).toEqual(copy);
    expect(instantly.calls.filter(call => call[0] === 'lead' || call[0] === 'sequences')).toEqual([]);
    // Intel back: the real facts, never the plain sentence, then version B.
    feed.fail = false;
    expect(await job.run()).toEqual({ leads: 4, versions: ['Pennsylvania – Home health & hospice owners'], waiting: 0 });
    expect(leads[0].payload.county_fact).toBe("Conemaugh Memorial Medical Center treated more of Cambria County residents' Medicare hospital stays than any other hospital.");
    expect(leads[1].payload.county_fact).toBe('Erie County has 7,300 Medicare beneficiaries aged 85 and over.');
    expect(countyFactCopy(campaigns[0].sequences)).toBe('with');
  });

  it('writes the leads it needs no answer for, and only theirs, while Intel fails', async () => {
    const { job, campaigns, leads, feed, copy } = setup();
    // The first page: a lead in Cambria, whose county Intel is asked about, and one whose link names no county.
    leads[1].payload = { ...leads[1].payload, county: 'Erie', report_path: '?state=PA' };
    feed.fail = true;
    expect(await job.run()).toEqual({ leads: 1, versions: [], waiting: 1, intel: 'unavailable' });
    expect(leads[0].payload.county_fact).toBeUndefined();
    expect(leads[1].payload.county_fact).toBe('I looked at the Medicare data for Erie County.');
    expect(campaigns[0].sequences).toEqual(copy);
    feed.fail = false;
    expect(await job.run()).toEqual({ leads: 3, versions: ['Pennsylvania – Home health & hospice owners'], waiting: 0 });
    expect(leads[0].payload.county_fact).toMatch(/^Conemaugh Memorial Medical Center/);
  });

  it('writes nothing until Intel sends each county\'s top hospital', async () => {
    const { job, instantly, campaigns, copy } = setup({ answers: { 42021: { figures: [oldest(100)] }, 42049: { figures: [] } } });
    expect(await job.run()).toEqual({ leads: 0, versions: [], waiting: 1, intel: 'not_ready' });
    expect(instantly.calls.filter(call => call[0] === 'lead' || call[0] === 'sequences')).toEqual([]);
    expect(campaigns[0].sequences).toEqual(copy);
  });

  it('takes a few leads a run and adds version B only once every lead has its fact', async () => {
    const { job, campaigns } = setup({ maxLeads: 2 });
    // The campaign part done, and the copy after it not yet looked at.
    expect(await job.run()).toEqual({ leads: 2, versions: [], waiting: 2 });
    expect(countyFactCopy(campaigns[0].sequences)).toBe('ready');
    expect(await job.run()).toEqual({ leads: 2, versions: ['Pennsylvania – Home health & hospice owners'], waiting: 1 });
    expect(countyFactCopy(campaigns[0].sequences)).toBe('with');
    // The copy no launch lists is looked at on the run after, and left.
    expect(await job.run()).toBeNull();
    expect(countyFactCopy(campaigns[4].sequences)).toBe('ready');
  });

  it('does nothing without Instantly, Intel\'s feed or the launch store', async () => {
    const store = { async replyContext() { return null; } };
    expect(await countyFactBackfill({ instantly: null, feed: fakeFeed({}), store }).run()).toBeNull();
    expect(await countyFactBackfill({ instantly: fakeInstantly([], []), feed: { configured: false }, store }).run()).toBeNull();
    const instantly = fakeInstantly([], []);
    expect(await countyFactBackfill({ instantly, feed: fakeFeed({}) }).run()).toBeNull();
    expect(await countyFactBackfill({ instantly, feed: fakeFeed({}), store: {} }).run()).toBeNull();
    expect(instantly.calls).toEqual([]);
  });
});
