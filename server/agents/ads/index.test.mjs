import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { adsConfig, adsFeature, adsTeam } from './index.mjs';

const monday = () => new Date('2026-11-16T14:20:00Z');
const tuesday = () => new Date('2026-11-17T14:20:00Z');
const task = over => ({ id: 't1', agentKey: 'social_manager', kind: 'ads.plan', sourceKind: 'schedule', agent: { autonomy: 'propose' }, ...over });
const settingsOf = values => key => ({ 'ads.monthly_budget_cents': 90000, 'ads.meta_audience_id': '1234567', 'ads.meta_pixel_id': '7654321', 'ads.linkedin_conversion_id': '123456', 'ads.server_conversions': true, ...values })[key];
const googlePlan = { headlines: ['Referral sources in one place', 'Plan visits by county', 'Free county report', 'See Who Serves Each County', 'See Competitor Star Ratings', 'Start a 30-Day Free Trial', 'No Credit Card Needed to Start', 'A Marketing CRM for Healthcare', 'Walk Into Every Visit Prepared', 'Physician & Hospital Insights'], descriptions: ['See which physicians and hospitals in your county matter, using Medicare data.', 'CareMetric Intel brings territory analysis and a marketing CRM into one place.', 'Start with the free county report.'],
  keywords: ['home health crm', 'hospice marketing', 'home health marketing software', 'referral source tracking', 'hospice referral tracking', 'nursing home referral sources', 'skilled nursing marketing', 'assisted living marketing software', 'assisted living referral sources', 'personal care home marketing', 'healthcare referral crm', 'physician liaison software', 'hospice market report', 'home health competitor analysis', 'healthcare territory mapping'].map(text => ({ text, match: 'PHRASE' })), negatives: ['jobs'] };

function setup({ values = {}, proposedAlready = false, candidates = [], googleConfigured = false, now = monday } = {}) {
  const store = {
    socialCampaignProposed: vi.fn(async () => proposedAlready), proposeAction: vi.fn(async input => ({ id: `a-${input.targetId}`, created: true })),
    adsConversionCandidates: vi.fn(async platform => candidates.filter(item => item.platform === platform || !item.platform)), adsConversionRecord: vi.fn(async () => true),
  };
  const notifier = { send: vi.fn(async () => [{ channel: 'email', delivery: 'sent' }]) };
  const model = { configured: true, run: vi.fn(async () => ({ outcome: 'completed', output: googlePlan })) };
  const meta = { configured: { ads: true }, createCampaign: vi.fn(async () => ({ campaignId: '1', adsetId: '2' })), sendConversion: vi.fn(async () => ({ received: 1 })) };
  const linkedin = { configured: { ads: true }, createCampaign: vi.fn(async () => ({ campaignGroupId: '3', campaignId: '4' })), sendConversion: vi.fn(async () => ({ received: 1 })) };
  const googleClient = { configured: googleConfigured, createSearchCampaign: vi.fn(async () => ({ campaign: 'customers/1/campaigns/5' })) };
  const team = adsTeam({ ads: () => adsConfig({}, settingsOf(values)), features: new Set([adsFeature]), googleClient });
  const handlers = team.handlers({ store, notifier, model, meta, linkedin, social: { maxDailyBudgetCents: 0 }, marketed: ['caremetric-intel'] });
  const executors = team.executors({ meta, linkedin, social: { maxDailyBudgetCents: 0 }, notifier, now });
  return { store, notifier, model, meta, linkedin, googleClient, handlers, executors };
}

