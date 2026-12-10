import { describe, expect, it, vi } from 'vitest';
import { countyLinkDays, countyReportToken } from './county-link.mjs';
import { heldCampaign, linkRefLead, linkRefSigner, reportPathClaims, signedRecheckMs, syncOutreachLinkRefs } from './link-refs.mjs';

const campaign = { id: 'f00275f1-631f-4b7f-94e2-c121f78014a8', name: 'PA owners', status: 2, sequences: [] };
const lead = { id: '11111111-1111-4111-8111-111111111111', email: 'Ada@Valley.Example', payload: { state: 'PA', county_fips: '42003' } };

describe('Instantly lead references', () => {
  it('keeps the email, county and hand-built state, and nothing else about the person', () => {
    expect(linkRefLead(lead, campaign)).toEqual({
      leadId: lead.id, campaignId: campaign.id, campaignName: 'PA owners', email: 'ada@valley.example', countyFips: '42003', state: 'PA',
    });
    expect(linkRefLead({ id: lead.id, email: 'not-an-email' }, campaign)).toBeNull();
  });

  it('reads campaigns and leads and never writes to Instantly', async () => {
    const instantly = {
      configured: true,
      analytics: vi.fn(async () => ({ [campaign.id]: { name: 'PA owners', contacted: 4 } })),
      campaigns: vi.fn(async () => [campaign]),
      campaignLeads: vi.fn(async () => ({ items: [lead], next: null })),
      updateLeadVariables: vi.fn(),
      setOpenTracking: vi.fn(),
      updateSequences: vi.fn(),
    };
    const store = {
      outreachCampaignStats: vi.fn(async () => 1),
      outreachLinkRefCursor: vi.fn(async () => ({})),
      outreachLinkRefCursorSave: vi.fn(async () => {}),
      outreachLinkRefsEnsure: vi.fn(async rows => rows.length),
    };
    expect(await syncOutreachLinkRefs({ instantly, store })).toMatchObject({ leads: 1, emailedCampaigns: 1 });
    expect(store.outreachLinkRefsEnsure).toHaveBeenCalledWith([expect.objectContaining({ leadId: lead.id, email: 'ada@valley.example' })]);
    expect(store.outreachCampaignStats).toHaveBeenCalledWith([{ campaignId: campaign.id, campaignName: 'PA owners', emailed: 4 }]);
    expect(instantly.updateLeadVariables).not.toHaveBeenCalled();
    expect(instantly.setOpenTracking).not.toHaveBeenCalled();
    expect(instantly.updateSequences).not.toHaveBeenCalled();
  });
});

