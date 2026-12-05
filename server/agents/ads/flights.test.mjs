import { describe, expect, it, vi } from 'vitest';
import { adTargets, adsConfig, adsFeature, adsTeam, campaignWindow, failingPlatforms, flightAttempts, flightBudget, leastFlightDays, reachFeature, rosterTargets, takesFlight } from './index.mjs';
import { handoverFeature } from '../handover.mjs';

// Ad budget flights (Settings → Paid ads → "Run each month's campaign as a short flight", 2026-11-16): the month's number spent in one
// campaign over a few days at no less than the platform's least daily budget, ending on its own.
const monday = () => new Date('2026-11-16T14:20:00Z');
const task = over => ({ id: 't1', agentKey: 'social_manager', kind: 'ads.plan', sourceKind: 'schedule', agent: { autonomy: 'propose' }, ...over });
const settingsOf = values => key => ({ 'ads.monthly_budget_cents': 5000, 'ads.flight_days': 10, 'ads.meta_audience_id': '1234567', ...values })[key];
const googlePlan = { headlines: ['Referral sources in one place', 'Plan visits by county', 'Free county report', 'See Who Serves Each County', 'See Competitor Star Ratings', 'Start a 30-Day Free Trial', 'No Credit Card Needed to Start', 'A Marketing CRM for Healthcare', 'Walk Into Every Visit Prepared', 'Physician & Hospital Insights'], descriptions: ['See which physicians and hospitals in your county matter, using Medicare data.', 'CareMetric Intel brings territory analysis and a marketing CRM into one place.', 'See where your agency stands.'],
  keywords: ['home health crm', 'hospice marketing', 'home health marketing software', 'referral source tracking', 'hospice referral tracking', 'nursing home referral sources', 'skilled nursing marketing', 'assisted living marketing software', 'assisted living referral sources', 'personal care home marketing', 'healthcare referral crm', 'physician liaison software', 'hospice market report', 'home health competitor analysis', 'healthcare territory mapping'].map(text => ({ text, match: 'PHRASE' })), negatives: ['jobs'] };
const token = 'e'.repeat(64);
const metaAsset = '33333333-3333-4333-8333-333333333333';
const asset = platform => ({ id: metaAsset, token, product: 'caremetric-intel', platform, placement: platform === 'meta' ? 'meta.feed_square' : 'linkedin.single_image', kind: 'static',
  headline: 'Where does your agency rank?', primaryText: 'CareMetric Intel shows your county\'s home health market from Medicare data, free for your agency.', description: 'Free county report',
  cta: 'Get your report', landingUrl: `https://www.caremetricintel.com/county-report?utm_source=meta&utm_medium=paid&utm_campaign=creative-1&utm_content=${metaAsset}`, overlay: {} });
const trusted = { autonomy: 'act', config: { auto_approve_kinds: ['social.campaign_create', 'social.google_campaign'] } };

function setup({ values = {}, linkedinConnected = true, metaConnected = true, googleConfigured = false, proposed = () => false, history = [], handover = false, status = 'proposed', refusals = undefined, clock = monday, reach = false } = {}) {
  const store = {
    socialCampaignProposed: vi.fn(async (kind, target) => proposed(target)), adsMonthCampaigns: vi.fn(async () => history), proposeAction: vi.fn(async input => ({ id: `a-${input.targetId}`, created: true, status })),
    actionTrusted: vi.fn(async () => true), adsLaunchReserve: vi.fn(async (id, execution, daily, least, days) => ({ reserved: true, dailyBudgetCents: daily, days })),
    adsLaunchRelease: vi.fn(async () => true), creativeLiveAssets: vi.fn(async () => (await Promise.all(['meta', 'linkedin'].map(platform => creative.approved({ platform })))).flat().map(item => ({ ...item, status: 'approved' }))),
    ...(refusals === undefined ? {} : { adsPlatformRefusals: vi.fn(async () => refusals) }),
  };
  const notifier = { send: vi.fn(async () => [{ channel: 'email', delivery: 'sent' }]) };
  const model = { configured: true, run: vi.fn(async () => ({ outcome: 'completed', output: googlePlan })) };
  const meta = { configured: { ads: metaConnected, pages: true }, createCampaign: vi.fn(async () => ({ campaignId: '601', adsetId: '602' })), startCampaign: vi.fn(async () => ({ started: true })),
    createAd: vi.fn(async () => ({ id: '603', creativeId: '604' })) };
  const linkedin = { configured: { ads: linkedinConnected, page: true }, createCampaign: vi.fn(async () => ({ campaignGroupId: '701', campaignId: '702' })), startCampaign: vi.fn(async () => ({ started: true })) };
  const googleClient = { configured: googleConfigured, createSearchCampaign: vi.fn(async () => ({ campaign: 'customers/1/campaigns/5' })) };
  const creative = { approved: vi.fn(async ({ platform }) => (platform === 'meta' ? [asset('meta')] : [])), live: vi.fn(async () => true) };
  const team = adsTeam({ ads: () => adsConfig({}, settingsOf(values)), features: new Set([adsFeature, ...(handover ? [handoverFeature] : []), ...(reach ? [reachFeature] : [])]), googleClient });
  const handlers = team.handlers({ store, notifier, model, meta, linkedin, social: { maxDailyBudgetCents: 0 }, marketed: ['caremetric-intel'], creative, publicOrigin: 'https://help.caremetric.ai', log: () => {} });
  const executors = team.executors({ meta, linkedin, social: { maxDailyBudgetCents: 0 }, notifier, store, creative, publicOrigin: 'https://help.caremetric.ai', log: () => {}, now: clock });
  return { store, notifier, model, meta, linkedin, googleClient, creative, handlers, executors };
}

