import { describe, expect, it, vi } from 'vitest';
import { REPORT_OFFER, agencyOffer, launchSequences } from './copy.mjs';
import { countyReportToken } from './county-link.mjs';
import { agencyOfferCopy, agencyReportBackfill, recheckMs, withAgencyOffer } from './agency-report.mjs';
import { agencyEligible, offerFor, reportOffer } from './report-offer.mjs';
import { linkRefSigner } from './link-refs.mjs';
import { handBuiltCampaigns } from './report-links.mjs';
import { withCountyFact } from './copy.mjs';

const NOW = Date.parse('2026-12-13T19:00:00Z');
const secret = 'feed-secret-0123456789abcdef0123456789';
const refA = 'AAAAAAAAAAAAAAAAAAAAAA';
const claimsOf = url => JSON.parse(Buffer.from(url.split('/report/')[1].split('.')[0], 'base64url').toString());
const countyPath = (fips, ref) => `/${countyReportToken({ countyFips: fips, expires: 1_900_000_000, ...(ref ? { ref } : {}) }, secret)}`;
const asInstantly = sequences => sequences.map(sequence => ({ steps: sequence.steps.map(step => ({ ...step, delay_unit: 'days' })) }));
// The home health and hospice owners' copy as campaigns built before December 13 carry it: the county report offer, in both versions.
const before = () => asInstantly(withCountyFact(launchSequences('PA').agency)).map(sequence => ({ ...sequence, steps: sequence.steps.map(step => ({
  ...step, variants: step.variants.map(variant => ({ ...variant, body: variant.body.split(REPORT_OFFER).join(agencyOffer.before) })) })) }));

describe('the report offer', () => {
  it('reads, for a lead with no agency report, exactly as the first email read before', () => {
    const offer = reportOffer({ county: 'Cambria', setting: 'home_health', ccn: '397001', reportPath: '/tok.sig' });
    expect(offer.report_url).toBe('https://www.caremetricintel.com/county-report/tok.sig');
    const sentence = `${offer.report_lead} <a href="${offer.report_url}">open it here</a>${offer.report_tail}`;
    expect(sentence).toBe(agencyOffer.before.replace('{{county}}', 'Cambria').replace('{{report_path}}', '/tok.sig'));
    expect(reportOffer({}).report_lead).toMatch(/^Want a free county report\? /);
    expect(reportOffer({ county: 'Allegheny County' }).report_lead).toMatch(/^Want a free Allegheny County report\? /);
  });

  it('asks an agency where it ranks and links its own report, signed with the lead\'s reference, with "reply yes" still bringing the county report', () => {
    const agency = reportOffer({ county: 'Cambria', setting: 'home_health', ccn: '397001', report: 'web', reportPath: countyPath('42021', refA), ref: refA, key: secret, now: NOW });
    expect(agency.report_lead).toBe('Want to see where your agency ranks among the agencies in Cambria County? Your free report also shows the hospitals '
      + 'the county\'s residents use most and the physicians to see first. You can');
    expect(agency.report_tail).toBe(', or reply "yes" and I\'ll send you the full Cambria County report too.');
    expect(agency.report_url).toMatch(/^https:\/\/www\.caremetricintel\.com\/report\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}\/view$/);
    expect(claimsOf(agency.report_url)).toEqual({ v: 1, c: '397001', s: 'hha', e: Math.floor(NOW / 1000) + 150 * 86_400, r: refA });
    const hospice = reportOffer({ county: 'Erie', setting: 'hospice', ccn: '391501', report: 'pdf', key: secret, now: NOW });
    expect(hospice.report_lead).toMatch(/^Want to see where your hospice ranks among the hospices in Erie County\?/);
    expect(hospice.report_url.endsWith('/view')).toBe(false);
    expect(claimsOf(hospice.report_url)).toEqual({ v: 1, c: '391501', s: 'hospice', e: Math.floor(NOW / 1000) + 150 * 86_400 });
    // No report found, no secret, or not an agency: the county report, as before.
    for (const args of [{ report: null, key: secret }, { report: 'web', key: '' }, { report: 'web', key: secret, setting: 'nursing_home' }, { report: 'web', key: secret, ccn: 'nope' }]) {
      expect(reportOffer({ county: 'Erie', setting: 'hospice', ccn: '391501', ...args }).report_tail, JSON.stringify(args)).toBe('.');
    }
  });

  // A lead added since December 15, 2026 carries its county named whole (`place`, places.mjs); one added before has only its word.
  it('names a parish or a city whole, and a county by its word with "County" after it', () => {
    const parish = reportOffer({ county: 'Orleans', place: 'Orleans Parish', setting: 'hospice', ccn: '191501', report: 'web', key: secret, now: NOW });
    expect(parish.report_lead).toBe('Want to see where your hospice ranks among the hospices in Orleans Parish? Your free report also shows the hospitals '
      + 'residents there use most and the physicians to see first. You can');
    expect(parish.report_tail).toBe(', or reply "yes" and I\'ll send you the full Orleans Parish report too.');
    expect(reportOffer({ county: 'Richmond city', place: 'Richmond City' }).report_lead).toMatch(/^Want a free Richmond City report\? /);
    expect(offerFor({ county: 'Orleans', place: 'Orleans Parish' }).report_lead).toMatch(/^Want a free Orleans Parish report\? /);
    expect(offerFor({ county: 'Cambria' }).report_lead).toMatch(/^Want a free Cambria County report\? /);
  });

  it('reads a lead\'s own variables, its reference from its county link', () => {
    const payload = { county: 'Cambria', setting: 'home_health', ccn: '397001', agency_report: 'pdf', report_path: countyPath('42021', refA) };
    expect(claimsOf(offerFor(payload, { key: secret, now: NOW }).report_url).r).toBe(refA);
    expect(agencyEligible(payload)).toBe(true);
    expect(agencyEligible({ ...payload, ccn: '' })).toBe(false);
    expect(agencyEligible({ ...payload, setting: 'assisted_living' })).toBe(false);
  });
});