describe('signing each lead\'s report link with its reference', () => {
  const secret = 'x'.repeat(32);
  const at = Date.UTC(2026, 11, 10);
  const id = n => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`;
  const claimsOf = path => JSON.parse(Buffer.from(path.slice(1).split('.')[0], 'base64url').toString());
  const tx = { id: 'a878e21c-c8cc-4b20-baa3-c8742f6bfa62', name: 'Texas – Home health & hospice owners', status: 2 };
  const unsigned = countyReportToken({ countyFips: '48029', expires: 1_900_000_000 }, secret);
  const refA = 'AAAAAAAAAAAAAAAAAAAAAA';
  const refB = 'BBBBBBBBBBBBBBBBBBBBBB';
  const refC = 'CCCCCCCCCCCCCCCCCCCCCC';
  const variables = { firstName: 'Ada', email: 'ada@tx.example', county: 'Bexar', state: 'TX', ccn: 'E21523' };
  const harness = ({ campaigns = [tx], leads = {}, refs = {} } = {}) => {
    const instantly = {
      configured: true,
      campaigns: vi.fn(async () => campaigns),
      campaignLeads: vi.fn(async campaignId => ({ items: leads[campaignId] ?? [], next: null })),
      // Instantly keeps what it is sent: the next read of the lead carries its new link.
      updateLeadVariables: vi.fn(async (leadId, sent) => {
        const lead = Object.values(leads).flat().find(item => item.id === leadId);
        lead.payload = { ...lead.payload, ...sent };
        return {};
      }),
    };
    const store = { linkRefsFor: vi.fn(async ids => Object.fromEntries(ids.filter(leadId => refs[leadId]).map(leadId => [leadId, refs[leadId]]))) };
    return { instantly, store };
  };

  it('reads the county and reference a link carries', () => {
    expect(reportPathClaims(`/${unsigned}`)).toEqual({ fips: '48029', ref: null });
    expect(reportPathClaims(`/${countyReportToken({ countyFips: '12099', expires: 1_900_000_000, ref: refA }, secret)}`)).toEqual({ fips: '12099', ref: refA });
    expect(reportPathClaims('?state=FL&county=12099')).toEqual({ fips: '12099', ref: null });
    expect(reportPathClaims('?state=FL')).toEqual({ fips: null, ref: null });
    expect(reportPathClaims('')).toEqual({ fips: null, ref: null });
    expect(reportPathClaims('/not-a-token')).toEqual({ fips: null, ref: null });
  });

  it('signs a link that carries no reference, or another one, for the same county, and keeps the lead\'s other variables', async () => {
    const leads = { [tx.id]: [
      { id: id(1), status: 1, payload: { ...variables, report_path: `/${unsigned}` } },
      { id: id(2), status: 1, payload: { ...variables, county: 'Palm Beach', report_path: '?state=FL&county=12099' } },
      { id: id(3), status: 1, payload: { ...variables, report_path: `/${countyReportToken({ countyFips: '48085', expires: 1_900_000_000, ref: refA }, secret)}` } },
      { id: id(4), status: 1, payload: { ...variables, report_path: `/${countyReportToken({ countyFips: '48201', expires: 1_900_000_000, ref: refC }, secret)}` } },
    ] };
    const { instantly, store } = harness({ leads, refs: { [id(1)]: refA, [id(2)]: refB, [id(3)]: refA, [id(4)]: refC } });
    const signer = linkRefSigner({ instantly, store, secret, enabled: true, now: () => at });
    expect(await signer.run()).toEqual({ signed: 2, waiting: 0 });
    expect(store.linkRefsFor).toHaveBeenCalledWith([id(1), id(2), id(3), id(4)]);
    const [first, second] = instantly.updateLeadVariables.mock.calls;
    expect(first[0]).toBe(id(1));
    expect(first[1]).toEqual({ county: 'Bexar', state: 'TX', ccn: 'E21523', report_path: expect.stringMatching(/^\//) });
    expect(claimsOf(first[1].report_path)).toEqual({ v: 1, f: '48029', e: Math.floor(at / 1000) + countyLinkDays * 86_400, r: refA });
    expect(second[0]).toBe(id(2));
    expect(claimsOf(second[1].report_path)).toMatchObject({ f: '12099', r: refB });
    // Every lead is signed: the campaign is not read again until the recheck.
    expect(await signer.run()).toBeNull();
    expect(instantly.campaignLeads).toHaveBeenCalledTimes(1);
  });

  it('waits for a lead\'s reference, and leaves a link with no county', async () => {
    const leads = { [tx.id]: [
      { id: id(5), status: 1, payload: { ...variables, report_path: `/${unsigned}` } },
      { id: id(6), status: 1, payload: { ...variables, county: '', report_path: '?state=TX' } },
    ] };
    const refs = {};
    const { instantly, store } = harness({ leads, refs });
    let now = at;
    const signer = linkRefSigner({ instantly, store, secret, enabled: true, now: () => now });
    expect(await signer.run()).toEqual({ signed: 0, waiting: 1 });
    expect(instantly.updateLeadVariables).not.toHaveBeenCalled();
    refs[id(5)] = refA;
    now += 60_000;
    expect(await signer.run()).toEqual({ signed: 1, waiting: 0 });
    expect(instantly.updateLeadVariables).toHaveBeenCalledTimes(1);
    // A launch adds a lead later: read again once the recheck passes.
    leads[tx.id].push({ id: id(7), status: 1, payload: { ...variables, report_path: `/${unsigned}` } });
    refs[id(7)] = refB;
    now += signedRecheckMs - 1;
    await signer.run();
    expect(instantly.updateLeadVariables).toHaveBeenCalledTimes(1);
    now += 2;
    expect(await signer.run()).toEqual({ signed: 1, waiting: 0 });
    expect(instantly.updateLeadVariables.mock.calls[1][0]).toBe(id(7));
  });

  it('leaves the held batch, finished campaigns and finished leads, and stops at its limit', async () => {
    const done = { id: '7a91e577-0000-4000-8000-000000000001', name: 'Finished', status: 3 };
    const held = { id: heldCampaign, name: 'HOLD', status: 0 };
    const leads = {
      [tx.id]: [1, 2, 3, 4].map(n => ({ id: id(n), status: n === 4 ? 3 : 1, payload: { ...variables, report_path: `/${unsigned}` } })),
      [done.id]: [{ id: id(8), status: 1, payload: { report_path: `/${unsigned}` } }],
      [held.id]: [{ id: id(9), status: 1, payload: { report_path: `/${unsigned}` } }],
    };
    const refs = Object.fromEntries([1, 2, 3, 4, 8, 9].map(n => [id(n), `${'R'.repeat(21)}${n}`]));
    const { instantly, store } = harness({ campaigns: [done, held, tx], leads, refs });
    const signer = linkRefSigner({ instantly, store, secret, enabled: true, now: () => at, maxLeads: 2 });
    expect(await signer.run()).toEqual({ signed: 2, waiting: 1 });
    expect(instantly.campaignLeads).toHaveBeenCalledTimes(1);
    expect(instantly.updateLeadVariables.mock.calls.map(call => call[0])).toEqual([id(1), id(2)]);
    // The next run goes on where it stopped: the leads already signed are left.
    expect(await signer.run()).toEqual({ signed: 1, waiting: 0 });
    expect(instantly.updateLeadVariables.mock.calls.map(call => call[0])).toEqual([id(1), id(2), id(3)]);
    expect(await signer.run()).toBeNull();
  });

  it('stops at its time budget between pages, even when every lead it read was already signed', async () => {
    const signedPath = `/${countyReportToken({ countyFips: '48029', expires: 1_900_000_000, ref: refA }, secret)}`;
    const pages = [1, 2, 3, 4].map(n => ({ id: id(n), status: 1, payload: { ...variables, report_path: signedPath } }));
    const { instantly, store } = harness({ refs: Object.fromEntries(pages.map(lead => [lead.id, refA])) });
    let now = at;
    // Each page takes 40 seconds to read; four pages would be 160 seconds against a 90-second budget.
    instantly.campaignLeads.mockImplementation(async (campaignId, { after }) => {
      now += 40_000;
      const page = after === null ? 0 : Number(after);
      return { items: [pages[page]], next: page < 3 ? String(page + 1) : null };
    });
    const signer = linkRefSigner({ instantly, store, secret, enabled: true, now: () => now });
    expect(await signer.run()).toEqual({ signed: 0, waiting: 1 });
    expect(instantly.campaignLeads).toHaveBeenCalledTimes(3);
    // Stopped part-way, the campaign is read again on the next run rather than after the recheck.
    await signer.run();
    expect(instantly.campaignLeads.mock.calls.length).toBeGreaterThan(3);
    expect(instantly.updateLeadVariables).not.toHaveBeenCalled();
  });

  it('does nothing while County report attribution is off, or without the feed secret or the database\'s references', async () => {
    const { instantly, store } = harness({ leads: { [tx.id]: [{ id: id(1), status: 1, payload: { report_path: `/${unsigned}` } }] }, refs: { [id(1)]: refA } });
    expect(await linkRefSigner({ instantly, store, secret }).run()).toBeNull();
    expect(await linkRefSigner({ instantly, store, secret, enabled: () => false }).run()).toBeNull();
    expect(await linkRefSigner({ instantly, store, secret: 'short', enabled: true }).run()).toBeNull();
    expect(await linkRefSigner({ instantly, store: {}, secret, enabled: true }).run()).toBeNull();
    expect(instantly.campaigns).not.toHaveBeenCalled();
    // Turned on, the same lead is signed.
    expect(await linkRefSigner({ instantly, store, secret, enabled: () => true }).run()).toEqual({ signed: 1, waiting: 0 });
  });
});
