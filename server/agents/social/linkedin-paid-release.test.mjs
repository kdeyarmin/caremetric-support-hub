import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { linkedinClient, littleText } from './linkedin.mjs';
import { paidVideoTemplate } from '../ads/paid-video-release.mjs';

const identity = paidVideoTemplate.identity, account = 'urn:li:sponsoredAccount:561614589', page = 'urn:li:organization:147049306';
const videoId = 'urn:li:video:synthetic', creativeUrn = 'urn:li:sponsoredCreative:703', postId = 'urn:li:share:7100000000000000001';
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const input = { expectedPaidIdentity: identity, states: [{ code: 'PA', name: 'Pennsylvania' }],
  startAt: '2026-12-02T15:00:00Z', endAt: '2026-12-12T15:00:00Z', campaignGroupId: '701', campaignId: '702', creativeId: '703', videoId,
  link: paidVideoTemplate.link, cta: paidVideoTemplate.cta, title: paidVideoTemplate.title, message: paidVideoTemplate.message };
async function harness() {
  const state = { group: null, campaign: null, creative: null, extra: false, failPatch: null, rejected: false };
  const post = { id: postId, author: page, commentary: littleText(input.message), visibility: 'PUBLIC', lifecycleState: 'PUBLISHED',
    distribution: { feedDistribution: 'NONE', thirdPartyDistributionChannels: [] }, adContext: { dscAdAccount: account, dscStatus: 'ACTIVE' },
    contentLandingPage: input.link, contentCallToActionLabel: input.cta, content: { media: { id: videoId, title: input.title } } };
  const events = [], writes = [];
  const fetchImpl = vi.fn(async (url, init = {}) => {
    const u = new URL(url), path = decodeURIComponent(u.pathname), method = init.method ?? 'GET';
    if (path.endsWith('/introspectToken')) return json({ active: true, client_id: 'ads-app', scope: 'rw_ads,r_ads_reporting' });
    if (path.endsWith('/adAccounts/561614589')) return json({ id: 561614589, reference: page, currency: 'USD', status: 'ACTIVE', test: false, servingStatuses: ['RUNNABLE'] });
    if (path.endsWith('/adAccountUsers')) return json({ elements: [{ account, user: 'urn:li:person:paid-member', role: 'ACCOUNT_BILLING_ADMIN' }] });
    if (path.endsWith('/adTargetingEntities')) {
      const facet = u.searchParams.get('facet');
      if (facet.endsWith(':locations')) return json({ elements: [{ name: 'Pennsylvania, United States', urn: 'urn:li:geo:101689' }] });
      const seniority = facet.endsWith(':seniorities');
      return json({ elements: (seniority ? ['Director', 'VP', 'CXO', 'Partner', 'Owner'] : ['Marketing', 'Business Development']).map((name, i) =>
        ({ name, facetUrn: facet, urn: `urn:li:${seniority ? 'seniority' : 'function'}:${i + 20}` })) });
    }
    if (path.endsWith('/audienceCounts')) return json({ elements: [{ total: 600 }] });
    if (path.endsWith('/videos/' + videoId)) return json({ id: videoId, owner: page, status: 'AVAILABLE' });
    if (path.endsWith('/posts/' + postId)) return json(post);
    const resource = path.endsWith('/adCampaignGroups/701') ? 'group' : path.endsWith('/adCampaigns/702') ? 'campaign' : path.endsWith('/creatives/' + creativeUrn) ? 'creative' : null;
    if (resource) {
      if (method === 'POST') {
        const fields = JSON.parse(init.body).patch.$set;
        expect(new Headers(init.headers).get('X-RestLi-Method')).toBe('PARTIAL_UPDATE');
        writes.push(resource); events.push('write:' + resource);
        if (state.failPatch === resource) throw new Error('Synthetic uncertain provider response');
        Object.assign(state[resource], fields);
        if (resource === 'creative') state.creative.review = { status: state.rejected ? 'REJECTED' : 'PENDING' };
        return new Response(null, { status: 204 });
      }
      return json(state[resource]);
    }
    if (path.endsWith('/adCampaignGroups')) return json({ elements: state.group ? [state.group] : [] });
    if (path.endsWith('/adCampaigns')) return json({ elements: [...(state.campaign ? [state.campaign] : []), ...(state.extra ? [{ id: 999, name: 'Another December flight', status: 'DRAFT' }] : [])] });
    if (path.endsWith('/creatives')) return json({ elements: state.creative ? [state.creative] : [] });
    return json({}, 404);
  });
  const li = linkedinClient({ token: 'synthetic-page-token-0123456789', organizationId: '111034576', adAccountId: '559389115', paidIdentity: identity,
    adsToken: 'synthetic-paid-token-0123456789', adsClientId: 'ads-app', adsClientSecret: 'synthetic-secret', fetchImpl });
  const plan = await li.planPaidVideoDraft(input);
  state.group = { id: 701, ...plan.group };
  state.campaign = { id: 702, ...plan.campaign, campaignGroup: 'urn:li:sponsoredCampaignGroup:701' };
  state.creative = { id: creativeUrn, account, campaign: 'urn:li:sponsoredCampaign:702', intendedStatus: 'DRAFT', isTest: false, isServing: false,
    content: { videoAd: { reference: postId, contentAuthor: page } } };
  const checkpoint = vi.fn(async event => { events.push(event.stage); return true; });
  const activate = (extra = {}) => li.activatePaidVideoRelease({ ...input, checkpoint, stages: ['draft_verified'], ...extra });
  return { li, state, post, writes, events, fetchImpl, checkpoint, activate };
}
beforeEach(() => { vi.setSystemTime(new Date('2026-12-02T12:00:00Z')); });
afterEach(() => { vi.useRealTimers(); });

