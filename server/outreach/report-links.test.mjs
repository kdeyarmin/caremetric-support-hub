import { describe, expect, it, vi } from 'vitest';
import { legacyCopy, launchSequences as currentSequences, reportSentences, segments } from './copy.mjs';
import { instantlyClient } from './instantly.mjs';
import { handBuiltCampaigns, leadVariables, reportCopy, reportLinkBackfill, withReportLinks } from './report-links.mjs';

const secret = 'x'.repeat(32);
const NOW = Date.parse('2026-12-08T18:00:00Z');
// A campaign as Instantly has it: the copy as a launch built it, its steps with Instantly's own fields.
const asInstantly = sequences => sequences.map(sequence => ({ steps: sequence.steps.map(step => ({ ...step, delay_unit: 'days', pre_delay_unit: 'days' })) }));
// The copy as campaigns built before December 8, 2026 have it: no link beside "reply yes".
const before = sequences => JSON.parse(Object.values(reportSentences).reduce(
  (text, sentence) => text.split(JSON.stringify(sentence.now).slice(1, -1)).join(JSON.stringify(sentence.before).slice(1, -1)), JSON.stringify(sequences)));
// The campaigns built before the link were built before {{place}} too: they carry the copy as it wrote "{{county}} County".
const launchSequences = state => Object.fromEntries(Object.entries(currentSequences(state)).map(([segment, sequences]) => [segment, legacyCopy(sequences)]));
const claims = path => JSON.parse(Buffer.from(path.slice(1).split('.')[0], 'base64url').toString());

describe('the report link for campaigns built before it', () => {
  it('brings the old copy up to today\'s, word for word, for every kind of campaign, and changes nothing else', () => {
    for (const state of ['TX', 'PA']) {
      const now = launchSequences(state);
      for (const segment of segments) {
        const old = asInstantly(before(now[segment]));
        expect(JSON.stringify(old), segment).not.toContain('report_path');
        expect(reportCopy(old), segment).toBe('before');
        const linked = withReportLinks(old);
        expect(linked, segment).toEqual(asInstantly(now[segment]));
        expect(reportCopy(linked), segment).toBe('linked');
        // The steps keep Instantly's delays and units; only the first and second emails change.
        expect(linked[0].steps.map(step => [step.delay, step.delay_unit, step.pre_delay_unit])).toEqual(old[0].steps.map(step => [step.delay, 'days', 'days']));
        expect(linked[0].steps[2]).toEqual(old[0].steps[2]);
        // Once linked, it is left alone.
        expect(withReportLinks(linked)).toEqual(linked);
      }
    }
    expect(reportCopy([{ steps: [{ variants: [{ subject: 'Hi', body: '<div>Something else</div>' }] }] }])).toBe('other');
    expect(reportCopy(undefined)).toBe('other');
  });

  it('sends a lead\'s own variables back with its link, never Instantly\'s fields', () => {
    expect(leadVariables({ firstName: 'Stella', lastName: 'O', companyName: 'Passionate', website: 'https://p.com', email: 's@p.com', ccn: '747553',
      state: 'TX', title: 'Owner', county: 'Dallas', setting: 'home_health', facility: 'Passionate', size: 12, nested: { no: 1 } }))
      .toEqual({ ccn: '747553', state: 'TX', title: 'Owner', county: 'Dallas', setting: 'home_health', facility: 'Passionate', size: 12 });
    expect(leadVariables(null)).toEqual({});
  });
});

function fakeInstantly(campaigns, leads, { pageSize = 2 } = {}) {
  const calls = [];
  return {
    calls, campaigns, leads,
    configured: true,
    async campaigns() { calls.push(['campaigns']); return campaigns.map(c => ({ id: c.id, name: c.name, status: c.status, sequences: structuredClone(c.sequences) })); },
    async campaign(id) { calls.push(['campaign', id]); return structuredClone(campaigns.find(c => c.id === id)); },
    async campaignLeads(id, { after = null } = {}) {
      calls.push(['leads', id, after]);
      const all = leads.filter(lead => lead.campaign === id);
      const from = after ? all.findIndex(lead => lead.id === after) + 1 : 0;
      const items = all.slice(from, from + pageSize).map(lead => structuredClone(lead));
      return { items, next: from + pageSize < all.length ? items.at(-1).id : null };
    },
    async updateLeadVariables(id, variables) {
      calls.push(['lead', id]);
      const lead = leads.find(item => item.id === id);
      lead.payload = { ...Object.fromEntries(Object.entries(lead.payload).filter(([name]) => ['firstName', 'email'].includes(name))), ...variables };
    },
    async updateSequences(id, sequences) { calls.push(['sequences', id]); campaigns.find(c => c.id === id).sequences = sequences; },
  };
}

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const leadId = n => `01a24ea7-7c0a-7e2e-ba8c-${String(n).padStart(12, '0')}`;