describe('a flight\'s budget', () => {
  it('spends the month\'s number over about the days asked, never below the platform\'s least a day, so a small number runs fewer days', () => {
    const fifty = { monthlyBudgetCents: 5000, maxDailyBudgetCents: 0, flightDays: 10 };
    expect(flightBudget(fifty, 'meta')).toEqual({ dailyBudgetCents: 500, days: 10 });
    expect(flightBudget(fifty, 'google')).toEqual({ dailyBudgetCents: 500, days: 10 });
    expect(flightBudget(fifty, 'linkedin')).toBeNull();
    expect(flightBudget({ ...fifty, monthlyBudgetCents: 10000 }, 'linkedin')).toEqual({ dailyBudgetCents: 1000, days: 10 });
    expect(flightBudget({ ...fifty, monthlyBudgetCents: 10000 }, 'linkedin', 9)).toBeNull();
    expect(flightBudget({ ...fifty, monthlyBudgetCents: 90000 }, 'meta')).toEqual({ dailyBudgetCents: 9000, days: 10 });
    // Never past the month, nor above the daily ad-set limit; too few days, or a limit below the platform's least, is no flight.
    expect(flightBudget(fifty, 'meta', 4)).toEqual({ dailyBudgetCents: 500, days: 4 });
    expect(flightBudget(fifty, 'meta', leastFlightDays - 1)).toBeNull();
    expect(flightBudget({ ...fifty, maxDailyBudgetCents: 400 }, 'meta')).toBeNull();
    expect(flightBudget({ ...fifty, monthlyBudgetCents: 90000, maxDailyBudgetCents: 3000 }, 'meta')).toEqual({ dailyBudgetCents: 3000, days: 10 });
    expect(flightBudget({ ...fifty, monthlyBudgetCents: 2500 }, 'linkedin')).toBeNull();
    for (const off of [{ ...fifty, flightDays: 0 }, { ...fifty, monthlyBudgetCents: 0 }]) expect(flightBudget(off, 'meta')).toBeNull();
  });

  it('ends on its own after its last day, Eastern, and never past the month', () => {
    expect(campaignWindow(monday(), 10)).toMatchObject({ days: 10, lastDay: '2026-11-25', endsAt: new Date('2026-11-26T04:59:59.000Z') });
    expect(campaignWindow(monday(), 30)).toMatchObject({ days: 15, lastDay: '2026-11-30', endsAt: new Date('2026-12-01T04:59:59.000Z') });
    expect(campaignWindow(monday())).toMatchObject({ days: 15, lastDay: '2026-11-30' });
  });

  it('reads the setting: 3 to 30 days, anything else off', () => {
    for (const [value, days] of [[10, 10], [3, 3], [30, 30], [2, 0], [31, 0], [null, 0], ['10', 0]]) expect(adsConfig({}, settingsOf({ 'ads.flight_days': value })).flightDays, String(value)).toBe(days);
  });
});

