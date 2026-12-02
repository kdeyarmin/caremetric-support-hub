import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { linkedinClient, linkedinFailureDetails } from './linkedin.mjs';
import { paidVideoTemplate } from '../ads/paid-video-release.mjs';

const identity = paidVideoTemplate.identity, account = 'urn:li:sponsoredAccount:561614589', page = 'urn:li:organization:147049306';
const baselineId = '1262446994', videoId = 'urn:li:video:synthetic', creativeUrn = 'urn:li:sponsoredCreative:703', postId = 'urn:li:share:7100000000000000001';
const originalStartAt = '2026-12-02T01:38:00.000Z', endAt = '2026-12-12T01:38:00.000Z', effectiveStartAt = '2026-12-02T04:10:00.000Z';
const providerSchedule = { id: '11111111-1111-4111-8111-111111111111', hash: 'a'.repeat(64), startAt: effectiveStartAt, endAt, originalBindingHash: 'b'.repeat(64) };
const parameters = { expectedPaidIdentity: identity, states: [{ code: 'PA', name: 'Pennsylvania' }], startAt: originalStartAt, endAt, providerSchedule,
  videoId, sha256: paidVideoTemplate.sha256, link: paidVideoTemplate.link, cta: paidVideoTemplate.cta, title: paidVideoTemplate.title, message: paidVideoTemplate.message };
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });
const other = (id, status = 'DRAFT') => ({ id, account, name: 'Another object', status, test: false });

