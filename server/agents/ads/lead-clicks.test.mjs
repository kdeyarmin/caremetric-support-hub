import { describe, expect, it, vi } from 'vitest';
import { clicksFromRows, googleAdsClient } from './google.mjs';
import { accountDay, adsConfig, adsFeature, adsTeam } from './index.mjs';

// How each lead found the website, on the dashboard (owner, 2026-12-10): the Google ad behind a lead's gclid. On December 9, 2026 three
// county report requests came from the owner's search campaign: two on "home health market share" ($13.44 for its 2 clicks that day)
// and one on "hospice marketing" ($6.51).
const credentials = { clientId: 'client.apps', clientSecret: 'secret-0123456789', refreshToken: '1//refresh-token-0123456789', customerId: '3021386768' };
const gclidOne = 'CjwKCAiAleTYBhA6EiwA9YSDKTjR-one';
const gclidTwo = 'CjwKCAiAleTYBhA6EiwA9YSDKbbq-two';
const gclidHospice = 'CjwKCAiAleTYBhA6EiwA9YSDKWCv-hospice';
const click = (gclid, adGroupId, criterionId, adGroup, keyword, matchType = 'PHRASE') => ({
  clickView: { gclid, keyword: `customers/3021386768/adGroupCriteria/${adGroupId}~${criterionId}`, keywordInfo: { text: keyword, matchType } },
  campaign: { name: 'CareMetric Intel search: all five kinds' }, adGroup: { id: String(adGroupId), name: adGroup }, segments: { device: 'DESKTOP' },
});
const dayClicks = [
  click(gclidOne, 111, 2270645498123, 'Market data (all five kinds)', 'home health market share'),
  click(gclidTwo, 111, 2270645498123, 'Market data (all five kinds)', 'home health market share'),
  click(gclidHospice, 222, 312660044285, 'Hospice', 'hospice marketing'),
  // A click from a placement with no keyword, and a row whose gclid is not one.
  { clickView: { gclid: 'EAIaIQobChMIp_-azszGmAM' }, campaign: { name: 'CareMetric Intel search: all five kinds' }, adGroup: { id: '111', name: 'Market data (all five kinds)' } },
  { clickView: { gclid: "x' OR 1=1" }, campaign: { name: 'Elsewhere' } },
];
const dayKeywords = [
  { adGroup: { id: '111' }, adGroupCriterion: { criterionId: '2270645498123' }, metrics: { clicks: '2', costMicros: '13440000' } },
  { adGroup: { id: '222' }, adGroupCriterion: { criterionId: '312660044285' }, metrics: { clicks: '1', costMicros: '6510000' } },
  { adGroup: { id: '333' }, adGroupCriterion: { criterionId: '9' }, metrics: { clicks: '0', costMicros: '0' } },
];

describe('the Google ad behind a click', () => {
  it('names the campaign, ad group and keyword of each gclid, with what the keyword had that day', () => {
    const found = clicksFromRows({ clicks: dayClicks, keywords: dayKeywords });
    expect(found[gclidOne]).toEqual({ campaign: 'CareMetric Intel search: all five kinds', adGroup: 'Market data (all five kinds)', keyword: 'home health market share',
      matchType: 'PHRASE', device: 'DESKTOP', keywordClicks: 2, keywordCostCents: 1344 });
    expect(found[gclidTwo]).toEqual(found[gclidOne]);
    expect(found[gclidHospice]).toMatchObject({ adGroup: 'Hospice', keyword: 'hospice marketing', keywordClicks: 1, keywordCostCents: 651 });
    // No keyword is null, never guessed; a value that is not a gclid is not kept.
    expect(found['EAIaIQobChMIp_-azszGmAM']).toEqual({ campaign: 'CareMetric Intel search: all five kinds', adGroup: 'Market data (all five kinds)', keyword: null,
      matchType: null, device: null, keywordClicks: null, keywordCostCents: null });
    expect(Object.keys(found)).toHaveLength(4);
    expect(clicksFromRows()).toEqual({});
  });

  it('reads one day of clicks and that day\'s keyword costs, read only, and the account\'s time zone', async () => {
    const fetchImpl = vi.fn(async (url, init) => {
      if (String(url).includes('oauth2')) return new Response(JSON.stringify({ access_token: 'ya29.token' }));
      const { query } = JSON.parse(init.body);
      if (query.includes('FROM customer')) return new Response(JSON.stringify({ results: [{ customer: { timeZone: 'America/New_York' } }] }));
      return new Response(JSON.stringify({ results: query.includes('FROM click_view') ? dayClicks : dayKeywords }));
    });
    const client = googleAdsClient({ ...credentials, fetchImpl });
    expect(await client.accountTimeZone()).toBe('America/New_York');
    const day = await client.clickDay('2026-12-09');
    expect(day.day).toBe('2026-12-09');
    expect(day.clicks[gclidHospice].keyword).toBe('hospice marketing');
    const queries = fetchImpl.mock.calls.filter(([url]) => String(url).endsWith('googleAds:search')).map(([, init]) => JSON.parse(init.body).query);
    expect(queries.slice(1)).toEqual([
      "SELECT click_view.gclid, click_view.keyword, click_view.keyword_info.text, click_view.keyword_info.match_type, campaign.name, ad_group.id, ad_group.name, segments.device FROM click_view WHERE segments.date = '2026-12-09'",
      "SELECT ad_group.id, ad_group_criterion.criterion_id, metrics.clicks, metrics.cost_micros FROM keyword_view WHERE segments.date = '2026-12-09'",
    ]);
    // A day with no click asks nothing more.
    const quiet = vi.fn(async url => new Response(JSON.stringify(String(url).includes('oauth2') ? { access_token: 'ya29.token' } : {})));
    expect(await googleAdsClient({ ...credentials, fetchImpl: quiet }).clickDay('2026-12-08')).toEqual({ day: '2026-12-08', clicks: {} });
    expect(quiet.mock.calls.filter(([url]) => String(url).endsWith('googleAds:search'))).toHaveLength(1);
    await expect(client.clickDay("2026-12-09' OR 1=1")).rejects.toMatchObject({ code: 'google_invalid_request' });
    await expect(googleAdsClient({ fetchImpl }).clickDay('2026-12-09')).rejects.toMatchObject({ code: 'google_not_configured' });
  });

  it('files a moment under the account\'s day', () => {
    expect(accountDay('2026-12-09T22:37:07Z', 'America/New_York')).toBe('2026-12-09');
    expect(accountDay('2026-12-10T03:30:00Z', 'America/New_York')).toBe('2026-12-09');
    expect(accountDay('2026-12-10T03:30:00Z', 'UTC')).toBe('2026-12-10');
    expect(accountDay('not a time', 'America/New_York')).toBeNull();
    expect(accountDay('2026-12-10T03:30:00Z', 'Not/A_Zone')).toBeNull();
  });
});

