import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { linkedinClient, linkedinFailureDetails } from './linkedin.mjs';

const identity = '561614589:147049306', account = 'urn:li:sponsoredAccount:561614589';
const member = 'urn:li:person:synthetic-paid-member', page = 'urn:li:organization:147049306';
const user = { account, user: member, role: 'ACCOUNT_BILLING_ADMIN' };
const adsToken = 'synthetic-advertising-token-0123456789', video = 'urn:li:video:synthetic-paid-video';
const bytes = Buffer.alloc(80_000); bytes.write('ftyp', 4, 'ascii');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const initialized = { video, uploadToken: 'private-upload-token', uploadInstructions: [
  { uploadUrl: 'https://www.linkedin.com/dms-uploads/synthetic/upload?private=signed', firstByte: 0, lastByte: 79_999 },
] };
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
function setup({ users = [user], reference = page, initializeStatus = 200, initializeError = false,
  initializeValue = initialized, media = { id: video, owner: page, status: 'WAITING_UPLOAD' }, readStatus = 200 } = {}) {
  const events = [];
  const fetchImpl = vi.fn(async (url, init) => {
    const u = new URL(url), resource = u.pathname.split('/')[2], action = u.searchParams.get('action');
    if (u.pathname === '/rest/adAccounts/561614589') return json({ id: 561614589, reference, currency: 'USD', status: 'ACTIVE', test: false, servingStatuses: ['RUNNABLE'] });
    if (u.pathname === '/rest/adAccountUsers') {
      expect(u.search).toBe('?q=authenticatedUser');
      return json({ elements: users });
    }
    // Neither the removed legacy precheck nor the organization-admin API is available to this native workflow.
    if (['organizationalEntityCreateShareAuthorizations', 'organizationAcls'].includes(resource)) return json({}, 426);
    if (u.pathname === '/rest/videos' && action === 'initializeUpload') {
      events.push('initialize');
      expect(JSON.parse(init.body)).toEqual({ initializeUploadRequest: { owner: page, fileSizeBytes: bytes.length, uploadCaptions: false, uploadThumbnail: false } });
      if (initializeError) throw new Error('Synthetic uncertain initialization');
      if (initializeStatus !== 200) return json({ serviceErrorCode: 100, message: adsToken + '; ' + member + '; private-provider-detail' }, initializeStatus);
      return json({ value: initializeValue });
    }
    if (u.pathname.startsWith('/rest/videos/')) {
      events.push('owner_read');
      expect(decodeURIComponent(u.pathname)).toBe('/rest/videos/' + video);
      return json(media, readStatus);
    }
    if (init.method === 'PUT') {
      events.push('bytes');
      expect(Buffer.from(init.body)).toEqual(bytes);
      return json({}, 200, { etag: 'part-1' });
    }
    if (u.pathname === '/rest/videos' && action === 'finalizeUpload') {
      events.push('finalize');
      return json({});
    }
    throw new Error('Unexpected provider request: ' + init.method + ' ' + resource);
  });
  const client = linkedinClient({ token: 'synthetic-page-token-0123456789', organizationId: '111034576', adAccountId: '559389115', paidIdentity: identity,
    adsToken, fetchImpl });
  const checkpoint = vi.fn(async event => { events.push(event.stage); return true; });
  const prepare = () => client.preparePaidVideo({ bytes, sha256, expectedPaidIdentity: identity, checkpoint });
  return { client, fetchImpl, checkpoint, events, prepare };
}
const stages = h => h.checkpoint.mock.calls.map(([event]) => event.stage);
const initializations = h => h.fetchImpl.mock.calls.filter(([url]) => new URL(url).searchParams.get('action') === 'initializeUpload');
function noBytesOrCampaigns(h) {
  expect(h.fetchImpl.mock.calls.some(([url, init]) => init.method === 'PUT' || /\/adCampaignGroups|\/adCampaigns|\/posts|\/creatives/.test(new URL(url).pathname))).toBe(false);
  expect(h.fetchImpl.mock.calls.some(([url]) => new URL(url).searchParams.get('action') === 'finalizeUpload')).toBe(false);
}