function harness() {
  const baseline = { id: baselineId, account, name: 'New Campaign', status: 'ACTIVE', test: false };
  const state = { baseline, group: null, campaign: null, creative: null, post: null, extraGroups: [], extraCampaigns: [],
    account: { id: 561614589, reference: page, type: 'BUSINESS', currency: 'USD', status: 'ACTIVE', test: false, servingStatuses: ['RUNNABLE'] },
    media: { id: videoId, owner: page, status: 'AVAILABLE' }, groupPage: null, campaignPage: null,
    failCreate: null, failStatus: 400, throwCreate: false, afterGroup: null, afterCampaign: null };
  const events = [], writes = [];
  const fetchImpl = vi.fn(async (url, init = {}) => {
    const u = new URL(url), path = decodeURIComponent(u.pathname), method = init.method ?? 'GET';
    if (path.endsWith('/introspectToken')) return json({ active: true, client_id: 'ads-app', scope: 'rw_ads,r_ads_reporting' });
    if (path.endsWith('/accessToken')) { events.push('renew'); return json({ access_token: 'synthetic-renewed-token-0123456789' }); }
    if (path.endsWith('/adAccounts/561614589')) return json(state.account);
    if (path.endsWith('/adAccountUsers')) return json({ elements: [{ account, user: 'urn:li:person:synthetic-member', role: 'ACCOUNT_BILLING_ADMIN' }] });
    if (path.endsWith('/adTargetingEntities')) {
      const facet = u.searchParams.get('facet');
      if (facet.endsWith(':locations')) return json({ elements: [{ name: 'Pennsylvania, United States', urn: 'urn:li:geo:101689' }] });
      const seniority = facet.endsWith(':seniorities');
      return json({ elements: (seniority ? ['Director', 'VP', 'CXO', 'Partner', 'Owner'] : ['Marketing', 'Business Development']).map((name, i) =>
        ({ name, facetUrn: facet, urn: `urn:li:${seniority ? 'seniority' : 'function'}:${i + 20}` })) });
    }
    if (path.endsWith('/audienceCounts')) return json({ elements: [{ total: 600 }] });
    if (path.endsWith('/videos/' + videoId)) return json(state.media);
    if (path.endsWith('/posts/' + postId)) return json(state.post);
    const createdResource = path.endsWith('/adCampaignGroups') ? 'group' : path.endsWith('/adCampaigns') ? 'campaign' : null;
    if (createdResource && method === 'POST') {
      const body = JSON.parse(init.body); writes.push({ resource: createdResource, body }); events.push('POST:' + createdResource);
      if (state.failCreate === createdResource) {
        if (state.throwCreate) throw new Error('Synthetic uncertain result');
        return json({ status: state.failStatus, code: 'DATE_TOO_EARLY', errorDetailType: 'com.linkedin.common.error.BadRequest',
          errorDetails: { inputErrors: [{ code: 'DATE_TOO_EARLY', input: { inputPath: { fieldPath: '/CampaignGroup/runSchedule/start' } } }] } }, state.failStatus);
      }
      state[createdResource] = { ...body, id: createdResource === 'group' ? '701' : '702', test: false };
      if (createdResource === 'group') state.afterGroup?.(); else state.afterCampaign?.();
      return json({}, 201, { 'x-restli-id': state[createdResource].id });
    }
    const resource = path.endsWith('/adCampaignGroups/701') ? 'group' : path.endsWith('/adCampaigns/702') ? 'campaign' : path.endsWith('/creatives/' + creativeUrn) ? 'creative' : null;
    if (resource) {
      if (method === 'POST') {
        const fields = JSON.parse(init.body).patch.$set;
        writes.push({ resource: 'activate:' + resource, body: fields }); events.push('PATCH:' + resource);
        Object.assign(state[resource], fields);
        if (resource === 'creative') state.creative.review = { status: 'PENDING' };
        return new Response(null, { status: 204 });
      }
      events.push('GET:' + resource); return json(state[resource]);
    }
    if (path.endsWith('/adCampaignGroups/' + baselineId)) return json(state.baseline);
    if (path.endsWith('/adCampaignGroups')) return state.groupPage ? state.groupPage(u) : json({
      elements: [state.baseline, ...(state.group ? [state.group] : []), ...state.extraGroups], metadata: {},
    });
    if (path.endsWith('/adCampaigns')) return state.campaignPage ? state.campaignPage(u) : json({ elements: [...(state.campaign ? [state.campaign] : []), ...state.extraCampaigns], metadata: {} });
    if (path.endsWith('/creatives') && method === 'POST') {
      const body = JSON.parse(init.body); writes.push({ resource: 'creative', body }); events.push('POST:creative');
      state.post = { ...body.creative.inlineContent.post, id: postId };
      state.creative = { id: creativeUrn, account, campaign: 'urn:li:sponsoredCampaign:702', intendedStatus: 'DRAFT', isTest: false,
        isServing: false, content: { reference: postId } };
      return json({}, 201, { 'x-restli-id': creativeUrn });
    }
    if (path.endsWith('/creatives')) return json({ elements: state.creative ? [state.creative] : [] });
    throw new Error(`Unexpected synthetic request ${method} ${path}`);
  });
  const client = linkedinClient({ token: 'synthetic-page-token-0123456789', organizationId: '111034576', adAccountId: '559389115', paidIdentity: identity,
    adsToken: 'synthetic-paid-token-0123456789', adsRefreshToken: 'synthetic-refresh-token-0123456789', adsClientId: 'ads-app', adsClientSecret: 'synthetic-secret', fetchImpl });
  const checkpoint = vi.fn(async event => { events.push(event.stage); return true; });
  const owned = { campaignGroupId: '701', campaignId: '702', creativeId: '703' };
  return { client, state, events, writes, fetchImpl, checkpoint,
    inspect: (extra = {}) => client.inspectPaidStartAmendment({ expectedPaidIdentity: identity, states: parameters.states, originalStartAt, endAt, videoId, ...extra }),
    create: (extra = {}) => client.createPaidVideoDraft({ ...parameters, checkpoint, ...extra }),
    creative: (extra = {}) => client.createPaidVideoCreativeDraft({ ...parameters, ...owned, checkpoint, ...extra }),
    verify: (extra = {}) => client.verifyPaidVideoDraft({ ...parameters, ...owned, ...extra }),
    activate: (extra = {}) => client.activatePaidVideoRelease({ ...parameters, ...owned, checkpoint, stages: ['draft_verified'], ...extra }),
  };
}

beforeEach(() => { vi.setSystemTime(new Date('2026-12-02T04:00:00.000Z')); });
afterEach(() => { vi.useRealTimers(); });

