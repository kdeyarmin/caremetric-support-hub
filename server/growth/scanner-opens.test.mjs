import { describe, expect, it, vi } from 'vitest';
import { lastSentAt, scannerOpen, scannerWindowMs, withoutScannerOpens } from './scanner-opens.mjs';
import { pullCountyReportViews } from './county-views.mjs';
import { agencyReportLeadViewsFeature, growthReportViewsFeature, viewsHandlers } from './views.mjs';

const sent = '2026-12-16T13:00:12.000Z';
const at = seconds => new Date(Date.parse(sent) + seconds * 1000).toISOString();
const lead = (timestamp = sent) => ({ id: 'lead', status_summary: { lastStep: { step: '1', timestamp_executed: timestamp } } });
const refs = { AAAAAAAAAAAAAAAAAAAAAA: { lead: 'l1', email: 'one@example.org', campaign: 'c1' }, BBBBBBBBBBBBBBBBBBBBBB: { lead: 'l2', email: 'two@example.org', campaign: 'c1' } };
const store = (answer = refs) => ({ outreachLinkRefLeads: vi.fn(async () => answer) });
const instantly = (byEmail = {}) => ({ configured: true, lead: vi.fn(async ({ email }) => byEmail[email] ?? lead()) });

describe('a mail gateway\'s scan is not a report open', () => {
  it('treats an open from the send to twenty minutes after it as the scanner\'s', () => {
    expect(scannerOpen(at(3), sent)).toBe(true);
    expect(scannerOpen(at(18 * 60), sent)).toBe(true);
    expect(scannerOpen(at(scannerWindowMs / 1000), sent)).toBe(false);
    expect(scannerOpen(at(2.5 * 3600), sent)).toBe(false);
    // An open before this email went out was a person reading an earlier one.
    expect(scannerOpen(at(-60), sent)).toBe(false);
    expect(scannerOpen('not a time', sent)).toBe(false);
    expect(scannerOpen(at(3), null)).toBe(false);
  });

  it('reads when the lead\'s last email went out from Instantly\'s record', () => {
    expect(lastSentAt(lead())).toBe(sent);
    expect(lastSentAt({ status_summary: {} })).toBeNull();
    expect(lastSentAt({ status_summary: { lastStep: { timestamp_executed: 'yesterday' } } })).toBeNull();
    expect(lastSentAt(null)).toBeNull();
  });

  it('drops the scanners\' opens and keeps the ones a person made later, asking Instantly once a lead', async () => {
    const views = [
      { id: 1, ref: 'AAAAAAAAAAAAAAAAAAAAAA', viewed_at: at(3) },
      { id: 2, ref: 'AAAAAAAAAAAAAAAAAAAAAA', viewed_at: at(40) },
      { id: 3, ref: 'AAAAAAAAAAAAAAAAAAAAAA', viewed_at: at(2.5 * 3600) },
      { id: 4, ref: 'BBBBBBBBBBBBBBBBBBBBBB', viewed_at: at(50 * 60) },
    ];
    const db = store(), client = instantly();
    const out = await withoutScannerOpens(views, { store: db, instantly: client });
    expect(out).toEqual({ kept: [views[2], views[3]], scanners: 2, unchecked: 0 });
    expect(db.outreachLinkRefLeads).toHaveBeenCalledWith(['AAAAAAAAAAAAAAAAAAAAAA', 'BBBBBBBBBBBBBBBBBBBBBB']);
    expect(client.lead).toHaveBeenCalledTimes(2);
    expect(client.lead).toHaveBeenCalledWith(expect.objectContaining({ email: 'one@example.org', campaignId: 'c1' }));
  });

  it('keeps every open it cannot check, as before', async () => {
    const views = [{ id: 1, ref: 'AAAAAAAAAAAAAAAAAAAAAA', viewed_at: at(3) }, { id: 2, ref: 'CCCCCCCCCCCCCCCCCCCCCC', viewed_at: at(3) }];
    // The database lookup not deployed yet.
    const missing = { outreachLinkRefLeads: vi.fn(async () => { throw new Error('function private.outreach_link_ref_leads(unknown) does not exist'); }) };
    expect(await withoutScannerOpens(views, { store: missing, instantly: instantly() })).toEqual({ kept: views, scanners: 0, unchecked: 2 });
    // No lookup on the store, or Instantly not configured.
    expect(await withoutScannerOpens(views, { store: {}, instantly: instantly() })).toMatchObject({ kept: views, scanners: 0 });
    expect(await withoutScannerOpens(views, { store: store(), instantly: { configured: false } })).toMatchObject({ kept: views, scanners: 0 });
    // Instantly not answering for one lead; a reference with no lead (CCCC…) is kept unchecked.
    const flaky = { configured: true, lead: vi.fn(async () => { throw new Error('503'); }) };
    expect(await withoutScannerOpens(views, { store: store(), instantly: flaky })).toEqual({ kept: views, scanners: 0, unchecked: 2 });
    // A lead with no send on record yet.
    const unsent = instantly({ 'one@example.org': { status_summary: {} } });
    expect(await withoutScannerOpens(views, { store: store(), instantly: unsent })).toEqual({ kept: views, scanners: 0, unchecked: 2 });
  });

  it('asks Instantly about at most a page\'s worth of leads and keeps the rest unchecked', async () => {
    const views = [{ id: 1, ref: 'AAAAAAAAAAAAAAAAAAAAAA', viewed_at: at(3) }, { id: 2, ref: 'BBBBBBBBBBBBBBBBBBBBBB', viewed_at: at(3) }];
    const client = instantly();
    expect(await withoutScannerOpens(views, { store: store(), instantly: client, maxLookups: 1 })).toEqual({ kept: [views[1]], scanners: 1, unchecked: 1 });
    expect(client.lead).toHaveBeenCalledTimes(1);
  });

  it('stops asking Instantly after it fails to answer once, or when the time budget is spent', async () => {
    const views = [{ id: 1, ref: 'AAAAAAAAAAAAAAAAAAAAAA', viewed_at: at(3) }, { id: 2, ref: 'BBBBBBBBBBBBBBBBBBBBBB', viewed_at: at(3) }];
    const down = { configured: true, lead: vi.fn(async () => { throw new Error('timed out'); }) };
    expect(await withoutScannerOpens(views, { store: store(), instantly: down })).toEqual({ kept: views, scanners: 0, unchecked: 2 });
    expect(down.lead).toHaveBeenCalledTimes(1);
    let clock = 0;
    const slow = { configured: true, lead: vi.fn(async () => { clock += 61_000; return lead(); }) };
    expect(await withoutScannerOpens(views, { store: store(), instantly: slow, now: () => clock })).toEqual({ kept: [views[1]], scanners: 1, unchecked: 1 });
    expect(slow.lead).toHaveBeenCalledTimes(1);
  });

  it('stops when the run is cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const views = [{ id: 1, ref: 'AAAAAAAAAAAAAAAAAAAAAA', viewed_at: at(3) }];
    await expect(withoutScannerOpens(views, { store: store(), instantly: instantly(), signal: controller.signal })).rejects.toThrow();
  });
});