describe('the leads\' Google clicks in the conversions run', () => {
  const task = { id: 't1', agentKey: 'social_manager', kind: 'ads.conversions', sourceKind: 'schedule', agent: { autonomy: 'act' } };
  function setup({ due = [], serverConversions = true, clickDay = async day => ({ day, clicks: clicksFromRows({ clicks: dayClicks, keywords: dayKeywords }) }) } = {}) {
    const store = { adsConversionCandidates: vi.fn(async () => []), adsConversionRecord: vi.fn(async () => true),
      leadAdClicksDue: vi.fn(async () => due), leadAdClickSave: vi.fn(async () => true) };
    const googleClient = { configured: true, createSearchCampaign: vi.fn(), accountTimeZone: vi.fn(async () => 'America/New_York'), clickDay: vi.fn(clickDay) };
    const settings = key => ({ 'ads.server_conversions': serverConversions })[key];
    const team = adsTeam({ ads: () => adsConfig({}, settings), features: new Set([adsFeature]), googleClient });
    const log = vi.fn();
    const handlers = team.handlers({ store, notifier: { send: vi.fn() }, model: { configured: false }, meta: { configured: { ads: false } }, linkedin: { configured: { ads: false } },
      social: {}, marketed: ['caremetric-intel'], log });
    return { store, googleClient, log, run: () => handlers['ads.conversions'](task) };
  }

  it('keeps what Google reported for each lead, one read of each day, and says when Google has no record yet', async () => {
    const h = setup({ due: [
      { id: 'l1', gclid: gclidOne, clickedAt: '2026-12-09T22:37:07Z' },
      { id: 'l2', gclid: gclidHospice, clickedAt: '2026-12-09T23:30:07Z' },
      { id: 'l3', gclid: 'CjwKCAiAleTYBhA6EiwA9YSDK-missing', clickedAt: '2026-12-10T03:51:49Z' },
    ] });
    expect((await h.run()).result).toEqual({ sent: 0, skipped: 0, failed: 0, adClicks: { found: 2, missing: 1 } });
    expect(h.googleClient.clickDay.mock.calls.map(([day]) => day)).toEqual(['2026-12-09']);
    expect(h.store.leadAdClickSave.mock.calls).toEqual([
      ['l1', { found: true, day: '2026-12-09', campaign: 'CareMetric Intel search: all five kinds', adGroup: 'Market data (all five kinds)', keyword: 'home health market share',
        matchType: 'PHRASE', device: 'DESKTOP', keywordClicks: 2, keywordCostCents: 1344 }],
      ['l2', expect.objectContaining({ found: true, keyword: 'hospice marketing', keywordCostCents: 651 })],
      ['l3', { found: false, day: '2026-12-09' }],
    ]);
  });

  it('looks clicks up even while leads are not reported to the ad platforms, and a refusal never stops the run', async () => {
    const off = setup({ serverConversions: false, due: [{ id: 'l1', gclid: gclidOne, clickedAt: '2026-12-09T22:37:07Z' }] });
    expect((await off.run()).result).toEqual({ skipped: 'off', adClicks: { found: 1, missing: 0 } });
    const refused = setup({ due: [{ id: 'l1', gclid: gclidOne, clickedAt: '2026-12-09T22:37:07Z' }],
      clickDay: async () => { throw Object.assign(new Error('no'), { code: 'google_permission' }); } });
    expect((await refused.run()).result).toEqual({ sent: 0, skipped: 0, failed: 0, adClicks: { found: 0, missing: 0, stopped: 'google_permission' } });
    expect(refused.store.leadAdClickSave).not.toHaveBeenCalled();
    expect(refused.log.mock.calls[0][0]).toContain('hub_ads_lead_clicks_stopped');
    // Nothing due: nothing asked of Google, and the run reads as before.
    const idle = setup();
    expect((await idle.run()).result).toEqual({ sent: 0, skipped: 0, failed: 0 });
    expect(idle.googleClient.accountTimeZone).not.toHaveBeenCalled();
  });
});