describe('the copy', () => {
  it('replaces only the paragraph from before, in every version, and knows which copy a campaign has', () => {
    const old = before();
    expect(agencyOfferCopy(old)).toBe('ready');
    const moved = withAgencyOffer(old);
    expect(agencyOfferCopy(moved)).toBe('with');
    expect(moved[0].steps[0].variants).toHaveLength(2);
    for (const variant of moved[0].steps[0].variants) expect(variant.body.split(REPORT_OFFER)).toHaveLength(2);
    const back = moved.map(sequence => ({ ...sequence, steps: sequence.steps.map(step => ({ ...step,
      variants: step.variants.map(variant => ({ ...variant, body: variant.body.split(REPORT_OFFER).join(agencyOffer.before) })) })) }));
    expect(back).toEqual(old);
    expect(moved[0].steps.slice(1)).toEqual(old[0].steps.slice(1));
    expect(agencyOfferCopy(asInstantly(launchSequences('PA').snf))).toBe('other');
    expect(agencyOfferCopy(asInstantly(launchSequences('PA').agency))).toBe('with');
  });
});

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const leadId = n => `01a24ea7-7c0a-7e2e-ba8c-${String(n).padStart(12, '0')}`;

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
    async updateLeadVariables(leadIdValue, variables) {
      calls.push(['lead', leadIdValue]);
      const lead = leads.find(item => item.id === leadIdValue);
      lead.payload = { firstName: lead.payload.firstName, ...variables };
    },
    async updateSequences(campaignId, sequences) { calls.push(['sequences', campaignId]); campaigns.find(c => c.id === campaignId).sequences = sequences; },
  };
}

// Intel's agency report: 397001's opens with its web view, 391501's as a PDF, 397002 has none (404), anything else fails (503).
function fakeIntel() {
  const asked = [];
  const fetchImpl = vi.fn(async url => {
    const { c, r } = claimsOf(String(url));
    asked.push(c);
    expect(r).toBeUndefined();
    const path = new URL(url).pathname;
    if (c === '397001') return new Response('%PDF', { status: 200, headers: { 'content-type': 'application/pdf', link: `<${path}/view>; rel="alternate"; type="text/html"` } });
    if (c === '391501') return new Response('%PDF', { status: 200, headers: { 'content-type': 'application/pdf' } });
    if (c === '397002') return new Response('No report', { status: 404 });
    return new Response('', { status: 503 });
  });
  return { fetchImpl, asked };
}

