import { describe, expect, it } from 'vitest';
import { assetIdFromLink, campaignResults, fatigue, intendedMarket, joinResults, learningsFrom, marketResults, rates, refreshPlan, scorecard } from './performance.mjs';

const id = n => `00000000-0000-4000-8000-00000000000${n}`;
const link = n => `https://cmcarebase.com/?utm_source=meta&utm_medium=paid&utm_campaign=creative-1&utm_content=${id(n)}#pricing`;
const week = (impressions, clicks, spendCents, frequency) => rates({ impressions, clicks, spendCents, results: 0, frequencyWeight: frequency * impressions });

describe('creative performance', () => {
  it('reads the asset id from an ad link\'s utm_content', () => {
    expect(assetIdFromLink(link(1))).toBe(id(1));
    expect(assetIdFromLink('https://cmcarebase.com/')).toBeNull();
    expect(assetIdFromLink('not a link')).toBeNull();
  });

  it('joins ad results to assets by utm_content across ads', () => {
    const overview = {
      ads: [{ id: 'ad1', copy: { link: link(1) } }, { id: 'ad2', copy: { link: link(1) } }, { id: 'ad3', copy: { link: 'https://cmcarebase.com/' } }],
      current: [{ adId: 'ad1', impressions: 1000, clicks: 20, spendCents: 1000, frequency: 2 }, { adId: 'ad2', impressions: 1000, clicks: 10, spendCents: 1000, frequency: 4 }],
      previous: [],
    };
    const joined = joinResults([{ platform: 'meta', overview }]);
    expect(joined.size).toBe(1);
    expect(joined.get(id(1))).toMatchObject({ ads: 2, current: { impressions: 2000, clicks: 30, frequency: 3, cpmCents: 1000 } });
  });

  it('calls an asset tired on two of three signals, never on one', () => {
    expect(fatigue({ current: week(2000, 20, 2400, 3.5), previous: week(2000, 40, 2000, 2) })).toEqual({ fatigued: true, signals: ['ctr_falling', 'frequency_high', 'cpm_rising'] });
    expect(fatigue({ current: week(2000, 20, 2000, 2), previous: week(2000, 40, 2000, 2) })).toEqual({ fatigued: false, signals: ['ctr_falling'] });
    expect(fatigue({ current: week(2000, 40, 2000, 3.4), previous: week(2000, 40, 2000, 2) }).fatigued).toBe(false);
    expect(fatigue({ current: week(500, 1, 2000, 9), previous: week(2000, 40, 2000, 2) }).fatigued).toBe(false);
  });

  it('retires tired assets, builds on winners and learns which patterns win', () => {
    const assets = [1, 2, 3].map(n => ({ id: id(n), product: 'carebase', platform: 'meta', placement: 'meta.feed_square', kind: 'static', layout: n === 1 ? 'checklist' : 'headline', hookType: n === 1 ? 'problem' : 'offer', headline: `H${n}` }));
    const results = new Map([
      [id(1), { current: week(3000, 90, 3000, 2), previous: week(3000, 90, 3000, 2), ads: 1 }],
      [id(2), { current: week(3000, 30, 3600, 3.6), previous: week(3000, 60, 3000, 2), ads: 1 }],
      [id(3), { current: week(3000, 45, 3000, 2), previous: week(0, 0, 0, 0), ads: 1 }],
    ]);
    const rows = scorecard(assets, results, [{ assetId: id(1), leads: 3, trials: 1 }]);
    expect(rows.find(row => row.id === id(1))).toMatchObject({ leads: 3, trials: 1, fatigued: false });
    const plan = refreshPlan(rows);
    expect(plan.retire.map(row => row.id)).toEqual([id(2)]);
    expect(plan.winners.map(row => row.id)).toEqual([id(1), id(3)]);
    const learned = learningsFrom(rows);
    expect(learned.find(item => item.kind === 'hook' && item.value === 'problem')).toMatchObject({ verdict: 'win', samples: 1 });
    expect(learned.find(item => item.kind === 'hook' && item.value === 'offer')?.verdict).toBe('lose');
    expect(learned.some(item => item.kind === 'format')).toBe(false);
  });

  describe('Intel results by intended market and campaign (#368)', () => {
    const intel = n => `https://caremetricintel.com/?utm_source=linkedin&utm_medium=paid_social&utm_campaign=intel-${n}&utm_content=${id(n)}`;
    const asset = (n, videoScope, extra = {}) => ({ id: id(n), product: 'caremetric-intel', platform: 'linkedin', placement: 'linkedin.video_vertical', kind: 'video', videoScope, ...extra });
    const assets = [asset(1, 'home_health'), asset(2, 'hospice'), asset(3, 'all_markets'), asset(4, undefined, { kind: 'static', placement: 'linkedin.feed_square' }),
      { id: id(5), product: 'carebase', platform: 'linkedin', placement: 'linkedin.feed_square', kind: 'static' }];
    const ad = (adId, adsetId, link, { landingPage = link, video = false } = {}) => ({ id: adId, adsetId, copy: { link: video ? null : link }, landingPage });
    const shown = (adId, impressions, spendCents, clicks = 10, results = 0) => ({ adId, impressions, clicks, spendCents, results, frequency: 2 });
    const overview = {
      adsets: [{ id: 'c1', name: 'Home health' }, { id: 'c2', name: 'Mixed' }, { id: 'c3', name: 'Released video' }, { id: 'c4', name: 'CareBase' },
        { id: 'c5', name: 'Quiet' }, { id: 'c6', name: 'Unread only' }, { id: 'c7', name: 'Old asset' }, { id: 'c8', name: 'Static' }],
      ads: [
        ad('a1', 'c1', intel(1), { video: true }),
        ad('a2', 'c2', intel(1), { video: true }), ad('a3', 'c2', intel(2), { video: true }),
        // The released video names no asset: Intel's by its destination, its market not known. Its campaign's unread ad joins it.
        ad('a4', 'c3', 'https://caremetricintel.com/?utm_source=linkedin&utm_campaign=intel-video', { video: true }), ad('a5', 'c3', null, { landingPage: null }),
        ad('a6', 'c4', `https://cmcarebase.com/?utm_content=${id(5)}`), ad('a7', 'c4', 'https://cmcarebase.com/signup'),
        ad('a8', 'c5', intel(3), { video: true }),
        ad('a9', 'c6', null, { landingPage: null }),
        ad('a10', 'c7', intel(9)),
        ad('a11', 'c8', intel(4)),
      ],
      current: [shown('a1', 4000, 9000, 40, 2), shown('a2', 1000, 2000), shown('a3', 1000, 3000), shown('a4', 2500, 5000, 30, 1), shown('a5', 500, 1000, 5),
        shown('a6', 9000, 9000), shown('a7', 9000, 9000), shown('a8', 0, 0), shown('a9', 700, 700), shown('a10', 100, 300), shown('a11', 2000, 1500)],
      previous: [],
    };

    it('takes the market the owner recorded on an Intel asset and never infers one', () => {
      expect(intendedMarket(asset(1, 'home_health'))).toBe('home_health');
      expect(intendedMarket(asset(3, 'all_markets'))).toBe('all_markets');
      for (const videoScope of [undefined, null, '', 'unknown', 'home_health,hospice', 'Home Health']) expect(intendedMarket(asset(1, videoScope))).toBe('unknown');
      expect(intendedMarket({ product: 'carebase', videoScope: 'home_health' })).toBeNull();
    });

    it('joins a video ad by its landing page only when asked, so the weekly refresh never acts on video ads', () => {
      const plain = joinResults([{ platform: 'linkedin', overview }]);
      expect([...plain.keys()].sort()).toEqual([id(4), id(5), id(9)]);
      const measured = joinResults([{ platform: 'linkedin', overview }], { landingPages: true });
      expect([...measured.keys()].sort()).toEqual([1, 2, 3, 4, 5, 9].map(id));
      expect(measured.get(id(1))).toMatchObject({ ads: 2, campaigns: ['linkedin:c1', 'linkedin:c2'], current: { impressions: 5000, spendCents: 11000 } });
      const rows = scorecard(assets, measured);
      expect(rows.map(row => [row.id, row.market, row.campaigns])).toEqual([
        [id(1), 'home_health', ['linkedin:c1', 'linkedin:c2']], [id(2), 'hospice', ['linkedin:c2']], [id(3), 'all_markets', ['linkedin:c5']],
        [id(4), 'unknown', ['linkedin:c8']], [id(5), null, ['linkedin:c4']]]);
    });

    it('reports each Intel campaign of the week with its market, overlap and unknown explicit, and why an ad names no asset', () => {
      const campaigns = campaignResults([{ platform: 'linkedin', overview }], assets);
      expect(campaigns.map(row => [row.campaignId, row.market, row.markets, row.ads, row.spendCents, row.unattributed.ads, row.unattributed.reasons])).toEqual([
        ['c1', 'home_health', ['home_health'], 1, 9000, 0, {}],
        ['c3', 'unknown', [], 2, 6000, 2, { no_asset_id: 1, no_link_read: 1 }],
        ['c2', 'overlap', ['home_health', 'hospice'], 2, 5000, 0, {}],
        ['c8', 'unknown', [], 1, 1500, 0, {}],
        ['c7', 'unknown', [], 1, 300, 1, { asset_not_live: 1 }],
      ]);
      expect(campaigns.find(row => row.campaignId === 'c3')).toMatchObject({ name: 'Released video', assetIds: [], hosts: ['caremetricintel.com'],
        impressions: 3000, clicks: 35, results: 1, attributed: { ads: 0, spendCents: 0 }, unattributed: { impressions: 3000, spendCents: 6000, results: 1 } });
      expect(campaigns.find(row => row.campaignId === 'c8')).toMatchObject({ marketNotRecorded: true, assetIds: [id(4)] });
      // CareBase's campaign, a campaign with no activity this week and one whose only ad could not be read are not Intel's to report.
      expect(campaigns.some(row => ['c4', 'c5', 'c6'].includes(row.campaignId))).toBe(false);
      expect(campaignResults([{ platform: 'meta', overview: null }], assets)).toEqual([]);
    });

    it('totals Intel by market, the unattributed under market not recorded, and counts overlapping campaigns', () => {
      const measured = joinResults([{ platform: 'linkedin', overview }], { landingPages: true });
      const rows = scorecard(assets, measured, [{ assetId: id(1), leads: 4, trials: 2 }, { assetId: id(5), leads: 9, trials: 9 }]);
      const campaigns = campaignResults([{ platform: 'linkedin', overview }], assets);
      const { markets, overlapCampaigns } = marketResults(rows, campaigns);
      expect(overlapCampaigns).toBe(1);
      expect(markets.map(row => [row.market, row.assets, row.unattributedAds, row.impressions, row.spendCents, row.leads, row.trials])).toEqual([
        ['all_markets', 1, 0, 0, 0, 0, 0],
        ['home_health', 1, 0, 5000, 11000, 4, 2],
        ['hospice', 1, 0, 1000, 3000, 0, 0],
        ['unknown', 1, 3, 5100, 7800, 0, 0],
      ]);
    });
  });
});