describe('the weekly paid ads plan', () => {
  it('proposes, once a month, a LinkedIn and a Meta campaign and a checked Google search campaign, each paused and for approval', async () => {
    const h = setup();
    const done = await h.handlers['ads.plan'](task(), { now: monday });
    const proposals = h.store.proposeAction.mock.calls.map(([item]) => item);
    expect(proposals.map(item => [item.kind, item.targetId])).toEqual([['social.campaign_create', 'linkedin:caremetric-intel:2026-11'],
      ['social.campaign_create', 'meta:caremetric-intel:2026-11'], ['social.google_campaign', 'google:caremetric-intel:2026-11']]);
    expect(proposals[0].input).toMatchObject({ platform: 'linkedin', dailyBudgetCents: 3000, link: expect.stringContaining('utm_medium=paid_social') });
    // Intel's new campaigns send people to its free county report (2026-11-19), which serves every kind of organization, so the
    // LinkedIn audience is not narrowed to home health agencies and hospices.
    expect(proposals[0].input.link).toMatch(/^https:\/\/www\.caremetricintel\.com\/county-report\?/);
    expect(proposals[1].input.link).toMatch(/^https:\/\/www\.caremetricintel\.com\/county-report\?/);
    expect(proposals[2].input.finalUrl).toMatch(/^https:\/\/www\.caremetricintel\.com\/county-report\?/);
    expect(proposals[0].preview).toContain('manager level or above (to narrow it, upload one of Growth\'s LinkedIn company lists in Campaign Manager; a market\'s own list only with that market\'s own ads or the all-markets ones)');
    for (const proposal of proposals) expect(JSON.stringify(proposal)).not.toMatch(/market-review|market report is for home health/);
    expect(proposals[1].input).toMatchObject({ platform: 'meta', audienceId: '1234567' });
    expect(proposals[2].input.plan.headlines).toHaveLength(10);
    // Review of December 2, 2026: one name per product, the whole audience in the request, and the campaign's extras in what the owner reads.
    expect(proposals.map(item => item.input.name)).toEqual(['CareMetric Intel prospecting 2026-11', 'CareMetric Intel retargeting 2026-11', 'CareMetric Intel search 2026-11']);
    expect(h.model.run).toHaveBeenCalledTimes(1);
    const request = JSON.parse(h.model.run.mock.calls[0][1].user);
    expect(request.audience).toMatch(/home health agencies, hospice agencies, nursing homes, personal care homes, assisted living facilities/);
    expect(request).not.toHaveProperty('competitorKeywords');
    expect(proposals[2].preview).toContain('Sitelinks: Plans & Pricing, Product Tour, All Features, Compare Software, Start Free Trial.');
    expect(proposals[2].preview).toContain('Callouts: 30-Day Free Trial, No Card Needed to Start');
    expect(proposals[2].preview).not.toContain('Call button');
    expect(proposals[1].preview).toContain('paused');
    // A new campaign has no ads, and the proposal says so rather than promising the team will fill it.
    expect(proposals[0].preview).toContain('It starts with no ads: add its first ad in LinkedIn Campaign Manager');
    expect(proposals[1].preview).toContain('It starts with no ads: add its first ad in Meta Ads Manager');
    expect(proposals[1].preview).not.toMatch(/proposes ads into it/);
    expect(done).toMatchObject({ status: 'awaiting_approval', result: { proposed: 3 } });
  });

  it('asks again once for a plan the checks left thin, names the competitors to bid on, and proposes nothing still too thin', async () => {
    const thin = { ...googlePlan, headlines: [...googlePlan.headlines.slice(0, 5), 'Made by a Home Health Owner'] };
    const h = setup({ values: { 'ads.google_competitor_keywords': true, 'ads.google_call_button': true, 'ads.google_max_cpc_cents': 650 } });
    h.model.run.mockResolvedValueOnce({ outcome: 'completed', output: thin });
    await h.handlers['ads.plan'](task(), { now: monday });
    expect(h.model.run).toHaveBeenCalledTimes(2);
    const [first, second] = h.model.run.mock.calls.map(([, call]) => JSON.parse(call.user));
    expect(first.competitorKeywords).toEqual(['trella health', 'definitive healthcare', 'marketware', 'welcomehome software']);
    expect(second.previousAttempt).toMatchObject({ refused: ['founder_owns'], kept: { headlines: 5 } });
    const google = h.store.proposeAction.mock.calls.map(([item]) => item).find(item => item.kind === 'social.google_campaign');
    expect(google.input.plan.headlines).toHaveLength(10);
    expect(google.preview).toContain('Call button: (877) 521-2890.');
    expect(google.preview).toContain('Most per click: $6.50.');

    const never = setup();
    never.model.run.mockResolvedValue({ outcome: 'completed', output: thin });
    const done = await never.handlers['ads.plan'](task(), { now: monday });
    expect(never.model.run).toHaveBeenCalledTimes(2);
    expect(never.store.proposeAction.mock.calls.some(([item]) => item.kind === 'social.google_campaign')).toBe(false);
    expect(JSON.stringify(done.result)).toContain('google_headlines');
  });

  it('proposes nothing without a monthly number, on a scheduled day other than Monday, or again in the same month', async () => {
    expect((await setup({ values: { 'ads.monthly_budget_cents': null } }).handlers['ads.plan'](task(), { now: monday })).result.skipped).toBe('no_monthly_budget');
    expect((await setup().handlers['ads.plan'](task(), { now: tuesday })).result.skipped).toBe('not_monday');
    const again = setup({ proposedAlready: true });
    await again.handlers['ads.plan'](task(), { now: monday });
    expect(again.store.proposeAction).not.toHaveBeenCalled();
    const noAudience = setup({ values: { 'ads.meta_audience_id': null } });
    expect((await noAudience.handlers['ads.plan'](task(), { now: monday })).result.skipped).toMatchObject({ meta_audience_missing: 1 });
  });
});