describe('the monthly plan with flights on', () => {
  it('at $50 a month, which spread a thirtieth a day fits no platform, proposes one flight that can run', async () => {
    const spread = setup({ values: { 'ads.flight_days': null } });
    const nothing = await spread.handlers['ads.plan'](task(), { now: monday });
    expect(nothing.result).toMatchObject({ proposed: 0, skipped: { budget_too_small: 3 } });

    const h = setup();
    const done = await h.handlers['ads.plan'](task(), { now: monday });
    const proposals = h.store.proposeAction.mock.calls.map(([item]) => item);
    expect(proposals.map(item => [item.targetId, item.input.dailyBudgetCents, item.input.flightDays])).toEqual([['meta:caremetric-intel:2026-11', 500, 10]]);
    expect(proposals[0].preview).toContain('A flight: $5.00 a day for 10 days ($50.00 of your monthly $50.00), then it ends on its own.');
    expect(proposals[0].preview).toContain('It ends on its own 10 days after it is created (today counted), so start it the day you approve it.');
    expect(done.result).toMatchObject({ proposed: 1, skipped: { linkedin_budget_minimum: 1, flight_taken: 1 } });
    const funded = setup({ values: { 'ads.monthly_budget_cents': 10000 } });
    await funded.handlers['ads.plan'](task(), { now: monday });
    expect(funded.store.proposeAction.mock.calls.map(([item]) => [item.targetId, item.input.dailyBudgetCents, item.input.flightDays])).toEqual([['linkedin:caremetric-intel:2026-11', 1000, 10]]);
    expect(h.model.run).not.toHaveBeenCalled();

    // LinkedIn not connected: Meta carries it, $5 a day for 10 days.
    const meta = setup({ linkedinConnected: false });
    await meta.handlers['ads.plan'](task(), { now: monday });
    expect(meta.store.proposeAction.mock.calls.map(([item]) => [item.targetId, item.input.dailyBudgetCents, item.input.flightDays])).toEqual([['meta:caremetric-intel:2026-11', 500, 10]]);
  });

  it('plans only on the platforms the owner chose (owner decision 2026-12-05: Google search only)', async () => {
    expect(adsConfig({}, settingsOf({})).platforms).toEqual(['linkedin', 'meta', 'google']);
    expect(adsConfig({}, settingsOf({ 'ads.platforms': ['google'] })).platforms).toEqual(['google']);
    expect(adsConfig({}, settingsOf({ 'ads.platforms': ['meta', 'tiktok'] })).platforms).toEqual(['meta']);
    // With LinkedIn and Meta connected and $100 a month, the flight went to LinkedIn; with Google alone, neither is planned.
    const h = setup({ values: { 'ads.monthly_budget_cents': 10000, 'ads.platforms': ['google'] }, googleConfigured: true });
    const done = await h.handlers['ads.plan'](task(), { now: monday });
    expect(done.result.skipped).toMatchObject({ linkedin_not_chosen: 1, meta_not_chosen: 1 });
    const targets = h.store.proposeAction.mock.calls.map(([item]) => item.targetId);
    expect(targets.every(target => target.startsWith('google:'))).toBe(true);
    // An empty list plans nothing at all.
    const none = setup({ values: { 'ads.monthly_budget_cents': 10000, 'ads.platforms': [] }, googleConfigured: true });
    const nothing = await none.handlers['ads.plan'](task(), { now: monday });
    expect(none.store.proposeAction).not.toHaveBeenCalled();
    expect(nothing.result.skipped).toMatchObject({ linkedin_not_chosen: 1, meta_not_chosen: 1, google_not_chosen: 1 });
  });

  it('never a second campaign in a month that already has one, and never a Google flight without the API to end it', async () => {
    const taken = setup({ history: [{ kind: 'social.campaign_create', targetId: 'meta:caremetric-intel:2026-11', status: 'proposed', flight: true }] });
    const done = await taken.handlers['ads.plan'](task(), { now: monday });
    expect(taken.store.adsMonthCampaigns).toHaveBeenCalledWith('2026-11');
    expect(taken.store.socialCampaignProposed).not.toHaveBeenCalled();
    expect(taken.store.proposeAction).not.toHaveBeenCalled();
    expect(done.result.skipped).toMatchObject({ flight_this_month: 2 });

    const googleOnly = setup({ linkedinConnected: false, metaConnected: false });
    const none = await googleOnly.handlers['ads.plan'](task(), { now: monday });
    expect(googleOnly.store.proposeAction).not.toHaveBeenCalled();
    expect(none.result.skipped).toMatchObject({ flight_does_not_fit: 1 });
    const online = setup({ linkedinConnected: false, metaConnected: false, googleConfigured: true });
    await online.handlers['ads.plan'](task(), { now: monday });
    expect(online.store.proposeAction.mock.calls.map(([item]) => [item.kind, item.input.dailyBudgetCents, item.input.flightDays])).toEqual([['social.google_campaign', 500, 10]]);
  });

  it('counts a campaign made on a platform since disconnected, and a flight turned down, but not a proposal that never became a campaign', async () => {
    const plan = async options => { const h = setup(options); const done = await h.handlers['ads.plan'](task(), { now: monday });
      return { done, proposed: h.store.proposeAction.mock.calls.map(([item]) => [item.targetId, item.input.flightDays]) }; };
    // A LinkedIn flight was created, then LinkedIn was disconnected: no Meta flight beside it.
    const created = await plan({ linkedinConnected: false, history: [{ kind: 'social.campaign_create', targetId: 'linkedin:caremetric-intel:2026-11', status: 'executed', flight: true }] });
    expect(created.proposed).toEqual([]);
    expect(created.done.result.skipped).toMatchObject({ linkedin_not_connected: 1, flight_this_month: 2 });
    // So does a campaign paced over the month that was created before flights were switched on, and a flight the owner turned down.
    for (const item of [{ status: 'executed', flight: false }, { status: 'rejected', flight: true }, { status: 'approved', flight: true }]) {
      const result = await plan({ history: [{ kind: 'social.campaign_create', targetId: 'meta:caremetric-intel:2026-11', ...item }] });
      expect(result.proposed, JSON.stringify(item)).toEqual([]);
    }
    // A proposal paced over the month that was refused, turned down or is still waiting never became a campaign (it is refused when it is
    // created while flights are on), and a flight that failed or expired never ran: each leaves the month's flight free, on the same target.
    for (const item of [{ status: 'failed', flight: false }, { status: 'rejected', flight: false }, { status: 'proposed', flight: false }, { status: 'failed', flight: true }, { status: 'expired', flight: true }]) {
      const result = await plan({ linkedinConnected: false, history: [{ kind: 'social.campaign_create', targetId: 'meta:caremetric-intel:2026-11', ...item }] });
      expect(result.proposed, JSON.stringify(item)).toEqual([['meta:caremetric-intel:2026-11', 10]]);
    }
    // Flights off: the plan keeps its one-proposal-per-campaign rule and never reads the month's list.
    const spread = setup({ values: { 'ads.flight_days': null } });
    await spread.handlers['ads.plan'](task(), { now: monday });
    expect(spread.store.adsMonthCampaigns).not.toHaveBeenCalled();
    expect(spread.store.socialCampaignProposed).toHaveBeenCalled();
    // A list that could not be read proposes no flight.
    const unread = await plan({ history: null });
    expect(unread.proposed).toEqual([]);
    expect(unread.done.result).toEqual({ proposed: 0, skipped: { flight_history_unread: 1 } });
  });

  it('under the hand-over, prefers the campaign that would start on its own with approved creative', async () => {
    const h = setup({ handover: true, status: 'auto_approved' });
    await h.handlers['ads.plan'](task({ agent: trusted }), { now: monday });
    // LinkedIn has no approved creative that fits, Meta does: Meta carries the flight and starts on its own.
    const [only, ...rest] = h.store.proposeAction.mock.calls.map(([item]) => item);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ targetId: 'meta:caremetric-intel:2026-11', input: { dailyBudgetCents: 500, flightDays: 10, firstAd: { creativeAssetId: metaAsset } } });
    expect(only.preview).toContain('runs until 2026-11-25');
  });
});