function setup({ maxLeads = 150 } = {}) {
  const old = asInstantly(before(launchSequences('TX').agency));
  const handBuilt = [...handBuiltCampaigns][0];
  const campaigns = [
    { id: id(1), name: 'Texas – Home health & hospice owners', status: 1, sequences: structuredClone(old) },
    { id: handBuilt, name: 'PA home health & hospice – owners, wave 1', status: 1, sequences: structuredClone(old) },
    { id: id(3), name: 'Someone else\'s campaign', status: 1, sequences: structuredClone(old) },
    { id: id(4), name: 'Texas – Finished', status: 3, sequences: structuredClone(old) },
    { id: id(5), name: 'North Carolina – Chains – corporate', status: 1, sequences: asInstantly(launchSequences('NC').chain) },
  ];
  const lead = (n, campaign, email, extra = {}) => ({ id: leadId(n), campaign, email,
    payload: { firstName: 'Pat', email, county: 'Dallas', state: 'TX', setting: 'home_health', ccn: '747553', title: 'Owner', facility: 'Agency', ...extra } });
  const leads = [
    lead(1, id(1), 'one@agency.org'), lead(2, id(1), 'two@agency.org'), lead(3, id(1), 'three@agency.org', { report_path: '/already' }),
    lead(4, handBuilt, 'pa@agency.org'), lead(5, id(3), 'other@agency.org'), lead(6, id(4), 'done@agency.org'), lead(7, id(5), 'nc@chain.org'),
  ];
  const instantly = fakeInstantly(campaigns, leads);
  const asked = [];
  const store = {
    async replyContext(campaign, email) {
      asked.push([campaign, email]);
      if (campaign !== id(1)) return null;
      return { launchId: 'launch', state: 'TX', segment: 'agency', reportSent: false,
        target: email === 'one@agency.org' ? { name: 'Agency', county: 'Dallas', countyFips: '48113' } : null };
    },
  };
  const job = reportLinkBackfill({ instantly, store, secret, now: () => NOW, maxLeads });
  return { job, instantly, store, asked, campaigns, leads, old };
}

describe('reportLinkBackfill', () => {
  it('gives each lead of a launch\'s campaign its own link, then puts the link in the campaign\'s emails, and leaves every other campaign', async () => {
    const { job, instantly, campaigns, leads, old } = setup();
    expect(await job.run()).toEqual({ leads: 2, linked: ['Texas – Home health & hospice owners'], waiting: 0 });
    const [one, two, three] = leads;
    expect(one.payload.report_path).toMatch(/^\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);
    expect(claims(one.payload.report_path)).toEqual({ v: 1, f: '48113', e: Math.floor(NOW / 1000) + 150 * 86_400 });
    // Its other variables kept.
    expect(one.payload).toMatchObject({ county: 'Dallas', state: 'TX', setting: 'home_health', ccn: '747553', title: 'Owner', facility: 'Agency' });
    // A lead the launch has no facility for: the form, on its state.
    expect(two.payload.report_path).toBe('?state=TX');
    expect(three.payload.report_path).toBe('/already');
    expect(campaigns[0].sequences).toEqual(withReportLinks(old));
    expect(reportCopy(campaigns[0].sequences)).toBe('linked');
    // Pennsylvania's hand-built campaign, a campaign no launch lists, a finished one and one built with the link: untouched.
    for (const n of [1, 2, 3, 4]) expect(campaigns[n].sequences, campaigns[n].name).toEqual(n === 4 ? asInstantly(launchSequences('NC').chain) : old);
    for (const lead of leads.slice(3)) expect(lead.payload.report_path, lead.email).toBeUndefined();
    expect(instantly.calls.filter(call => call[0] === 'sequences')).toEqual([['sequences', id(1)]]);
    // Only the hand-built campaign is never read: the rest are read once, and nothing again on the next run.
    expect(instantly.calls.some(call => call[1] === [...handBuiltCampaigns][0])).toBe(false);
    instantly.calls.length = 0;
    expect(await job.run()).toBeNull();
    expect(instantly.calls).toEqual([['campaigns']]);
  });

  it('takes a few leads a run and changes the emails only once every lead has its link', async () => {
    const { job, instantly, campaigns, leads } = setup({ maxLeads: 1 });
    // The campaign part done, and the one after it not yet looked at.
    expect(await job.run()).toEqual({ leads: 1, linked: [], waiting: 2 });
    expect(leads[0].payload.report_path).toBeTruthy();
    expect(leads[1].payload.report_path).toBeUndefined();
    expect(reportCopy(campaigns[0].sequences)).toBe('before');
    expect(await job.run()).toEqual({ leads: 1, linked: ['Texas – Home health & hospice owners'], waiting: 1 });
    expect(reportCopy(campaigns[0].sequences)).toBe('linked');
    // The campaign no launch lists is looked at on the run after, and left.
    expect(await job.run()).toBeNull();
    expect(instantly.calls.filter(call => call[0] === 'lead')).toHaveLength(2);
    expect(instantly.calls.filter(call => call[0] === 'sequences')).toEqual([['sequences', id(1)]]);
  });

  it('leaves the emails as they are when someone linked them in Instantly meanwhile', async () => {
    const { job, instantly, campaigns } = setup();
    const original = instantly.campaign;
    instantly.campaign = async campaignId => ({ ...(await original(campaignId)), sequences: asInstantly(launchSequences('TX').agency) });
    expect(await job.run()).toEqual({ leads: 2, linked: [], waiting: 0 });
    expect(reportCopy(campaigns[0].sequences)).toBe('before');
    expect(instantly.calls.some(call => call[0] === 'sequences')).toBe(false);
  });

  it('does nothing without the feed secret, Instantly or the launch store', async () => {
    for (const change of [{ secret: '' }, { secret: 'short' }, { instantly: { configured: false } }, { store: {} }]) {
      const { instantly, store } = setup();
      const job = reportLinkBackfill({ instantly, store, secret, now: () => NOW, ...change });
      expect(await job.run()).toBeNull();
      if (!change.instantly) expect(instantly.calls).toEqual([]);
    }
  });

  it('tries a refused address again as a lead with no facility, and stops at an error so the next run picks up', async () => {
    const { job, instantly, store, leads } = setup();
    const original = store.replyContext;
    let fail = true;
    store.replyContext = async (campaign, email) => {
      if (email === 'two@agency.org') throw Object.assign(new Error('Invalid address'), { code: '22023' });
      return original(campaign, email);
    };
    const update = instantly.updateLeadVariables;
    instantly.updateLeadVariables = async (leadIdValue, variables) => {
      if (fail && leadIdValue === leadId(2)) { fail = false; throw Object.assign(new Error('Instantly answered 429'), { code: 'instantly_limited' }); }
      return update(leadIdValue, variables);
    };
    await expect(job.run()).rejects.toMatchObject({ code: 'instantly_limited' });
    expect(leads[0].payload.report_path).toBeTruthy();
    expect(await job.run()).toEqual({ leads: 1, linked: ['Texas – Home health & hospice owners'], waiting: 0 });
    expect(leads[1].payload.report_path).toBe('?state=TX');
  });
});