describe('the open feeds leave the scanners out', () => {
  it('records only a person\'s county report opens and still moves the cursor past the page', async () => {
    const db = { ...store(), countyReportViewsCursor: vi.fn(async () => 0), countyReportViewsRecord: vi.fn(async views => ({ recorded: views.length, ignored: 0 })) };
    const views = [
      { id: 7, ref: 'AAAAAAAAAAAAAAAAAAAAAA', county_fips: '48113', viewed_at: at(3) },
      { id: 8, ref: 'AAAAAAAAAAAAAAAAAAAAAA', county_fips: '48113', viewed_at: at(2.5 * 3600) },
    ];
    const pages = [{ views, next_after_id: 8 }];
    const feed = { configured: true, countyReportViews: vi.fn(async () => pages.shift() ?? { views: [], next_after_id: 8 }) };
    const out = await pullCountyReportViews({ enabled: true, feed, store: db, instantly: instantly() });
    expect(out).toMatchObject({ read: 2, recorded: 1, scanners: 1 });
    expect(db.countyReportViewsRecord).toHaveBeenCalledWith([{ id: 8, ref: 'AAAAAAAAAAAAAAAAAAAAAA', county_fips: '48113', viewed_at: views[1].viewed_at }], 8);
  });

  it('records only a person\'s agency report opens for a cold email lead', async () => {
    const coldScan = { id: 5, ref: 'AAAAAAAAAAAAAAAAAAAAAA', ccn: '457001', county_fips: null, setting: 'hospice', viewed_at: at(3) };
    const coldRead = { ...coldScan, id: 6, viewed_at: at(50 * 60) };
    const db = { ...store(), reportViewsCursor: vi.fn(async () => '0'), reportViewsRecord: vi.fn(async () => ({ recorded: 0, ignored: 0, firstViews: [] })),
      agencyReportLeadViewsRecord: vi.fn(async views => ({ recorded: views.length, ignored: 0 })) };
    const feed = { configured: true, reportViews: vi.fn(async () => ({ views: [coldScan, coldRead], next_after_id: 6 })) };
    const run = viewsHandlers({ growth: { store: db, views: { enabled: true, feed }, county: { instantly: instantly() } },
      features: new Set([growthReportViewsFeature, agencyReportLeadViewsFeature]) })['growth.views'];
    const result = await run({ id: 't', agentKey: 'marketing_manager', agent: { autonomy: 'propose' } });
    expect(result.result).toMatchObject({ read: 2, leadOpens: 1, leadScannerOpens: 1 });
    expect(db.agencyReportLeadViewsRecord).toHaveBeenCalledWith([{ id: 6, ref: coldRead.ref, ccn: '457001', viewed_at: coldRead.viewed_at }]);
  });
});