describe('December-only LinkedIn test', () => {
  const clock = () => new Date('2026-12-01T14:20:00Z');
  const options = { values: { 'ads.monthly_budget_cents': 10000, 'growth.roster_states': ['PA'], 'ads.linkedin_intel_identity': '561614589:147049306' }, clock, reach: true, handover: true, status: 'auto_approved', googleConfigured: true };
  const make = (extra = {}) => {
    const h = setup({ ...options, ...extra });
    h.linkedin.advertisingReadiness = vi.fn(async () => ({ ready: true, inventory: { clear: true }, account: { ready: true, organizationMatches: true, accountId: '561614589', organizationId: '147049306' } }));
    h.creative.approved.mockImplementation(async ({ platform }) => [asset(platform)]);
    return h;
  };
  it('holds the December flight even when static creative, targeting, budget and readiness were previously approved', async () => {
    const h = make();
    const result = await h.handlers['ads.plan'](task({ agent: trusted }), { now: clock });
    expect(result.result).toMatchObject({ skipped: 'december_linkedin_video_required', linkedinReadiness: { ready: true } });
    expect(h.store.proposeAction).not.toHaveBeenCalled();
    expect(h.store.adsLaunchReserve).not.toHaveBeenCalled();
    expect(h.linkedin.createCampaign).not.toHaveBeenCalled();
    expect(h.meta.createCampaign).not.toHaveBeenCalled();
    expect(h.googleClient.createSearchCampaign).not.toHaveBeenCalled();
  });
  it('blocks an already automatically approved December static proposal before reservation or provider writes', async () => {
    const h = make();
    const input = { product: 'caremetric-intel', platform: 'linkedin', name: 'Test', dailyBudgetCents: 1000, flightDays: 10,
      linkedinPaidIdentity: '561614589:147049306', linkedinAudience: 'pa-healthcare-executive-marketing-v1',
      firstAd: { creativeAssetId: metaAsset, imageUrl: 'https://help.caremetric.ai/api/creative/a/' + token + '.png' } };
    await expect(h.executors['social.campaign_create']({ id: 'obsolete', autoApproved: true, targetId: 'linkedin:caremetric-intel:2026-12', input })).rejects.toMatchObject({ code: 'december_linkedin_video_required' });
    expect(h.store.adsLaunchReserve).not.toHaveBeenCalled();
    expect(h.linkedin.createCampaign).not.toHaveBeenCalled();
    expect(h.linkedin.startCampaign).not.toHaveBeenCalled();
  });
  it('never falls back when readiness, inventory, approval, creative or history blocks the flight', async () => {
    for (const extra of [{}, { history: [{ status: 'failed', flight: true }] }, { handover: false }]) {
      const h = make(extra);
      if (!extra.history && extra.handover !== false) h.linkedin.advertisingReadiness.mockResolvedValue({ ready: true, inventory: { clear: false } });
      await h.handlers['ads.plan'](task({ agent: trusted }), { now: clock });
      expect(h.store.proposeAction).not.toHaveBeenCalled();
    }
    const missing = make();
    missing.creative.approved.mockResolvedValue([]);
    await missing.handlers['ads.plan'](task({ agent: trusted }), { now: clock });
    expect(missing.store.proposeAction).not.toHaveBeenCalled();
  });
  it('never uses a legacy or mismatched paid account for December', async () => {
    const missing = make({ values: { ...options.values, 'ads.linkedin_intel_identity': '' } });
    await missing.handlers['ads.plan'](task({ agent: trusted }), { now: clock });
    expect(missing.store.proposeAction).not.toHaveBeenCalled();
    const wrong = make();
    wrong.linkedin.advertisingReadiness.mockResolvedValue({ ready: true, inventory: { clear: true }, account: { ready: true, organizationMatches: true, accountId: '559389115', organizationId: '111034576' } });
    await wrong.handlers['ads.plan'](task({ agent: trusted }), { now: clock });
    expect(wrong.store.proposeAction).not.toHaveBeenCalled();
    expect(adsConfig({}, settingsOf({ 'ads.linkedin_intel_identity': '561614589:147049306', 'ads.linkedin_conversion_id': '123456' })).linkedinConversionId).toBe('');
  });
  it('refuses stale Meta and Google actions and manual LinkedIn drafts at execution', async () => {
    const h = make();
    const input = { product: 'caremetric-intel', name: 'Test', dailyBudgetCents: 1000, flightDays: 10 };
    await expect(h.executors['social.campaign_create']({ id: 'stale', autoApproved: true, targetId: 'linkedin:caremetric-intel:2026-12', input: { ...input, platform: 'linkedin', linkedinPaidIdentity: '561614589:147049306', firstAd: {} } })).rejects.toMatchObject({ code: 'december_linkedin_preflight' });
    expect(h.store.adsLaunchReserve).not.toHaveBeenCalled();
    await expect(h.executors['social.campaign_create']({ id: 'm', autoApproved: true, targetId: 'meta:caremetric-intel:2026-12', input: { ...input, platform: 'meta' } })).rejects.toMatchObject({ code: 'december_linkedin_preflight' });
    await expect(h.executors['social.google_campaign']({ id: 'g', autoApproved: true, input })).rejects.toMatchObject({ code: 'budget_changed' });
    await expect(h.executors['social.campaign_create']({ id: 'l', input: { ...input, platform: 'linkedin' } })).rejects.toMatchObject({ code: 'december_linkedin_preflight' });
    expect(h.meta.createCampaign).not.toHaveBeenCalled();
    expect(h.googleClient.createSearchCampaign).not.toHaveBeenCalled();
    expect(h.linkedin.createCampaign).not.toHaveBeenCalled();
  });
});

