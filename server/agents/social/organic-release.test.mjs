import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { organicReleaseCatalog as catalog, organicReleaseImports, organicReleaseAdmin, organicReleaseFeature, intelOrganicClients, validateOrganicSelections, verifyOrganicDestinations, fetchReleaseVideo } from './organic-release.mjs';
import { checkSocialText } from './content.mjs';
import { socialExecutors } from './executor.mjs';

const actor = '11111111-1111-4111-8111-111111111111';
const proof = '22222222-2222-4222-8222-222222222222';
const asset = '33333333-3333-4333-8333-333333333333';
const input = (platforms = ['facebook', 'instagram', 'linkedin']) => ({ platforms, assets: catalog.posts.flatMap(post => platforms.map(platform => ({ episode: post.episode, platform, assetId: asset }))) });
function harness({ refused = null, unauthorized = false, features = new Set([organicReleaseFeature]) } = {}) {
  const calls = [];
  const query = vi.fn(async (sql, args) => {
    calls.push({ sql, args });
    if (unauthorized) throw Object.assign(new Error('Current administrator session required.'), { code: '28000' });
    return { rows: [{ result: sql.includes('authorize') ? { user_id: actor } : sql.includes('prepare') ? { created: 24, actions: [] } : { assets: [], actions: [] } }] };
  });
  const session = vi.fn(async (token, work) => work({ query }));
  const clients = Object.fromEntries(Object.entries(catalog.destinations).map(([platform, destinationId]) => [platform, { destinationId,
    client: { checkConnection: vi.fn(async () => { if (refused === platform) throw Object.assign(new Error('secret provider text'), { code: 'linkedin_permission' }); }) } }]));
  const resolveClient = vi.fn(value => clients[value.platform]);
  const serverCall = vi.fn(async () => proof);
  return { calls, query, session, clients, resolveClient, serverCall,
    admin: organicReleaseAdmin({ features, session, serverCall, resolveClient, publicOrigin: 'https://help.caremetric.ai' }) };
}

