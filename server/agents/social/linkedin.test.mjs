import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { linkedinClient, linkedinComment, linkedinPost, linkedinVideo, littleText, memberRefusal, schemaRefusalFields } from './linkedin.mjs';

const token = 'AQX-linkedin-member-token-0123456789';
const fresh = 'AQX-renewed-linkedin-token-abcdefghij';
const org = 'urn:li:organization:5550001';
const post = 'urn:li:share:7100000000000000001';
const paidUser = { account: 'urn:li:sponsoredAccount:561614589', user: 'urn:li:person:paid-member', role: 'ACCOUNT_BILLING_ADMIN' };
const comment = 'urn:li:comment:(urn:li:activity:7100000000000000009,7200000000000000002)';
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
/** Routes on the method and the decoded path, e.g. "GET /rest/socialActions/urn:li:share:1/comments". */
const route = handlers => vi.fn(async (url, init = {}) => {
  const parsed = new URL(url);
  const key = `${init.method ?? 'GET'} ${decodeURIComponent(parsed.pathname)}`;
  for (const [pattern, reply] of handlers) if (pattern.test(key)) return typeof reply === 'function' ? reply(parsed, init) : reply instanceof Response ? reply.clone() : json(reply);
  return json({ message: 'unknown path' }, 404);
});
const client = (fetchImpl, over = {}) => linkedinClient({ token, organizationId: '5550001', adAccountId: '5080001', fetchImpl, ...over });
const bodyOf = call => JSON.parse(call[1].body);

describe('December executive or marketing audience', () => {
  it('resolves named roles, counts the exact OR audience before creating, and verifies saved targeting before activation', async () => {
    const identity = '561614589:147049306', audience = 'pa-healthcare-executive-marketing-v1';
    const states = [{ code: 'PA', name: 'Pennsylvania' }];
    const seniors = ['Director', 'VP', 'CXO', 'Partner', 'Owner', 'Manager'];
    let total = 299, saved = null, expanded = true, group = null;
    const fetchImpl = vi.fn(async (url, init = {}) => {
      const parsed = new URL(url), path = parsed.pathname, method = init.method ?? 'GET';
      if (path.endsWith('/adTargetingEntities')) {
        const facet = parsed.searchParams.get('facet');
        if (facet.endsWith(':locations')) return json({ elements: [{ name: 'Pennsylvania, United States', urn: 'urn:li:geo:101689' }] });
        const names = facet.endsWith(':seniorities') ? seniors : ['Marketing', 'Business Development', 'Engineering'];
        const type = facet.endsWith(':seniorities') ? 'seniority' : 'function';
        return json({ elements: names.map((name, i) => ({ name, facetUrn: facet, urn: `urn:li:${type}:${i+20}` })) });
      }
      if (path.endsWith('/audienceCounts')) return json({ elements: [{ total }] });
      if (path.endsWith('/adAccounts/561614589')) return json({ id: 561614589, reference: 'urn:li:organization:147049306', currency: 'USD', status: 'ACTIVE', test: false, servingStatuses: ['RUNNABLE'] });
      if (method === 'POST' && path.endsWith('/adCampaignGroups')) { group = JSON.parse(init.body); return json({}, 201, { 'x-restli-id': '701' }); }
      if (method === 'GET' && path.endsWith('/adCampaignGroups/701')) return json({ ...group, id: 701 });
      if (method === 'POST' && path.endsWith('/adCampaigns')) { saved = JSON.parse(init.body); return json({}, 201, { 'x-restli-id': '702' }); }
      if (method === 'GET' && path.endsWith('/adCampaigns/702')) return json({ ...saved, id: 702, audienceExpansionEnabled: expanded });
      if (method === 'POST' && /\/(adCampaigns\/702|adCampaignGroups\/701)$/.test(path)) return json({});
      return json({}, 404);
    });
    const li = client(fetchImpl, { paidIdentity: identity });
    const input = { name: 'Intel December', dailyBudgetCents: 1000, totalBudgetCents: 10000, startAt: '2026-12-01T15:00:00Z', endAt: '2026-12-11T05:00:00Z', expectedPaidIdentity: identity, audience, states };
    await expect(li.createCampaign(input)).rejects.toMatchObject({ code: 'linkedin_audience_too_small_or_unverified' });
    expect(fetchImpl.mock.calls.some(([, init]) => init.method === 'POST')).toBe(false);
    total = 1200;
    expect(await li.verifyIntelAudience({ states })).toEqual({ audience, total });
    await li.createCampaign(input);
    expect(saved).toMatchObject({ audienceExpansionEnabled: false, offsiteDeliveryEnabled: false });
    expect(saved.targetingCriteria.include.and[3].or).toEqual({ 'urn:li:adTargetingFacet:seniorities': [20,21,22,23,24].map(id => `urn:li:seniority:${id}`), 'urn:li:adTargetingFacet:jobFunctions': ['urn:li:function:20','urn:li:function:21'] });
    expect(saved.targetingCriteria.include.and[0].or).toEqual({ 'urn:li:adTargetingFacet:locations': ['urn:li:geo:101689'] });
    const countUrl = decodeURIComponent(fetchImpl.mock.calls.find(([url]) => url.includes('/audienceCounts'))[0]);
    expect(countUrl).toContain('q=targetingCriteriaV2');
    expect(countUrl).toContain('urn:li:adTargetingFacet:seniorities:List(urn:li:seniority:20,urn:li:seniority:21,urn:li:seniority:22,urn:li:seniority:23,urn:li:seniority:24),urn:li:adTargetingFacet:jobFunctions:List(urn:li:function:20,urn:li:function:21)');
    const start = { campaignGroupId: '701', campaignId: '702', expectedPaidIdentity: identity, audience, states };
    await expect(li.startCampaign(start)).rejects.toMatchObject({ code: 'linkedin_audience_changed' });
    expect(fetchImpl.mock.calls.some(([url, init]) => url.endsWith('/adCampaignGroups/701') && init.method === 'POST')).toBe(false);
    expanded = false;
    await expect(li.startCampaign(start)).resolves.toEqual({ started: true });
    // A separate read-only video verification requires the precise budget, schedule and format.
    const videoStart = '2026-12-01T15:00:00Z', videoEnd = '2026-12-11T15:00:00Z';
    const schedule = { start: Date.parse(videoStart), end: Date.parse(videoEnd) };
    const check = { ...start, startAt: videoStart, endAt: videoEnd };
    saved.runSchedule = schedule;
    group.runSchedule = schedule;
    const writes = () => fetchImpl.mock.calls.filter(([, init]) => init.method === 'POST').length;
    const before = writes();
    await expect(li.verifyPaidVideoDraft(check)).rejects.toMatchObject({ code: 'linkedin_video_draft_mismatch' });
    saved.format = 'SINGLE_VIDEO';
    const legacyAd = { adsetId: '702', expectedPaidIdentity: identity, message: 'Old artwork', headline: 'Old artwork', description: 'Old artwork', link: 'https://www.caremetricintel.com/county-report', imageHash: 'urn:li:image:C4E10AQbest' };
    await expect(li.createAd(legacyAd)).rejects.toMatchObject({ code: 'linkedin_video_draft_mismatch' });
    saved.format = undefined;
    await expect(li.createAd(legacyAd)).rejects.toMatchObject({ code: 'linkedin_video_draft_mismatch' });
    saved.format = 'SINGLE_VIDEO';
    expect(writes()).toBe(before);
    await expect(li.startCampaign(start)).rejects.toMatchObject({ code: 'linkedin_audience_changed' });
    await expect(li.startCampaign({ ...start, audience: null })).rejects.toMatchObject({ code: 'linkedin_audience_changed' });
    await expect(li.verifyPaidVideoDraft(check)).resolves.toEqual({ verified: true, campaignGroupId: '701', campaignId: '702', groupStatus: 'DRAFT', campaignStatus: 'DRAFT', audience, total: 1200 });
    group.totalBudget.amount = '101.00';
    await expect(li.verifyPaidVideoDraft(check)).rejects.toMatchObject({ code: 'linkedin_video_draft_mismatch' });
    group.totalBudget.amount = '100.00';
    saved.dailyBudget.amount = '11.00';
    await expect(li.verifyPaidVideoDraft(check)).rejects.toMatchObject({ code: 'linkedin_video_draft_mismatch' });
    saved.dailyBudget.amount = '10.00';
    expanded = true;
    await expect(li.verifyPaidVideoDraft(check)).rejects.toMatchObject({ code: 'linkedin_video_draft_mismatch' });
    expanded = false;
    total = 299;
    await expect(li.verifyPaidVideoDraft(check)).rejects.toMatchObject({ code: 'linkedin_audience_too_small_or_unverified' });
    await expect(li.verifyPaidVideoDraft({ ...check, endAt: '2026-12-12T15:00:00Z' })).rejects.toMatchObject({ code: 'linkedin_invalid_request' });
    await expect(li.verifyPaidVideoDraft({ ...check, expectedPaidIdentity: '5080001:5550001' })).rejects.toMatchObject({ code: 'linkedin_identity_changed' });
    expect(writes()).toBe(before);
  });
});