describe('LinkedIn readiness', () => {
  it('records read-only readiness even on a non-planning day and blocks paid campaign writes', async () => {
    const h = setup({ values: { 'ads.monthly_budget_cents': 10000 } });
    h.linkedin.advertisingReadiness = vi.fn(async () => ({ ready: false, code: 'linkedin_account_not_ready', account: { holds: ['BILLING_HOLD'] } }));
    const daily = await h.handlers['ads.plan'](task(), { now: () => new Date('2026-11-17T14:20:00Z') });
    expect(daily.result).toMatchObject({ skipped: 'not_monday', linkedinReadiness: { ready: false, account: { holds: ['BILLING_HOLD'] } } });
    expect(h.store.proposeAction).not.toHaveBeenCalled();
    await expect(h.executors['social.campaign_create']({ id: 'a2', input: { platform: 'linkedin', product: 'caremetric-intel', name: 'Intel prospecting', dailyBudgetCents: 1000, flightDays: 10 } }))
      .rejects.toMatchObject({ code: 'linkedin_account_not_ready' });
    expect(h.linkedin.createCampaign).not.toHaveBeenCalled();
  });
  it('allows a verified reconnection to recover from a historical permission refusal', async () => {
    const h = setup({ values: { 'ads.monthly_budget_cents': 10000 }, refusals: { refusals: [{ platform: 'linkedin', code: 'linkedin_permission', at: '2026-11-16T13:00:00Z' }], reconnected: {} } });
    h.linkedin.advertisingReadiness = vi.fn(async () => ({ ready: true, code: null }));
    const done = await h.handlers['ads.plan'](task(), { now: monday });
    expect(done.result.linkedinReadiness).toEqual({ ready: true, code: null });
    expect(h.store.proposeAction.mock.calls.map(([item]) => item.targetId)).toEqual(['linkedin:caremetric-intel:2026-11']);
  });
});

describe('creating a flight', () => {
  const metaFlight = { platform: 'meta', product: 'caremetric-intel', name: 'CareMetric Intel retargeting 2026-11', dailyBudgetCents: 500, audienceId: '1234567', flightDays: 10 };
  it('creates the owner\'s approved flight paused with its last day, so it ends on its own even if started later', async () => {
    const h = setup();
    expect(await h.executors['social.campaign_create']({ id: 'a1', input: metaFlight })).toEqual({ created: true, campaignId: '601', adsetId: '602' });
    expect(h.meta.createCampaign).toHaveBeenCalledWith({ name: metaFlight.name, dailyBudgetCents: 500, audienceId: '1234567', endAt: '2026-11-26T04:59:59.000Z' });
    const linked = { platform: 'linkedin', product: 'caremetric-intel', name: 'Intel prospecting', dailyBudgetCents: 1000, flightDays: 10 };
    await expect(h.executors['social.campaign_create']({ id: 'a2', input: { ...linked, flightDays: 5 } })).rejects.toMatchObject({ code: 'budget_changed' });
    expect(h.linkedin.createCampaign).not.toHaveBeenCalled();
    const funded = setup({ values: { 'ads.monthly_budget_cents': 10000 } });
    await funded.executors['social.campaign_create']({ id: 'a2', input: linked });
    expect(funded.linkedin.createCampaign).toHaveBeenCalledWith({ name: 'Intel prospecting', dailyBudgetCents: 1000, totalBudgetCents: 10000, startAt: '2026-11-16T15:20:00.000Z', endAt: '2026-11-26T04:59:59.000Z' });
    const google = setup({ googleConfigured: true });
    await google.executors['social.google_campaign']({ id: 'a3', input: { product: 'caremetric-intel', name: 'Intel search', dailyBudgetCents: 500, finalUrl: 'https://www.caremetricintel.com/county-report', plan: googlePlan, flightDays: 10 } });
    expect(google.googleClient.createSearchCampaign.mock.calls[0][0]).toMatchObject({ dailyBudgetCents: 500, endDate: '2026-11-25' });
    expect(google.googleClient.createSearchCampaign.mock.calls[0][0].live).toBeUndefined();
  });

  it('refuses a flight the limits no longer allow, and a campaign of the other kind', async () => {
    const h = setup();
    for (const input of [{ ...metaFlight, dailyBudgetCents: 600 }, { ...metaFlight, flightDays: 11 }, { ...metaFlight, flightDays: 2 }, { ...metaFlight, flightDays: '10' }]) {
      await expect(h.executors['social.campaign_create']({ id: 'a1', input }), JSON.stringify(input)).rejects.toMatchObject({ code: 'budget_changed' });
    }
    // Flights switched off since it was approved; a campaign spread over the month while flights are on.
    await expect(setup({ values: { 'ads.flight_days': null } }).executors['social.campaign_create']({ id: 'a1', input: metaFlight })).rejects.toMatchObject({ code: 'budget_changed' });
    const { flightDays, ...spread } = metaFlight; void flightDays;
    await expect(setup({ values: { 'ads.monthly_budget_cents': 90000 } }).executors['social.campaign_create']({ id: 'a1', input: { ...spread, dailyBudgetCents: 3000 } })).rejects.toMatchObject({ code: 'budget_changed' });
    // A Google flight cannot be an import file: it would never end.
    await expect(setup().executors['social.google_campaign']({ id: 'a3', input: { product: 'caremetric-intel', name: 'Intel search', dailyBudgetCents: 500, finalUrl: 'https://www.caremetricintel.com/county-report', plan: googlePlan, flightDays: 10 } }))
      .rejects.toMatchObject({ code: 'google_not_configured' });
  });

  it('launches a flight handed over: reserves only its own days, and ends after its last day', async () => {
    const h = setup({ handover: true });
    const firstAd = { name: 'Intel · creative 33333333', message: asset('meta').primaryText, headline: asset('meta').headline, description: 'Free county report', link: asset('meta').landingUrl,
      callToAction: 'LEARN_MORE', imageUrl: `https://help.caremetric.ai/api/creative/a/${token}.png`, creativeAssetId: metaAsset };
    const result = await h.executors['social.campaign_create']({ id: 'a9', kind: 'social.campaign_create', agentKey: 'social_manager', taskId: 't1', targetId: 'meta:caremetric-intel:2026-11',
      input: { ...metaFlight, link: 'https://www.caremetricintel.com/county-report', firstAd }, autoApproved: true, execution: 2 });
    expect(result).toMatchObject({ launched: true, dailyBudgetCents: 500, endsOn: '2026-11-25' });
    expect(h.store.adsLaunchReserve).toHaveBeenCalledWith('a9', 2, 500, 500, 10);
    expect(h.meta.createCampaign).toHaveBeenCalledWith({ name: metaFlight.name, dailyBudgetCents: 500, lifetimeBudgetCents: 5000, audienceId: '1234567', startAt: '2026-11-16T14:20:00.000Z', endAt: '2026-11-26T04:59:59.000Z' });
    expect(h.notifier.send.mock.calls.at(-1)[0].body).toContain('ends on 2026-11-25');
  });
});