describe('exact Intel organic release', () => {
  it('keeps the eight reviewed files, spaced dates, five markets and platform-safe copy', () => {
    expect(catalog.posts.map(post => post.episode)).toEqual([4, 1, 2, 7, 3, 6, 5, 8]);
    expect(catalog.posts[0].scheduledFor).toBeNull();
    expect(catalog.posts.at(-1).scheduledFor).toBe('2026-12-21T15:00:00+00:00');
    expect(new Set(catalog.posts.map(post => post.sha256)).size).toBe(8);
    const migration = readFileSync(new URL('../../../supabase/migrations/20261202010000_intel_organic_release.sql', import.meta.url), 'utf8');
    for (const post of catalog.posts) {
      expect(migration).toContain(post.sha256);
      for (const [surface, message] of Object.entries(post.messages)) {
        expect(checkSocialText(message, { surface, product: catalog.product })).toEqual({ ok: true, text: message });
        expect(message).toContain('home health, hospice, skilled nursing, personal care homes, and assisted living');
        if (surface === 'instagram') expect(message).not.toContain('https://');
        if (post.sequence >= 3) {
          const address = surface === 'instagram' ? 'caremetricintel.com/county-report.'
            : `/county-report?utm_source=${surface}&utm_medium=social&utm_campaign=social-intel&utm_content=feature-${post.episode}`;
          expect(message).toContain(address);
          expect(message).not.toContain('Start your free 30-day trial');
        }
      }
    }
    expect(catalog.posts.find(post => post.episode === 2).messages.linkedin).toContain('Pennsylvania public-source example: Penn Home Health');
    expect(catalog.posts.find(post => post.episode === 5).messages.linkedin).toContain('Pennsylvania public-source example: Penn Hospice');
  });

  it('requires complete exact episode/platform pairs and does not accept caller copy, hashes, destinations or approval', () => {
    expect(validateOrganicSelections(input()).assets).toHaveLength(24);
    for (const invalid of [input([]), { ...input(), message: 'different' }, { ...input(), platforms: ['linkedin', 'linkedin'] },
      { ...input(), assets: input().assets.slice(1) }, { ...input(), assets: [...input().assets.slice(1), input().assets[1]] },
      { ...input(), assets: input().assets.map(row => ({ ...row, destinationId: '111034576' })) }]) {
      expect(() => validateOrganicSelections(invalid)).toThrow();
    }
  });

  it('uses the Intel Page with the organic token while retaining the shared legacy configuration', () => {
    const social = { linkedin: { token: 'organic-token-that-is-long-enough', organizationId: '111034576', paidIdentity: '561614589:147049306' },
      meta: { token: 'meta-token-that-is-long-enough', pageId: catalog.destinations.facebook, instagramId: catalog.destinations.instagram } };
    const resolve = intelOrganicClients({ social });
    expect(resolve({ product: 'carebase', platform: 'linkedin' })).toBeNull();
    expect(resolve({ product: catalog.product, platform: 'linkedin' }).client.ids.organization).toBe('147049306');
    expect(social.linkedin.organizationId).toBe('111034576');
    expect(() => resolve({ product: catalog.product, platform: 'linkedin', destinationId: '111034576' })).toThrow();
    social.meta.pageId = '999';
    expect(() => resolve({ product: catalog.product, platform: 'facebook' })).toThrow();
  });

  it('authenticates before reading providers and does not accept a browser-supplied proof', async () => {
    const h = harness({ unauthorized: true });
    await expect(h.admin.prepare('session', input())).rejects.toMatchObject({ status: 401 });
    expect(h.resolveClient).not.toHaveBeenCalled();
    expect(h.serverCall).not.toHaveBeenCalled();
    await expect(harness().admin.prepare('session', { ...input(), proof })).rejects.toMatchObject({ status: 400 });
  });

  it('fails closed before preparation when any selected destination cannot be read', async () => {
    const h = harness({ refused: 'linkedin' });
    await expect(h.admin.prepare('session', input())).rejects.toMatchObject({ status: 409 });
    expect(h.serverCall).not.toHaveBeenCalled();
    expect(h.calls.some(call => call.sql.includes('prepare_intel'))).toBe(false);
    const checks = await verifyOrganicDestinations(h.resolveClient, ['linkedin']);
    expect(JSON.stringify(checks)).not.toContain('secret provider text');
  });

  it('issues a server proof only after all reads, then creates proposed actions through the owner command', async () => {
    const h = harness();
    expect(await h.admin.prepare('session', input())).toEqual({ created: 24, actions: [] });
    for (const [platform, client] of Object.entries(h.clients)) expect(client.client.checkConnection)
      .toHaveBeenCalledWith({ includeAds: false, ...(platform === 'linkedin' ? {} : { platform }) });
    expect(h.serverCall).toHaveBeenCalledWith('private.intel_organic_destination_proof', [actor, expect.any(String)]);
    expect(h.calls.at(-1)).toMatchObject({ sql: 'select hub.prepare_intel_organic_release($1,$2,$3) as result', args: [JSON.stringify(input().assets), proof, 'https://help.caremetric.ai'] });
    expect(h.calls.some(call => /decide|update|insert/.test(call.sql))).toBe(false);
  });

  it('does not expose release data when its feature is unavailable', async () => {
    const h = harness({ features: new Set() });
    await expect(h.admin.overview('session', {})).rejects.toMatchObject({ status: 503 });
    expect(h.query).toHaveBeenCalledTimes(1);
    expect(h.resolveClient).not.toHaveBeenCalled();
  });
  it('pins the import catalog to the eight reviewed shorts plus the unchanged master', () => {
    expect(organicReleaseImports).toHaveLength(9);
    for (const entry of organicReleaseImports) {
      expect(entry.url).toMatch(/^https:\/\/www\.caremetricintel\.com\/marketing\/videos\/2026-12\/(shorts|website)\/CareMetric_Intel_[A-Za-z0-9_]+\.mp4$/);
      expect(entry.scope).toBe('all_markets');
      expect(entry.bytes).toBeLessThan(62_914_560);
      if (entry.episode) expect(entry.sha256).toBe(catalog.posts.find(post => post.episode === entry.episode).sha256);
      else {
        expect(entry.sha256).toBe('6fecde562eac35074c882c509c15c14251f4f22f3bf71c5cbda832cc4b73b3ee');
        expect(entry.placements).toEqual(['linkedin.video_landscape']);
      }
    }
    expect(new Set(organicReleaseImports.map(entry => entry.requestKey)).size).toBe(9);
  });
  it('refuses arbitrary import URLs, redirects, wrong byte counts and changed actual bytes', async () => {
    const entry = organicReleaseImports[0];
    const fetcher = vi.fn(async () => new Response('bad', { headers: { 'Content-Type': 'video/mp4', 'Content-Length': '3' } }));
    await expect(fetchReleaseVideo({ ...entry, url: 'https://other.test/video.mp4' }, fetcher)).rejects.toMatchObject({ status: 400 });
    expect(fetcher).not.toHaveBeenCalled();
    await expect(fetchReleaseVideo(entry, fetcher)).rejects.toMatchObject({ status: 409 });
    expect(fetcher).toHaveBeenCalledWith(entry.url, expect.objectContaining({ redirect: 'error' }));
    const changed = vi.fn(async () => new Response(Buffer.alloc(entry.bytes), { headers: { 'Content-Type': 'video/mp4' } }));
    await expect(fetchReleaseVideo(entry, changed)).rejects.toMatchObject({ status: 409 });
    const redirect = vi.fn(async () => { throw new TypeError('redirect denied'); });
    await expect(fetchReleaseVideo(entry, redirect)).rejects.toMatchObject({ status: 409 });
  });
  it('imports only on an attested owner command and reuses normal scoped video intake', async () => {
    const h = harness();
    const bytes = Buffer.from('validated fixture bytes');
    const downloadVideo = vi.fn(async () => bytes);
    const uploadVideo = vi.fn(async () => ({ already: false, assets: [] }));
    const admin = organicReleaseAdmin({ features: new Set([organicReleaseFeature]), session: h.session, publicOrigin: 'https://help.caremetric.ai', uploadVideo, downloadVideo });
    await expect(admin.importVideo('session', { episode: 4, attested: false })).rejects.toMatchObject({ status: 400 });
    await expect(admin.importVideo('session', { episode: 4, attested: true, url: 'https://other.test' })).rejects.toMatchObject({ status: 400 });
    expect(downloadVideo).not.toHaveBeenCalled();
    await admin.importVideo('session', { episode: 4, attested: true });
    const entry = organicReleaseImports.find(item => item.episode === 4);
    expect(uploadVideo).toHaveBeenCalledWith('session', { product: catalog.product, placements: ['meta.video_vertical', 'linkedin.video_vertical'],
      label: `Intel release: ${entry.title}`, attested: true, requestKey: entry.requestKey, bytes, videoScope: 'all_markets' });
    expect(h.clients.facebook.client.checkConnection).not.toHaveBeenCalled();
  });
});