describe('native Videos API authorization for the exact paid owner', () => {
  it('reports only verified account access, without inventing a Page permission result', async () => {
    const h = setup();
    await expect(h.client.paidVideoAccountAccess({ expectedPaidIdentity: identity })).resolves.toEqual({ verified: true });
    expect(h.fetchImpl.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(['/rest/adAccountUsers']);
  });

  it('uses native initialization and reads the exact owner before bytes while preserving paid token and checkpoint order', async () => {
    const h = setup();
    await expect(h.prepare()).resolves.toEqual({ id: video });
    expect(h.events).toEqual(['video_upload_attempted', 'initialize', 'video_upload_initialized', 'owner_read', 'bytes',
      'video_finalize_attempted', 'finalize', 'video_finalized']);
    for (const [url, init] of h.fetchImpl.mock.calls) {
      expect(init.headers.Authorization).toBe('Bearer ' + adsToken);
      if (new URL(url).pathname.startsWith('/rest/')) {
        expect(init.headers['X-Restli-Protocol-Version']).toBe('2.0.0');
        expect(init.headers['LinkedIn-Version']).toBe('202609');
      }
    }
    expect(h.fetchImpl.mock.calls.some(([url]) => /organizationAcls|organizationalEntityCreateShareAuthorizations|\/adCampaignGroups|\/adCampaigns|\/posts|\/creatives/.test(new URL(url).pathname))).toBe(false);
    for (const secret of ['private-upload-token', 'https://', adsToken, member]) expect(JSON.stringify(h.checkpoint.mock.calls)).not.toContain(secret);
  });

  it.each([
    [],
    [{ ...user, account: 'urn:li:sponsoredAccount:559389115' }],
    [user, { ...user, user: 'urn:li:person:another-member' }],
    [{ ...user, user: undefined }],
    [{ ...user, user: 'urn:li:person:member&agent=other' }],
    [{ ...user, role: 'VIEWER' }],
  ].map(users => ({ users })))('refuses missing, ambiguous or untrusted authenticated-user evidence before initialization: %j', async ({ users }) => {
    const h = setup({ users });
    await expect(h.prepare()).rejects.toMatchObject({ code: 'linkedin_account_role' });
    expect(stages(h)).toEqual([]);
    expect(initializations(h)).toHaveLength(0);
    expect(h.fetchImpl.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true);
  });

  it.each([null, 'urn:li:organization:111034576'])('refuses an unverified account-to-Page reference before initialization: %s', async reference => {
    const h = setup({ reference });
    await expect(h.prepare()).rejects.toMatchObject({ code: 'linkedin_account_not_ready' });
    expect(stages(h)).toEqual([]);
    expect(initializations(h)).toHaveLength(0);
  });

  it.each([400, 403, 426])('retains one durable intent on native HTTP %i refusal, without bytes or alternate requests', async initializeStatus => {
    const h = setup({ initializeStatus });
    const error = await h.prepare().catch(error => error);
    expect(error).toMatchObject({ code: initializeStatus === 403 ? 'linkedin_permission' : 'linkedin_invalid_request',
      linkedin: { status: initializeStatus, method: 'POST', resource: 'videos', serviceErrorCode: 100 } });
    expect(stages(h)).toEqual(['video_upload_attempted']);
    expect(initializations(h)).toHaveLength(1);
    noBytesOrCampaigns(h);
    const details = linkedinFailureDetails(error);
    for (const secret of [adsToken, member, 'private-provider-detail']) expect(JSON.stringify(details)).not.toContain(secret);
  });

  it('does not retry an uncertain native initialization or send bytes after its durable intent', async () => {
    const h = setup({ initializeError: true });
    await expect(h.prepare()).rejects.toMatchObject({ code: 'linkedin_unconfirmed' });
    expect(stages(h)).toEqual(['video_upload_attempted']);
    expect(initializations(h)).toHaveLength(1);
    noBytesOrCampaigns(h);
  });

  it.each([
    {},
    { ...initialized, video: 'urn:li:share:wrong-type' },
    { ...initialized, uploadToken: null },
    { ...initialized, uploadInstructions: [] },
  ])('refuses malformed native initialization evidence before bytes: %j', async initializeValue => {
    const h = setup({ initializeValue });
    await expect(h.prepare()).rejects.toMatchObject({ code: 'linkedin_unconfirmed' });
    expect(stages(h)).toEqual(['video_upload_attempted']);
    noBytesOrCampaigns(h);
  });

  it.each([
    { id: video, owner: 'urn:li:organization:111034576', status: 'WAITING_UPLOAD' },
    { id: video, status: 'WAITING_UPLOAD' },
    { owner: page, status: 'WAITING_UPLOAD' },
    { id: 'urn:li:video:another-video', owner: page, status: 'WAITING_UPLOAD' },
    { id: video, owner: page, status: 'PROCESSING_FAILED' },
  ])('retains the initialized ID but refuses wrong or failed media before bytes: %j', async media => {
    const h = setup({ media });
    await expect(h.prepare()).rejects.toMatchObject({ code: 'linkedin_invalid_video' });
    expect(stages(h)).toEqual(['video_upload_attempted', 'video_upload_initialized']);
    expect(h.checkpoint.mock.calls.at(-1)[0].videoId).toBe(video);
    noBytesOrCampaigns(h);
  });

  it('stops on a denied native owner read without hiding the created media ID or sending bytes', async () => {
    const h = setup({ readStatus: 403 });
    await expect(h.prepare()).rejects.toMatchObject({ code: 'linkedin_permission', linkedin: { status: 403, method: 'GET', resource: 'videos' } });
    expect(stages(h)).toEqual(['video_upload_attempted', 'video_upload_initialized']);
    noBytesOrCampaigns(h);
  });

  it('allows only fixed diagnostic resource names and refuses paths or response fields', () => {
    const error = resource => ({ code: 'linkedin_permission', linkedin: { status: 403, method: 'GET', resource, serviceErrorCode: 100, token: adsToken, message: 'private' } });
    expect(linkedinFailureDetails(error('audienceCounts'))).toEqual({ linkedin: { status: 403, method: 'GET', resource: 'audienceCounts', serviceErrorCode: 100 } });
    expect(linkedinFailureDetails(error('organizationAcls?access_token=private'))).toEqual({});
  });
});