// Review 2026-11-17: November's only flight went to LinkedIn while LinkedIn refused the team's sign-in; it failed, nobody was told, and the
// next plan was a week away.
describe('a platform that refuses the team', () => {
  const linkedinRefused = { refusals: [{ platform: 'linkedin', code: 'linkedin_permission', at: '2026-11-16T14:21:00Z' }], reconnected: {} };

  it('is a failing platform until it is reconnected after its last refusal, and only a refusal of sign-in or permission counts', () => {
    expect([...failingPlatforms(linkedinRefused)]).toEqual(['linkedin']);
    expect([...failingPlatforms({ ...linkedinRefused, reconnected: { linkedin: '2026-11-16T15:00:00Z' } })]).toEqual([]);
    expect([...failingPlatforms({ ...linkedinRefused, reconnected: { linkedin: '2026-11-10T15:00:00Z' } })]).toEqual(['linkedin']);
    expect([...failingPlatforms({ refusals: [{ platform: 'meta', code: 'meta_invalid_request', at: '2026-11-16T14:21:00Z' }] })]).toEqual([]);
    expect([...failingPlatforms({ refusals: [{ platform: 'meta', code: 'linkedin_permission', at: '2026-11-16T14:21:00Z' }] })]).toEqual([]);
    expect([...failingPlatforms(null)]).toEqual([]);
  });

  it('never gets the month\'s flight: the next platform carries it', async () => {
    const h = setup({ refusals: linkedinRefused });
    const done = await h.handlers['ads.plan'](task(), { now: monday });
    expect(h.store.proposeAction.mock.calls.map(([item]) => [item.targetId, item.input.dailyBudgetCents, item.input.flightDays])).toEqual([['meta:caremetric-intel:2026-11', 500, 10]]);
    expect(done.result.skipped).toMatchObject({ linkedin_connection_failing: 1, flight_taken: 1 });
  });

  it('a flight that failed is tried again the next weekday, on another platform, at most three times a month', async () => {
    const tuesday = () => new Date('2026-11-17T14:20:00Z');
    const failed = { kind: 'social.campaign_create', targetId: 'linkedin:caremetric-intel:2026-11', status: 'failed', flight: true };
    const retry = setup({ history: [failed], refusals: linkedinRefused });
    await retry.handlers['ads.plan'](task(), { now: tuesday });
    expect(retry.store.proposeAction.mock.calls.map(([item]) => item.targetId)).toEqual(['meta:caremetric-intel:2026-11']);
    // Without a failed flight, with one still waiting or created, or after three attempts, a weekday plan does nothing.
    for (const history of [[], [failed, { ...failed, targetId: 'meta:caremetric-intel:2026-11', status: 'proposed' }], Array.from({ length: flightAttempts }, () => failed)]) {
      const h = setup({ history, refusals: linkedinRefused });
      expect((await h.handlers['ads.plan'](task(), { now: tuesday })).result, JSON.stringify(history)).toEqual({ skipped: 'not_monday' });
      expect(h.store.proposeAction).not.toHaveBeenCalled();
    }
    // Flights off: a weekday plan never reads the month.
    const off = setup({ values: { 'ads.flight_days': null }, history: [failed] });
    expect((await off.handlers['ads.plan'](task(), { now: tuesday })).result).toEqual({ skipped: 'not_monday' });
    expect(off.store.adsMonthCampaigns).not.toHaveBeenCalled();
  });

  it('tries another launch-ready platform after a campaign failure even when its connection is still healthy', async () => {
    const h = setup({ handover: true, status: 'auto_approved', history: [{ kind: 'social.campaign_create', targetId: 'linkedin:caremetric-intel:2026-11', status: 'failed', flight: true }] });
    h.creative.approved.mockImplementation(async ({ platform }) => [asset(platform)]);
    await h.handlers['ads.plan'](task({ agent: trusted }), { now: () => new Date('2026-11-17T14:20:00Z') });
    expect(h.store.proposeAction.mock.calls.map(([item]) => item.targetId)).toEqual(['meta:caremetric-intel:2026-11']);
  });

  it('enforces the monthly retry limit on Mondays and owner runs as well as weekdays', async () => {
    const failed = { kind: 'social.campaign_create', targetId: 'linkedin:caremetric-intel:2026-11', status: 'failed', flight: true };
    for (const sourceKind of ['schedule', 'owner']) {
      const h = setup({ history: Array.from({ length: flightAttempts }, () => failed) });
      expect((await h.handlers['ads.plan'](task({ sourceKind }), { now: monday })).result).toEqual({ proposed: 0, skipped: { flight_attempts_used: 1 } });
      expect(h.store.proposeAction).not.toHaveBeenCalled();
    }
  });

  it('revisits an empty automatic campaign each day when creative becomes available without making more empty campaigns', async () => {
    const h = setup({ handover: true, status: 'auto_approved', history: [{ kind: 'social.campaign_create', targetId: 'meta:caremetric-intel:2026-11', status: 'executed', flight: true, empty: true }] });
    h.creative.approved.mockResolvedValue([]);
    const tuesday = () => new Date('2026-11-17T14:20:00Z');
    const waiting = await h.handlers['ads.plan'](task({ agent: trusted }), { now: tuesday });
    expect(waiting.result.skipped).toMatchObject({ waiting_for_launch_ready: 1 });
    expect(h.store.proposeAction).not.toHaveBeenCalled();
    h.creative.approved.mockImplementation(async ({ platform }) => platform === 'meta' ? [asset(platform)] : []);
    await h.handlers['ads.plan'](task({ agent: trusted }), { now: tuesday });
    expect(h.store.proposeAction.mock.calls.map(([item]) => item.targetId)).toEqual(['meta:caremetric-intel:2026-11']);
  });

  it('tells the owner when a platform refuses a campaign, and says nothing for a failure that will be retried', async () => {
    const metaFlight = { platform: 'meta', product: 'caremetric-intel', name: 'CareMetric Intel retargeting 2026-11', dailyBudgetCents: 500, audienceId: '1234567', flightDays: 10 };
    const h = setup();
    h.meta.createCampaign.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'meta_permission' }));
    await expect(h.executors['social.campaign_create']({ id: 'a1', kind: 'social.campaign_create', input: metaFlight })).rejects.toMatchObject({ code: 'meta_permission' });
    const told = h.notifier.send.mock.calls.at(-1)[0];
    expect(told).toMatchObject({ severity: 'warning', subject: `New Meta campaign not created: ${metaFlight.name}`, dedupeKey: 'ads:launch:a1' });
    expect(told.body).toContain('Reconnect Meta (Settings → Social media)');
    const quiet = setup();
    quiet.meta.createCampaign.mockRejectedValueOnce(Object.assign(new Error('later'), { code: 'meta_unavailable', transient: true }));
    await expect(quiet.executors['social.campaign_create']({ id: 'a2', kind: 'social.campaign_create', input: metaFlight })).rejects.toMatchObject({ code: 'meta_unavailable' });
    expect(quiet.notifier.send).not.toHaveBeenCalled();
  });
});