describe('approving a new campaign', () => {
  const linkedinCampaign = { platform: 'linkedin', product: 'caremetric-intel', name: 'Intel prospecting', dailyBudgetCents: 3000 };
  it('creates it within the limits as they stand, and never on an automatic approval', async () => {
    const h = setup();
    expect(await h.executors['social.campaign_create']({ id: 'a1', input: linkedinCampaign })).toEqual({ created: true, campaignGroupId: '3', campaignId: '4' });
    await expect(h.executors['social.campaign_create']({ id: 'a1', input: linkedinCampaign, autoApproved: true })).rejects.toMatchObject({ code: 'approval_required' });
    const lowered = setup({ values: { 'ads.monthly_budget_cents': 45000 } });
    await expect(lowered.executors['social.campaign_create']({ id: 'a1', input: linkedinCampaign })).rejects.toMatchObject({ code: 'budget_changed' });
  });

  it('creates an ordinary December campaign and refuses the closed video flight', async () => {
    const h = setup({ now: () => new Date('2026-12-01T06:00:00Z'), googleConfigured: true });
    expect(await h.executors['social.campaign_create']({ id: 'legacy', input: linkedinCampaign })).toEqual({ created: true, campaignGroupId: '3', campaignId: '4' });
    await expect(h.executors['social.campaign_create']({ id: 'video', input: { ...linkedinCampaign, linkedinAudience: 'pa-healthcare-executive-marketing-v1' } })).rejects.toMatchObject({ code: 'december_linkedin_video_required' });
    expect(await h.executors['social.google_campaign']({ id: 'legacy-google', input: { product: 'caremetric-intel', name: 'Intel search', dailyBudgetCents: 3000, finalUrl: 'https://www.caremetricintel.com/county-report', plan: googlePlan } })).toEqual({ created: true, campaign: 'customers/1/campaigns/5' });
    expect(h.linkedin.createCampaign).toHaveBeenCalledTimes(1);
  });

  it('emails a Google search campaign as an import file until the API is set up, and creates it paused once it is', async () => {
    const input = { product: 'caremetric-intel', name: 'Intel search', dailyBudgetCents: 3000, finalUrl: 'https://www.caremetricintel.com/county-report', plan: googlePlan };
    const offline = setup();
    expect(await offline.executors['social.google_campaign']({ id: 'a2', input })).toEqual({ exported: true });
    expect(offline.notifier.send.mock.calls[0][0].blocks[1].text).toMatch(/^Campaign,Campaign Type/);
    const online = setup({ googleConfigured: true });
    expect(await online.executors['social.google_campaign']({ id: 'a2', input })).toEqual({ created: true, campaign: 'customers/1/campaigns/5' });
  });

  it('creates the campaign with the stricter of its approved bid limit and call button and the settings now, and says what Google did not take', async () => {
    const input = { product: 'caremetric-intel', name: 'Intel search', dailyBudgetCents: 3000, finalUrl: 'https://www.caremetricintel.com/county-report', plan: googlePlan };
    const online = setup({ googleConfigured: true, values: { 'ads.google_max_cpc_cents': 800, 'ads.google_call_button': true } });
    // Approved at $5.00 without a call button: the higher limit and the call button set since are not used.
    await online.executors['social.google_campaign']({ id: 'g1', input: { ...input, extras: { maxCpcCents: 500, callButton: false } } });
    const asked = online.googleClient.createSearchCampaign.mock.calls[0][0];
    expect(asked.maxCpcCents).toBe(500);
    expect(asked.assets.phone).toBeUndefined();
    expect(asked.assets.sitelinks[0].url).toBe('https://www.caremetricintel.com/pricing?utm_source=google&utm_medium=cpc&utm_campaign=search-intel&utm_content=sitelink-plans-pricing');
    // Approved with no limit and a call button: the limit set since applies, and the call button stays.
    await online.executors['social.google_campaign']({ id: 'g2', input: { ...input, extras: { maxCpcCents: null, callButton: true } } });
    expect(online.googleClient.createSearchCampaign.mock.calls[1][0]).toMatchObject({ maxCpcCents: 800, assets: { phone: '(877) 521-2890' } });
    // Proposed before these existed: no call button, today's limit.
    await online.executors['social.google_campaign']({ id: 'g3', input });
    expect(online.googleClient.createSearchCampaign.mock.calls[2][0]).toMatchObject({ maxCpcCents: 800 });
    expect(online.googleClient.createSearchCampaign.mock.calls[2][0].assets.phone).toBeUndefined();
    expect(online.notifier.send).not.toHaveBeenCalled();
    // Google took only some of the assets: the campaign stands and the owner hears what to add, on a notice of its own.
    online.googleClient.createSearchCampaign.mockResolvedValueOnce({ campaign: 'customers/1/campaigns/6', assets: { linked: 9, of: 11, code: 'google_assets_partly_refused' } });
    expect(await online.executors['social.google_campaign']({ id: 'g4', input })).toMatchObject({ created: true, campaign: 'customers/1/campaigns/6' });
    expect(online.notifier.send).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning', dedupeKey: 'ads:assets:g4',
      body: expect.stringContaining('did not take 2 of its 11 sitelinks, callouts and call button (google assets partly refused)') }));
  });

  it('reads 0 as no click limit, and tells the owner what an import file cannot carry', async () => {
    const free = setup({ values: { 'ads.google_max_cpc_cents': 0 } });
    await free.handlers['ads.plan'](task(), { now: monday });
    const google = free.store.proposeAction.mock.calls.map(([item]) => item).find(item => item.kind === 'social.google_campaign');
    expect(google.input.extras).toEqual({ maxCpcCents: null, callButton: false });
    expect(google.preview).toContain('Most per click: no limit');
    expect(google.preview).toContain('the import file carries none of the above');
    const offline = setup();
    await offline.executors['social.google_campaign']({ id: 'a2', input: { product: 'caremetric-intel', name: 'Intel search', dailyBudgetCents: 3000,
      finalUrl: 'https://www.caremetricintel.com/county-report', plan: googlePlan } });
    expect(offline.notifier.send.mock.calls[0][0].body).toContain('set the bid limit under Bidding');
  });

  it('does not report the import file as emailed when a retry finds only the earlier failed attempt', async () => {
    const input = { product: 'caremetric-intel', name: 'Intel search', dailyBudgetCents: 3000, finalUrl: 'https://www.caremetricintel.com/county-report', plan: googlePlan };
    const retried = setup();
    // The same action run again: the notifier's dedupe key says this email was tried before, and that try failed.
    retried.notifier.send.mockResolvedValueOnce([{ channel: 'email', delivery: 'duplicate', original: 'failed' }]);
    await expect(retried.executors['social.google_campaign']({ id: 'a3', input })).rejects.toMatchObject({ code: 'notification_failed' });
    retried.notifier.send.mockResolvedValueOnce([{ channel: 'email', delivery: 'duplicate', original: 'sent' }]);
    expect(await retried.executors['social.google_campaign']({ id: 'a3', input })).toEqual({ exported: true });
  });

  it('refuses stale or unrelated Google destinations before exporting or creating the campaign', async () => {
    const input = { product: 'caremetric-intel', name: 'Intel search', dailyBudgetCents: 3000, plan: googlePlan };
    for (const googleConfigured of [false, true]) {
      const h = setup({ googleConfigured });
      for (const finalUrl of ['https://www.caremetricintel.com/market-review', 'https://example.com/county-report',
        'https://www.caremetricintel.com/county-report?redirect=elsewhere', 'https://user:password@www.caremetricintel.com/county-report']) {
        await expect(h.executors['social.google_campaign']({ id: 'a4', input: { ...input, finalUrl } })).rejects.toMatchObject({ code: 'ad_destination_changed' });
      }
      expect(h.googleClient.createSearchCampaign).not.toHaveBeenCalled();
      expect(h.notifier.send.mock.calls.some(([message]) => message.blocks)).toBe(false);
      await h.executors['social.google_campaign']({ id: 'a5', input: { ...input,
        finalUrl: 'https://www.caremetricintel.com/county-report?utm_source=google&utm_medium=cpc&utm_campaign=search-intel' } });
      if (googleConfigured) expect(h.googleClient.createSearchCampaign).toHaveBeenCalledTimes(1);
    }
  });

  it('refuses campaign budgets below the platform minimum before contacting any provider', async () => {
    const h = setup({ googleConfigured: true });
    for (const dailyBudgetCents of [0, -100, 1, 499, 500.5, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(h.executors['social.google_campaign']({ id: 'g1', input: {
        product: 'caremetric-intel', name: 'Intel search', dailyBudgetCents, finalUrl: 'https://www.caremetricintel.com/county-report', plan: googlePlan,
      } })).rejects.toMatchObject({ code: 'budget_changed' });
      await expect(h.executors['social.campaign_create']({ id: 'm1', input: { ...linkedinCampaign, dailyBudgetCents } })).rejects.toMatchObject({ code: 'budget_changed' });
    }
    expect(h.googleClient.createSearchCampaign).not.toHaveBeenCalled();
    expect(h.linkedin.createCampaign).not.toHaveBeenCalled();
  });
});