describe('release execution uses existing durable video mutations', () => {
  function videoHarness({ ready = true, autoApproved = false, trusted = true, mismatch = false, platform = 'linkedin' } = {}) {
    const post = catalog.posts[0];
    const token = 'a'.repeat(64);
    const destinationId = catalog.destinations[platform];
    const client = { configured: { page: true, pages: true, instagram: true }, checkConnection: vi.fn(async () => {}),
      prepareVideo: vi.fn(async () => ({ id: 'urn:li:video:123' })), readVideo: vi.fn(async () => ({ ready: true })), publishVideo: vi.fn(async () => ({ id: 'urn:li:share:456' })) };
    const legacy = { configured: { page: true }, prepareVideo: vi.fn(), publishVideo: vi.fn() };
    const store = { actionTrusted: vi.fn(async () => trusted), socialReleaseReady: vi.fn(async () => ({ ready, destinationId: mismatch ? '111034576' : destinationId, platform, sha256: post.sha256 })),
      socialVideoStage: vi.fn(async (_, __, phase, providerId) => phase === 'read' ? { phase: 'new' } : { phase, providerId, createdAt: '2026-12-02T00:00:00Z' }) };
    const execution = { id: actor, execution: 1, kind: 'social.post', agentKey: 'social_manager', autoApproved, input: {
      platform, product: catalog.product, message: post.messages[platform], scheduledFor: '2026-12-02T00:00:00Z',
      videoUrl: `https://help.caremetric.ai/api/creative/a/${token}.mp4`, creativeAssetId: asset,
      organicRelease: catalog.id, destinationId, creativeSha256: post.sha256 } };
    const executors = socialExecutors({ linkedin: legacy, store, organicClients: () => ({ client, destinationId }), publicOrigin: 'https://help.caremetric.ai', now: () => new Date('2026-12-02T00:00:00Z') });
    return { client, legacy, store, execution, run: () => executors['social.post'](execution) };
  }
  it('checks the release and specific destination before upload and final publication, never uses the legacy client', async () => {
    const h = videoHarness();
    await expect(h.run()).resolves.toMatchObject({ published: true, id: 'urn:li:share:456', video: true });
    expect(h.store.socialReleaseReady).toHaveBeenCalledTimes(2);
    expect(h.client.checkConnection).toHaveBeenCalledTimes(2);
    expect(h.legacy.prepareVideo).not.toHaveBeenCalled();
    expect(h.legacy.publishVideo).not.toHaveBeenCalled();
  });
  it('defers a paused release without any upload intent or provider mutation', async () => {
    const h = videoHarness({ ready: false });
    await expect(h.run()).rejects.toMatchObject({ code: 'action_deferred' });
    expect(h.store.socialVideoStage.mock.calls.map(call => call[2])).toEqual(['read']);
    expect(h.client.prepareVideo).not.toHaveBeenCalled();
  });
  it.each(['facebook', 'instagram'])('verifies only the selected %s destination before both video mutations', async platform => {
    const h = videoHarness({ platform });
    h.client.checkConnection.mockImplementation(async options => {
      if (options.platform !== platform) throw Object.assign(new Error('Unrelated connection unavailable'), { code: 'meta_permission' });
    });
    await expect(h.run()).resolves.toMatchObject({ published: true });
    expect(h.client.checkConnection).toHaveBeenCalledTimes(2);
    expect(h.client.checkConnection).toHaveBeenCalledWith({ platform, includeAds: false });
  });
  it('refuses a changed destination binding or withdrawn automatic trust', async () => {
    const changed = videoHarness({ mismatch: true });
    await expect(changed.run()).rejects.toMatchObject({ code: 'organic_release_changed' });
    expect(changed.client.prepareVideo).not.toHaveBeenCalled();
    const untrusted = videoHarness({ autoApproved: true, trusted: false });
    await expect(untrusted.run()).rejects.toMatchObject({ code: 'approval_required' });
    expect(untrusted.client.prepareVideo).not.toHaveBeenCalled();
  });
});