describe('dedicated Intel paid identity', () => {
  it('requires provider-confirmed account and Page association, without changing the organic Page', async () => {
    let reference = 'urn:li:organization:5550001';
    const fetchImpl = route([
      [/^GET \/rest\/adAccounts\/561614589$/, () => json({ id: 561614589, reference, currency: 'USD', status: 'ACTIVE', test: false, servingStatuses: ['RUNNABLE'] })],
      [/^POST \/rest\/posts$/, json({}, 201, { 'x-restli-id': post })],
      [/^POST \/rest\/adAccounts\/561614589\/adCampaignGroups$/, json({}, 201, { 'x-restli-id': '701' })],
      [/^POST \/rest\/adAccounts\/561614589\/adCampaigns$/, json({}, 201, { 'x-restli-id': '702' })],
    ]);
    const li = client(fetchImpl, { paidIdentity: '561614589:147049306' });
    expect(li.ids).toEqual({ organization: '5550001', account: '561614589', paidOrganization: '147049306' });
    expect(await li.adAccountStatus()).toMatchObject({ ready: false, organizationMatches: false });
    await expect(li.createCampaign({ name: 'Intel', dailyBudgetCents: 1000 })).rejects.toMatchObject({ code: 'linkedin_account_not_ready' });
    expect(fetchImpl.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    reference = 'urn:li:organization:147049306';
    expect(await li.adAccountStatus()).toMatchObject({ ready: true, organizationMatches: true });
    await expect(li.createCampaign({ name: 'Intel', dailyBudgetCents: 1000, expectedPaidIdentity: '5080001:5550001' })).rejects.toMatchObject({ code: 'linkedin_identity_changed' });
    await li.createCampaign({ name: 'Intel', dailyBudgetCents: 1000, expectedPaidIdentity: '561614589:147049306' });
    const campaign = fetchImpl.mock.calls.find(([url, init]) => String(url).endsWith('/adCampaigns') && init?.method === 'POST');
    expect(bodyOf(campaign).associatedEntity).toBe(reference);
    await expect(li.startCampaign({ campaignGroupId: '701', campaignId: '702', expectedPaidIdentity: '5080001:5550001' })).rejects.toMatchObject({ code: 'linkedin_identity_changed' });
    await expect(li.createAd({ adsetId: '702', message: 'Intel', headline: 'Intel', description: 'Intel', link: 'https://www.caremetricintel.com/county-report', expectedPaidIdentity: '5080001:5550001' })).rejects.toMatchObject({ code: 'linkedin_identity_changed' });
    await li.publishPost({ message: 'Organic post' });
    const organic = fetchImpl.mock.calls.find(([url, init]) => String(url).endsWith('/posts') && init?.method === 'POST');
    expect(bodyOf(organic).author).toBe(org);
  });

  it('starts an ordinary Intel campaign when the saved targeting is the roster audience, and not a video', async () => {
    const identity = '561614589:147049306';
    let saved = null;
    const fetchImpl = vi.fn(async (url, init = {}) => {
      const path = new URL(url).pathname;
      const method = init.method ?? 'GET';
      if (path.endsWith('/adAccounts/561614589') && method === 'GET') return json({ id: 561614589, reference: 'urn:li:organization:147049306', currency: 'USD', status: 'ACTIVE', test: false, servingStatuses: ['RUNNABLE'], type: 'BUSINESS' });
      if (path.endsWith('/adTargetingEntities')) return json({ elements: [{ name: 'Pennsylvania, United States', urn: 'urn:li:geo:101689' }] });
      if (method === 'POST' && path.endsWith('/adCampaignGroups')) return json({}, 201, { 'x-restli-id': 'urn:li:sponsoredCampaignGroup:701' });
      if (method === 'POST' && path.endsWith('/adCampaigns') && !path.includes('PARTIAL')) { saved = JSON.parse(init.body); return json({}, 201, { 'x-restli-id': 'urn:li:sponsoredCampaign:702' }); }
      if (method === 'GET' && path.endsWith('/adCampaigns/702')) return json({ ...saved, id: 702 });
      if (method === 'POST') return json({});
      return json({}, 404);
    });
    const li = client(fetchImpl, { paidIdentity: identity });
    const states = [{ code: 'PA', name: 'Pennsylvania' }];
    await li.createCampaign({ name: 'Intel prospecting', dailyBudgetCents: 1000, expectedPaidIdentity: identity, states });
    expect(saved.format).toBe('STANDARD_UPDATE');
    expect(saved.targetingCriteria.include.and[0].or['urn:li:adTargetingFacet:locations']).toEqual(['urn:li:geo:101689']);
    await expect(li.startCampaign({ campaignGroupId: '701', campaignId: '702', expectedPaidIdentity: identity, states })).resolves.toEqual({ started: true });
    saved.format = 'SINGLE_VIDEO';
    await expect(li.startCampaign({ campaignGroupId: '701', campaignId: '702', expectedPaidIdentity: identity, states })).rejects.toMatchObject({ code: 'linkedin_audience_changed' });
  });
});

describe('confirmed LinkedIn social writes', () => {
  it.each([
    ['Page post', li => li.publishPost({ message: 'Approved post.' })],
    ['founder post', li => li.publishMemberPost({ message: 'Approved post.' })],
    ['comment reply', li => li.reply({ id: comment, parentId: post, message: 'Thanks for asking.' })],
  ])('does not report a %s as published without a valid provider id', async (_, work) => {
    for (const id of [null, '', 'invalid']) {
      const fetchImpl = route([
        [/^GET \/v2\/userinfo$/, { sub: 'founder' }],
        [/^POST/, json({}, 201, id === null ? {} : { 'x-restli-id': id })],
      ]);
      await expect(work(client(fetchImpl, { memberToken: token }))).rejects.toMatchObject({ code: 'linkedin_unconfirmed', transient: false });
      expect(fetchImpl.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);
    }
  });

  it('accepts a numeric LinkedIn comment receipt as well as a comment URN', async () => {
    const fetchImpl = route([[/^POST/, json({}, 201, { 'x-restli-id': '7200000000000000007' })]]);
    expect(await client(fetchImpl).reply({ id: comment, parentId: post, message: 'Thanks for asking.' })).toEqual({ id: '7200000000000000007' });
  });
});

describe('LinkedIn approved videos', () => {
  const video = 'urn:li:video:C4E10AQFvideo';
  const videoUrl = `https://help.caremetric.ai/api/creative/a/${'a'.repeat(64)}.mp4`;
  const mp4 = () => { const bytes = Buffer.alloc(80_000, 0); bytes.write('ftyp', 4); return bytes; };
  const instructions = () => [
    { uploadUrl: 'https://www.linkedin.com/dms-uploads/video/1', firstByte: 0, lastByte: 39_999 },
    { uploadUrl: 'https://www.linkedin.com/dms-uploads/video/2', firstByte: 40_000, lastByte: 79_999 },
  ];
  function videoFetch({ parts = instructions(), sourceType = 'video/mp4', sourceLength = null, uploadStatus = 201, etag = true, status = 'AVAILABLE', postId = post, owner = org } = {}) {
    return vi.fn(async (url, init = {}) => {
      const parsed = new URL(url);
      if (parsed.host === 'help.caremetric.ai') return new Response(mp4(), { headers: { 'Content-Type': sourceType, ...(sourceLength ? { 'Content-Length': String(sourceLength) } : {}) } });
      if (parsed.pathname === '/rest/videos' && parsed.searchParams.get('action') === 'initializeUpload') return json({ value: { video, uploadToken: 'upload-session', uploadInstructions: parts } });
      if (parsed.pathname.startsWith('/dms-uploads/')) return new Response(null, { status: uploadStatus, headers: etag ? { ETag: `"part-${parsed.pathname.at(-1)}"` } : {} });
      if (parsed.pathname === '/rest/videos' && parsed.searchParams.get('action') === 'finalizeUpload') return json({});
      if (parsed.pathname.startsWith('/rest/videos/')) return json({ id: video, status, owner });
      if (parsed.pathname === '/rest/posts') return json({}, 201, postId ? { 'x-restli-id': postId } : {});
      return json({}, 404);
    });
  }

  it('prepares every exact byte range, finalizes in ETag order, and publishes only in the separate stage', async () => {
    const fetchImpl = videoFetch();
    const li = client(fetchImpl);
    expect(linkedinVideo(video)).toBe(video);
    expect(linkedinVideo('urn:li:video:bad/../posts')).toBeNull();
    expect(await li.prepareVideo({ videoUrl })).toEqual({ id: video });
    expect(fetchImpl.mock.calls.filter(([url]) => new URL(url).pathname === '/rest/posts')).toHaveLength(0);
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ redirect: 'error' });
    expect(fetchImpl.mock.calls[0][1].headers).toBeUndefined();
    expect(bodyOf(fetchImpl.mock.calls[1])).toEqual({ initializeUploadRequest: { owner: org, fileSizeBytes: 80_000, uploadCaptions: false, uploadThumbnail: false } });
    const puts = fetchImpl.mock.calls.filter(([, init]) => init.method === 'PUT');
    expect(puts.map(([, init]) => init.body.length)).toEqual([40_000, 40_000]);
    expect(Buffer.concat(puts.map(([, init]) => init.body))).toEqual(mp4());
    for (const [url, init] of puts) {
      expect(new URL(url).host).toBe('www.linkedin.com');
      expect(init).toMatchObject({ redirect: 'error', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' } });
    }
    expect(bodyOf(fetchImpl.mock.calls.at(-1))).toEqual({ finalizeUploadRequest: { video, uploadToken: 'upload-session', uploadedPartIds: ['part-1', 'part-2'] } });
    expect(await li.readVideo(video)).toEqual({ ready: true, failed: false });
    expect(await li.publishVideo({ videoId: video, message: 'See this workflow. #HomeHealth' })).toEqual({ id: post });
    expect(bodyOf(fetchImpl.mock.calls.at(-1))).toMatchObject({ author: org, commentary: 'See this workflow. {hashtag|\\#|HomeHealth}',
      distribution: { feedDistribution: 'MAIN_FEED' }, lifecycleState: 'PUBLISHED', content: { media: { id: video } } });
  });

  it('prepares a paid video using only verified bytes and the dedicated paid Page and credential', async () => {
    const identity = '561614589:147049306', paidOrg = 'urn:li:organization:147049306';
    const adsToken = 'AQX-dedicated-ads-token-0123456789';
    const bytes = mp4(), sha256 = createHash('sha256').update(bytes).digest('hex');
    const media = videoFetch({ owner: paidOrg });
    const fetchImpl = vi.fn(async (url, init) => {
      if (new URL(url).pathname === '/rest/adAccounts/561614589') return json({ id: 561614589, reference: paidOrg, currency: 'USD', status: 'ACTIVE', test: false, servingStatuses: ['RUNNABLE'] });
      if (new URL(url).pathname === '/rest/adAccountUsers') return json({ elements: [paidUser] });
      return media(url, init);
    });
    const li = client(fetchImpl, { paidIdentity: identity, adsToken });
    await expect(li.preparePaidVideo({ bytes, sha256, expectedPaidIdentity: '5080001:5550001' })).rejects.toMatchObject({ code: 'linkedin_identity_changed' });
    await expect(li.preparePaidVideo({ bytes, sha256: '0'.repeat(64), expectedPaidIdentity: identity })).rejects.toMatchObject({ code: 'linkedin_invalid_video' });
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(li.preparePaidVideo({ bytes, sha256, expectedPaidIdentity: identity })).rejects.toMatchObject({ code: 'linkedin_video_checkpoint_required' });
    expect(fetchImpl).not.toHaveBeenCalled();
    const checkpoint = vi.fn(async () => true);
    expect(await li.preparePaidVideo({ bytes, sha256, expectedPaidIdentity: identity, checkpoint })).toEqual({ id: video });
    expect(checkpoint.mock.calls.map(([event]) => event)).toEqual([
      { identity, sha256, stage: 'video_upload_attempted' },
      { identity, sha256, stage: 'video_upload_initialized', videoId: video },
      { identity, sha256, stage: 'video_finalize_attempted', videoId: video },
      { identity, sha256, stage: 'video_finalized', videoId: video },
    ]);
    const initial = fetchImpl.mock.calls.find(([url]) => new URL(url).searchParams.get('action') === 'initializeUpload');
    expect(bodyOf(initial).initializeUploadRequest.owner).toBe(paidOrg);
    expect(await li.readPaidVideo(video, { expectedPaidIdentity: identity })).toEqual({ ready: true, failed: false });
    for (const [, init] of fetchImpl.mock.calls) expect(init.headers.Authorization).toBe(`Bearer ${adsToken}`);
    expect(fetchImpl.mock.calls.some(([url]) => /\/posts|\/creatives|\/adCampaigns/.test(new URL(url).pathname))).toBe(false);
    await expect(li.readVideo(video)).rejects.toMatchObject({ code: 'linkedin_invalid_video' });
  });

  it.each([
    ['video_upload_attempted', 0, 0, 0],
    ['video_upload_initialized', 1, 0, 0],
    ['video_finalize_attempted', 1, 2, 0],
    ['video_finalized', 1, 2, 1],
  ])('stops paid media preparation at unacknowledged checkpoint %s', async (refused, starts, puts, finishes) => {
    const identity = '561614589:147049306', paidOrg = 'urn:li:organization:147049306';
    const bytes = mp4(), sha256 = createHash('sha256').update(bytes).digest('hex');
    const media = videoFetch({ owner: paidOrg });
    const fetchImpl = vi.fn(async (url, init) => {
      const path = new URL(url).pathname;
      if (path === '/rest/adAccounts/561614589') return json({ id: 561614589, reference: paidOrg, currency: 'USD', status: 'ACTIVE', test: false, servingStatuses: ['RUNNABLE'] });
      if (path === '/rest/adAccountUsers') return json({ elements: [paidUser] });
      return media(url, init);
    });
    const li = client(fetchImpl, { paidIdentity: identity });
    const checkpoint = vi.fn(async event => event.stage !== refused);
    await expect(li.preparePaidVideo({ bytes, sha256, expectedPaidIdentity: identity, checkpoint })).rejects.toMatchObject({ code: 'linkedin_video_checkpoint_required' });
    expect(media.mock.calls.filter(([url]) => new URL(url).searchParams.get('action') === 'initializeUpload')).toHaveLength(starts);
    expect(media.mock.calls.filter(([, init]) => init.method === 'PUT')).toHaveLength(puts);
    expect(media.mock.calls.filter(([url]) => new URL(url).searchParams.get('action') === 'finalizeUpload')).toHaveLength(finishes);
    expect(checkpoint.mock.calls.at(-1)[0].stage).toBe(refused);
    expect(JSON.stringify(checkpoint.mock.calls)).not.toContain('upload-session');
    expect(JSON.stringify(checkpoint.mock.calls)).not.toContain('https://');
  });

  it('refuses paid video readback without positive identity and beneficiary evidence', async () => {
    const identity = '561614589:147049306';
    for (const owner of [org, undefined, null]) {
      const fetchImpl = route([[/^GET \/rest\/videos\//, { id: video, owner, status: 'AVAILABLE' }]]);
      await expect(client(fetchImpl, { paidIdentity: identity }).readPaidVideo(video, { expectedPaidIdentity: identity })).rejects.toMatchObject({ code: 'linkedin_invalid_video' });
    }
    const fetchImpl = vi.fn();
    await expect(client(fetchImpl).readPaidVideo(video, { expectedPaidIdentity: identity })).rejects.toMatchObject({ code: 'linkedin_identity_changed' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(['PROCESSING', 'WAITING_UPLOAD', 'PROCESSING_FAILED'])('polls %s without posting', async status => {
    const fetchImpl = videoFetch({ status });
    const li = client(fetchImpl);
    expect(await li.readVideo(video)).toEqual({ ready: false, failed: status === 'PROCESSING_FAILED' });
    expect(fetchImpl.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true);
  });

  it('rejects bad sources, oversized downloads and non-MP4 media before asking LinkedIn to upload', async () => {
    for (const invalidUrl of ['http://help.caremetric.ai/a.mp4', 'https://user:secret@help.caremetric.ai/a.mp4', 'https://help.caremetric.ai/unapproved.mp4', `${videoUrl}?x=1`, 'not-a-url']) {
      const fetchImpl = videoFetch();
      await expect(client(fetchImpl).prepareVideo({ videoUrl: invalidUrl })).rejects.toMatchObject({ code: 'linkedin_invalid_video' });
      expect(fetchImpl).not.toHaveBeenCalled();
    }
    for (const input of [{ sourceType: 'image/png' }, { sourceLength: 60 * 1024 * 1024 + 1 }]) {
      const fetchImpl = videoFetch(input);
      await expect(client(fetchImpl).prepareVideo({ videoUrl })).rejects.toMatchObject({ code: 'linkedin_invalid_video' });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
    const fetchImpl = vi.fn(async () => new Response(Buffer.alloc(80_000), { headers: { 'Content-Type': 'video/mp4' } }));
    await expect(client(fetchImpl).prepareVideo({ videoUrl })).rejects.toMatchObject({ code: 'linkedin_invalid_video' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('validates every upload destination and contiguous range before sending any token or bytes', async () => {
    for (const change of [
      { uploadUrl: 'https://evil.example/dms-uploads/video' }, { uploadUrl: 'https://www.linkedin.com.evil.example/video' },
      { uploadUrl: 'http://www.linkedin.com/video' }, { uploadUrl: 'https://user:secret@www.linkedin.com/video' },
      { firstByte: 39_999 }, { lastByte: 80_000 }, { firstByte: '40000' }, { lastByte: 79_998 },
    ]) {
      const parts = instructions(); parts[1] = { ...parts[1], ...change };
      const fetchImpl = videoFetch({ parts });
      await expect(client(fetchImpl).prepareVideo({ videoUrl })).rejects.toMatchObject({ code: 'linkedin_invalid_upload' });
      expect(fetchImpl.mock.calls.some(([, init]) => init.method === 'PUT')).toBe(false);
    }
  });

  it('does not finalize an upload with missing ETags or conceal uncertain publication', async () => {
    const missingEtag = videoFetch({ etag: false });
    await expect(client(missingEtag).prepareVideo({ videoUrl })).rejects.toMatchObject({ code: 'linkedin_unconfirmed' });
    expect(missingEtag.mock.calls.some(([url]) => new URL(url).searchParams.get('action') === 'finalizeUpload')).toBe(false);
    const noPostId = videoFetch({ postId: null });
    await expect(client(noPostId).publishVideo({ videoId: video, message: 'Approved text' })).rejects.toMatchObject({ code: 'linkedin_unconfirmed', transient: false });
    for (const mode of ['network', 'body', 'server', 'server_body']) {
      const known = videoFetch();
      const fetchImpl = vi.fn(async (url, init) => {
        if (new URL(url).pathname !== '/rest/posts') return known(url, init);
        if (mode === 'network') throw new Error(`lost ${token}`);
        if (mode === 'server') return json({}, 503);
        return { ok: mode !== 'server_body', status: mode === 'server_body' ? 503 : 201,
          body: new ReadableStream({ start(controller) { controller.error(new Error('truncated body')); } }) };
      });
      const error = await client(fetchImpl).publishVideo({ videoId: video, message: 'Approved text' }).catch(error => error);
      expect(error).toMatchObject({ code: 'linkedin_unconfirmed', transient: false });
      expect(error.message).not.toContain(token);
      expect(fetchImpl.mock.calls.filter(([url]) => new URL(url).pathname === '/rest/posts')).toHaveLength(1);
    }
  });

  it('refuses a different organization’s media and requires Page configuration', async () => {
    const fetchImpl = videoFetch({ owner: 'urn:li:organization:9' });
    await expect(client(fetchImpl).readVideo(video)).rejects.toMatchObject({ code: 'linkedin_invalid_video' });
    const li = client(vi.fn(), { token: '' });
    await expect(li.prepareVideo({ videoUrl })).rejects.toMatchObject({ code: 'linkedin_not_configured' });
    await expect(li.readVideo(video)).rejects.toMatchObject({ code: 'linkedin_not_configured' });
    await expect(li.publishVideo({ videoId: video, message: 'Approved' })).rejects.toMatchObject({ code: 'linkedin_not_configured' });
  });
});

describe('LinkedIn text and ids', () => {
  it('escapes LinkedIn\'s reserved characters, so nothing a draft says becomes a mention or markup, and keeps real hashtags', () => {
    expect(littleText('Training (annual) @ 100% *done*_ok~ [x] <y> {z} | a\\b')).toBe('Training \\(annual\\) \\@ 100% \\*done\\*\\_ok\\~ \\[x\\] \\<y\\> \\{z\\} \\| a\\\\b');
    expect(littleText('Ready for survey?\n\n#PersonalCareHome #Pennsylvania')).toBe('Ready for survey?\n\n{hashtag|\\#|PersonalCareHome} {hashtag|\\#|Pennsylvania}');
    // A # inside a word or a link is not a hashtag.
    expect(littleText('See https://cmcarebase.com/guide#steps and C#sharp')).toBe('See https://cmcarebase.com/guide\\#steps and C\\#sharp');
  });

  it('accepts only post and comment URNs of the expected shape', () => {
    expect(linkedinPost(post)).toBe(post);
    expect(linkedinPost('urn:li:ugcPost:1')).toBe('urn:li:ugcPost:1');
    expect(linkedinPost('urn:li:share:1/../x')).toBeNull();
    expect(linkedinComment(comment)).toBe(comment);
    expect(linkedinComment('urn:li:comment:(urn:li:activity:1,abc)')).toBeNull();
  });
});

describe('the LinkedIn client', () => {
  it('knows what is connected, from valid ids and a token (or a way to renew one) only', () => {
    expect(client(vi.fn()).configured).toEqual({ page: true, ads: true, member: false });
    expect(linkedinClient({ token, organizationId: org }).configured).toEqual({ page: true, ads: false, member: false });
    expect(linkedinClient({ token, organizationId: '5550001', adAccountId: 'urn:li:sponsoredAccount:5080001' }).ids).toEqual({ organization: '5550001', account: '5080001' });
    expect(linkedinClient({ token: '', organizationId: '5550001', adAccountId: '5080001' }).configured).toEqual({ page: false, ads: false, member: false });
    expect(linkedinClient({ refreshToken: 'AQX-refresh-token-0123456789', clientId: 'app', clientSecret: 'secret', organizationId: '5550001' }).configured).toEqual({ page: true, ads: false, member: false });
    expect(linkedinClient({ token, organizationId: '../me', adAccountId: 'x' }).configured).toEqual({ page: false, ads: false, member: false });
  });

  it('calls only api.linkedin.com with the versioned Rest.li headers, and never puts a token in an error', async () => {
    const fetchImpl = route([[/^POST \/rest\/posts$/, json({}, 201, { 'x-restli-id': post })]]);
    const li = client(fetchImpl, { version: '202609' });
    expect(await li.publishPost({ message: 'Annual training in one place. #PersonalCareHome', link: 'https://cmcarebase.com/pa-training-requirements', linkTitle: 'PA training requirements' })).toEqual({ id: post, image: false });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(new URL(url).host).toBe('api.linkedin.com');
    expect(init.redirect).toBe('error');
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${token}`, 'LinkedIn-Version': '202609', 'X-Restli-Protocol-Version': '2.0.0' });
    expect(bodyOf(fetchImpl.mock.calls[0])).toMatchObject({
      author: org, commentary: 'Annual training in one place. {hashtag|\\#|PersonalCareHome}', visibility: 'PUBLIC', lifecycleState: 'PUBLISHED',
      distribution: { feedDistribution: 'MAIN_FEED' }, content: { article: { source: 'https://cmcarebase.com/pa-training-requirements', title: 'PA training requirements' } },
    });
    const error = await client(route([[/./, json({ message: `bad ${token}` }, 401)]])).recentPosts().catch(caught => caught);
    expect(error).toMatchObject({ code: 'linkedin_token_invalid' });
    expect(JSON.stringify({ message: error.message, code: error.code })).not.toContain(token);
  });

  it('maps LinkedIn errors to codes the Team screen shows, retrying only the transient ones, and never retries a write it may have made', async () => {
    for (const [status, code, transient] of [[429, 'linkedin_rate_limited', true], [403, 'linkedin_permission', false], [503, 'linkedin_unavailable', true], [422, 'linkedin_invalid_request', false]]) {
      await expect(client(route([[/./, json({}, status)]])).adsOverview()).rejects.toMatchObject({ code, transient });
    }
    const lost = client(vi.fn(async () => { throw new TypeError('socket hang up'); }));
    await expect(lost.publishPost({ message: 'Hi' })).rejects.toMatchObject({ code: 'linkedin_unconfirmed', transient: false });
    await expect(lost.recentPosts()).rejects.toMatchObject({ code: 'linkedin_unavailable', transient: true });
  });

  it('keeps the field a schema refusal (HTTP 422) names, and nothing else from its message', async () => {
    const fetchImpl = vi.fn(async url => String(url).endsWith('/adCampaignGroups')
      ? new Response('{}', { status: 201, headers: { 'x-restli-id': 'urn:li:sponsoredCampaignGroup:701' } })
      : json({ message: `ERROR :: /politicalIntent :: field is required but not found and has no default value\nERROR :: /secret${token} :: bad\n`, status: 422 }, 422));
    const error = await client(fetchImpl).createCampaign({ name: 'Test', dailyBudgetCents: 1000 }).catch(caught => caught);
    expect(error).toMatchObject({ code: 'linkedin_invalid_request',
      linkedin: { status: 422, method: 'POST', resource: 'adCampaigns', fieldErrors: [{ code: 'MISSING_FIELD', fieldPath: '/politicalIntent' }] } });
    expect(JSON.stringify(error)).not.toMatch(/secret|AQX|field is required/);
    expect(schemaRefusalFields('Unpermitted fields present in REQUEST_BODY: Data Processing Exception while processing fields [/politicalIntent, /x y]'))
      .toEqual([{ code: 'FIELD_NOT_ALLOWED', fieldPath: '/politicalIntent' }]);
    expect(schemaRefusalFields(null)).toEqual([]);
  });

  it('retains safe request diagnostics without response text, credentials or identifiers', async () => {
    const fetchImpl = route([[/./, json({ message: `secret ${token}`, serviceErrorCode: 100, errorDetails: { token } }, 422)]]);
    const error = await client(fetchImpl).createCampaign({ name: 'Test', dailyBudgetCents: 1000 }).catch(caught => caught);
    expect(error).toMatchObject({ code: 'linkedin_invalid_request', linkedin: { status: 422, method: 'POST', resource: 'adCampaignGroups', serviceErrorCode: 100 } });
    expect(JSON.stringify(error)).not.toMatch(/secret|AQX|5080001|errorDetails/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('renews an expired token once through LinkedIn\'s OAuth endpoint and sends the request again with it', async () => {
    const seen = [];
    const fetchImpl = vi.fn(async (url, init = {}) => {
      const parsed = new URL(url);
      if (parsed.host === 'www.linkedin.com') {
        const form = new URLSearchParams(init.body);
        expect([parsed.pathname, form.get('grant_type'), form.get('refresh_token'), form.get('client_id')]).toEqual(['/oauth/v2/accessToken', 'refresh_token', 'AQX-refresh-token-0123456789', 'app']);
        return json({ access_token: fresh, expires_in: 5_184_000 });
      }
      seen.push(init.headers.Authorization);
      return init.headers.Authorization === `Bearer ${fresh}` ? json({ elements: [] }) : json({}, 401);
    });
    const li = client(fetchImpl, { refreshToken: 'AQX-refresh-token-0123456789', clientId: 'app', clientSecret: 'secret' });
    expect(await li.recentPosts()).toEqual([]);
    expect(seen).toEqual([`Bearer ${token}`, `Bearer ${fresh}`]);
    // Without a way to renew, or when renewing fails, the token is reported invalid and nothing is sent twice.
    const once = route([[/./, json({}, 401)]]);
    await expect(client(once).recentPosts()).rejects.toMatchObject({ code: 'linkedin_token_invalid' });
    expect(once).toHaveBeenCalledTimes(1);
    const refused = vi.fn(async url => (new URL(url).host === 'www.linkedin.com' ? json({ error: 'invalid_grant' }, 400) : json({}, 401)));
    await expect(client(refused, { refreshToken: 'AQX-refresh-token-0123456789', clientId: 'app', clientSecret: 'secret' }).recentPosts()).rejects.toMatchObject({ code: 'linkedin_token_invalid' });
    expect(refused).toHaveBeenCalledTimes(2);
  });

  it('uploads an approved brand image as the link card\'s thumbnail, sending the token only to LinkedIn\'s upload address', async () => {
    const image = 'urn:li:image:C4E10AQFxyz';
    const calls = [];
    const fetchImpl = vi.fn(async (url, init = {}) => {
      const parsed = new URL(url);
      calls.push([init.method ?? 'GET', parsed.host, parsed.pathname, init.headers?.Authorization ?? null]);
      if (parsed.host === 'cdn.example.com') return new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
      if (parsed.pathname === '/rest/images') return json({ value: { uploadUrl: 'https://www.linkedin.com/dms-uploads/sp/v2/abc', image } });
      if (parsed.pathname.startsWith('/dms-uploads/')) return new Response(null, { status: 201 });
      return json({}, 201, { 'x-restli-id': post });
    });
    const li = client(fetchImpl);
    expect(await li.publishPost({ message: 'Hello', link: 'https://cmcarebase.com/signup', linkTitle: 'Start', imageUrl: 'https://cdn.example.com/brand-1.jpg' })).toEqual({ id: post, image: true });
    expect(calls).toEqual([
      ['GET', 'cdn.example.com', '/brand-1.jpg', null],
      ['POST', 'api.linkedin.com', '/rest/images', `Bearer ${token}`],
      ['PUT', 'www.linkedin.com', '/dms-uploads/sp/v2/abc', `Bearer ${token}`],
      ['POST', 'api.linkedin.com', '/rest/posts', `Bearer ${token}`],
    ]);
    expect(new URL(fetchImpl.mock.calls[1][0]).searchParams.get('action')).toBe('initializeUpload');
    expect(bodyOf(fetchImpl.mock.calls[1])).toEqual({ initializeUploadRequest: { owner: org } });
    expect(bodyOf(fetchImpl.mock.calls[3]).content).toEqual({ article: { source: 'https://cmcarebase.com/signup', title: 'Start', thumbnail: image } });
    // Without a link the image is the post's media.
    await li.publishPost({ message: 'Hello', imageUrl: 'https://cdn.example.com/brand-1.jpg' });
    expect(bodyOf(fetchImpl.mock.calls.at(-1)).content).toEqual({ media: { id: image } });
  });

  it('posts without an image rather than send the token anywhere but LinkedIn, or upload something that is not an image', async () => {
    for (const [uploadUrl, contentType] of [['https://uploads.example.com/x', 'image/png'], ['http://www.linkedin.com/dms-uploads/x', 'image/png'], ['https://www.linkedin.com/dms-uploads/x', 'text/html']]) {
      const fetchImpl = vi.fn(async (url, init = {}) => {
        const parsed = new URL(url);
        if (parsed.host === 'cdn.example.com') return new Response('x', { status: 200, headers: { 'Content-Type': contentType } });
        if (parsed.pathname === '/rest/images') return json({ value: { uploadUrl, image: 'urn:li:image:abc' } });
        if (init.method === 'PUT') throw new Error('the token must not leave LinkedIn');
        return json({}, 201, { 'x-restli-id': post });
      });
      expect(await client(fetchImpl).publishPost({ message: 'Hello', link: 'https://cmcarebase.com/signup', imageUrl: 'https://cdn.example.com/a.png' })).toEqual({ id: post, image: false });
      expect(fetchImpl.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
      expect(bodyOf(fetchImpl.mock.calls.at(-1)).content.article).not.toHaveProperty('thumbnail');
    }
    const unreachable = vi.fn(async url => (new URL(url).host === 'cdn.example.com' ? json({}, 404) : json({}, 201, { 'x-restli-id': post })));
    expect(await client(unreachable).publishPost({ message: 'Hello', imageUrl: 'https://cdn.example.com/gone.jpg' })).toEqual({ id: post, image: false });
  });

  it('uses the ad account\'s own app token for ads when there is one, and renews it with that app\'s keys', async () => {
    const adsToken = 'AQX-advertising-app-token-0123456789';
    const renewed = 'AQX-advertising-app-renewed-abcdefghij';
    const used = [];
    const fetchImpl = vi.fn(async (url, init = {}) => {
      const parsed = new URL(url);
      if (parsed.host === 'www.linkedin.com') {
        expect(new URLSearchParams(init.body).get('client_id')).toBe('ads-app');
        return json({ access_token: renewed });
      }
      used.push([parsed.pathname.split('/')[2], init.headers.Authorization]);
      if (init.headers.Authorization === `Bearer ${adsToken}`) return json({}, 401);
      return parsed.pathname === '/rest/posts' && init.method === 'POST' ? json({}, 201, { 'x-restli-id': post }) : json({ elements: [] });
    });
    const li = client(fetchImpl, { adsToken, adsRefreshToken: 'AQX-advertising-refresh-0123456789', adsClientId: 'ads-app', adsClientSecret: 'ads-secret' });
    await li.publishPost({ message: 'Hello' });
    await li.adsOverview({ now: new Date('2026-11-08T15:00:00Z') });
    expect(used[0]).toEqual(['posts', `Bearer ${token}`]);
    expect(used.slice(1).every(([, auth]) => auth === `Bearer ${adsToken}` || auth === `Bearer ${renewed}`)).toBe(true);
    expect(used.some(([, auth]) => auth === `Bearer ${renewed}`)).toBe(true);
    expect(linkedinClient({ adsToken, adAccountId: '5080001' }).configured).toEqual({ page: false, ads: true, member: false });
  });

  it('reads the Page\'s recent posts with their engagement, leaving out sponsored-only posts', async () => {
    const fetchImpl = route([
      [/^GET \/rest\/posts$/, { elements: [
        { id: post, commentary: 'Survey season is here.', publishedAt: Date.parse('2026-11-05T13:45:00Z'), lifecycleState: 'PUBLISHED' },
        { id: 'urn:li:share:7100000000000000002', commentary: 'Sponsored', publishedAt: Date.parse('2026-11-05T13:45:00Z'), adContext: { dscStatus: 'ACTIVE' } },
        { id: 'urn:li:share:7100000000000000003', commentary: 'Draft', lifecycleState: 'DRAFT' },
      ] }],
      [/^GET \/rest\/socialMetadata$/, { results: { [post]: { reactionSummaries: { LIKE: { count: 4 }, PRAISE: { count: 2 } }, commentSummary: { count: 3 } } } }],
    ]);
    expect(await client(fetchImpl).recentPosts()).toEqual([{ platform: 'linkedin', id: post, text: 'Survey season is here.', at: '2026-11-05T13:45:00.000Z',
      url: `https://www.linkedin.com/feed/update/${post}/`, reactions: 6, comments: 3, shares: 0 }]);
    const query = new URL(fetchImpl.mock.calls[0][0]).searchParams;
    expect([query.get('author'), query.get('q')]).toEqual([org, 'author']);
    expect(new URL(fetchImpl.mock.calls[1][0]).search).toContain(`ids=List(${encodeURIComponent(post)})`);
  });

  it('on the Development tier, reads engagement one post at a time for the eight newest and comments on the three newest, never in a batch', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `urn:li:share:71000000000000001${String(i).padStart(2, '0')}`);
    const fetchImpl = route([
      [/^GET \/rest\/posts$/, { elements: ids.map(id => ({ id, commentary: id, lifecycleState: 'PUBLISHED' })) }],
      [/^GET \/rest\/socialMetadata\/urn:li:share:\d+$/, parsed => json({ reactionSummaries: { LIKE: { count: Number(decodeURIComponent(parsed.pathname).slice(-2)) } }, commentSummary: { count: 1 } })],
      [/^GET \/rest\/socialMetadata$/, json({ message: 'BATCH_GET is not allowed on the Development tier' }, 403)],
      [/^GET \/rest\/socialActions\/urn:li:share:\d+\/comments$/, { elements: [] }],
    ]);
    const li = client(fetchImpl, { tier: 'development' });
    expect(li.tier).toBe('development');
    const posts = await li.recentPosts();
    expect(posts.map(item => [item.id, item.reactions, item.comments])).toEqual(ids.slice(0, 8).map((id, i) => [id, i, 1]));
    const paths = fetchImpl.mock.calls.map(([url]) => decodeURIComponent(new URL(url).pathname) + new URL(url).search);
    expect(paths).toEqual(['/rest/posts?author=urn%3Ali%3Aorganization%3A5550001&q=author&count=20&sortBy=LAST_MODIFIED', ...ids.slice(0, 8).map(id => `/rest/socialMetadata/${id}`)]);
    fetchImpl.mockClear();
    expect(await li.recentInbox({ now: new Date('2026-11-08T15:00:00Z') })).toEqual([]);
    expect(fetchImpl.mock.calls.map(([url]) => decodeURIComponent(new URL(url).pathname))).toEqual(['/rest/posts', ...ids.slice(0, 3).map(id => `/rest/socialActions/${id}/comments`)]);
    // The Standard tier (and a client built without a tier) keeps the batch read and ten posts' comments.
    expect(client(fetchImpl).tier).toBe('standard');
    fetchImpl.mockClear();
    await client(fetchImpl, { tier: 'standard' }).recentInbox({ now: new Date('2026-11-08T15:00:00Z') });
    expect(fetchImpl).toHaveBeenCalledTimes(11);
  });

  it('finds other people\'s new top-level comments by URN only, and reads one again to see whether the Page answered it', async () => {
    const now = new Date('2026-11-08T15:00:00Z');
    const other = 'urn:li:comment:(urn:li:activity:7100000000000000009,7200000000000000003)';
    const fetchImpl = route([
      [/^GET \/rest\/posts$/, { elements: [{ id: post, commentary: 'x', lifecycleState: 'PUBLISHED' }] }],
      [/^GET \/rest\/socialActions\/urn:li:share:\d+\/comments$/, { elements: [
        { commentUrn: comment, actor: 'urn:li:person:abc', message: { text: 'How much is it?' }, created: { time: Date.parse('2026-11-08T14:00:00Z') } },
        { commentUrn: other, actor: org, message: { text: 'Ours' }, created: { time: Date.parse('2026-11-08T14:05:00Z') } },
        { commentUrn: 'urn:li:comment:(urn:li:activity:7100000000000000009,7200000000000000004)', actor: 'urn:li:person:def', created: { time: Date.parse('2026-11-01T14:00:00Z') } },
        { commentUrn: 'urn:li:comment:(urn:li:activity:7100000000000000009,7200000000000000005)', actor: 'urn:li:person:ghi', parentComment: comment, created: { time: Date.parse('2026-11-08T14:10:00Z') } },
      ] }],
      [/^GET \/rest\/socialActions\/urn:li:comment:.+\/comments$/, { elements: [{ commentUrn: 'urn:li:comment:(urn:li:activity:7100000000000000009,7200000000000000006)', actor: org }] }],
    ]);
    const li = client(fetchImpl);
    const items = await li.recentInbox({ now });
    expect(items).toEqual([{ platform: 'linkedin', kind: 'comment', id: comment, parentId: post, url: `https://www.linkedin.com/feed/update/${post}/`, at: '2026-11-08T14:00:00.000Z' }]);
    expect(JSON.stringify(items)).not.toContain('How much');
    expect(await li.readItem({ id: comment, parentId: post })).toEqual({ text: 'How much is it?', fromPage: false, answered: true, history: [] });
    expect(await li.readItem({ id: 'urn:li:comment:(urn:li:activity:7100000000000000009,7299999999999999999)', parentId: post })).toEqual({ gone: true });
    expect(await li.readItem({ id: 'not-a-urn', parentId: post })).toEqual({ gone: true });
  });

  it('replies under the comment itself and deletes a comment by what it is on and its id', async () => {
    const fetchImpl = route([
      [/^POST \/rest\/socialActions\/urn:li:comment:.+\/comments$/, json({}, 201, { 'x-restli-id': 'urn:li:comment:(urn:li:activity:7100000000000000009,7200000000000000007)' })],
      [/^DELETE \/rest\/socialActions\/urn:li:activity:7100000000000000009\/comments\/7200000000000000002$/, new Response(null, { status: 204 })],
    ]);
    const li = client(fetchImpl);
    expect(await li.reply({ id: comment, parentId: post, message: 'Thanks for asking.' })).toEqual({ id: 'urn:li:comment:(urn:li:activity:7100000000000000009,7200000000000000007)' });
    expect(decodeURIComponent(new URL(fetchImpl.mock.calls[0][0]).pathname)).toBe(`/rest/socialActions/${comment}/comments`);
    expect(bodyOf(fetchImpl.mock.calls[0])).toEqual({ actor: org, object: 'urn:li:activity:7100000000000000009', parentComment: comment, message: { text: 'Thanks for asking.' } });
    expect(await li.remove({ id: comment, parentId: post })).toEqual({ deleted: true });
    expect(new URL(fetchImpl.mock.calls[1][0]).searchParams.get('actor')).toBe(org);
    await expect(li.reply({ id: 'urn:li:comment:bad', parentId: post, message: 'x' })).rejects.toMatchObject({ code: 'linkedin_invalid_request' });
    await expect(li.remove({ id: comment, parentId: 'urn:li:share:x' })).rejects.toMatchObject({ code: 'linkedin_invalid_request' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('reads the ad account as ad sets (campaigns, with budgets in cents) and ads (creatives, with the copy of the post they sponsor)', async () => {
    const sponsored = 'urn:li:share:7100000000000000010';
    const fetchImpl = route([
      [/^GET \/rest\/adAccounts\/5080001\/adCampaigns$/, { elements: [{ id: 610001, name: 'PA operators', status: 'ACTIVE', dailyBudget: { amount: '25.00', currencyCode: 'USD' }, objectiveType: 'WEBSITE_VISIT' }] }],
      [/^GET \/rest\/adAccounts\/5080001\/creatives$/, { elements: [
        { id: 'urn:li:sponsoredCreative:820001', campaign: 'urn:li:sponsoredCampaign:610001', intendedStatus: 'ACTIVE', content: { reference: sponsored }, createdAt: Date.parse('2026-10-20T12:00:00Z'), name: 'Survey' },
        { id: 'urn:li:sponsoredCreative:820002', campaign: 'urn:li:sponsoredCampaign:610001', intendedStatus: 'PAUSED', content: { reference: 'urn:li:share:7100000000000000011' } },
      ] }],
      [/^GET \/rest\/posts\/urn:li:share:7100000000000000010$/, { commentary: 'Getting ready for your next DHS inspection?', content: { article: { source: 'https://cmcarebase.com/signup', title: 'Try CareBase free', description: '30-day free trial', thumbnail: 'urn:li:image:C4E10AQbest' } } }],
      [/^GET \/rest\/adAnalytics$/, { elements: [{ pivotValues: ['urn:li:sponsoredCreative:820001'], impressions: 4000, clicks: 70, landingPageClicks: 60, costInLocalCurrency: '84.50', approximateMemberReach: 2000, externalWebsiteConversions: 2, oneClickLeads: 1 }] }],
    ]);
    const overview = await client(fetchImpl).adsOverview({ now: new Date('2026-11-08T15:00:00Z') });
    expect(overview.adsets).toEqual([{ id: '610001', name: 'PA operators', active: true, dailyBudget: 2500, currency: 'USD', objective: 'WEBSITE_VISIT', campaign: 'PA operators' }]);
    expect(overview.ads).toEqual([
      { id: '820001', name: 'Survey', adsetId: '610001', active: true, createdAt: '2026-10-20T12:00:00.000Z', imageHash: 'urn:li:image:C4E10AQbest',
        copy: { message: 'Getting ready for your next DHS inspection?', headline: 'Try CareBase free', description: '30-day free trial', link: 'https://cmcarebase.com/signup' },
        landingPage: 'https://cmcarebase.com/signup' },
      { id: '820002', name: 'Creative 820002', adsetId: '610001', active: false, createdAt: null, imageHash: null, copy: { message: '', headline: '', description: '', link: null }, landingPage: null },
    ]);
    expect(overview.current).toEqual([{ adId: '820001', impressions: 4000, clicks: 60, spendCents: 8450, frequency: 2, results: 3 }]);
    const creativeFinder = fetchImpl.mock.calls.find(([url]) => new URL(url).pathname.endsWith('/creatives'));
    expect(new Headers(creativeFinder[1].headers).get('X-RestLi-Method')).toBe('FINDER');
    const analytics = fetchImpl.mock.calls.map(([url]) => new URL(url)).filter(url => url.pathname === '/rest/adAnalytics').map(url => decodeURIComponent(url.search));
    expect(analytics).toHaveLength(2);
    expect(analytics[0]).toContain('pivot=CREATIVE');
    expect(analytics[0]).toContain('accounts=List(urn:li:sponsoredAccount:5080001)');
    expect(analytics[0]).toContain('dateRange=(start:(year:2026,month:11,day:1),end:(year:2026,month:11,day:7))');
  });

  it('reads a video ad\'s landing page apart from its copy link, under either reference LinkedIn returns (#368)', async () => {
    const landing = 'https://caremetricintel.com/?utm_source=linkedin&utm_medium=paid_social&utm_campaign=intel-video';
    const videoPost = { commentary: 'See your market.', contentLandingPage: landing, content: { media: { id: 'urn:li:video:D4E10AQvideo', title: 'CareMetric Intel' } } };
    const fetchImpl = route([
      [/\/adCampaigns$/, { elements: [] }],
      [/\/creatives$/, { elements: [
        { id: 'urn:li:sponsoredCreative:820010', campaign: 'urn:li:sponsoredCampaign:610002', intendedStatus: 'ACTIVE', content: { reference: 'urn:li:share:7100000000000000020' } },
        { id: 'urn:li:sponsoredCreative:820011', campaign: 'urn:li:sponsoredCampaign:610002', intendedStatus: 'ACTIVE', content: { videoAd: { reference: 'urn:li:share:7100000000000000021' } } },
        { id: 'urn:li:sponsoredCreative:820012', campaign: 'urn:li:sponsoredCampaign:610002', intendedStatus: 'ACTIVE',
          content: { reference: 'urn:li:share:7100000000000000022', videoAd: { reference: 'urn:li:share:7100000000000000023' } } },
      ] }],
      [/\/posts\/urn:li:share:71000000000000000(20|21)$/, videoPost],
      [/\/adAnalytics$/, { elements: [] }],
    ]);
    const overview = await client(fetchImpl).adsOverview({ now: new Date('2026-11-08T15:00:00Z') });
    expect(overview.ads.map(ad => [ad.id, ad.copy.link, ad.landingPage])).toEqual([['820010', null, landing], ['820011', null, landing], ['820012', null, null]]);
    // Two references that disagree name no post, so nothing is read for that creative.
    const posts = fetchImpl.mock.calls.map(([url]) => decodeURIComponent(new URL(url).pathname)).filter(path => path.startsWith('/rest/posts/'));
    expect(posts).toEqual(['/rest/posts/urn:li:share:7100000000000000020', '/rest/posts/urn:li:share:7100000000000000021']);
  });

  it.each([[403, 'linkedin_permission'], [401, 'linkedin_token_invalid'], [429, 'linkedin_rate_limited'], [503, 'linkedin_unavailable']])('surfaces a %s sponsored-post read failure instead of caching empty ad copy', async (status, code) => {
    let failed = true;
    const fetchImpl = route([
      [/\/adCampaigns$/, { elements: [] }],
      [/\/creatives$/, { elements: [{ id: 'urn:li:sponsoredCreative:820001', campaign: 'urn:li:sponsoredCampaign:610001', intendedStatus: 'ACTIVE', content: { reference: post } }] }],
      [/\/adAnalytics$/, { elements: [] }],
      [/\/posts\//, () => failed ? json({}, status) : json({ commentary: 'Recovered', content: { article: { source: 'https://cmcarebase.com/signup' } } })],
    ]);
    const li = client(fetchImpl);
    const options = { now: new Date('2026-11-09T13:00:00Z') };
    await expect(li.adsOverview(options)).rejects.toMatchObject({ code });
    failed = false;
    expect((await li.adsOverview(options)).ads[0].copy.link).toBe('https://cmcarebase.com/signup');
  });

  it('refuses stale generic budget changes to the dedicated Intel video flight before any provider write', async () => {
    const identity = '561614589:147049306';
    const saved = { id: 702, account: 'urn:li:sponsoredAccount:561614589',
      associatedEntity: 'urn:li:organization:147049306', format: 'SINGLE_VIDEO' };
    const fetchImpl = route([
      [/^GET \/rest\/adAccounts\/561614589\/adCampaigns\/702$/, () => json(saved)],
      [/^POST \/rest\/adAccounts\/561614589\/adCampaigns\/702$/, new Response(null, { status: 204 })],
    ]);
    const li = client(fetchImpl, { paidIdentity: identity });
    for (const format of ['SINGLE_VIDEO', undefined]) {
      saved.format = format;
      await expect(li.setDailyBudget('702', 1200)).rejects.toMatchObject({ code: 'linkedin_video_budget_locked' });
    }
    saved.format = 'STANDARD_UPDATE';
    saved.associatedEntity = org;
    await expect(li.setDailyBudget('702', 1200)).rejects.toMatchObject({ code: 'linkedin_video_budget_locked' });
    saved.associatedEntity = 'urn:li:organization:147049306';
    saved.account = 'urn:li:sponsoredAccount:5080001';
    await expect(li.setDailyBudget('702', 1200)).rejects.toMatchObject({ code: 'linkedin_video_budget_locked' });
    expect(fetchImpl.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true);
    saved.account = 'urn:li:sponsoredAccount:561614589';
    await expect(li.setDailyBudget('702', 1200)).resolves.toEqual({ success: true });
    expect(fetchImpl.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);
  });

  it('pauses a creative and sets a campaign budget as partial updates, refusing an id that is not LinkedIn\'s before any call', async () => {
    const fetchImpl = route([
      [/^POST \/rest\/adAccounts\/5080001\/creatives\/urn:li:sponsoredCreative:820001$/, new Response(null, { status: 204 })],
      [/^POST \/rest\/adAccounts\/5080001\/adCampaigns\/610001$/, new Response(null, { status: 204 })],
      [/^GET \/rest\/adAccounts\/5080001\/adCampaigns\/610001$/, { id: 610001, status: 'ACTIVE', dailyBudget: { amount: '25.00', currencyCode: 'USD' } }],
    ]);
    const li = client(fetchImpl);
    expect(await li.pauseAd('820001')).toEqual({ success: true });
    expect(fetchImpl.mock.calls[0][1].headers['X-RestLi-Method']).toBe('PARTIAL_UPDATE');
    expect(bodyOf(fetchImpl.mock.calls[0])).toEqual({ patch: { $set: { intendedStatus: 'PAUSED' } } });
    expect(await li.readAdset('610001')).toEqual({ id: '610001', dailyBudget: 2500, currency: 'USD', active: true });
    expect(await li.setDailyBudget('610001', 3000, { currency: 'USD' })).toEqual({ success: true });
    expect(bodyOf(fetchImpl.mock.calls[2])).toEqual({ patch: { $set: { dailyBudget: { amount: '30.00', currencyCode: 'USD' } } } });
    await expect(li.pauseAd('../1')).rejects.toMatchObject({ code: 'linkedin_invalid_request' });
    await expect(li.setDailyBudget('610001', 30.5)).rejects.toMatchObject({ code: 'linkedin_invalid_request' });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    await expect(linkedinClient({ token, organizationId: '5550001', fetchImpl }).pauseAd('820001')).rejects.toMatchObject({ code: 'linkedin_not_configured' });
  });

  it('starts a new ad as a sponsored-only post, then a creative in the campaign', async () => {
    const dark = 'urn:li:share:7100000000000000020';
    const fetchImpl = route([
      [/^POST \/rest\/posts$/, json({}, 201, { 'x-restli-id': dark })],
      [/^POST \/rest\/adAccounts\/5080001\/creatives$/, json({}, 201, { 'x-restli-id': 'urn:li:sponsoredCreative:820009' })],
    ]);
    const created = await client(fetchImpl).createAd({ adsetId: '610001', message: 'Survey prep, in one place.', headline: 'Try CareBase free', description: '30-day free trial', link: 'https://cmcarebase.com/signup',
      imageHash: 'urn:li:image:C4E10AQbest' });
    expect(created).toEqual({ id: '820009', postId: dark });
    // The new ad reuses the image of the ad it is based on: nothing is uploaded.
    expect(bodyOf(fetchImpl.mock.calls[0])).toMatchObject({ author: org, distribution: { feedDistribution: 'NONE' }, adContext: { dscAdAccount: 'urn:li:sponsoredAccount:5080001', dscStatus: 'ACTIVE' },
      content: { article: { source: 'https://cmcarebase.com/signup', title: 'Try CareBase free', description: '30-day free trial', thumbnail: 'urn:li:image:C4E10AQbest' } } });
    expect(bodyOf(fetchImpl.mock.calls[1])).toEqual({ campaign: 'urn:li:sponsoredCampaign:610001', content: { reference: dark }, intendedStatus: 'ACTIVE' });
    const unconfirmed = route([[/^POST \/rest\/posts$/, json({}, 201)]]);
    await expect(client(unconfirmed).createAd({ adsetId: '610001', message: 'x', headline: 'y', description: 'z', link: 'https://cmcarebase.com/signup' })).rejects.toMatchObject({ code: 'linkedin_unconfirmed' });
    const missingCreative = route([[/^POST \/rest\/posts$/, json({}, 201, { 'x-restli-id': dark })], [/\/creatives$/, json({}, 201)]]);
    await expect(client(missingCreative).createAd({ adsetId: '610001', message: 'x', headline: 'y', description: 'z', link: 'https://cmcarebase.com/signup' }))
      .rejects.toMatchObject({ code: 'linkedin_unconfirmed' });
  });
});

describe('the founder\'s own profile', () => {
  // December 2, 2026: every founder post since November 16 failed as "linkedin_token_invalid", and nothing said why.
  it('keeps LinkedIn\'s documented reason for refusing the personal token, never its message, and says it in plain words', async () => {
    const refusing = (status, body) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
    const expired = linkedinClient({ memberToken: 'synthetic-personal-access-token', fetchImpl: refusing(401,
      { status: 401, serviceErrorCode: 65602, code: 'EXPIRED_ACCESS_TOKEN', message: 'The token used in the request has expired' }) });
    const error = await expired.publishMemberPost({ message: 'Approved draft.' }).catch(caught => caught);
    expect(error).toMatchObject({ code: 'linkedin_token_invalid', linkedin: { status: 401, method: 'GET', resource: 'userinfo', serviceErrorCode: 65602, errorCode: 'EXPIRED_ACCESS_TOKEN' } });
    expect(JSON.stringify(error.linkedin)).not.toMatch(/has expired/);
    expect(memberRefusal(error)).toMatch(/expired: a personal token lasts 60 days/);
    const revoked = await linkedinClient({ memberToken: 'synthetic-personal-access-token', fetchImpl: refusing(401, { code: 'REVOKED_ACCESS_TOKEN' }) }).member().catch(caught => caught);
    expect(memberRefusal(revoked)).toMatch(/revoked/);
    // A token that signs in but may not post: refused on the post itself.
    const posting = vi.fn(async url => (url.endsWith('/userinfo') ? Response.json({ sub: 'founder' })
      : new Response(JSON.stringify({ status: 403, serviceErrorCode: 100, code: 'ACCESS_DENIED', message: 'Not enough permissions to access: partnerApiPostsExternal.CREATE' }), { status: 403 })));
    const denied = await linkedinClient({ memberToken: 'synthetic-personal-access-token', fetchImpl: posting }).publishMemberPost({ message: 'Approved draft.' }).catch(caught => caught);
    expect(denied).toMatchObject({ code: 'linkedin_permission', linkedin: { status: 403, method: 'POST', resource: 'posts', errorCode: 'ACCESS_DENIED' } });
    expect(memberRefusal(denied)).toMatch(/w_member_social/);
    // A code LinkedIn does not document is not kept, and a refusal with no reason says nothing more.
    const odd = await linkedinClient({ memberToken: 'synthetic-personal-access-token', fetchImpl: refusing(401, { code: 'SOMETHING_ELSE' }) }).member().catch(caught => caught);
    expect(odd.linkedin).toEqual({ status: 401, method: 'GET', resource: 'userinfo' });
    expect(memberRefusal(odd)).toBeNull();
  });

  it.each([[401, 'linkedin_token_invalid'], [403, 'linkedin_permission']])('detects a fresh personal credential refusal after a cached read (%s)', async (status, code) => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(Response.json({ sub: 'founder' }))
      .mockImplementation(async () => new Response(null, { status }));
    const li = linkedinClient({ memberToken: 'synthetic-personal-access-token', fetchImpl });
    expect(await li.member()).toBe('urn:li:person:founder');
    await expect(li.member({ fresh: true })).rejects.toMatchObject({ code });
    await expect(li.publishMemberPost({ message: 'Approved draft.' })).rejects.toMatchObject({ code });
    expect(fetchImpl.mock.calls).toHaveLength(3);
    expect(fetchImpl.mock.calls.every(([url, options]) => url === 'https://api.linkedin.com/v2/userinfo' && options.method === 'GET')).toBe(true);
  });

  it('reads the member from the token\'s own profile once, and posts as that member', async () => {
    const calls = [];
    const fetchImpl = vi.fn(async (url, init) => {
      calls.push([url, init]);
      if (url === 'https://api.linkedin.com/v2/userinfo') return new Response(JSON.stringify({ sub: 'AbC123_x' }), { status: 200 });
      return new Response('{}', { status: 201, headers: { 'x-restli-id': 'urn:li:share:7300000000000000001' } });
    });
    const li = linkedinClient({ memberToken: 'AQV-member-token-0123456789', fetchImpl });
    expect(li.configured).toEqual({ page: false, ads: false, member: true });
    expect(await li.publishMemberPost({ message: 'A plain post.' })).toEqual({ id: 'urn:li:share:7300000000000000001', image: false });
    await li.publishMemberPost({ message: 'Another.' });
    expect(calls.filter(([url]) => url.endsWith('/userinfo'))).toHaveLength(1);
    const [url, init] = calls[1];
    expect(url).toBe('https://api.linkedin.com/rest/posts');
    expect(init.headers.Authorization).toBe('Bearer AQV-member-token-0123456789');
    expect(JSON.parse(init.body)).toMatchObject({ author: 'urn:li:person:AbC123_x', commentary: 'A plain post.', visibility: 'PUBLIC', lifecycleState: 'PUBLISHED' });
    expect(JSON.parse(init.body).content).toBeUndefined();
    await expect(linkedinClient({}).publishMemberPost({ message: 'x' })).rejects.toMatchObject({ code: 'linkedin_not_configured' });
  });

  it('publishes a founder link as an article card, and uploads its image as that member', async () => {
    const image = 'urn:li:image:C4E10AQFfounder';
    const calls = [];
    const fetchImpl = vi.fn(async (url, init = {}) => {
      const parsed = new URL(url);
      calls.push([init.method ?? 'GET', parsed.host, parsed.pathname]);
      if (parsed.pathname === '/v2/userinfo') return json({ sub: 'AbC123_x' });
      if (parsed.host === 'cdn.example.com') return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { status: 200, headers: { 'Content-Type': 'image/png' } });
      if (parsed.pathname === '/rest/images') return json({ value: { uploadUrl: 'https://www.linkedin.com/dms-uploads/sp/v2/founder', image } });
      if (parsed.pathname.startsWith('/dms-uploads/')) return new Response(null, { status: 201 });
      return json({}, 201, { 'x-restli-id': 'urn:li:share:7300000000000000001' });
    });
    const li = linkedinClient({ memberToken: token, fetchImpl });
    expect(await li.publishMemberPost({ message: 'A note for home health marketers.', link: 'https://www.caremetricintel.com/county-report', linkTitle: 'Free county report', imageUrl: 'https://cdn.example.com/brand.png' })).toEqual({ id: 'urn:li:share:7300000000000000001', image: true });
    expect(calls.map(call => call[0] + ' ' + call[2])).toEqual([
      'GET /v2/userinfo', 'GET /brand.png', 'POST /rest/images', 'PUT /dms-uploads/sp/v2/founder', 'POST /rest/posts',
    ]);
    expect(bodyOf(fetchImpl.mock.calls[2])).toEqual({ initializeUploadRequest: { owner: 'urn:li:person:AbC123_x' } });
    expect(bodyOf(fetchImpl.mock.calls[4]).content).toEqual({ article: { source: 'https://www.caremetricintel.com/county-report', title: 'Free county report', thumbnail: image } });
    expect(fetchImpl.mock.calls[4][1].headers.Authorization).toBe(`Bearer ${token}`);
  });
});

describe('LinkedIn paid authorization diagnostics', () => {
  it('does not borrow a Page token or secret for a separate advertising app', async () => {
    const fetchImpl = vi.fn();
    const disconnected = linkedinClient({ token, clientId: 'page-app', clientSecret: 'page-secret', adsClientId: 'ads-app', adAccountId: '5080001', organizationId: org, fetchImpl });
    expect(disconnected.configured).toMatchObject({ page: true, ads: false });
    await expect(disconnected.adTokenStatus()).rejects.toMatchObject({ code: 'linkedin_not_configured' });
    const connected = linkedinClient({ token, clientId: 'page-app', clientSecret: 'page-secret', adsClientId: 'ads-app', adsToken: 'separate-ad-test-token', adAccountId: '5080001', fetchImpl });
    expect(await connected.adTokenStatus()).toEqual({ verified: false, reason: 'app_credentials_missing' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reads cursor pages of both campaigns and groups, blocks an orphan draft and fails closed on unread inventory', async () => {
    let blocked = true, broken = false;
    const fetchImpl = vi.fn(async url => {
      const parsed = new URL(url);
      if (broken) return json({}, 403);
      if (parsed.pathname.endsWith('/adCampaignGroups')) {
        if (parsed.searchParams.get('pageToken') === 'next') return json({ elements: blocked ? [{ id: 2, status: 'DRAFT', name: 'Previous incomplete create' }] : [] });
        return json({ elements: [{ id: 1, status: 'ACTIVE', name: 'Default campaign group' }], metadata: { nextPageToken: 'next' } });
      }
      if (parsed.pathname.endsWith('/adCampaigns')) return json({ elements: [] });
      return json({}, 404);
    });
    const li = client(fetchImpl);
    expect(await li.decemberFlightInventory()).toMatchObject({ clear: false, groups: { checked: 2, blockers: 1 } });
    blocked = false;
    expect(await li.decemberFlightInventory()).toMatchObject({ clear: true });
    broken = true;
    expect(await li.decemberFlightInventory()).toMatchObject({ clear: false, code: 'linkedin_permission' });
  });

  it('distinguishes provider billing holds, test accounts and verified production readiness', async () => {
    let account = { id: 5080001, currency: 'USD', status: 'ACTIVE', test: false, servingStatuses: ['BILLING_HOLD'] };
    const fetchImpl = vi.fn(async url => {
      const pathname = new URL(url).pathname;
      if (pathname === '/rest/adAccounts/5080001') return json(account);
      if (pathname === '/rest/adAccountUsers') return json({ elements: [{ account: 'urn:li:sponsoredAccount:5080001', role: 'CAMPAIGN_MANAGER' }] });
      if (pathname === '/oauth/v2/introspectToken') return json({ active: true, client_id: 'ads-app', scope: 'rw_ads,r_ads_reporting' });
      return json({}, 404);
    });
    const li = client(fetchImpl, { adsToken: 'separate-ad-test-token', adsClientId: 'ads-app', adsClientSecret: 'ads-secret' });
    expect(await li.advertisingReadiness()).toMatchObject({ ready: false, code: 'linkedin_account_not_ready', account: { holds: ['BILLING_HOLD'] } });
    account = { ...account, servingStatuses: ['RUNNABLE'], test: true };
    expect(await li.advertisingReadiness()).toMatchObject({ ready: false });
    account = { ...account, test: false };
    expect(await li.advertisingReadiness()).toMatchObject({ ready: true, code: null, role: { canCreateCampaigns: true }, scopes: { canWrite: true, canReport: true } });
    expect(fetchImpl.mock.calls.every(([url, init]) => init.method === 'GET' || url === 'https://www.linkedin.com/oauth/v2/introspectToken')).toBe(true);
  });

  it('renews an expired advertising token once across concurrent role and scope checks, then verifies the replacement', async () => {
    const adsToken = 'separate-ad-test-token';
    const replacement = 'renewed-advertising-token-test';
    let renewals = 0;
    let introspections = 0;
    const fetchImpl = vi.fn(async (url, init) => {
      const pathname = new URL(url).pathname;
      if (pathname === '/oauth/v2/accessToken') {
        renewals += 1;
        return json({ access_token: replacement });
      }
      if (pathname === '/oauth/v2/introspectToken') {
        introspections += 1;
        const current = new URLSearchParams(init.body).get('token');
        return json(current === adsToken ? { active: false, status: 'expired' } : { active: true, client_id: 'ads-app', scope: 'rw_ads,r_ads_reporting' });
      }
      if (pathname === '/rest/adAccountUsers') return init.headers.Authorization === `Bearer ${adsToken}`
        ? json({}, 401) : json({ elements: [{ account: 'urn:li:sponsoredAccount:5080001', role: 'CAMPAIGN_MANAGER' }] });
      return json({}, 404);
    });
    const li = client(fetchImpl, { adsToken, adsRefreshToken: 'refresh-advertising-test-token', adsClientId: 'ads-app', adsClientSecret: 'ads-secret' });
    const [scopes, role] = await Promise.all([li.adTokenStatus(), li.adAccountRole()]);
    expect(scopes).toEqual({ verified: true, active: true, canWrite: true, canReport: true });
    expect(role).toEqual({ role: 'CAMPAIGN_MANAGER', canCreateCampaigns: true });
    expect(renewals).toBe(1);
    expect(introspections).toBe(2);
  });

  it('only introspects the advertising token with its own app and returns boolean scope evidence', async () => {
    const fetchImpl = vi.fn(async () => json({ active: true, client_id: 'ads-app', scope: 'r_ads,r_ads_reporting', token: 'not-for-output' }));
    const li = linkedinClient({ token, clientId: 'page-app', clientSecret: 'page-secret', adsClientId: 'ads-app', adsClientSecret: 'ads-secret', adsToken: 'separate-ad-test-token', adAccountId: '5080001', fetchImpl });
    expect(await li.adTokenStatus()).toEqual({ verified: true, active: true, canWrite: false, canReport: true });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://www.linkedin.com/oauth/v2/introspectToken');
    expect(init.method).toBe('POST');
    expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual({ token: 'separate-ad-test-token', client_id: 'ads-app', client_secret: 'ads-secret' });
    fetchImpl.mockImplementation(async () => json({ active: true, client_id: 'ads-app', scope: 'rw_ads,r_ads_reporting' }));
    expect(await li.adTokenStatus()).toEqual({ verified: true, active: true, canWrite: true, canReport: true });
    fetchImpl.mockImplementation(async () => json({ active: false }));
    expect(await li.adTokenStatus()).toEqual({ verified: true, active: false, canWrite: false, canReport: false });
  });
});

describe('new campaigns and lead reports on LinkedIn', () => {
  it('requires the sponsored organization before making a campaign and rejects missing campaign receipts', async () => {
    const fetchImpl = route([[/\/adCampaignGroups$/, json({}, 201, { 'x-restli-id': '701' })], [/\/adCampaigns$/, json({}, 201)]]);
    const noOrg = linkedinClient({ adsToken: token, adAccountId: '5080001', fetchImpl });
    await expect(noOrg.createCampaign({ name: 'Flight', dailyBudgetCents: 1000 })).rejects.toMatchObject({ code: 'linkedin_not_configured' });
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(client(fetchImpl).createCampaign({ name: 'Flight', dailyBudgetCents: 1000 })).rejects.toMatchObject({ code: 'linkedin_unconfirmed' });
  });

  it('caps an automatic flight with a campaign-group total budget as well as its daily pacing', async () => {
    const fetchImpl = route([[/\/adCampaignGroups$/, json({}, 201, { 'x-restli-id': '701' })], [/\/adCampaigns$/, json({}, 201, { 'x-restli-id': '702' })]]);
    const li = client(fetchImpl);
    const input = { name: 'Flight', dailyBudgetCents: 1000, totalBudgetCents: 10000, startAt: '2099-11-18T14:00:00Z', endAt: '2099-11-28T14:00:00Z' };
    await li.createCampaign(input);
    expect(bodyOf(fetchImpl.mock.calls[0])).toMatchObject({ totalBudget: { amount: '100.00', currencyCode: 'USD' } });
    expect(bodyOf(fetchImpl.mock.calls[1])).toMatchObject({ dailyBudget: { amount: '10.00', currencyCode: 'USD' } });
    await expect(li.createCampaign({ ...input, endAt: null })).rejects.toMatchObject({ code: 'linkedin_invalid_request' });
    await expect(li.createCampaign({ ...input, totalBudgetCents: 999 })).rejects.toMatchObject({ code: 'linkedin_invalid_request' });
    await expect(li.createCampaign({ ...input, totalBudgetCents: 5000 })).rejects.toMatchObject({ code: 'linkedin_budget_minimum' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('creates a draft campaign group and campaign with the health care audience, and reports a lead by hash and click ID', async () => {
    const calls = [];
    const fetchImpl = vi.fn(async (url, init) => {
      calls.push([url, init]);
      const id = url.endsWith('/adCampaignGroups') ? 'urn:li:sponsoredCampaignGroup:701' : url.endsWith('/adCampaigns') ? 'urn:li:sponsoredCampaign:702' : null;
      return new Response('{}', { status: 201, headers: id ? { 'x-restli-id': id } : {} });
    });
    const li = linkedinClient({ adsToken: 'AQV-ads-token-0123456789abc', organizationId: '5550001', adAccountId: '5080001', fetchImpl });
    expect(await li.createCampaign({ name: 'Intel prospecting', dailyBudgetCents: 3000, startAt: '2026-11-17T00:00:00Z' })).toEqual({ campaignGroupId: '701', campaignId: '702' });
    expect(calls[0][0]).toBe('https://api.linkedin.com/rest/adAccounts/5080001/adCampaignGroups');
    const campaign = JSON.parse(calls[1][1].body);
    expect(campaign).toMatchObject({ associatedEntity: 'urn:li:organization:5550001', campaignGroup: 'urn:li:sponsoredCampaignGroup:701', status: 'DRAFT', objectiveType: 'WEBSITE_VISIT', format: 'STANDARD_UPDATE', dailyBudget: { amount: '30.00', currencyCode: 'USD' } });
    // LinkedIn's 202609 campaign schema requires it; without it the campaign was refused with HTTP 422 (December 2, 2026).
    expect(campaign.politicalIntent).toBe('NOT_POLITICAL');
    expect(JSON.stringify(campaign.targetingCriteria)).toContain('urn:li:geo:103644278');
    expect(campaign.targetingCriteria.include.and).toContainEqual({ or: { 'urn:li:adTargetingFacet:interfaceLocales': ['urn:li:locale:en_US'] } });
    await expect(li.createCampaign({ name: 'x', dailyBudgetCents: 500 })).rejects.toMatchObject({ code: 'linkedin_invalid_request' });
    const hash = 'b'.repeat(64);
    await li.sendConversion({ conversionId: '123456', eventId: 'l2', happenedAt: 1794225600000, emailHash: hash, liFatId: '0f1e2d3c-1234-4abc-8def-001122334455' });
    expect(calls[2][0]).toBe('https://api.linkedin.com/rest/conversionEvents');
    expect(JSON.parse(calls[2][1].body)).toEqual({ conversion: 'urn:lla:llaPartnerConversion:123456', conversionHappenedAt: 1794225600000, eventId: 'l2',
      user: { userIds: [{ idType: 'SHA256_EMAIL', idValue: hash }, { idType: 'LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID', idValue: '0f1e2d3c-1234-4abc-8def-001122334455' }] } });
  });

  it('ends a campaign the owner handed over with its month, and starts the group then the campaign once its ad is in', async () => {
    const calls = [];
    const fetchImpl = vi.fn(async (url, init) => {
      calls.push([url, init]);
      const id = url.endsWith('/adCampaignGroups') ? 'urn:li:sponsoredCampaignGroup:701' : url.endsWith('/adCampaigns') ? 'urn:li:sponsoredCampaign:702' : null;
      return new Response(id ? '{}' : null, { status: id ? 201 : 204, headers: id ? { 'x-restli-id': id } : {} });
    });
    const li = linkedinClient({ adsToken: 'AQV-ads-token-0123456789abc', organizationId: '5550001', adAccountId: '5080001', fetchImpl });
    const startAt = '2026-11-16T15:20:00.000Z', endAt = '2026-12-01T04:59:59.000Z';
    expect(await li.createCampaign({ name: 'Intel prospecting', dailyBudgetCents: 1500, startAt, endAt })).toEqual({ campaignGroupId: '701', campaignId: '702' });
    const schedule = { start: Date.parse(startAt), end: Date.parse(endAt) };
    expect(JSON.parse(calls[0][1].body)).toMatchObject({ status: 'DRAFT', runSchedule: schedule });
    expect(JSON.parse(calls[1][1].body)).toMatchObject({ status: 'DRAFT', runSchedule: schedule, dailyBudget: { amount: '15.00', currencyCode: 'USD' } });
    await expect(li.createCampaign({ name: 'x', dailyBudgetCents: 1500, startAt, endAt: startAt })).rejects.toMatchObject({ code: 'linkedin_invalid_request' });
    expect(await li.startCampaign({ campaignGroupId: '701', campaignId: '702' })).toEqual({ started: true });
    expect(calls.slice(2).map(([url, init]) => [url, init.headers['X-RestLi-Method'], JSON.parse(init.body)])).toEqual([
      ['https://api.linkedin.com/rest/adAccounts/5080001/adCampaignGroups/701', 'PARTIAL_UPDATE', { patch: { $set: { status: 'ACTIVE' } } }],
      ['https://api.linkedin.com/rest/adAccounts/5080001/adCampaigns/702', 'PARTIAL_UPDATE', { patch: { $set: { status: 'ACTIVE' } } }],
    ]);
    await expect(li.startCampaign({ campaignGroupId: 'urn:li:x', campaignId: '702' })).rejects.toMatchObject({ code: 'linkedin_invalid_request' });
    expect(calls).toHaveLength(4);
  });
});

describe('reach outside cold email (team review 2026-11-17, stage 6)', () => {
  it('reads the ad account once an Eastern day, and reads it again after the team changes the account', async () => {
    const fetchImpl = route([
      [/^GET \/rest\/adAccounts\/5080001\/adCampaigns$/, { elements: [{ id: 610001, name: 'PA operators', status: 'ACTIVE', dailyBudget: { amount: '25.00', currencyCode: 'USD' } }] }],
      [/^GET \/rest\/adAccounts\/5080001\/creatives$/, { elements: [] }],
      [/^GET \/rest\/adAnalytics$/, { elements: [] }],
      [/^POST \/rest\/adAccounts\/5080001\/adCampaigns\/610001$/, new Response(null, { status: 204 })],
    ]);
    const li = client(fetchImpl);
    const reads = () => fetchImpl.mock.calls.filter(([url]) => new URL(url).pathname.endsWith('/adCampaigns')).length;
    const first = await li.adsOverview({ now: new Date('2026-11-09T13:00:00Z') });
    expect(await li.adsOverview({ now: new Date('2026-11-10T04:00:00Z') })).toBe(first); // 11 PM Eastern, the same day
    expect(reads()).toBe(1);
    await li.adsOverview({ now: new Date('2026-11-10T13:00:00Z') });
    expect(reads()).toBe(2);
    await li.setDailyBudget('610001', 3000).catch(() => {});
    await li.adsOverview({ now: new Date('2026-11-10T14:00:00Z') });
    expect(reads()).toBe(3);
    // A read that fails is not kept.
    const failing = client(route([[/^GET /, json({ message: 'down' }, 500)]]));
    await expect(failing.adsOverview({ now: new Date('2026-11-09T13:00:00Z') })).rejects.toBeTruthy();
  });

  it('limits a new campaign to the roster\'s states through LinkedIn\'s own location lookup, and creates nothing when a state is not found', async () => {
    const calls = [];
    const fetchImpl = vi.fn(async (url, init = {}) => {
      calls.push([url, init]);
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/adTargetingEntities')) {
        const query = decodeURIComponent(parsed.search).match(/query=([^&]+)/)[1];
        if (query === 'Atlantis') return json({ elements: [] });
        return json({ elements: [{ urn: 'urn:li:geo:999', name: `${query} County, United States` }, { urn: query === 'Pennsylvania' ? 'urn:li:geo:101689' : 'urn:li:geo:101651', name: `${query}, United States` }] });
      }
      const id = url.endsWith('/adCampaignGroups') ? 'urn:li:sponsoredCampaignGroup:701' : url.endsWith('/adCampaigns') ? 'urn:li:sponsoredCampaign:702' : null;
      return new Response('{}', { status: 201, headers: id ? { 'x-restli-id': id } : {} });
    });
    const li = linkedinClient({ adsToken: 'AQV-ads-token-0123456789abc', organizationId: '5550001', adAccountId: '5080001', fetchImpl });
    const states = [{ code: 'PA', name: 'Pennsylvania' }, { code: 'NJ', name: 'New Jersey' }];
    expect(await li.createCampaign({ name: 'Intel prospecting', dailyBudgetCents: 3000, startAt: '2026-11-17T00:00:00Z', states })).toEqual({ campaignGroupId: '701', campaignId: '702' });
    const lookup = decodeURIComponent(new URL(calls[0][0]).search);
    expect(lookup).toContain('q=typeahead');
    expect(lookup).toContain('facet=urn:li:adTargetingFacet:locations');
    const campaign = JSON.parse(calls.find(([url]) => url.endsWith('/adCampaigns'))[1].body);
    expect(campaign.targetingCriteria.include.and[0]).toEqual({ or: { 'urn:li:adTargetingFacet:locations': ['urn:li:geo:101689', 'urn:li:geo:101651'] } });
    expect(JSON.stringify(campaign.targetingCriteria)).not.toContain('urn:li:geo:103644278');
    calls.length = 0;
    await li.createCampaign({ name: 'Again', dailyBudgetCents: 3000, startAt: '2026-11-17T00:00:00Z', states });
    expect(calls.some(([url]) => url.includes('adTargetingEntities'))).toBe(false);
    calls.length = 0;
    await expect(li.createCampaign({ name: 'Nowhere', dailyBudgetCents: 3000, states: [{ code: 'ZZ', name: 'Atlantis' }] })).rejects.toMatchObject({ code: 'linkedin_geo_unresolved' });
    expect(calls.some(([, init]) => init.method === 'POST')).toBe(false);
  });
});

// Review 2026-11-19: November's campaign creation was refused for permission, and nothing could say which role the ads token held.
describe('the ad account role', () => {
  const adsToken = 'AQX-advertising-app-token-0123456789';
  const users = elements => route([[/^GET \/rest\/adAccountUsers$/, (url, init) => {
    expect(url.searchParams.get('q')).toBe('authenticatedUser');
    expect(init.headers.Authorization).toBe(`Bearer ${adsToken}`);
    return json({ elements });
  }]]);
  const row = (account, role) => ({ account: `urn:li:sponsoredAccount:${account}`, role, user: 'urn:li:person:abc123' });

  it('reads, with the ads token, the role on this ad account only', async () => {
    const fetchImpl = users([row('9990001', 'ACCOUNT_BILLING_ADMIN'), row('5080001', 'CAMPAIGN_MANAGER')]);
    expect(await client(fetchImpl, { adsToken }).adAccountRole()).toEqual({ role: 'CAMPAIGN_MANAGER', canCreateCampaigns: true });
    expect(fetchImpl.mock.calls.every(([, init]) => (init.method ?? 'GET') === 'GET')).toBe(true);
  });

  it('says when the role cannot create campaigns, or there is none on this account', async () => {
    for (const role of ['VIEWER', 'CREATIVE_MANAGER']) {
      expect(await client(users([row('5080001', role)]), { adsToken }).adAccountRole()).toEqual({ role, canCreateCampaigns: false });
    }
    expect(await client(users([row('9990001', 'ACCOUNT_MANAGER')]), { adsToken }).adAccountRole()).toEqual({ role: null, canCreateCampaigns: false });
    expect(await client(users([row('5080001', 'SOMETHING_NEW')]), { adsToken }).adAccountRole()).toEqual({ role: null, canCreateCampaigns: false });
    await expect(client(users([]), { adAccountId: '' }).adAccountRole()).rejects.toMatchObject({ code: 'linkedin_not_configured' });
  });
});

describe('paid Intel video creative readback', () => {
  it('verifies the exact sponsored-only video and destination without confusing a draft or pending review with delivery', async () => {
    const identity = '561614589:147049306', account = 'urn:li:sponsoredAccount:561614589';
    const videoId = 'urn:li:video:C5510AQEdAeAosOmbOw', creativeId = '703', campaignId = '702';
    const expected = { creativeId, campaignId, expectedPaidIdentity: identity, videoId,
      link: 'https://www.caremetricintel.com/example-test-only', cta: 'SIGN_UP', title: 'Test title', message: 'Test message' };
    const creative = { id: 'urn:li:sponsoredCreative:703', account, campaign: 'urn:li:sponsoredCampaign:702',
      isTest: false, intendedStatus: 'DRAFT', isServing: false, content: { reference: post } };
    const savedPost = { id: post, author: 'urn:li:organization:147049306', adContext: { dscAdAccount: account, dscStatus: 'ACTIVE' },
      lifecycleState: 'PUBLISHED', visibility: 'PUBLIC',
      distribution: { feedDistribution: 'NONE', thirdPartyDistributionChannels: [] }, content: { media: { id: videoId, title: expected.title } },
      commentary: expected.message, contentLandingPage: expected.link, contentCallToActionLabel: expected.cta };
    const fetchImpl = route([
      [/^GET \/rest\/adAccounts\/561614589\/creatives\/urn:li:sponsoredCreative:703$/, () => json(creative)],
      [/^GET \/rest\/posts\/urn:li:share:7100000000000000001$/, () => json(savedPost)],
    ]);
    const li = client(fetchImpl, { paidIdentity: identity });
    await expect(li.verifyPaidVideoCreative(expected)).resolves.toMatchObject({ verified: true, review: null, serving: false });
    const modern = client(fetchImpl, { paidIdentity: identity, version: '202610' });
    creative.content = { videoAd: { reference: post, contentAuthor: savedPost.author } };
    await expect(modern.verifyPaidVideoCreative(expected)).resolves.toMatchObject({ verified: true, postId: post, review: null, serving: false });
    creative.content.reference = post;
    await expect(modern.verifyPaidVideoCreative(expected)).resolves.toMatchObject({ verified: true, postId: post });
    creative.content.reference = 'urn:li:share:999';
    await expect(modern.verifyPaidVideoCreative(expected)).rejects.toMatchObject({ code: 'linkedin_video_creative_mismatch' });
    delete creative.content.reference;
    creative.content.videoAd.contentAuthor = org;
    await expect(modern.verifyPaidVideoCreative(expected)).rejects.toMatchObject({ code: 'linkedin_video_creative_mismatch' });
    creative.content.videoAd.contentAuthor = savedPost.author;
    creative.content.videoAd.reference = 'invalid';
    await expect(modern.verifyPaidVideoCreative(expected)).rejects.toMatchObject({ code: 'linkedin_video_creative_mismatch' });
    creative.content.videoAd.reference = post;
    // Keep the enriched shape for the remaining independent review/content mismatch checks.
    creative.intendedStatus = 'ACTIVE'; creative.review = { status: 'PENDING' };
    await expect(li.verifyPaidVideoCreative(expected)).resolves.toMatchObject({ review: 'PENDING', serving: false });
    creative.review.status = 'APPROVED';
    await expect(li.verifyPaidVideoCreative(expected)).resolves.toMatchObject({ review: 'APPROVED', serving: false });
    creative.isServing = true;
    await expect(li.verifyPaidVideoCreative(expected)).resolves.toMatchObject({ review: 'APPROVED', serving: true });
    creative.review.status = 'REJECTED';
    await expect(li.verifyPaidVideoCreative(expected)).rejects.toMatchObject({ code: 'linkedin_video_creative_mismatch' });
    creative.isServing = false;
    savedPost.contentLandingPage = 'https://www.caremetricintel.com/other';
    await expect(li.verifyPaidVideoCreative(expected)).rejects.toMatchObject({ code: 'linkedin_video_creative_mismatch' });
    savedPost.contentLandingPage = expected.link;
    savedPost.content.media.id = 'urn:li:video:wrong';
    await expect(li.verifyPaidVideoCreative(expected)).rejects.toMatchObject({ code: 'linkedin_video_creative_mismatch' });
    savedPost.content.media.id = videoId;
    savedPost.distribution.feedDistribution = 'MAIN_FEED';
    await expect(li.verifyPaidVideoCreative(expected)).rejects.toMatchObject({ code: 'linkedin_video_creative_mismatch' });
    savedPost.distribution.feedDistribution = 'NONE';
    creative.review.status = 'APPROVED';
    savedPost.adContext.dscStatus = 'ARCHIVED';
    await expect(li.verifyPaidVideoCreative(expected)).rejects.toMatchObject({ code: 'linkedin_video_creative_mismatch' });
    savedPost.adContext.dscStatus = 'ACTIVE';
    savedPost.lifecycleState = 'DRAFT';
    await expect(li.verifyPaidVideoCreative(expected)).rejects.toMatchObject({ code: 'linkedin_video_creative_mismatch' });
    savedPost.lifecycleState = 'PUBLISHED';
    savedPost.visibility = 'CONNECTIONS';
    await expect(li.verifyPaidVideoCreative(expected)).rejects.toMatchObject({ code: 'linkedin_video_creative_mismatch' });
    savedPost.visibility = 'PUBLIC';
    savedPost.distribution.thirdPartyDistributionChannels = ['AUDIENCE_NETWORK'];
    await expect(li.verifyPaidVideoCreative(expected)).rejects.toMatchObject({ code: 'linkedin_video_creative_mismatch' });
    savedPost.distribution.thirdPartyDistributionChannels = [];
    await expect(li.verifyPaidVideoCreative(expected)).resolves.toMatchObject({ verified: true, serving: false });
    creative.account = 'urn:li:sponsoredAccount:5080001';
    await expect(li.verifyPaidVideoCreative(expected)).rejects.toMatchObject({ code: 'linkedin_video_creative_mismatch' });
    await expect(li.verifyPaidVideoCreative({ ...expected, link: 'https://other.example/' })).rejects.toMatchObject({ code: 'linkedin_invalid_request' });
    expect(fetchImpl.mock.calls.every(([, init]) => (init.method ?? 'GET') === 'GET')).toBe(true);
  });
});

describe('December paid video draft plan', () => {
  it('constructs only the approved video budget and audience after positive provider evidence, without campaign writes', async () => {
    // The flight's start is fixed, so the clock is held before it: from 2026-12-02 15:00 UTC on, a real clock failed this as elapsed.
    vi.useFakeTimers({ now: new Date('2026-12-02T12:00:00Z'), toFake: ['Date'] });
    onTestFinished(() => vi.useRealTimers());
    const identity = '561614589:147049306', account = 'urn:li:sponsoredAccount:561614589';
    const page = 'urn:li:organization:147049306';
    const input = { expectedPaidIdentity: identity, states: [{ code: 'PA', name: 'Pennsylvania' }],
      startAt: '2026-12-02T15:00:00Z', endAt: '2026-12-12T15:00:00Z' };
    let total = 600, draft = false, memberAllowed = true, scope = 'rw_ads,r_ads_reporting';
    let groupBody, campaignBody, creativeBody;
    const videoId = 'urn:li:video:C5510AQEdAeAosOmbOw', creativeUrn = 'urn:li:sponsoredCreative:703';
    const fetchImpl = vi.fn(async (url, init = {}) => {
      const u = new URL(url), path = u.pathname, facet = u.searchParams.get('facet');
      if (path.endsWith('/adTargetingEntities')) {
        if (facet.endsWith(':locations')) return json({ elements: [{ name: 'Pennsylvania, United States', urn: 'urn:li:geo:101689' }] });
        const seniority = facet.endsWith(':seniorities');
        return json({ elements: (seniority ? ['Director', 'VP', 'CXO', 'Partner', 'Owner'] : ['Marketing', 'Business Development'])
          .map((name, i) => ({ name, facetUrn: facet, urn: 'urn:li:' + (seniority ? 'seniority' : 'function') + ':' + (i + 20) })) });
      }
      if (path.endsWith('/audienceCounts')) return json({ elements: [{ total }] });
      if (path.endsWith('/introspectToken')) return json({ active: true, client_id: 'ads-app', scope });
      if (path.endsWith('/adAccounts/561614589')) return json({ id: 561614589, reference: page, currency: 'USD', status: 'ACTIVE', test: false, servingStatuses: ['RUNNABLE'] });
      if (path.endsWith('/adAccountUsers')) return json({ elements: [{ ...paidUser, user: memberAllowed ? paidUser.user : undefined }] });
      if (path.endsWith('/adCampaignGroups') && init.method === 'POST') {
        groupBody = JSON.parse(init.body); draft = true;
        return json({}, 201, { 'x-restli-id': '701' });
      }
      if (path.endsWith('/adCampaignGroups/701')) return json({ id: 701, ...groupBody });
      if (path.endsWith('/adCampaignGroups')) return json({ elements: draft ? [{ status: 'DRAFT', name: 'partial' }] : [] });
      if (path.endsWith('/adCampaigns') && init.method === 'POST') {
        campaignBody = JSON.parse(init.body);
        return json({}, 201, { 'x-restli-id': '702' });
      }
      if (path.endsWith('/adCampaigns/702')) return json({ id: 702, ...campaignBody });
      if (decodeURIComponent(path).endsWith('/videos/' + videoId)) return json({ id: videoId, owner: page, status: 'AVAILABLE' });
      if (path.endsWith('/creatives') && init.method === 'POST') {
        expect(u.searchParams.get('action')).toBe('createInline');
        creativeBody = JSON.parse(init.body).creative;
        return json({}, 201, { 'x-restli-id': creativeUrn });
      }
      if (decodeURIComponent(path).endsWith('/creatives/' + creativeUrn)) return json({ id: creativeUrn, account,
        campaign: creativeBody.campaign, intendedStatus: creativeBody.intendedStatus, isTest: false, isServing: false,
        content: { videoAd: { reference: post, contentAuthor: page } } });
      if (decodeURIComponent(path).endsWith('/posts/' + post)) return json({ id: post, ...creativeBody.inlineContent.post });
      if (path.endsWith('/creatives')) {
        expect(u.searchParams.get('q')).toBe('criteria');
        expect(new Headers(init.headers).get('X-RestLi-Method')).toBe('FINDER');
        return json({ elements: creativeBody ? [{ id: creativeUrn }] : [] });
      }
      if (path.endsWith('/adCampaigns')) return json({ elements: [] });
      return json({}, 404);
    });
    const li = client(fetchImpl, { paidIdentity: identity, adsToken: 'synthetic-ads-token-0123456789', adsClientId: 'ads-app', adsClientSecret: 'synthetic-secret' });
    const plan = await li.planPaidVideoDraft(input);
    expect(plan).toMatchObject({ audience: 'pa-healthcare-executive-marketing-v1', total: 600,
      group: { account, name: 'CareMetric Intel 2026-12 video', status: 'DRAFT', totalBudget: { amount: '100.00', currencyCode: 'USD' } },
      campaign: { account, associatedEntity: page, status: 'DRAFT', format: 'SINGLE_VIDEO', dailyBudget: { amount: '10.00', currencyCode: 'USD' },
        audienceExpansionEnabled: false, offsiteDeliveryEnabled: false, politicalIntent: 'NOT_POLITICAL' } });
    expect(plan.campaign.targetingCriteria.include.and[3].or).toEqual({ 'urn:li:adTargetingFacet:seniorities': [20,21,22,23,24].map(id => 'urn:li:seniority:' + id),
      'urn:li:adTargetingFacet:jobFunctions': ['urn:li:function:20','urn:li:function:21'] });
    draft = true;
    await expect(li.planPaidVideoDraft(input)).rejects.toMatchObject({ code: 'linkedin_inventory_unread' });
    draft = false; memberAllowed = false;
    await expect(li.planPaidVideoDraft(input)).rejects.toMatchObject({ code: 'linkedin_account_role' });
    memberAllowed = true; total = 299;
    await expect(li.planPaidVideoDraft(input)).rejects.toMatchObject({ code: 'linkedin_audience_too_small_or_unverified' });
    total = 600; scope = 'r_ads,r_ads_reporting';
    await expect(li.planPaidVideoDraft(input)).rejects.toMatchObject({ code: 'linkedin_missing_scopes' });
    await expect(li.planPaidVideoDraft({ ...input, states: [{ code: 'NJ', name: 'New Jersey' }] })).rejects.toMatchObject({ code: 'linkedin_audience_unresolved' });
    await expect(li.planPaidVideoDraft({ ...input, endAt: '2026-12-13T15:00:00Z' })).rejects.toMatchObject({ code: 'linkedin_invalid_request' });
    expect(fetchImpl.mock.calls.filter(([, init]) => init.method === 'POST').every(([url]) => new URL(url).pathname.endsWith('/introspectToken'))).toBe(true);
    scope = 'rw_ads,r_ads_reporting';
    const providerWrites = () => fetchImpl.mock.calls.filter(([url, init]) => init.method === 'POST' && !new URL(url).pathname.endsWith('/introspectToken'));
    await expect(li.createPaidVideoDraft(input)).rejects.toMatchObject({ code: 'linkedin_video_checkpoint_required' });
    await expect(li.createPaidVideoDraft({ ...input, checkpoint: async () => false })).rejects.toMatchObject({ code: 'linkedin_video_checkpoint_required' });
    expect(providerWrites()).toHaveLength(0);
    const failed = vi.fn(async event => event.stage !== 'group_created');
    await expect(li.createPaidVideoDraft({ ...input, checkpoint: failed })).rejects.toMatchObject({ code: 'linkedin_video_checkpoint_required' });
    expect(providerWrites()).toHaveLength(1);
    expect(failed.mock.calls.map(([event]) => event.stage)).toEqual(['group_create_attempted', 'group_created']);
    const acknowledged = vi.fn(async () => true);
    await expect(li.createPaidVideoDraft({ ...input, checkpoint: acknowledged })).rejects.toMatchObject({ code: 'linkedin_inventory_unread' });
    expect(providerWrites()).toHaveLength(1);
    // Independent synthetic provider inventory for the fully acknowledged path.
    draft = false; groupBody = undefined; campaignBody = undefined;
    await expect(li.createPaidVideoDraft({ ...input, checkpoint: acknowledged })).resolves.toMatchObject({ verified: true, campaignGroupId: '701', campaignId: '702', total: 600 });
    expect(acknowledged.mock.calls.map(([event]) => event.stage)).toEqual(['group_create_attempted', 'group_created', 'campaign_create_attempted', 'campaign_created']);
    expect(providerWrites()).toHaveLength(3);
    expect(groupBody).toMatchObject({ status: 'DRAFT', totalBudget: { amount: '100.00' } });
    expect(campaignBody).toMatchObject({ status: 'DRAFT', format: 'SINGLE_VIDEO', campaignGroup: 'urn:li:sponsoredCampaignGroup:701', dailyBudget: { amount: '10.00' } });
    const adInput = { ...input, campaignGroupId: '701', campaignId: '702', videoId, sha256: 'a'.repeat(64),
      link: 'https://www.caremetricintel.com/', cta: 'SIGN_UP', title: 'Intel overview', message: 'Explore all five markets.' };
    await expect(li.createPaidVideoCreativeDraft(adInput)).rejects.toMatchObject({ code: 'linkedin_video_checkpoint_required' });
    await expect(li.createPaidVideoCreativeDraft({ ...adInput, checkpoint: async () => false })).rejects.toMatchObject({ code: 'linkedin_video_checkpoint_required' });
    await expect(li.createPaidVideoCreativeDraft({ ...adInput, link: 'https://other.example/', checkpoint: acknowledged })).rejects.toMatchObject({ code: 'linkedin_invalid_request' });
    expect(providerWrites()).toHaveLength(3);
    const creativeCheckpoint = vi.fn(async () => true);
    await expect(li.createPaidVideoCreativeDraft({ ...adInput, checkpoint: creativeCheckpoint })).resolves.toMatchObject({
      verified: true, creativeId: '703', videoId, intendedStatus: 'DRAFT', serving: false, review: null });
    expect(creativeCheckpoint.mock.calls.map(([event]) => event.stage)).toEqual(['video_creative_create_attempted', 'video_creative_created']);
    expect(creativeCheckpoint.mock.calls[0][0]).toMatchObject({ videoId, sha256: adInput.sha256, link: adInput.link, campaignId: '702' });
    expect(creativeBody).toMatchObject({ intendedStatus: 'DRAFT', campaign: 'urn:li:sponsoredCampaign:702',
      inlineContent: { post: { author: page, distribution: { feedDistribution: 'NONE' }, contentLandingPage: adInput.link,
        contentCallToActionLabel: 'SIGN_UP', content: { media: { id: videoId, title: adInput.title } } } } });
    await expect(li.createPaidVideoCreativeDraft({ ...adInput, checkpoint: creativeCheckpoint })).rejects.toMatchObject({ code: 'linkedin_inventory_unread' });
    expect(providerWrites()).toHaveLength(4);

  });
});