function setup({ maxChecks = 20, maxLeads = 150 } = {}) {
  const old = before();
  const handBuilt = [...handBuiltCampaigns][0];
  const campaigns = [
    { id: id(1), name: 'Texas – Home health & hospice owners', status: 1, sequences: structuredClone(old) },
    { id: handBuilt, name: 'PA home health & hospice – owners, wave 1', status: 1, sequences: structuredClone(old) },
    { id: id(3), name: 'Texas – Skilled nursing administrators', status: 1, sequences: asInstantly(launchSequences('TX').snf) },
    { id: id(4), name: 'Copied by hand', status: 1, sequences: structuredClone(old) },
  ];
  const lead = (n, campaign, extra = {}) => ({ id: leadId(n), campaign, status: 1, email: `${n}@agency.org`,
    payload: { firstName: 'Pat', email: `${n}@agency.org`, county: 'Bexar', state: 'TX', setting: 'home_health', ccn: '397001',
      report_path: countyPath('48029', n === 1 ? refA : null), county_fact: 'A fact.', ...extra } });
  const leads = [
    lead(1, id(1)), lead(2, id(1), { setting: 'hospice', ccn: '391501' }), lead(3, id(1), { ccn: '397002' }), lead(4, id(1), { ccn: '' }),
    lead(5, id(1), { ccn: '397009' }), lead(6, id(1)),
    lead(7, handBuilt), lead(8, id(3)), lead(9, id(4)),
  ];
  leads[5].status = 3; // completed: nothing more to send
  const instantly = fakeInstantly(campaigns, leads);
  const intel = fakeIntel();
  const asked = [];
  const store = {
    async replyContext(campaign, email) { asked.push([campaign, email]); return campaign === id(1) ? { launchId: 'launch', state: 'TX', segment: 'agency' } : null; },
  };
  let now = NOW;
  const job = agencyReportBackfill({ instantly, store, secret, now: () => now, fetchImpl: intel.fetchImpl, maxChecks, maxLeads });
  return { job, instantly, intel, store, asked, campaigns, leads, old, later: ms => { now += ms; } };
}