describe('the separately approved LinkedIn video activation', () => {
  it('keeps the original schedule and cap when resuming after its start but before its end', async () => {
    vi.setSystemTime(new Date('2026-12-02T15:30:00Z'));
    const h = await harness();
    await expect(h.activate()).resolves.toMatchObject({ review: 'PENDING', providerServing: false });
    const schedule = { start: Date.parse(input.startAt), end: Date.parse(input.endAt) };
    expect(h.state.group.runSchedule).toEqual(schedule);
    expect(h.state.campaign.runSchedule).toEqual(schedule);
    expect(h.state.group.totalBudget.amount).toBe('100.00');
    expect(h.state.campaign.dailyBudget.amount).toBe('10.00');
  });
  it('keeps the campaign draft until the final write, checkpoints each intent first, and reads all statuses back', async () => {
    const h = await harness();
    await expect(h.activate()).resolves.toEqual({ postId, review: 'PENDING', providerServing: false });
    expect(h.writes).toEqual(['creative', 'group', 'campaign']);
    expect(h.events).toEqual(['creative_activate_attempted', 'write:creative', 'creative_activated',
      'group_activate_attempted', 'write:group', 'group_activated', 'campaign_activate_attempted', 'write:campaign', 'campaign_activated', 'launch_verified']);
    expect(h.state.campaign).toMatchObject({ status: 'ACTIVE', audienceExpansionEnabled: false, offsiteDeliveryEnabled: false, dailyBudget: { amount: '10.00' } });
    expect(h.state.group.totalBudget.amount).toBe('100.00');
  });
  it.each(['budget', 'dynamic_budget', 'bid_strategy', 'targeting', 'expansion', 'audience', 'destination', 'copy', 'inventory', 'unrecorded_active'])('refuses a changed %s before spending writes', async what => {
    const h = await harness();
    if (what === 'budget') h.state.group.totalBudget.amount = '101.00';
    if (what === 'dynamic_budget') h.state.group.budgetOptimization = { budgetOptimizationStrategy: 'DYNAMIC' };
    if (what === 'bid_strategy') h.state.campaign.costType = 'CPC';
    if (what === 'targeting') h.state.campaign.offsiteDeliveryEnabled = true;
    // Issue #368: LinkedIn audience expansion, or an audience changed after approval (another place), stops the flight.
    if (what === 'expansion') h.state.campaign.audienceExpansionEnabled = true;
    if (what === 'audience') h.state.campaign.targetingCriteria = JSON.parse(JSON.stringify(h.state.campaign.targetingCriteria).replaceAll('urn:li:geo:101689', 'urn:li:geo:103644278'));
    if (what === 'audience') expect(JSON.stringify(h.state.campaign.targetingCriteria)).toContain('urn:li:geo:103644278');
    if (what === 'destination') h.post.contentLandingPage = 'https://other.example/';
    if (what === 'copy') h.post.commentary = 'Changed copy';
    if (what === 'inventory') h.state.extra = true;
    if (what === 'unrecorded_active') h.state.group.status = 'ACTIVE';
    await expect(h.activate()).rejects.toHaveProperty('code');
    expect(h.writes).toEqual([]);
  });
  it('does not write after refused durable intent or missing draft proof', async () => {
    const h = await harness();
    await expect(h.activate({ stages: [] })).rejects.toMatchObject({ code: 'linkedin_video_checkpoint_required' });
    await expect(h.activate({ checkpoint: async () => false })).rejects.toMatchObject({ code: 'linkedin_video_checkpoint_required' });
    expect(h.writes).toEqual([]);
  });
  it('accepts the documented legacy post reference as well as the 202610 VideoAd response', async () => {
    const h = await harness(); h.state.creative.content = { reference: postId };
    await expect(h.activate()).resolves.toEqual({ postId, review: 'PENDING', providerServing: false });
    expect(h.writes).toEqual(['creative', 'group', 'campaign']);
  });
  it('never reissues an uncertain activation and only adopts a positively ACTIVE readback', async () => {
    const h = await harness();
    h.state.failPatch = 'creative';
    await expect(h.activate()).rejects.toHaveProperty('code');
    expect(h.writes).toEqual(['creative']);
    h.state.failPatch = null;
    const stages = ['draft_verified', 'creative_activate_attempted'];
    await expect(h.activate({ stages })).rejects.toMatchObject({ code: 'linkedin_video_activation_unconfirmed' });
    expect(h.writes).toEqual(['creative']);
    h.state.creative.intendedStatus = 'ACTIVE'; h.state.creative.review = { status: 'PENDING' };
    await expect(h.activate({ stages })).resolves.toMatchObject({ review: 'PENDING', providerServing: false });
    expect(h.writes).toEqual(['creative', 'group', 'campaign']);
    expect(h.checkpoint).toHaveBeenCalledWith(expect.objectContaining({ stage: 'creative_activated', reconciled: true }));
  });
  it('does not activate the campaign when LinkedIn rejects the creative', async () => {
    const h = await harness(); h.state.rejected = true;
    await expect(h.activate()).rejects.toMatchObject({ code: 'linkedin_video_rejected' });
    expect(h.writes).toEqual(['creative']);
    expect(h.state.campaign.status).toBe('DRAFT');
  });
});