describe('the Instantly calls it makes', () => {
  it('lists campaigns page by page, reads leads, and sends only a lead\'s variables and a campaign\'s sequences', async () => {
    const campaign = '9742dc62-cee0-49ab-b993-c0a3376cfb2b';
    const lead = '01a24ea7-7c0a-7e2e-ba8c-ba250e161aa6';
    const answers = [
      { items: [{ id: campaign, name: 'Florida – Home health & hospice owners', status: 1, sequences: [{ steps: [] }], email_list: [' Kevin@GetCareMetricIntel.com', 7, 'not-a-mailbox'] }, { id: 'not-an-id' }], next_starting_after: campaign },
      { items: [] },
      { items: [{ id: lead, email: 'a@b.org', payload: {} }], next_starting_after: lead },
      {}, {}, { id: campaign },
    ];
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify(answers.shift()) }));
    const client = instantlyClient({ apiKey: 'inst-key', fetchImpl });
    expect(await client.campaigns()).toEqual([{ id: campaign, name: 'Florida – Home health & hospice owners', status: 1, sequences: [{ steps: [] }], senders: ['kevin@getcaremetricintel.com'] }]);
    expect(await client.campaignLeads(campaign, { after: 'x' })).toEqual({ items: [{ id: lead, email: 'a@b.org', payload: {} }], next: lead });
    await client.updateLeadVariables(lead, { county: 'Dade', report_path: '/t' });
    await client.updateSequences(campaign, [{ steps: [{ type: 'email', delay: 3, delay_unit: 'days', variants: [] }] }]);
    expect(await client.campaign(campaign)).toEqual({ id: campaign });
    const sent = fetchImpl.mock.calls.map(([url, init]) => [init.method, new URL(url).pathname + new URL(url).search, init.body ? JSON.parse(init.body) : null]);
    expect(sent).toEqual([
      ['GET', '/api/v2/campaigns?limit=100', null],
      ['GET', `/api/v2/campaigns?limit=100&starting_after=${campaign}`, null],
      ['POST', '/api/v2/leads/list', { campaign, limit: 100, starting_after: 'x' }],
      ['PATCH', `/api/v2/leads/${lead}`, { custom_variables: { county: 'Dade', report_path: '/t' } }],
      ['PATCH', `/api/v2/campaigns/${campaign}`, { sequences: [{ steps: [{ type: 'email', delay: 3, delay_unit: 'days', variants: [] }] }] }],
      ['GET', `/api/v2/campaigns/${campaign}`, null],
    ]);
    await expect(client.updateLeadVariables('../accounts', {})).rejects.toMatchObject({ code: 'instantly_invalid' });
    await expect(client.updateSequences(campaign, [])).rejects.toMatchObject({ code: 'instantly_invalid' });
    await expect(client.campaignLeads('nope')).rejects.toMatchObject({ code: 'instantly_invalid' });
  });
});