describe('agencyReportBackfill', () => {
  it('gives every lead its offer, moves the first email to it, and links each agency Intel draws a report for to its own', async () => {
    const { job, instantly, intel, campaigns, leads, old, asked } = setup();
    expect(await job.run()).toEqual({ leads: 5, agencies: 2, offers: ['Texas – Home health & hospice owners'], waiting: 0 });
    const [web, pdf, none, noCcn, failed] = leads.map(lead => lead.payload);
    expect(web).toMatchObject({ agency_report: 'web', county: 'Bexar', county_fact: 'A fact.', report_path: countyPath('48029', refA) });
    expect(web.report_lead).toMatch(/^Want to see where your agency ranks among the agencies in Bexar County\?/);
    expect(claimsOf(web.report_url)).toMatchObject({ c: '397001', s: 'hha', r: refA });
    expect(web.report_url.endsWith('/view')).toBe(true);
    expect(pdf.agency_report).toBe('pdf');
    expect(pdf.report_lead).toMatch(/your hospice ranks among the hospices in Bexar County/);
    // No report for it, no CMS number, or Intel didn't answer: its county report, as the email offered it before.
    for (const payload of [none, noCcn, failed]) {
      expect(payload.agency_report).toBeUndefined();
      expect(payload.report_url).toBe(`https://www.caremetricintel.com/county-report${payload.report_path}`);
      expect(payload.report_tail).toBe('.');
    }
    expect(leads[5].payload.report_url).toBeUndefined();
    expect(intel.asked).toEqual(['397001', '391501', '397002', '397009']);
    // Only the launch's campaign moves; the one copied by hand, the hand-built one and another kind's are left.
    expect(campaigns[0].sequences).toEqual(withAgencyOffer(old));
    expect(campaigns[1].sequences).toEqual(old);
    expect(campaigns[3].sequences).toEqual(old);
    for (const lead of leads.slice(6)) expect(lead.payload.report_url, lead.id).toBeUndefined();
    expect(instantly.calls.some(call => call[1] === [...handBuiltCampaigns][0])).toBe(false);
    expect(asked).toEqual([[id(1), '1@agency.org'], [id(4), '9@agency.org']]);
    instantly.calls.length = 0;
    // Nothing more to do: the campaign is read again only after the recheck.
    expect(await job.run()).toBeNull();
    expect(instantly.calls).toEqual([['campaigns']]);
  });

  it('asks Intel about at most maxChecks agencies a run, and again about one it had no report for only after the recheck', async () => {
    const { job, intel, leads, later } = setup({ maxChecks: 1 });
    expect(await job.run()).toMatchObject({ leads: 5, agencies: 1, waiting: 1 });
    expect(intel.asked).toEqual(['397001']);
    // Every lead has its offer, so the first email moved; the agencies not asked yet keep their county report until they are.
    expect(leads[1].payload.report_tail).toBe('.');
    expect(await job.run()).toMatchObject({ leads: 1, agencies: 1, offers: [], waiting: 1 });
    expect(await job.run()).toMatchObject({ leads: 0, agencies: 0, waiting: 1 });
    // The last agency asked about, and nothing left to do: a run with nothing to report says nothing.
    expect(await job.run()).toBeNull();
    expect(intel.asked).toEqual(['397001', '391501', '397002', '397009']);
    later(recheckMs + 1);
    expect(await job.run()).toMatchObject({ leads: 0, waiting: 1 });
    expect(intel.asked.slice(4)).toEqual(['397002']);
  });

  it('writes a county offer again when the lead\'s county link no longer matches it, as one filled in by hand', async () => {
    const { job, leads, later } = setup();
    await job.run();
    const none = leads[2];
    const handPath = countyPath('48029', 'BBBBBBBBBBBBBBBBBBBBBB');
    none.payload = { ...none.payload, report_path: handPath };
    const web = leads[0].payload.report_url;
    later(recheckMs + 1);
    expect(await job.run()).toMatchObject({ leads: 1 });
    expect(none.payload.report_url).toBe(`https://www.caremetricintel.com/county-report${handPath}`);
    // An agency on its own report is not rewritten for it.
    expect(leads[0].payload.report_url).toBe(web);
  });

  it('does nothing without the feed secret', async () => {
    const instantly = { configured: true, campaigns: vi.fn() };
    const job = agencyReportBackfill({ instantly, store: { replyContext: vi.fn() }, secret: '', now: () => NOW });
    expect(await job.run()).toBeNull();
    expect(instantly.campaigns).not.toHaveBeenCalled();
  });
});

describe('signing a lead\'s links with its reference', () => {
  it('signs the agency report again with the reference its county link takes', async () => {
    const lead = { id: '22222222-2222-4222-8222-000000000001', status: 1,
      payload: { county: 'Bexar', state: 'TX', setting: 'home_health', ccn: '397001', agency_report: 'web', report_path: countyPath('48029'),
        ...offerFor({ county: 'Bexar', setting: 'home_health', ccn: '397001', agency_report: 'web', report_path: countyPath('48029') }, { key: secret, now: NOW }) } };
    expect(claimsOf(lead.payload.report_url).r).toBeUndefined();
    const instantly = { configured: true,
      campaigns: vi.fn(async () => [{ id: 'a878e21c-c8cc-4b20-baa3-c8742f6bfa62', name: 'Texas – Home health & hospice owners', status: 1 }]),
      campaignLeads: vi.fn(async () => ({ items: [lead], next: null })),
      updateLeadVariables: vi.fn(async () => ({})) };
    const store = { linkRefsFor: vi.fn(async () => ({ [lead.id]: refA })) };
    expect(await linkRefSigner({ instantly, store, secret, enabled: true, now: () => NOW }).run()).toEqual({ signed: 1, waiting: 0 });
    const sent = instantly.updateLeadVariables.mock.calls[0][1];
    expect(claimsOf(sent.report_url)).toMatchObject({ c: '397001', r: refA });
    expect(sent.report_url.endsWith('/view')).toBe(true);
    expect(sent.report_lead).toMatch(/your agency ranks/);
  });
});