describe('reach outside cold email (team review 2026-11-17, stage 6)', () => {
  const reachSetup = (options = {}) => {
    const h = setup({ ...options, values: { 'growth.roster_states': ['PA', 'NJ'], ...options.values } });
    const team = adsTeam({ ads: () => adsConfig({}, settingsOf({ 'growth.roster_states': ['PA', 'NJ'], ...options.values })), features: new Set([adsFeature, reachFeature, ...(options.handover ? [handoverFeature] : [])]), googleClient: h.googleClient });
    h.handlers = team.handlers({ store: h.store, notifier: h.notifier, model: h.model, meta: h.meta, linkedin: h.linkedin, social: { maxDailyBudgetCents: 0 }, marketed: ['caremetric-intel'], creative: h.creative, publicOrigin: 'https://help.caremetric.ai', log: () => {} });
    h.executors = team.executors({ meta: h.meta, linkedin: h.linkedin, social: { maxDailyBudgetCents: 0 }, notifier: h.notifier, store: h.store, creative: h.creative, publicOrigin: 'https://help.caremetric.ai', log: () => {}, now: monday });
    return h;
  };
  const metaFlight = { platform: 'meta', product: 'caremetric-intel', name: 'CareMetric Intel retargeting 2026-11', dailyBudgetCents: 500, audienceId: '1234567', flightDays: 10 };

  it('names the roster\'s states, not a hard-coded place, for each platform\'s own lookup', () => {
    expect(rosterTargets(['pa', 'NJ', 'PA', 'XX'])).toEqual([{ code: 'PA', name: 'Pennsylvania' }, { code: 'NJ', name: 'New Jersey' }]);
    expect(rosterTargets(null)).toEqual([]);
  });

  it('leaves Puerto Rico out of the ad locations, keeping it when it is all the roster has', () => {
    expect(adTargets(['PA', 'PR', 'NJ'])).toEqual([{ code: 'PA', name: 'Pennsylvania' }, { code: 'NJ', name: 'New Jersey' }]);
    expect(adTargets(['PR'])).toEqual([{ code: 'PR', name: 'Puerto Rico' }]);
    expect(adTargets(['DC', 'TX'])).toEqual([{ code: 'DC', name: 'District of Columbia' }, { code: 'TX', name: 'Texas' }]);
    expect(adTargets(null)).toEqual([]);
  });

  it('runs a campaign in the other roster states when one of them is Puerto Rico, and tells the owner it was left out', async () => {
    const h = reachSetup({ values: { 'growth.roster_states': ['PA', 'PR', 'NJ'] } });
    await h.handlers['ads.plan'](task(), { now: monday });
    const preview = h.store.proposeAction.mock.calls[0][0].preview;
    expect(preview).toContain('in Pennsylvania, New Jersey');
    expect(preview).toContain('Not Puerto Rico: the ad platforms cannot target it as a US state.');
    await h.executors['social.campaign_create']({ id: 'a1', kind: 'social.campaign_create', input: metaFlight });
    expect(h.meta.createCampaign.mock.calls[0][0].states).toEqual([{ code: 'PA', name: 'Pennsylvania' }, { code: 'NJ', name: 'New Jersey' }]);
  });

  it('never turns a roster of Puerto Rico alone into a campaign for the whole country', async () => {
    const h = reachSetup({ values: { 'growth.roster_states': ['PR'] } });
    await h.handlers['ads.plan'](task(), { now: monday });
    const preview = h.store.proposeAction.mock.calls[0][0].preview;
    expect(preview).toContain('in Puerto Rico');
    expect(preview).not.toContain('United States');
    await h.executors['social.campaign_create']({ id: 'a1', kind: 'social.campaign_create', input: metaFlight });
    expect(h.meta.createCampaign.mock.calls[0][0].states).toEqual([{ code: 'PR', name: 'Puerto Rico' }]);
  });

  it('limits every new campaign to the roster\'s states, and says so in the proposal', async () => {
    const h = reachSetup();
    await h.handlers['ads.plan'](task(), { now: monday });
    expect(h.store.proposeAction.mock.calls[0][0].preview).toContain('in Pennsylvania, New Jersey');
    await h.executors['social.campaign_create']({ id: 'a1', kind: 'social.campaign_create', input: metaFlight });
    expect(h.meta.createCampaign.mock.calls[0][0].states).toEqual([{ code: 'PA', name: 'Pennsylvania' }, { code: 'NJ', name: 'New Jersey' }]);
    // Without the feature in the database, or with no states chosen: the whole country, asked for exactly as before.
    const before = setup({ values: { 'growth.roster_states': ['PA'] } });
    await before.executors['social.campaign_create']({ id: 'a1', kind: 'social.campaign_create', input: metaFlight });
    expect(before.meta.createCampaign.mock.calls[0][0]).not.toHaveProperty('states');
    const none = reachSetup({ values: { 'growth.roster_states': [] } });
    await none.executors['social.campaign_create']({ id: 'a1', kind: 'social.campaign_create', input: metaFlight });
    expect(none.meta.createCampaign.mock.calls[0][0]).not.toHaveProperty('states');
  });

  it('keeps roster-state targeting when Google search is handed off as an import file', async () => {
    const h = reachSetup({ values: { 'ads.monthly_budget_cents': 30000, 'ads.flight_days': null } });
    await h.executors['social.google_campaign']({ id: 'g1', kind: 'social.google_campaign', input: {
      product: 'caremetric-intel', name: 'Intel search', dailyBudgetCents: 500, finalUrl: 'https://www.caremetricintel.com/county-report', plan: googlePlan,
    } });
    const csv = h.notifier.send.mock.calls.at(-1)[0].blocks.find(block => block.type === 'message').text;
    expect(csv).toContain('Pennsylvania');
    expect(csv).toContain('New Jersey');
    expect(csv).not.toMatch(/,United States,/);
  });

  it('tells the owner when a platform cannot name a roster state, and launches nothing nationwide instead', async () => {
    const h = reachSetup();
    h.meta.createCampaign.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'meta_geo_unresolved' }));
    await expect(h.executors['social.campaign_create']({ id: 'a1', kind: 'social.campaign_create', input: metaFlight })).rejects.toMatchObject({ code: 'meta_geo_unresolved' });
    expect(h.meta.createCampaign).toHaveBeenCalledTimes(1);
    const told = h.notifier.send.mock.calls.at(-1)[0];
    expect(told.body).toContain('Meta could not name one of the roster\'s states (Pennsylvania, New Jersey)');
    expect(told.body).toContain('Settings → Customer growth → States to prospect in');
  });

  it('does not count a paused campaign with no ad as the month\'s flight', async () => {
    expect(takesFlight({ status: 'executed', flight: true, empty: true })).toBe(false);
    expect(takesFlight({ status: 'executed', flight: true, empty: false })).toBe(true);
    expect(takesFlight({ status: 'executed', flight: true })).toBe(true);
    const h = setup({ linkedinConnected: false, history: [{ kind: 'social.campaign_create', targetId: 'meta:caremetric-intel:2026-11', status: 'executed', flight: true, empty: true }] });
    await h.handlers['ads.plan'](task(), { now: monday });
    expect(h.store.proposeAction.mock.calls.map(([item]) => [item.targetId, item.input.flightDays])).toEqual([['meta:caremetric-intel:2026-11', 10]]);
  });
});