describe('reporting leads to the ad platforms', () => {
  const lead = (id, clickIds) => ({ id, kind: 'trial_signup', email: ' Jane@Agency.org ', occurredAt: '2026-11-16T12:00:00Z', firstSeenAt: '2026-11-15T12:00:00Z', clickIds });
  it('tells only the platform whose ad was clicked, by a hashed email, once', async () => {
    const h = setup({ candidates: [lead('l1', { fbclid: 'IwAR0abc' }), lead('l2', { liFatId: '0f1e2d3c-1234-4abc-8def-001122334455' })] });
    const done = await h.handlers['ads.conversions'](task({ kind: 'ads.conversions' }));
    expect(h.meta.sendConversion).toHaveBeenCalledTimes(1);
    expect(h.meta.sendConversion.mock.calls[0][0]).toMatchObject({ eventName: 'StartTrial', eventId: 'l1', fbclid: 'IwAR0abc', clickedAt: Date.parse('2026-11-15T12:00:00Z'),
      emailHash: createHash('sha256').update('jane@agency.org').digest('hex') });
    expect(JSON.stringify(h.meta.sendConversion.mock.calls)).not.toContain('jane');
    expect(h.linkedin.sendConversion).toHaveBeenCalledTimes(1);
    expect(h.store.adsConversionRecord.mock.calls).toEqual(expect.arrayContaining([['l1', 'meta', 'sent', null], ['l2', 'meta', 'skipped', 'no_click'],
      ['l1', 'linkedin', 'skipped', 'no_click'], ['l2', 'linkedin', 'sent', null]]));
    expect(done.result).toEqual({ sent: 2, skipped: 2, failed: 0 });
    expect((await setup({ values: { 'ads.server_conversions': false } }).handlers['ads.conversions'](task())).result).toEqual({ skipped: 'off' });
  });
});