describe('complete read-only evidence for the bounded start amendment', () => {
  it('verifies BUSINESS, exact available media and all statuses without knowing the later start', async () => {
    const h = harness(), proof = await h.inspect();
    expect(proof).toMatchObject({ verified: true, identity, accountType: 'BUSINESS', videoId, videoAvailable: true,
      baselineGroupId: baselineId, inventoryScope: 'all-documented-statuses-v1', complete: true, groupCount: 1, campaignCount: 0,
      groupPages: 1, campaignPages: 1, checkedAt: '2026-12-02T04:00:00.000Z' });
    expect(proof.inventorySha256).toMatch(/^[a-f0-9]{64}$/); expect(proof).not.toHaveProperty('requestSha256');
    expect(h.writes).toEqual([]); expect(h.checkpoint).not.toHaveBeenCalled();
    const urls = h.fetchImpl.mock.calls.map(([url]) => new URL(url));
    expect(urls.find(u => u.pathname.endsWith('/adCampaignGroups')).searchParams.get('search'))
      .toBe('(status:(values:List(ACTIVE,ARCHIVED,CANCELED,DRAFT,PAUSED,PENDING_DELETION,REMOVED)))');
    expect(urls.find(u => u.pathname.endsWith('/adCampaigns')).searchParams.get('search'))
      .toBe('(status:(values:List(ACTIVE,PAUSED,ARCHIVED,COMPLETED,CANCELED,DRAFT,PENDING_DELETION,REMOVED)))');
  });
  it('follows an empty page cursor and finds a hidden COMPLETED campaign', async () => {
    const h = harness(); h.state.campaignPage = u => u.searchParams.has('pageToken')
      ? json({ elements: [other('999', 'COMPLETED')], metadata: {} }) : json({ elements: [], metadata: { nextPageToken: 'next-page' } });
    await expect(h.inspect()).rejects.toMatchObject({ code: 'linkedin_video_inventory_conflict' });
    expect(h.fetchImpl.mock.calls.some(([url]) => new URL(url).searchParams.get('pageToken') === 'next-page')).toBe(true);
  });
  it.each(['legacy-next', 'bad-paging', 'bad-links', 'unfinished-total', 'repeated-cursor', 'too-many-pages'])('never accepts %s as complete evidence', async what => {
    const h = harness(); let pageNumber = 0;
    h.state.groupPage = () => {
      pageNumber++;
      const data = { elements: pageNumber === 1 ? [h.state.baseline] : [], metadata: {} };
      if (what === 'legacy-next') data.paging = { links: [{ rel: 'next', href: 'https://api.linkedin.com/rest/unused' }] };
      if (what === 'bad-paging') data.paging = [];
      if (what === 'bad-links') data.paging = { links: 'next' };
      if (what === 'unfinished-total') data.paging = { total: 2 };
      if (what === 'repeated-cursor') data.metadata.nextPageToken = 'same-token';
      if (what === 'too-many-pages') data.metadata.nextPageToken = `page-${pageNumber}`;
      return json(data);
    };
    await expect(h.inspect()).rejects.toMatchObject({ code: 'linkedin_inventory_unread' });
    expect(pageNumber).toBeLessThanOrEqual(10); expect(h.writes).toEqual([]);
  });
  it.each(['test-row', 'removed-row', 'unknown-status', 'missing-baseline', 'wrong-account', 'enterprise', 'unavailable-video', 'wrong-video-owner'])
  ('refuses %s instead of ignoring it', async what => {
    const h = harness();
    if (what === 'test-row') h.state.extraGroups.push({ ...other('999'), test: true });
    if (what === 'removed-row') h.state.extraGroups.push(other('999', 'REMOVED'));
    if (what === 'unknown-status') h.state.baseline.status = 'UNKNOWN';
    if (what === 'missing-baseline') h.state.baseline.id = '999';
    if (what === 'wrong-account') h.state.account.reference = 'urn:li:organization:111034576';
    if (what === 'enterprise') h.state.account.type = 'ENTERPRISE';
    if (what === 'unavailable-video') h.state.media.status = 'PROCESSING';
    if (what === 'wrong-video-owner') h.state.media.owner = 'urn:li:organization:111034576';
    await expect(h.inspect()).rejects.toHaveProperty('code'); expect(h.writes).toEqual([]);
  });
});

describe('one frozen provider start inside the original authorization', () => {
  it('creates matching group/campaign schedules with unchanged original end and caps, binding proof only to group intent', async () => {
    const h = harness(), preview = await h.inspect();
    await expect(h.create()).resolves.toMatchObject({ verified: true, campaignGroupId: '701', campaignId: '702' });
    const expected = { start: Date.parse(effectiveStartAt), end: Date.parse(endAt) };
    expect(h.state.group.runSchedule).toEqual(expected); expect(h.state.campaign.runSchedule).toEqual(expected);
    expect(h.state.group.totalBudget).toEqual({ amount: '100.00', currencyCode: 'USD' });
    expect(h.state.campaign.dailyBudget).toEqual({ amount: '10.00', currencyCode: 'USD' });
    expect(h.writes.map(row => row.resource)).toEqual(['group', 'campaign']);
    const checkpoints = h.checkpoint.mock.calls.map(([event]) => event);
    expect(checkpoints[0]).toMatchObject({ stage: 'group_create_attempted', startAt: effectiveStartAt, endAt, scheduleHash: providerSchedule.hash,
      inventoryProof: { inventorySha256: preview.inventorySha256, videoId, videoAvailable: true } });
    expect(checkpoints.slice(1).every(event => !Object.hasOwn(event, 'inventoryProof'))).toBe(true);
    expect(checkpoints.every(event => event.startAt === effectiveStartAt && event.endAt === endAt && event.scheduleHash === providerSchedule.hash)).toBe(true);
    expect(h.events.indexOf('group_created')).toBeLessThan(h.events.indexOf('GET:group'));
    expect(parameters.startAt).toBe(originalStartAt); expect(parameters.endAt).toBe(endAt);
  });
  it.each(['extend-end', 'before-window', 'at-original-start', 'at-end', 'missing-hash', 'bad-id', 'extra-field', 'short-original-window'])
  ('rejects %s before new provider requests', async what => {
    const h = harness(), amended = { ...providerSchedule }, changes = { providerSchedule: amended };
    if (what === 'extend-end') amended.endAt = '2026-12-12T04:10:00.000Z';
    if (what === 'before-window') amended.startAt = '2026-12-01T04:10:00.000Z';
    if (what === 'at-original-start') amended.startAt = originalStartAt;
    if (what === 'at-end') amended.startAt = endAt;
    if (what === 'missing-hash') delete amended.hash;
    if (what === 'bad-id') amended.id = 'not-an-amendment';
    if (what === 'extra-field') amended.allowExtension = true;
    if (what === 'short-original-window') changes.startAt = effectiveStartAt;
    await expect(h.create(changes)).rejects.toMatchObject({ code: 'linkedin_invalid_request' });
    expect(h.fetchImpl).not.toHaveBeenCalled(); expect(h.writes).toEqual([]);
  });
  it('does not relax the original ten-day requirement for unamended callers', async () => {
    const h = harness();
    await expect(h.client.planPaidVideoDraft({ ...parameters, startAt: effectiveStartAt, providerSchedule: null })).rejects.toMatchObject({ code: 'linkedin_invalid_request' });
    expect(h.fetchImpl).not.toHaveBeenCalled();
  });
  it.each(['before-group', 'after-group-intent', 'before-campaign', 'after-campaign-intent'])('stops a stale S at %s without shifting either date', async when => {
    const h = harness();
    const expire = () => vi.setSystemTime(new Date('2026-12-02T04:09:30.000Z'));
    if (when === 'before-group') expire();
    const checkpoint = async event => {
      await h.checkpoint(event);
      if ((when === 'after-group-intent' && event.stage === 'group_create_attempted') ||
        (when === 'before-campaign' && event.stage === 'group_created') ||
        (when === 'after-campaign-intent' && event.stage === 'campaign_create_attempted')) expire();
      return true;
    };
    await expect(h.create({ checkpoint })).rejects.toMatchObject({ code: 'linkedin_video_start_elapsed' });
    expect(h.writes.map(row => row.resource)).toEqual(when.includes('campaign') ? ['group'] : []);
    if (h.state.group) expect(h.state.group.runSchedule).toEqual({ start: Date.parse(effectiveStartAt), end: Date.parse(endAt) });
  });
  it.each(['group', 'campaign'])('does not refresh/replay a refused %s POST', async resource => {
    const h = harness(); h.state.failCreate = resource; h.state.failStatus = 401;
    await expect(h.create()).rejects.toMatchObject({ code: 'linkedin_token_invalid' });
    expect(h.writes.filter(row => row.resource === resource)).toHaveLength(1); expect(h.events).not.toContain('renew');
  });
  it('retains bounded validation details and stops after a failed creation', async () => {
    const h = harness(); h.state.failCreate = 'group'; let failed;
    try { await h.create(); } catch (error) { failed = error; }
    expect(linkedinFailureDetails(failed)).toMatchObject({ linkedin: { status: 400, method: 'POST', resource: 'adCampaignGroups', errorCode: 'DATE_TOO_EARLY' } });
    expect(h.writes.map(row => row.resource)).toEqual(['group']);
  });
  it('refuses a durable group intent before sending and does not trust caller preview evidence', async () => {
    const h = harness();
    await expect(h.create({ checkpoint: async () => false, inventoryProof: { verified: true } })).rejects.toMatchObject({ code: 'linkedin_video_checkpoint_required' });
    expect(h.writes).toEqual([]);
  });
  it.each(['baseline', 'extra-group', 'malformed-budget'])('stops before campaign creation when the new group inventory changes %s', async what => {
    const h = harness(); h.state.afterGroup = () => {
      if (what === 'baseline') h.state.baseline.name = 'Unexpectedly changed';
      if (what === 'extra-group') h.state.extraGroups.push(other('999'));
      if (what === 'malformed-budget') h.state.group.totalBudget.amount = [100];
    };
    await expect(h.create()).rejects.toHaveProperty('code');
    expect(h.writes.map(row => row.resource)).toEqual(['group']);
  });
  it('preserves S through creative creation and later activation after S has elapsed', async () => {
    const h = harness(); await h.create();
    vi.setSystemTime(new Date('2026-12-02T04:30:00.000Z'));
    await expect(h.verify()).resolves.toMatchObject({ verified: true });
    await expect(h.creative()).resolves.toMatchObject({ intendedStatus: 'DRAFT', review: null, serving: false });
    await expect(h.activate()).resolves.toMatchObject({ review: 'PENDING', providerServing: false });
    expect(h.state.group.runSchedule).toEqual({ start: Date.parse(effectiveStartAt), end: Date.parse(endAt) });
    expect(h.state.campaign.runSchedule).toEqual(h.state.group.runSchedule);
    expect(h.checkpoint.mock.calls.every(([event]) => event.startAt === effectiveStartAt && event.endAt === endAt && event.scheduleHash === providerSchedule.hash)).toBe(true);
    expect(h.writes.map(row => row.resource)).toEqual(['group', 'campaign', 'creative', 'activate:creative', 'activate:group', 'activate:campaign']);
  });
  it('rejects a shifted provider start on readback and refuses activation after the original end', async () => {
    const h = harness(); await h.create();
    h.state.campaign.runSchedule = { ...h.state.campaign.runSchedule, start: Date.parse(effectiveStartAt) + 60_000 };
    await expect(h.verify()).rejects.toMatchObject({ code: 'linkedin_video_draft_mismatch' });
    vi.setSystemTime(new Date('2026-12-12T01:38:00.001Z'));
    await expect(h.activate()).rejects.toMatchObject({ code: 'linkedin_invalid_request' });
    expect(h.writes.map(row => row.resource)).toEqual(['group', 'campaign']);
  });
});
