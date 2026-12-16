import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { actionExecutor } from '../actions.mjs';
import { agentTeam } from '../index.mjs';
import { creativeExecutors } from './executor.mjs';
import { creativeConfig, creativeFeature, creativeTeam } from './index.mjs';
import { creativeHandlers } from './tasks.mjs';
import { legacyCreativeReviewFeature } from './legacy-review.mjs';
import { renderStatic } from './render.mjs';
import { kit, syntheticPng } from './fixtures.mjs';

const kinds = ['creative.plan', 'creative.refresh', 'creative.render', 'creative.report', 'creative.request'];
const briefId = '11111111-1111-4111-8111-111111111111';
const assetId = '22222222-2222-4222-8222-222222222222';
const now = () => new Date('2026-11-09T14:30:00Z'); // Monday 09:30 Eastern
const task = (kind, over = {}) => ({ id: 't1', agentKey: 'creative_director', kind, attempts: 1, sourceKind: 'schedule', requestKey: 'x', agent: { autonomy: 'propose', config: {} }, payload: {}, ...over });
const brief = { id: briefId, product: 'caremetric-intel', goal: 'Drive trials', audience: 'Marketing leaders at hospitals', offerCode: null, platforms: ['meta'], formats: ['static'], videoLengths: [], angle: '', source: 'owner', status: 'open', revisionNote: '' };
const fullKit = { product: 'caremetric-intel', ...kit, logoFileId: null, screenshots: [], requiredDisclaimers: [], bannedPhrases: [], captionsDefault: true };
const copyOf = (hook, layout = 'checklist') => ({ hook, layout, headline: 'Territory plans from Medicare data', primaryText: 'Hospital marketing teams: CareMetric Intel brings targeted marketing and territory analysis into one place.',
  description: 'Free trial', cta: 'Start free trial', altText: 'A checklist on a light background',
  overlay: { kicker: '', stat: '', statLabel: '', statSource: '', quote: '', quoteSource: '', offerLine: '', checklist: ['Territory analysis', 'A marketing CRM', 'Referrals in one place'], screenshotId: '', beats: [] } });

function harness({ autonomy = 'propose', model = null, marketed = null, claimed = [], settings = {} } = {}) {
  let next = 0;
  const queue = [...claimed];
  const store = {
    // Everything a handler may call. None of these hands an asset over, retires one or marks one live.
    creativePlanInputs: vi.fn(async () => [{ ref: 'social.post:a1', source: 'social.plan', product: 'caremetric-intel', platform: 'facebook', pillar: 'capability', text: 'See your territory.' }]),
    creativeBriefCreate: vi.fn(async () => ({ id: briefId, created: true, status: 'open' })),
    creativeBriefContext: vi.fn(async () => ({ brief, brandKit: fullKit, parent: null, learnings: [], recentHeadlines: [] })),
    creativeBriefFinish: vi.fn(async () => true),
    creativeDraftsSave: vi.fn(async (_, __, rows) => rows.map((row, index) => ({ id: `d${index}`, status: row.compliance.verdict === 'block' ? 'blocked' : 'draft', created: true }))),
    creativeRenderClaim: vi.fn(async () => ({ claimed: queue.length ? [queue.shift()] : [], renderedToday: 1, cap: 40 })),
    creativeRenderJobs: vi.fn(async () => []), creativeRenderJob: vi.fn(async () => true),
    creativeRenderFinish: vi.fn(async () => ({ changed: true })),
    creativeReady: vi.fn(async () => []), creativeAssetProposed: vi.fn(async () => true), creativeBrandFile: vi.fn(async () => syntheticPng()),
    creativeLegacyReviewDefer: vi.fn(async () => ({ changed: true })),
    creativeLiveAssets: vi.fn(async () => []), creativeOpenTargets: vi.fn(async () => []), creativePerformanceSave: vi.fn(async () => 0), creativeLearningsSave: vi.fn(async () => 0),
    creativeLeads: vi.fn(async () => []), creativeBriefFacts: vi.fn(async () => ({ waiting: 0, learnings: [] })),
    creativeIntelCampaignLeads: vi.fn(async () => ({ leads: 0, trials: 0, groups: [] })),
    proposeAction: vi.fn(async () => ({ id: `a${++next}`, status: 'proposed', created: true })), enqueue: vi.fn(async () => `task-${++next}`),
    notificationCount: vi.fn(async () => 0), startRun: vi.fn(async () => 'r'), finishRun: vi.fn(async () => undefined),
    creativeHandoff: vi.fn(), creativeRetire: vi.fn(), creativeMarkLive: vi.fn(),
  };
  const notifier = { send: vi.fn(async () => [{ channel: 'email', delivery: 'sent' }]) };
  const handlers = creativeHandlers({ store, notifier, model, settings: { dailyRenderCap: 40, videoProvider: 'internal', ...settings }, publicOrigin: 'https://help.caremetric.ai', marketed, log: () => {} });
  return { store, notifier, handlers, task: (kind, over) => task(kind, { agent: { autonomy, config: {} }, ...over }) };
}
const modelOf = () => ({ configured: true, run: vi.fn(async (_, request) => request.schema.required.includes('concept')
  ? { outcome: 'completed', output: { concept: { bigIdea: 'See the territory', angle: 'territory', visualDirection: 'checklist', landingPageId: 'intel-pricing' }, hero: copyOf('proof') } }
  : { outcome: 'completed', output: { variants: [copyOf('problem', 'headline'), copyOf('curiosity', 'headline'), { ...copyOf('offer', 'headline'), headline: 'Guaranteed referrals for your agency' }] } }) });

// Settings → Creative, as hub-settings `get` answers (the defaults unless given).
const settingsOf = (values = {}) => key => ({ 'creative.enabled': false, 'creative.daily_render_cap': 40, 'creative.video_provider': 'internal', ...values })[key];

describe('registration', () => {
  it('registers when the database declares the feature, and works only while Settings → Creative turns it on', async () => {
    const features = new Set([creativeFeature]);
    expect(creativeTeam({ creative: creativeConfig({}, settingsOf({ 'creative.enabled': true })), features: new Set() }).enabled()).toBe(false);
    expect(Object.keys(creativeTeam({ creative: creativeConfig({}, settingsOf({ 'creative.enabled': true })), features: new Set() }).handlers({}))).toEqual([]);
    // Read on each use: switching it in Settings applies without a restart.
    let on = false;
    const team = creativeTeam({ creative: () => creativeConfig({}, settingsOf({ 'creative.enabled': on })), features });
    const handlers = team.handlers({ store: {}, notifier: {}, model: null });
    expect(Object.keys(handlers).sort()).toEqual(kinds);
    expect(team.enabled()).toBe(false);
    expect(await handlers['creative.render'](task('creative.render'), { now })).toEqual({ result: { skipped: 'creative_off' } });
    on = true;
    expect(team.enabled()).toBe(true);
  });

  it('reads Settings → Creative with safe defaults, and HeyGen only with its key', () => {
    expect(creativeConfig({})).toEqual({ enabled: false, dailyRenderCap: 40, visionReview: false, visionMinScore: 3, stockWeeks: 2, videoProvider: 'internal', heygenKey: '', narrationKey: '', narrationVoice: '' });
    expect(creativeConfig({}, settingsOf({ 'creative.stock_weeks': 0 })).stockWeeks).toBe(0);
    expect(creativeConfig({}, settingsOf({ 'creative.stock_weeks': 9 })).stockWeeks).toBe(2);
    expect(creativeConfig({}, settingsOf({ 'creative.vision_review': true, 'creative.vision_min_score': 4 }))).toMatchObject({ visionReview: true, visionMinScore: 4 });
    expect(creativeConfig({}, settingsOf({ 'creative.vision_review': 'yes', 'creative.vision_min_score': 9 }))).toMatchObject({ visionReview: false, visionMinScore: 3 });
    // "County snapshots a week" is retired (2026-11-20): a value left in the database is read by nothing.
    expect(creativeConfig({}, settingsOf({ 'creative.county_snapshots_per_week': 3 }))).not.toHaveProperty('countySnapshotsPerWeek');
    expect(creativeConfig({}, settingsOf({ 'creative.daily_render_cap': 12, 'creative.video_provider': 'heygen' })).videoProvider).toBe('internal');
    expect(creativeConfig({ HUB_HEYGEN_API_KEY: 'k'.repeat(20) }, settingsOf({ 'creative.daily_render_cap': 12, 'creative.video_provider': 'heygen' }))).toMatchObject({ dailyRenderCap: 12, videoProvider: 'heygen' });
    expect(creativeConfig({ HUB_ELEVENLABS_API_KEY: 'example-key', HUB_ELEVENLABS_VOICE_ID: 'voice' }, settingsOf({ 'creative.video_provider': 'narrated' }))).toMatchObject({ videoProvider: 'narrated', narrationVoice: 'voice' });
    expect(creativeConfig({}, settingsOf({ 'creative.video_provider': 'hybrid' })).videoProvider).toBe('hybrid');
    expect(creativeConfig({}, settingsOf({ 'creative.daily_render_cap': -1 })).dailyRenderCap).toBe(40);
    expect(creativeConfig({}, settingsOf({ 'creative.daily_render_cap': 0 })).dailyRenderCap).toBe(0);
    // The old variables are not read.
    expect(creativeConfig({ HUB_CREATIVE_ENABLED: 'true' }).enabled).toBe(false);
  });

  it('wires into the AI team when the database has it, with its executors, and its status follows the setting', () => {
    const store = { creativeHandoff: vi.fn(), creativeRetire: vi.fn(), creativeApproved: vi.fn(), creativeMarkLive: vi.fn(), enqueue: vi.fn() };
    const base = { store, enabled: false, features: new Set([creativeFeature]), sms: null, email: null, ownerEmail: '', publicOrigin: 'https://help.caremetric.ai' };
    let enabled = false;
    const team = agentTeam({ ...base, creative: () => creativeConfig({}, settingsOf({ 'creative.enabled': enabled })) });
    expect(team.scheduler.kinds().filter(kind => kind.startsWith('creative.'))).toEqual(kinds);
    const without = agentTeam({ ...base, features: new Set(), creative: creativeConfig({}, settingsOf({ 'creative.enabled': true })) });
    expect(without.scheduler.kinds().filter(kind => kind.startsWith('creative.'))).toEqual([]);
  });
});

describe('the work', () => {
  it('rechecks legacy proposals on the normal render schedule with version and file guards, then uses the normal ready queue', async () => {
    const h = harness({ autonomy: 'act' });
    const { png } = await renderStatic({ product: 'caremetric-intel', layout: 'headline', width: 1080, height: 1080,
      content: copyOf('proof', 'headline'), kit: fullKit });
    const asset = { id: assetId, actionId: 'old-action', updatedAt: '2026-11-30T13:19:10Z', product: 'caremetric-intel',
      ...copyOf('proof', 'headline'), kind: 'static', provider: 'internal', status: 'proposed', platform: 'meta', placement: 'meta.feed_square', width: 1080, height: 1080,
      fileBase64: png.toString('base64'), fileSha256: createHash('sha256').update(png).digest('hex'), brandKit: fullKit,
      compliance: { version: 'creative-compliance.4', verdict: 'warn', reasons: [{ rule: 'text_heavy', level: 'warn', message: 'Text covers 21%.' }] } };
    h.store.creativeLegacyReviews = vi.fn(async () => [asset]);
    h.store.creativeLegacyReviewFinish = vi.fn(async (...args) => {
      h.store.creativeReady.mockResolvedValue([{ ...asset, status: 'ready', compliance: args[4] }]);
      return { changed: true, status: 'ready' };
    });
    const model = { configured: true, run: vi.fn(async () => ({ outcome: 'completed', output: { textSeen: '', defects: [], score: 3, reader: 'Useful.', fix: 'None.' } })) };
    const run = creativeHandlers({ store: h.store, model, notifier: h.notifier, features: new Set([legacyCreativeReviewFeature]),
      settings: { visionReview: true }, log: () => {} })['creative.render'];
    const done = await run(h.task('creative.render'), { now });
    expect(done.result).toMatchObject({ rechecked: 1, proposed: 1 });
    expect(h.store.creativeLegacyReviews).toHaveBeenCalledWith(5, ['carebase', 'caremetric-intel']);
    expect(h.store.creativeLegacyReviewFinish).toHaveBeenCalledWith(assetId, 'old-action', asset.updatedAt, asset.fileSha256,
      expect.objectContaining({ verdict: 'pass', version: 'creative-compliance.5',
        review: expect.objectContaining({ score: 3, contextVersion: 'legacy-drawn.1', fileSha256: asset.fileSha256 }) }));
    expect(JSON.parse(model.run.mock.calls[0][1].user).drawn).toContainEqual({ element: 'body', text: 'Free trial' });
    expect(h.store.proposeAction).toHaveBeenCalledWith(expect.objectContaining({ kind: 'creative.asset', targetId: assetId }));
    expect(h.store.creativeHandoff).not.toHaveBeenCalled();
    expect(h.store.creativeMarkLive).not.toHaveBeenCalled();

    // A lost race must never advance the old proposal or manufacture a fresh passing ready asset.
    h.store.creativeReady.mockResolvedValue([]);
    h.store.creativeLegacyReviewFinish.mockResolvedValue({ changed: false, reason: 'asset_changed' });
    h.store.proposeAction.mockClear();
    expect((await run(h.task('creative.render'), { now })).result).not.toHaveProperty('rechecked');
    expect(h.store.proposeAction).not.toHaveBeenCalled();

    h.store.creativeLegacyReviews.mockResolvedValue([asset, { ...asset, id: 'later-asset' }]);
    for (const outcome of ['budget_exhausted', 'unavailable']) {
      model.run.mockClear().mockResolvedValue({ outcome });
      h.store.creativeLegacyReviewFinish.mockClear();
      expect((await run(h.task('creative.render'), { now })).result.legacyDeferred).toBe(1);
      expect(model.run).toHaveBeenCalledOnce();
      expect(h.store.creativeLegacyReviewFinish).not.toHaveBeenCalled();
      expect(h.store.creativeLegacyReviewDefer).not.toHaveBeenCalled();
    }
  });

  it.each([
    ['changed layout', { description: 'See your territory clearly' }, 'layout_context_changed'],
    ['unavailable layout', { product: 'unknown' }, 'layout_context_unavailable'],
    ['changed file', { fileSha256: '0'.repeat(64) }, 'file_changed'],
    ['unavailable file', { fileBase64: null }, 'file_unavailable'],
    ['ineligible asset', { status: 'live' }, 'not_legacy_review'],
  ])('continues after one %s and reviews the next original image', async (_, firstOverrides, reason) => {
    const h = harness({ autonomy: 'act' });
    const { png } = await renderStatic({ product: 'caremetric-intel', layout: 'headline', width: 1080, height: 1080,
      content: copyOf('proof', 'headline'), kit: fullKit });
    const asset = { id: assetId, actionId: 'valid-action', updatedAt: '2026-11-30T13:19:10Z', product: 'caremetric-intel',
      ...copyOf('proof', 'headline'), kind: 'static', provider: 'internal', status: 'proposed', platform: 'meta', placement: 'meta.feed_square', width: 1080, height: 1080,
      fileBase64: png.toString('base64'), fileSha256: createHash('sha256').update(png).digest('hex'), brandKit: fullKit,
      compliance: { version: 'creative-compliance.4', verdict: 'warn', reasons: [{ rule: 'text_heavy', level: 'warn', message: 'Text covers 21%.' }] } };
    h.store.creativeLegacyReviews = vi.fn(async () => [{ ...asset, id: 'deferred-asset', actionId: 'deferred-action', ...firstOverrides }, asset]);
    h.store.creativeLegacyReviewFinish = vi.fn(async () => ({ changed: true, status: 'ready' }));
    const model = { configured: true, run: vi.fn(async () => ({ outcome: 'completed', output: { textSeen: '', defects: [], score: 3, reader: 'Useful.', fix: 'None.' } })) };
    const run = creativeHandlers({ store: h.store, model, notifier: h.notifier, features: new Set([legacyCreativeReviewFeature]),
      settings: { visionReview: true }, log: () => {} })['creative.render'];
    const done = await run(h.task('creative.render'), { now });
    expect(done.result).toMatchObject({ legacyDeferred: 1, rechecked: 1 });
    expect(model.run).toHaveBeenCalledOnce();
    expect(h.store.creativeLegacyReviewDefer).toHaveBeenCalledOnce();
    expect(h.store.creativeLegacyReviewDefer).toHaveBeenCalledWith('deferred-asset', 'deferred-action', asset.updatedAt,
      firstOverrides.fileSha256 ?? asset.fileSha256, reason);
    expect(h.store.creativeLegacyReviewFinish).toHaveBeenCalledOnce();
    expect(h.store.creativeLegacyReviewFinish).toHaveBeenCalledWith(assetId, 'valid-action', asset.updatedAt, asset.fileSha256,
      expect.objectContaining({ verdict: 'pass', review: expect.objectContaining({ contextVersion: 'legacy-drawn.1', fileSha256: asset.fileSha256 }) }));
  });

  it('leaves the legacy queue alone before migration, while reviews are off or while the agent only proposes', async () => {
    const h = harness();
    h.store.creativeLegacyReviews = vi.fn();
    h.store.creativeLegacyReviewFinish = vi.fn();
    for (const { features, visionReview, autonomy } of [
      { features: [], visionReview: true, autonomy: 'act' },
      { features: [legacyCreativeReviewFeature], visionReview: false, autonomy: 'act' },
      { features: [legacyCreativeReviewFeature], visionReview: true, autonomy: 'propose' },
    ]) {
      const run = creativeHandlers({ store: h.store, notifier: h.notifier, model: { configured: true }, features, settings: { visionReview } })['creative.render'];
      await run(h.task('creative.render', { agent: { autonomy, config: {} } }), { now });
    }
    expect(h.store.creativeLegacyReviews).not.toHaveBeenCalled();
  });

  it('turns plan output into briefs and queues drafting, writing nothing in Observe', async () => {
    const { store, handlers, task: make } = harness({ model: modelOf() });
    const done = await handlers['creative.plan'](make('creative.plan'), { now });
    expect(done.result).toMatchObject({ inputs: 1, briefs: 1 });
    expect(store.creativeBriefCreate).toHaveBeenCalledWith(expect.objectContaining({ product: 'caremetric-intel', platforms: ['meta'], formats: ['static', 'video'], source: 'social.plan', planRef: 'social.post:a1' }));
    expect(store.enqueue).toHaveBeenCalledWith('creative_director', 'creative.request', `creative:brief:${briefId}`, expect.objectContaining({ payload: { briefId } }));
    const observed = harness({ autonomy: 'observe', model: modelOf() });
    expect((await observed.handlers['creative.plan'](observed.task('creative.plan'), { now })).result.skipped).toBe('observe_only');
    expect(observed.store.creativeBriefCreate).not.toHaveBeenCalled();
  });

  it('aims Intel briefs at every kind of organization Intel is for, keeping the one a plan item names', async () => {
    const { store, handlers, task: make } = harness({ model: modelOf() });
    store.creativePlanInputs.mockResolvedValue([
      { ref: 'social.post:a1', source: 'social.plan', product: 'caremetric-intel', platform: 'facebook', pillar: 'capability', text: 'See your territory.' },
      { ref: 'social.post:a2', source: 'social.plan', product: 'caremetric-intel', platform: 'linkedin', pillar: 'tip', text: 'Plan the week by county.' },
      { ref: 'social.post:a3', source: 'social.plan', product: 'caremetric-intel', platform: 'facebook', pillar: 'resource', text: 'How hospital liaisons plan their visits.' },
      { ref: 'social.post:a4', source: 'social.plan', product: 'caremetric-intel', platform: 'linkedin', pillar: 'offer', text: 'The Founders Sale.' },
    ]);
    await handlers['creative.plan'](make('creative.plan'), { now });
    const audiences = store.creativeBriefCreate.mock.calls.map(([brief]) => brief.audience);
    expect(audiences).toHaveLength(4);
    expect(new Set(audiences).size).toBe(4);
    expect(audiences.filter(audience => /home health|hospice/.test(audience)).length).toBeLessThanOrEqual(2);
    expect(store.creativeBriefCreate.mock.calls.find(([brief]) => brief.planRef === 'social.post:a3')[0].audience).toMatch(/ at hospitals$/);
    // Each brief also leads with a different part of what Intel does.
    const focuses = store.creativeBriefCreate.mock.calls.map(([brief]) => /^Feature focus: ([^(]+) \(/.exec(brief.angle)?.[1]);
    expect(focuses.every(Boolean)).toBe(true);
    expect(new Set(focuses).size).toBe(4);
  });

  // Settings → Creative → Weeks of creative to keep ready: a week's posts take approved creative first, so their brief waits while enough is ready.
  const readyAsset = (platform, n, over = {}) => ({ ...copyOf('proof'), id: `ready-${platform}-${n}`, product: 'caremetric-intel', platform, kind: 'static',
    placement: platform === 'meta' ? 'meta.feed_square' : 'linkedin.single_image', token: `${n}`.padStart(64, 'a'), ...over });
  const stockOf = counts => vi.fn(async ({ platform }) => Array.from({ length: counts[platform] ?? 0 }, (_, n) => readyAsset(platform, n)));

  it('opens no brief of the week\'s posts while approved feed images cover the weeks of posts the setting asks for', async () => {
    const { store, handlers, task: make } = harness({ model: modelOf() });
    store.creativeApproved = stockOf({ meta: 2 });
    const done = await handlers['creative.plan'](make('creative.plan'), { now });
    expect(store.creativeBriefCreate).not.toHaveBeenCalled();
    expect(done.result).toMatchObject({ briefs: 0, stocked: 1 });
    expect(store.creativeApproved).toHaveBeenCalledWith({ product: 'caremetric-intel', platform: 'meta', limit: 20 });
    expect(store.finishRun.mock.calls.at(-1)[3]).toMatch(/not opened because enough approved creative is ready/);
  });

  it('still opens the brief when too little is ready, when only story images, videos or creative with old terms are ready, or the read fails', async () => {
    const { overlay: _unread, ...unreadable } = readyAsset('meta', 1);
    for (const assets of [
      [readyAsset('meta', 0)],
      [readyAsset('meta', 0, { placement: 'meta.story' }), readyAsset('meta', 1, { kind: 'video', placement: 'meta.video_square' })],
      [readyAsset('meta', 0, { token: 'not-a-token' }), unreadable],
    ]) {
      const { store, handlers, task: make } = harness({ model: modelOf() });
      store.creativeApproved = vi.fn(async () => assets);
      expect((await handlers['creative.plan'](make('creative.plan'), { now })).result).toMatchObject({ briefs: 1 });
      expect(store.creativeBriefCreate).toHaveBeenCalledTimes(1);
    }
    const failing = harness({ model: modelOf() });
    failing.store.creativeApproved = vi.fn(async () => { throw Object.assign(new Error('no'), { code: 'store_error' }); });
    expect((await failing.handlers['creative.plan'](failing.task('creative.plan'), { now })).result).toMatchObject({ briefs: 1 });
  });

  it('counts each platform of a brief, and with 0 weeks waits only while nothing is ready', async () => {
    const both = harness({ model: modelOf() });
    both.store.creativePlanInputs.mockResolvedValue([
      { ref: 'social.post:a1', source: 'social.plan', product: 'caremetric-intel', platform: 'facebook', pillar: 'capability', text: 'See your territory.' },
      { ref: 'social.post:a2', source: 'social.plan', product: 'caremetric-intel', platform: 'linkedin', pillar: 'capability', text: 'See your territory.' },
    ]);
    both.store.creativeApproved = stockOf({ meta: 5, linkedin: 1 });
    expect((await both.handlers['creative.plan'](both.task('creative.plan'), { now })).result).toMatchObject({ briefs: 1 });
    const none = harness({ model: modelOf(), settings: { stockWeeks: 0 } });
    none.store.creativeApproved = stockOf({ meta: 1 });
    expect((await none.handlers['creative.plan'](none.task('creative.plan'), { now })).result).toMatchObject({ briefs: 0, stocked: 1 });
    const empty = harness({ model: modelOf(), settings: { stockWeeks: 0 } });
    empty.store.creativeApproved = stockOf({});
    expect((await empty.handlers['creative.plan'](empty.task('creative.plan'), { now })).result).toMatchObject({ briefs: 1 });
  });

  it('always opens the brief of an approved content brief, whatever is ready', async () => {
    const { store, handlers, task: make } = harness({ model: modelOf() });
    store.creativePlanInputs.mockResolvedValue([{ ref: 'growth.brief:b1', source: 'growth.plan', product: 'caremetric-intel', platform: null, pillar: 'capability', text: 'A brief for an ad.' }]);
    store.creativeApproved = stockOf({ meta: 20, linkedin: 20 });
    expect((await handlers['creative.plan'](make('creative.plan'), { now })).result).toMatchObject({ briefs: 1 });
  });

  it('rewrites a blocked variant once and keeps the rewrite only when it passes', async () => {
    const fixedOffer = { ...copyOf('offer', 'headline'), headline: 'Plan referral visits from Medicare data' };
    const model = { configured: true, run: vi.fn(async (_, request) => (request.schema.required.includes('concept')
      ? { outcome: 'completed', output: { concept: { bigIdea: 'See the territory', angle: 'territory', visualDirection: 'checklist', landingPageId: 'intel-pricing' }, hero: copyOf('proof') } }
      : request.promptVersion === 'creative-rewrite.1'
        // A rewrite that also answers a hook nobody asked for: only the asked-for one is taken.
        ? { outcome: 'completed', output: { variants: [fixedOffer, { ...copyOf('stat', 'headline'), headline: 'Something new' }] } }
        : { outcome: 'completed', output: { variants: [copyOf('problem', 'headline'), copyOf('curiosity', 'headline'), { ...copyOf('offer', 'headline'), headline: 'Guaranteed referrals for your agency' }] } })) };
    const { store, handlers, task: make } = harness({ model });
    const done = await handlers['creative.request'](make('creative.request', { payload: { briefId } }), { now });
    expect(done.result).toMatchObject({ briefId, variants: 4, drafts: 4, blocked: 0, rewritten: 1 });
    const rows = store.creativeDraftsSave.mock.calls[0][2];
    expect(rows.find(row => row.hookType === 'offer')).toMatchObject({ headline: 'Plan referral visits from Medicare data', variantLabel: expect.any(String) });
    expect(rows.some(row => row.hookType === 'stat')).toBe(false);
    expect(store.creativeBriefFinish).toHaveBeenLastCalledWith(briefId, 'done', { variants: 4, drafts: 4, blocked: 0, rewritten: 1 });
  });

  it('keeps the first result when the rewrite runs out of budget or is refused, and asks for none when nothing is blocked', async () => {
    for (const outcome of ['budget_exhausted', 'refused']) {
      const base = modelOf();
      const model = { configured: true, run: vi.fn(async (task, request) => (request.promptVersion === 'creative-rewrite.1' ? { outcome } : base.run(task, request))) };
      const { store, handlers, task: make } = harness({ model });
      const done = await handlers['creative.request'](make('creative.request', { payload: { briefId } }), { now });
      expect(done.status ?? 'done').toBe('done');
      expect(done.result).toMatchObject({ briefId, variants: 4, drafts: 3, blocked: 1 });
      expect(store.creativeBriefFinish).toHaveBeenLastCalledWith(briefId, 'done', { variants: 4, drafts: 3, blocked: 1 });
    }
    const clean = { configured: true, run: vi.fn(async (_, request) => (request.schema.required.includes('concept')
      ? { outcome: 'completed', output: { concept: { bigIdea: 'See the territory', angle: 'territory', visualDirection: 'checklist', landingPageId: 'intel-pricing' }, hero: copyOf('proof') } }
      : { outcome: 'completed', output: { variants: [copyOf('problem', 'headline'), copyOf('curiosity', 'headline')] } })) };
    const { handlers, task: make } = harness({ model: clean });
    expect((await handlers['creative.request'](make('creative.request', { payload: { briefId } }), { now })).result).toMatchObject({ blocked: 0 });
    expect(clean.run).toHaveBeenCalledTimes(2);
  });

  it('drafts a brief: concept and variants on the quality tier, every word checked, a failing variant blocked', async () => {
    const model = modelOf();
    const { store, handlers, task: make } = harness({ model });
    const done = await handlers['creative.request'](make('creative.request', { payload: { briefId } }), { now });
    // The variants are four of the five ads the owner sees, so they are written on the top tier like the concept, at high effort; the
    // blocked one goes back once (the third call), and its rewrite, still blocked, is not kept.
    expect(model.run.mock.calls.map(([, request]) => request.tier)).toEqual(['quality', 'quality', 'quality']);
    expect(model.run.mock.calls.map(([, request]) => request.effort)).toEqual(['high', 'high', 'high']);
    expect(model.run.mock.calls[2][1].promptVersion).toBe('creative-rewrite.1');
    const rewrite = JSON.parse(model.run.mock.calls[2][1].user);
    expect(rewrite.rewrite.map(item => item.hook)).toEqual(['offer']);
    expect(rewrite.rewrite[0].problems.length).toBeGreaterThan(0);
    expect(rewrite).not.toHaveProperty('hero');
    expect(done.result).toMatchObject({ briefId, variants: 4 });
    const rows = store.creativeDraftsSave.mock.calls[0][2];
    expect(rows.map(row => row.hookType)).toEqual(['proof', 'problem', 'curiosity', 'offer']);
    expect(rows.find(row => row.hookType === 'offer').compliance.verdict).toBe('block');
    expect(rows.find(row => row.hookType === 'proof').compliance.verdict).not.toBe('block');
    expect(rows[0].landingBase).toBe('https://www.caremetricintel.com/#pricing');
    expect(store.creativeBriefFinish).toHaveBeenLastCalledWith(briefId, 'done', { variants: 4, drafts: 3, blocked: 1 });
    expect(store.proposeAction).not.toHaveBeenCalled();
  });

  // Owner direction, December 5, 2026: every draft says who it is for, on the image and in the words beside it.
  it('puts the brief\'s audience on every draft, and blocks one whose words never name it', async () => {
    const model = { configured: true, run: vi.fn(async (_, request) => request.schema.required.includes('concept')
      ? { outcome: 'completed', output: { concept: { bigIdea: 'See the territory', angle: 'territory', visualDirection: 'checklist', landingPageId: 'intel-pricing' }, hero: copyOf('proof') } }
      : { outcome: 'completed', output: { variants: [copyOf('problem', 'headline'), { ...copyOf('curiosity', 'headline'), primaryText: 'CareMetric Intel brings targeted marketing and territory analysis into one place.' }] } }) };
    const { store, handlers, task: make } = harness({ model });
    await handlers['creative.request'](make('creative.request', { payload: { briefId } }), { now });
    expect(JSON.parse(model.run.mock.calls[0][1].user).audienceLine).toBe('For hospital marketing teams');
    const rows = store.creativeDraftsSave.mock.calls[0][2];
    // The model left the line above the headline empty; the brief's audience fills it.
    expect(rows.every(row => row.overlay.kicker === 'For hospital marketing teams')).toBe(true);
    const unnamed = rows.find(row => row.hookType === 'curiosity');
    expect(unnamed.compliance.verdict).toBe('block');
    expect(unnamed.compliance.reasons.map(reason => reason.rule)).toContain('audience');
    expect(rows.filter(row => row.hookType !== 'curiosity').every(row => row.compliance.reasons.every(reason => reason.rule !== 'audience'))).toBe(true);
  });

  it('leaves a brief for a product the owner does not market', async () => {
    const { store, handlers, task: make } = harness({ model: modelOf(), marketed: ['carebase'] });
    expect((await handlers['creative.request'](make('creative.request', { payload: { briefId } }), { now })).result.skipped).toBe('product_not_marketed');
    expect(store.creativeBriefFinish).toHaveBeenCalledWith(briefId, 'skipped', { reason: 'product_not_marketed' });
  });

  it('keeps a brief queued through a missing model or Observe, then drafts it when work resumes', async () => {
    for (const reason of ['model_not_configured', 'observe_only']) {
      const model = modelOf();
      model.configured = reason !== 'model_not_configured';
      const h = harness({ model, autonomy: reason === 'observe_only' ? 'observe' : 'propose' });
      const requested = h.task('creative.request', { payload: { briefId } });
      expect(await h.handlers['creative.request'](requested, { now })).toMatchObject({ status: 'queued',
        retryAt: new Date('2026-11-09T15:00:00Z'), result: { deferred: reason, briefId } });
      expect(model.run).not.toHaveBeenCalled();
      model.configured = true;
      requested.agent.autonomy = 'propose';
      expect((await h.handlers['creative.request'](requested, { now })).result.drafts).toBe(3);
    }
  });

  it('keeps a brief queued when the Creative switch is off, and drafts it after it is enabled', async () => {
    const h = harness();
    let enabled = false;
    const team = creativeTeam({ features: new Set([creativeFeature]), creative: () => ({ enabled }) });
    const handlers = team.handlers({ store: h.store, notifier: h.notifier, model: modelOf() });
    const requested = task('creative.request', { payload: { briefId } });
    expect(await handlers['creative.request'](requested, { now })).toMatchObject({ status: 'queued', result: { deferred: 'creative_off', briefId } });
    expect(h.store.creativeBriefContext).not.toHaveBeenCalled();
    enabled = true;
    expect((await handlers['creative.request'](requested, { now })).result.drafts).toBe(3);
  });

  it('defers a provider outage after normal retries and records a refusal as failed work', async () => {
    const model = { configured: true, run: vi.fn(async () => { throw Object.assign(new Error('Unavailable'), { code: 'ai_unavailable', transient: true }); }) };
    const h = harness({ model });
    const requested = task('creative.request', { payload: { briefId }, attempts: 3 });
    expect(await h.handlers['creative.request'](requested, { now })).toMatchObject({ status: 'queued', result: { deferred: 'ai_unavailable', briefId } });
    expect(h.store.creativeBriefFinish).toHaveBeenLastCalledWith(briefId, 'open', null);
    model.run.mockResolvedValueOnce({ outcome: 'refused' });
    expect(await h.handlers['creative.request'](requested, { now })).toMatchObject({ status: 'failed', errorCode: 'refused', result: { briefId } });
    expect(h.store.creativeDraftsSave).not.toHaveBeenCalled();
  });

  it('renders and proposes a passing asset, blocks a failing one before rendering, and never hands anything over itself', async () => {
    const passing = { id: assetId, product: 'caremetric-intel', platform: 'meta', placement: 'meta.feed_square', kind: 'static', layout: 'checklist', width: 1080, height: 1080,
      variantLabel: 'A', hookType: 'proof', ...copyOf('proof'), overlay: copyOf('proof').overlay, offerCode: null, brandKit: fullKit, landingUrl: 'https://www.caremetricintel.com/?utm_content=x' };
    const failing = { ...passing, id: '33333333-3333-4333-8333-333333333333', headline: 'Guaranteed referrals' };
    const { store, notifier, handlers, task: make } = harness({ claimed: [passing, failing] });
    const done = await handlers['creative.render'](make('creative.render'), { now });
    expect(done.result).toMatchObject({ rendered: 1, proposed: 1, blocked: 1 });
    expect(store.creativeRenderFinish).toHaveBeenCalledWith(failing.id, 'blocked', null, null, expect.objectContaining({ verdict: 'block' }), {});
    const ready = store.creativeRenderFinish.mock.calls.find(([id, outcome]) => id === assetId && outcome === 'ready');
    expect(ready[3]).toBe('image/png');
    expect(Buffer.isBuffer(ready[2])).toBe(true);
    const proposed = store.proposeAction.mock.calls[0][0];
    expect(proposed).toMatchObject({ kind: expect.stringMatching(/^creative\.asset(_review)?$/), targetKind: 'creative_asset', targetId: assetId });
    expect(proposed.preview).toContain('Compliance:');
    expect(store.creativeAssetProposed).toHaveBeenCalledWith(assetId, 'a1');
    expect(notifier.send).toHaveBeenCalledWith(expect.objectContaining({ dedupeKey: 'creative:ready:2026-11-09' }));
    expect(store.creativeHandoff).not.toHaveBeenCalled();
    expect(store.creativeMarkLive).not.toHaveBeenCalled();
  }, 60_000);

  it('queues images blocked only by checks this release corrects once, with the review on or off, before rendering', async () => {
    for (const visionReview of [true, false]) {
      const h = harness();
      h.store.creativeRenderRequeue = vi.fn(async () => 3);
      const handlers = creativeHandlers({ store: h.store, notifier: h.notifier, model: null, settings: { dailyRenderCap: 40, videoProvider: 'internal', visionReview },
        publicOrigin: 'https://help.caremetric.ai', log: () => {} });
      const done = await handlers['creative.render'](h.task('creative.render'), { now });
      expect(h.store.creativeRenderRequeue).toHaveBeenCalledWith(visionReview);
      expect(done.result.requeued).toBe(3);
    }
    // A database without the operation renders as before.
    const plain = await harness().handlers['creative.render'](task('creative.render'), { now });
    expect(plain.result.requeued).toBeUndefined();
  });

  // Since December 2, 2026 (owner direction: nothing waits for the owner) a weak or unreviewed image is not used: both used to warn.
  it('has a model look at each finished image while the review is on: a visible defect, a weak score or no look at all blocks it', async () => {
    const asset = { id: assetId, product: 'caremetric-intel', platform: 'meta', placement: 'meta.feed_square', kind: 'static', layout: 'checklist', width: 1080, height: 1080,
      variantLabel: 'A', hookType: 'proof', ...copyOf('proof'), overlay: copyOf('proof').overlay, offerCode: null, brandKit: fullKit, landingUrl: 'https://www.caremetricintel.com/?utm_content=x' };
    const review = output => ({ configured: true, run: vi.fn(async () => (output instanceof Error ? Promise.reject(output) : { outcome: 'completed', output })) });
    const go = async (model, visionReview = true) => {
      const h = harness({ claimed: [asset] });
      const handlers = creativeHandlers({ store: h.store, notifier: h.notifier, model, settings: { dailyRenderCap: 40, videoProvider: 'internal', visionReview, visionMinScore: 3 },
        publicOrigin: 'https://help.caremetric.ai', log: () => {} });
      const done = await handlers['creative.render'](h.task('creative.render'), { now });
      return { ...h, done, finish: h.store.creativeRenderFinish.mock.calls.find(([id]) => id === assetId) };
    };
    const ok = { textSeen: 'x', defects: [], score: 4, reader: 'Clear.', fix: 'None.' };

    const cut = await go(review({ ...ok, defects: [{ kind: 'text_cut_off', where: 'the checklist' }] }));
    expect(cut.done.result).toMatchObject({ blocked: 1, proposed: 0 });
    expect(cut.finish[1]).toBe('blocked');
    expect(cut.finish[4]).toMatchObject({ verdict: 'block', review: { score: 4, defects: [{ kind: 'text_cut_off', where: 'the checklist' }] } });
    expect(cut.store.proposeAction).not.toHaveBeenCalled();

    const weak = await go(review({ ...ok, score: 2 }));
    expect(weak.finish[1]).toBe('blocked');
    expect(weak.finish[4]).toMatchObject({ verdict: 'block', review: { score: 2 } });
    expect(weak.store.proposeAction).not.toHaveBeenCalled();

    const failed = await go(review(Object.assign(new Error('x'), { code: 'ai_unavailable', transient: true })));
    expect(failed.finish[1]).toBe('blocked');
    expect(failed.finish[4].reasons.map(item => item.rule)).toContain('vision_unreviewed');
    expect(failed.store.proposeAction).not.toHaveBeenCalled();

    // On with no model to look: never passed unseen (a pass is approved on its own), and nobody else looks, so it is not used.
    const unconfigured = await go({ configured: false, run: vi.fn() });
    expect(unconfigured.finish[4]).toMatchObject({ verdict: 'block', review: { skipped: 'model_not_configured' } });
    expect(unconfigured.store.proposeAction).not.toHaveBeenCalled();

    // A soft defect on small print is a note: the image passes and goes as approved creative.
    const noted = await go(review({ ...ok, defects: [{ kind: 'text_unreadable', element: 'source', where: 'the footnote' }] }));
    expect(noted.finish[1]).toBe('ready');
    expect(noted.finish[4]).toMatchObject({ verdict: 'pass' });
    expect(noted.finish[4].reasons.map(item => `${item.level}:${item.rule}`)).toEqual(['note:vision_note']);
    expect(noted.store.proposeAction.mock.calls[0][0].kind).toBe('creative.asset');

    const model = review(ok);
    const off = await go(model, false);
    expect(model.run).not.toHaveBeenCalled();
    expect(off.finish[4].review).toBeUndefined();
    // The rendered PNG itself is what the model was shown.
    const seen = review(ok);
    const shown = await go(seen);
    expect(seen.run.mock.calls[0][1].images[0].data).toBe(Buffer.from(shown.finish[2]).toString('base64'));
  }, 60_000);

  // AI workforce review, 2026-12-09: four images were rendered and blocked on December 5 only because the review had no budget left.
  it('puts an image the review had no budget for back in the queue, and starts no render until the next budget day', async () => {
    const asset = { id: assetId, product: 'caremetric-intel', platform: 'meta', placement: 'meta.feed_square', kind: 'static', layout: 'checklist', width: 1080, height: 1080,
      variantLabel: 'A', hookType: 'proof', ...copyOf('proof'), overlay: copyOf('proof').overlay, offerCode: null, brandKit: fullKit, landingUrl: 'https://www.caremetricintel.com/?utm_content=x' };
    const h = harness({ claimed: [asset, { ...asset, id: '00000000-0000-4000-8000-0000000000b2' }] });
    const model = { configured: true, run: vi.fn(async () => ({ outcome: 'budget_exhausted', neededCents: 12, remainingCents: 3 })) };
    const handlers = creativeHandlers({ store: h.store, notifier: h.notifier, model, settings: { dailyRenderCap: 40, videoProvider: 'internal', visionReview: true },
      publicOrigin: 'https://help.caremetric.ai', log: () => {} });
    const dayStart = '2026-11-09T05:00:00.000Z';
    const first = await handlers['creative.render'](h.task('creative.render', { budget: { dayStart } }), { now });
    expect(h.store.creativeRenderFinish).toHaveBeenCalledWith(assetId, 'retry', null, null, null, { error: 'review_budget' });
    expect(h.store.creativeRenderFinish.mock.calls.some(([, outcome]) => outcome === 'blocked')).toBe(false);
    expect(first.result).toMatchObject({ reviewDeferred: 1, reviewWaits: true, blocked: 0 });
    // The second image is not claimed: the review could not look at it either.
    expect(h.store.creativeRenderClaim).toHaveBeenCalledTimes(1);
    expect(model.run).toHaveBeenCalledTimes(1);
    expect(h.store.finishRun.mock.calls.at(-1)[3]).toContain('1 image back in the queue until the budget allows its review');

    // Later the same budget day: nothing is claimed, and nothing is recorded.
    const runs = h.store.finishRun.mock.calls.length;
    const later = await handlers['creative.render'](h.task('creative.render', { budget: { dayStart } }), { now: () => new Date('2026-11-10T04:00:00Z') });
    expect(later.result).toMatchObject({ reviewWaits: true });
    expect(h.store.creativeRenderClaim).toHaveBeenCalledTimes(1);
    expect(h.store.finishRun.mock.calls.length).toBe(runs);
    // With the review off, the wait does not apply: nothing needs the review's budget.
    const plain = creativeHandlers({ store: h.store, notifier: h.notifier, model, settings: { dailyRenderCap: 40, videoProvider: 'internal', visionReview: false },
      publicOrigin: 'https://help.caremetric.ai', log: () => {} });
    await plain['creative.render'](h.task('creative.render', { budget: { dayStart } }), { now: () => new Date('2026-11-10T04:00:00Z') });
    expect(h.store.creativeRenderClaim.mock.calls.length).toBeGreaterThan(1);

    // The next budget day (five minutes after it starts), the review is tried again.
    const next = harness({ claimed: [asset] });
    const again = creativeHandlers({ store: next.store, notifier: next.notifier, model, settings: { dailyRenderCap: 40, videoProvider: 'internal', visionReview: true },
      publicOrigin: 'https://help.caremetric.ai', log: () => {} });
    await again['creative.render'](next.task('creative.render', { budget: { dayStart } }), { now });
    await again['creative.render'](next.task('creative.render', { budget: { dayStart: '2026-11-10T05:00:00.000Z' } }), { now: () => new Date('2026-11-10T05:06:00Z') });
    expect(next.store.creativeRenderClaim).toHaveBeenCalledTimes(2);
  }, 60_000);

  it('renders a product whose brand kit is blank in its own brand theme', async () => {
    const blank = { product: 'carebase', logoFileId: null, screenshots: [], requiredDisclaimers: [], bannedPhrases: [], captionsDefault: true };
    const asset = { id: assetId, product: 'carebase', platform: 'meta', placement: 'meta.feed_square', kind: 'static', layout: 'headline', width: 1080, height: 1080,
      variantLabel: 'A', hookType: 'proof', ...copyOf('proof', 'headline'), headline: 'Training records in one place',
      primaryText: 'CareMetric CareBase keeps staff training, resident records and survey documentation in one place.', offerCode: null, brandKit: blank, landingUrl: 'https://cmcarebase.com/?utm_content=x' };
    const { store, handlers, task: make } = harness({ claimed: [asset] });
    expect((await handlers['creative.render'](make('creative.render'), { now })).result).toMatchObject({ rendered: 1, blocked: 0 });
    const ready = store.creativeRenderFinish.mock.calls.find(([id, outcome]) => id === assetId && outcome === 'ready');
    expect(ready[4].reasons.filter(item => item.level === 'block')).toEqual([]);
  }, 60_000);

  it('proposes retiring tired creative (never retires it) and briefs new variants of winners', async () => {
    const tired = '44444444-4444-4444-8444-444444444444';
    const link = id => `https://www.caremetricintel.com/?utm_source=meta&utm_medium=paid&utm_campaign=creative-1&utm_content=${id}`;
    const meta = { configured: { ads: true }, adsOverview: vi.fn(async () => ({
      ads: [{ id: 'ad1', copy: { link: link(assetId) } }, { id: 'ad2', copy: { link: link(tired) } }],
      current: [{ adId: 'ad1', impressions: 4000, clicks: 120, spendCents: 4000, frequency: 2 }, { adId: 'ad2', impressions: 4000, clicks: 40, spendCents: 6000, frequency: 3.6 }],
      previous: [{ adId: 'ad1', impressions: 4000, clicks: 110, spendCents: 4000, frequency: 1.5 }, { adId: 'ad2', impressions: 4000, clicks: 80, spendCents: 4000, frequency: 2 }],
    })) };
    const live = [assetId, tired].map(id => ({ id, product: 'caremetric-intel', platform: 'meta', placement: 'meta.feed_square', kind: 'static', layout: 'headline', hookType: 'proof', headline: 'H', variantLabel: 'A', status: 'live', overlay: {} }));
    const store = harness().store;
    store.creativeLiveAssets.mockResolvedValue(live);
    const handlers = creativeHandlers({ store, notifier: { send: vi.fn(async () => [{ delivery: 'sent' }]) }, meta, settings: {}, log: () => {} });
    const done = await handlers['creative.refresh'](task('creative.refresh'), { now });
    expect(done.result).toMatchObject({ assets: 2, retired: 1, refreshed: 1 });
    expect(store.proposeAction).toHaveBeenCalledWith(expect.objectContaining({ kind: 'creative.retire', targetId: tired }));
    expect(store.creativeBriefCreate).toHaveBeenCalledWith(expect.objectContaining({ source: 'refresh', parentAssetId: assetId }));
    expect(store.creativeRetire).not.toHaveBeenCalled();
  });

  it('proposes retiring creative whose price, offer or trial wording is no longer true, even when the ads cannot be read', async () => {
    const { store, handlers, task: make } = harness();
    const row = (id, status, overlay) => ({ id, product: 'caremetric-intel', platform: 'meta', placement: 'meta.feed_square', kind: 'static', layout: 'headline',
      headline: 'Try Intel free', primaryText: 'CareMetric Intel brings targeted marketing and territory analysis into one place for your team.', status, overlay });
    const current = row('11111111-1111-4111-8111-111111111111', 'approved', { beats: ['Start your 30-day free trial.'] });
    const posted = row('22222222-2222-4222-8222-222222222222', 'live', { beats: ['Try Intel free for 14 days'] });
    const waiting = row('33333333-3333-4333-8333-333333333333', 'approved', { offerLine: 'Founders Sale: 50% off the first 12 months of paid service.' });
    const proposedAlready = row('55555555-5555-4555-8555-555555555555', 'approved', { beats: ['Try Intel free for 14 days'] });
    store.creativeLiveAssets.mockResolvedValue([current, posted, waiting, proposedAlready]);
    store.creativeOpenTargets.mockResolvedValue([`creative.retire:${proposedAlready.id}`]);
    const done = await handlers['creative.refresh'](make('creative.refresh'), { now });
    expect(done.result).toMatchObject({ skipped: 'ads_not_configured', outdated: 2 });
    const retirements = store.proposeAction.mock.calls.map(([item]) => item).filter(item => item.kind === 'creative.retire');
    expect(retirements.map(item => item.targetId)).toEqual([posted.id, waiting.id]);
    expect(retirements[0]).toMatchObject({ targetKind: 'creative_asset', input: { assetId: posted.id } });
    expect(retirements[0].preview).toMatch(/no longer true/);
    expect(retirements[0].preview).toMatch(/already posted/);
    expect(retirements[1].preview).toContain('Intel introductory terms must match the verified fixed-rate catalog.');
    expect(retirements[1].preview).not.toMatch(/already posted/);
    expect(store.creativeRetire).not.toHaveBeenCalled();
  });

  it('sends no weekly report or refresh email when there is nothing in it, unless the owner asks (email review 2026-11-17)', async () => {
    const { notifier, handlers, task: make } = harness();
    expect((await handlers['creative.report'](make('creative.report'), { now })).result).toMatchObject({ skipped: 'nothing_to_report' });
    expect(notifier.send).not.toHaveBeenCalled();
    await handlers['creative.report']({ ...make('creative.report'), sourceKind: 'owner' }, { now });
    expect(notifier.send).toHaveBeenCalledTimes(1);
  });

  it('reports weekly with learnings, once per week unless the owner asks', async () => {
    const { store, notifier, handlers, task: make } = harness();
    store.creativeBriefFacts.mockResolvedValue({ waiting: 2, learnings: [] });
    await handlers['creative.report'](make('creative.report'), { now });
    expect(notifier.send).toHaveBeenCalledWith(expect.objectContaining({ dedupeKey: 'creative:report:2026-11-09' }));
    store.notificationCount.mockResolvedValue(1);
    expect((await handlers['creative.report'](make('creative.report'), { now })).result.skipped).toBe('already_sent');
  });
});

describe('Intel results by intended market and campaign (#368)', () => {
  const homeHealth = '66666666-6666-4666-8666-666666666666';
  const hospice = '77777777-7777-4777-8777-777777777777';
  const carebase = '88888888-8888-4888-8888-888888888888';
  const landing = (id, campaign = 'intel-video') => `https://caremetricintel.com/?utm_source=linkedin&utm_medium=paid_social&utm_campaign=${campaign}${id ? `&utm_content=${id}` : ''}`;
  const video = (id, videoScope) => ({ id, product: 'caremetric-intel', platform: 'linkedin', placement: 'linkedin.video_vertical', kind: 'video', layout: 'headline', hookType: 'proof',
    headline: 'See your market', variantLabel: 'A', status: 'live', overlay: {}, videoScope });
  // Video ads keep no copy link (the daily ad review leaves them alone); the clients read their landing pages apart.
  const ad = (id, adsetId, landingPage) => ({ id, adsetId, active: true, copy: { message: '', headline: '', description: '', link: null }, landingPage });
  const shown = (adId, impressions, spendCents, clicks, results = 0) => ({ adId, impressions, clicks, spendCents, results, frequency: 2 });
  const linkedin = () => ({ configured: { ads: true }, adsOverview: vi.fn(async () => ({
    adsets: [{ id: '700', name: 'Home health agencies' }, { id: '701', name: 'Agencies, mixed' }, { id: '702', name: 'Intel video release' }],
    ads: [ad('1', '700', landing(homeHealth)), ad('2', '701', landing(homeHealth)), ad('3', '701', landing(hospice)), ad('4', '702', landing(null))],
    current: [shown('1', 5000, 12000, 60, 3), shown('2', 1000, 2000, 10), shown('3', 1500, 3000, 20, 1), shown('4', 8000, 15000, 90, 4)],
    previous: [shown('1', 5000, 9000, 120), shown('2', 1000, 2000, 10), shown('3', 1500, 3000, 20), shown('4', 8000, 15000, 90)],
  })) });
  const setup = ({ marketed = null } = {}) => {
    const store = harness().store;
    store.creativeLiveAssets.mockResolvedValue([video(homeHealth, 'home_health'), video(hospice, 'hospice'),
      { ...video(carebase, undefined), product: 'carebase', placement: 'linkedin.feed_square', kind: 'static' }]);
    store.creativeLeads.mockResolvedValue([{ assetId: homeHealth, leads: 3, trials: 2 }]);
    store.creativeIntelCampaignLeads.mockResolvedValue({ leads: 4, trials: 3, groups: [{ source: 'linkedin', medium: 'paid_social', campaign: 'intel-video', content: null, leads: 4, trials: 3 }] });
    const notifier = { send: vi.fn(async () => [{ channel: 'email', delivery: 'sent' }]) };
    const li = linkedin();
    const handlers = creativeHandlers({ store, notifier, linkedin: li, marketed, settings: {}, publicOrigin: 'https://help.caremetric.ai', log: () => {} });
    return { store, notifier, handlers, li };
  };

  it('reports Intel by recorded market and by campaign, with overlap and unknown said as such and the released video not tied to an asset', async () => {
    const { store, notifier, handlers } = setup();
    const done = await handlers['creative.report'](task('creative.report'), { now });
    expect(done.result).toMatchObject({ assets: 3, leads: 3, intelCampaigns: 3, overlapCampaigns: 1, unattributedAds: 1, unnamedLeads: 4 });
    const since = store.creativeLeads.mock.calls[0][0];
    expect(store.creativeIntelCampaignLeads).toHaveBeenCalledWith(since, store.creativeLeads.mock.calls[0][1]);
    const sent = notifier.send.mock.calls[0][0];
    expect(sent.body).toContain('Intel: 3 ad campaigns this week, 1 with more than one market, 1 whose market is not recorded (1 ad not tied to an asset).');
    const text = JSON.stringify(sent.blocks);
    const details = title => sent.blocks[sent.blocks.findIndex(block => block.type === 'paragraph' && block.text.startsWith(title)) + 1].rows;
    expect(details('CareMetric Intel by intended market')).toEqual([
      ['Home health', '1 asset: 6000 impressions, 70 clicks, $140.00 spent, 3 platform conversions, 3 website leads (2 trials)'],
      ['Hospice', '1 asset: 1500 impressions, 20 clicks, $30.00 spent, 1 platform conversion, 0 website leads (0 trials)'],
      ['Market not recorded', '1 ad not tied to an asset: 8000 impressions, 90 clicks, $150.00 spent, 4 platform conversions, 0 website leads (0 trials)'],
    ]);
    expect(details('Intel ad campaigns this week')).toEqual([
      ['LinkedIn: Intel video release', 'Market not recorded. 8000 impressions, 90 clicks, $150.00 spent, 4 platform conversions. Not tied to an asset: 1 ad with no asset id in its link ($150.00 of the spend)'],
      ['LinkedIn: Home health agencies', 'Home health. 5000 impressions, 60 clicks, $120.00 spent, 3 platform conversions'],
      ['LinkedIn: Agencies, mixed', 'More than one market (Home health, Hospice). 2500 impressions, 30 clicks, $50.00 spent, 1 platform conversion'],
    ]);
    expect(text).toContain('Intel website leads from ad and social links that name no asset: 4 leads (3 trials). Their market is not known');
    expect(details('Intel website leads from ad and social links')).toEqual([['linkedin / paid_social: intel-video', '4 leads, 3 trials']]);
    expect(text).toContain('never read from an ad\'s name, words or address');
    // Each Intel asset's week is kept with its market and campaigns; another product's carries neither.
    const saved = store.creativePerformanceSave.mock.calls[0][0];
    expect(saved.find(row => row.id === homeHealth).performance).toMatchObject({ market: 'home_health', campaigns: ['linkedin:700', 'linkedin:701'], leads: 3, trials: 2 });
    expect(saved.find(row => row.id === carebase).performance).not.toHaveProperty('market');
  });

  it('reports a week in which only an Intel ad that names no asset ran, and says so when the database cannot count its leads yet', async () => {
    const { store, notifier, handlers } = setup();
    store.creativeLiveAssets.mockResolvedValue([]);
    store.creativeLeads.mockResolvedValue([]);
    store.creativeIntelCampaignLeads.mockRejectedValue(Object.assign(new Error('function does not exist'), { code: '42883' }));
    const done = await handlers['creative.report'](task('creative.report'), { now });
    expect(done.result).toMatchObject({ assets: 0, intelCampaigns: 3, unattributedAds: 4, unnamedLeads: 0 });
    const text = JSON.stringify(notifier.send.mock.calls[0][0].blocks);
    expect(text).toContain('could not be counted yet');
    expect(text).toContain('Not tied to an asset: 2 ads with an asset no longer approved in its link ($50.00 of the spend)');
    // Any other failure is not hidden.
    store.creativeIntelCampaignLeads.mockRejectedValue(Object.assign(new Error('permission denied'), { code: '42501' }));
    await expect(handlers['creative.report']({ ...task('creative.report'), sourceKind: 'owner' }, { now })).rejects.toMatchObject({ code: '42501' });
  });

  it('leaves the Intel sections out while the team does not market Intel', async () => {
    const { store, notifier, handlers } = setup({ marketed: ['carebase'] });
    const done = await handlers['creative.report']({ ...task('creative.report'), sourceKind: 'owner' }, { now });
    expect(done.result).not.toHaveProperty('intelCampaigns');
    expect(store.creativeIntelCampaignLeads).not.toHaveBeenCalled();
    expect(JSON.stringify(notifier.send.mock.calls[0][0].blocks)).not.toContain('Intel ad campaigns');
  });

  it('never proposes retiring or briefing a video asset from a video ad\'s landing page in the weekly refresh', async () => {
    const { store, handlers, li } = setup();
    const done = await handlers['creative.refresh'](task('creative.refresh'), { now });
    expect(li.adsOverview).toHaveBeenCalled();
    expect(done.result).toMatchObject({ assets: 3, retired: 0, refreshed: 0 });
    expect(store.proposeAction).not.toHaveBeenCalled();
    expect(store.creativeBriefCreate).not.toHaveBeenCalled();
  });
});

describe('no side effect without an approved action', () => {
  const execution = (over = {}) => ({ id: 'act1', kind: 'creative.asset', targetKind: 'creative_asset', targetId: assetId, input: { assetId }, autoApproved: false, execution: 1, ...over });

  it('hands over only what the database confirms for the execution it started', async () => {
    const store = { creativeHandoff: vi.fn(async () => ({ handedOver: true, assetId })), creativeRetire: vi.fn(async () => ({ retired: true, assetId })) };
    const run = creativeExecutors({ store });
    expect(await run['creative.asset'](execution())).toEqual({ handedOver: true, assetId, already: false });
    expect(store.creativeHandoff).toHaveBeenCalledWith('act1', 1);
    store.creativeHandoff.mockResolvedValueOnce({ handedOver: false, reason: 'approval_required' });
    await expect(run['creative.asset'](execution({ autoApproved: true }))).rejects.toMatchObject({ code: 'approval_required' });
    await expect(run['creative.asset_review'](execution({ kind: 'creative.asset_review', autoApproved: true }))).rejects.toMatchObject({ code: 'auto_approved_refused' });
    await expect(run['creative.asset'](execution({ input: { assetId: 'other' } }))).rejects.toMatchObject({ code: 'invalid_creative_action' });
    expect(await run['creative.retire'](execution({ kind: 'creative.retire' }))).toEqual({ retired: true, assetId, already: false });
  });

  it('never runs an executor for an action the database did not start (nobody approved it)', async () => {
    const executor = vi.fn(async () => ({}));
    const store = { beginExecution: vi.fn(async () => null), completeExecution: vi.fn(), readyActions: vi.fn(async () => [{ id: 'act1', kind: 'creative.asset' }]) };
    const actions = actionExecutor({ store, executors: { 'creative.asset': executor }, log: () => {} });
    expect(await actions.executeOne('act1', { kind: 'creative.asset' })).toEqual({ executed: false, failed: false, skipped: true });
    await actions.executeReady();
    expect(executor).not.toHaveBeenCalled();
    expect(store.completeExecution).not.toHaveBeenCalled();
  });
});

describe('county snapshots (retired 2026-11-20)', () => {
  const answer = { counties: [
    { county_fips: '42017', county_name: 'Bucks', state: 'PA', figures: [{ key: 'medicare_advantage_share', label: 'x', value: 0.41, unit: 'fraction', data_year: '2026', period: '2026-06',
      dataset: 'CMS Medicare Monthly Enrollment', source_line: 's', short_source: 'CMS Medicare Monthly Enrollment, 2026' }] },
  ] };
  const setup = () => {
    const h = harness({ model: modelOf() });
    h.store.creativeDataCounties = vi.fn(async () => [{ countyFips: '42017', state: 'PA', agencies: 9 }]);
    h.store.creativeDataCountiesAll = vi.fn(async () => [{ countyFips: '42017', state: 'PA', agencies: 9 }]);
    const feed = { configured: true, counties: vi.fn(async () => ({ counties: [{ county_fips: '42017', county_name: 'Bucks', state: 'PA' }] })), countyFigures: vi.fn(async () => answer) };
    // A caller that still passes the old options (an Intel feed, the roster's states, a weekly number) changes nothing.
    const handlers = creativeHandlers({ store: h.store, notifier: h.notifier, model: modelOf(), feed, states: () => ['PA'],
      settings: { dailyRenderCap: 40, videoProvider: 'internal', countySnapshotsPerWeek: 3 }, publicOrigin: 'https://help.caremetric.ai', log: () => {} });
    return { ...h, handlers, feed };
  };

  it('opens no county snapshot: every campaign, ad and post reaches the roster\'s whole states, never one county alone', async () => {
    const { handlers, store, feed, task: make } = setup();
    const done = await handlers['creative.plan'](make('creative.plan'), { now });
    expect(feed.counties).not.toHaveBeenCalled();
    expect(feed.countyFigures).not.toHaveBeenCalled();
    expect(store.creativeDataCounties).not.toHaveBeenCalled();
    expect(store.creativeDataCountiesAll).not.toHaveBeenCalled();
    expect(store.creativeBriefCreate.mock.calls.some(([item]) => item.source === 'data.county' || item.facts)).toBe(false);
    expect(done.result).not.toHaveProperty('snapshots');
    expect(done.result).not.toHaveProperty('snapshotsSkipped');
  });

  // A brief already stored with a figure is still drawn and checked exactly as before.
  it('sends a snapshot\'s drafts to the free county report, whatever page the concept chose', async () => {
    const snapshotBrief = { ...brief, source: 'data.county', facts: { stat: '9', statLabel: 'home health agencies billed Medicare for Forest County, PA residents', statSource: 'CMS, 2024',
      dataYear: '2024', place: 'Forest County, PA', setting: 'home_health', landing: 'intel-county-report' } };
    const { store, task: make } = setup();
    store.creativeBriefContext.mockResolvedValue({ brief: snapshotBrief, brandKit: fullKit, parent: null, learnings: [], recentHeadlines: [] });
    const withModel = creativeHandlers({ store, notifier: { send: vi.fn() }, model: modelOf(), settings: { dailyRenderCap: 40, videoProvider: 'internal' }, publicOrigin: 'https://help.caremetric.ai', log: () => {} });
    await withModel['creative.request'](make('creative.request', { payload: { briefId } }), { now });
    expect(store.creativeDraftsSave.mock.calls[0][2].every(row => row.landingBase === 'https://www.caremetricintel.com/county-report')).toBe(true);
  });

  it('draws every draft of a snapshot brief as the data\'s figure, and the model\'s own numbers block it', async () => {
    const snapshotBrief = { ...brief, source: 'data.county', facts: { stat: '250,000', statLabel: 'people on Medicare in Allegheny County, PA', statSource: 'CMS Medicare Monthly Enrollment, 2026',
      dataYear: '2026', place: 'Allegheny County, PA' } };
    const { handlers, store, task: make } = setup();
    store.creativeBriefContext.mockResolvedValue({ brief: snapshotBrief, brandKit: fullKit, parent: null, learnings: [], recentHeadlines: [] });
    const model = modelOf();
    const withModel = creativeHandlers({ store, notifier: { send: vi.fn() }, model, settings: { dailyRenderCap: 40, videoProvider: 'internal' }, publicOrigin: 'https://help.caremetric.ai', log: () => {} });
    await withModel['creative.request'](make('creative.request', { payload: { briefId } }), { now });
    expect(JSON.parse(model.run.mock.calls[0][1].user).data).toEqual({ place: 'Allegheny County, PA', figure: '250,000 people on Medicare in Allegheny County, PA', source: 'CMS Medicare Monthly Enrollment, 2026' });
    const rows = store.creativeDraftsSave.mock.calls[0][2];
    expect(rows.every(row => row.layout === 'stat' && row.overlay.stat === '250,000' && row.overlay.statSource === 'CMS Medicare Monthly Enrollment, 2026')).toBe(true);
    // The plain hero passes; the variant promising referrals is blocked as before.
    expect(rows.some(row => row.compliance.verdict !== 'block')).toBe(true);
    void handlers;
  });

  // Review 2026-11-17: every county snapshot was blocked at render, because the render read the code-printed figure as a number the fact
  // sheet does not state. It now checks a snapshot as the draft was checked, against its brief's data.
  it('renders a snapshot\'s stat image against its brief\'s data, and still blocks a figure that differs from it', async () => {
    const facts = { stat: '72%', statLabel: 'of the Medicare patients of Erie County, PA hospices went to the 3 largest', statSource: 'CMS post-acute utilization, 2024',
      dataYear: '2024', place: 'Erie County, PA', setting: 'hospice', landing: 'intel-county-report' };
    const asset = { id: assetId, briefId, product: 'caremetric-intel', platform: 'meta', placement: 'meta.feed_square', kind: 'static', layout: 'stat', width: 1080, height: 1080,
      variantLabel: 'A', hookType: 'curiosity', headline: 'How crowded is your county?', primaryText: 'See where your hospice stands in its county, from Medicare data.',
      description: 'Free county report', cta: 'Get the report', altText: `County snapshot: ${facts.stat} ${facts.statLabel}. Source: ${facts.statSource}.`,
      overlay: { kicker: '', stat: facts.stat, statLabel: facts.statLabel, statSource: facts.statSource, quote: '', quoteSource: '', offerLine: '', checklist: [], screenshotId: '', beats: [] },
      offerCode: null, brandKit: fullKit, landingUrl: 'https://www.caremetricintel.com/county-report?utm_content=x' };
    const changed = { ...asset, id: '33333333-3333-4333-8333-333333333333', overlay: { ...asset.overlay, stat: '73%' } };
    const { store, handlers, task: make } = harness({ claimed: [asset, changed] });
    store.creativeBriefContext.mockResolvedValue({ brief: { ...brief, source: 'data.county', facts }, brandKit: fullKit, parent: null, learnings: [], recentHeadlines: [] });
    const done = await handlers['creative.render'](make('creative.render'), { now });
    expect(store.creativeBriefContext).toHaveBeenCalledWith(briefId);
    expect(done.result).toMatchObject({ rendered: 1, proposed: 1, blocked: 1 });
    expect(store.creativeRenderFinish).toHaveBeenCalledWith(asset.id, 'ready', expect.any(Buffer), 'image/png', expect.anything(), expect.anything());
    const blocked = store.creativeRenderFinish.mock.calls.find(([id]) => id === changed.id);
    expect(blocked[1]).toBe('blocked');
    expect(blocked[4].reasons.map(item => item.rule)).toContain('data_figure');
  }, 60_000);
});

describe('reach outside cold email (team review 2026-11-17, stage 6)', () => {
  it('lists images with a warning that expire within two days for the owner, once a day, before planning', async () => {
    const h = harness({ model: modelOf() });
    h.store.creativeExpiringWarnings = vi.fn(async () => [{ assetId, product: 'caremetric-intel', placement: 'meta.feed_square', headline: 'Where does your agency rank?', expiresAt: '2026-11-10T20:00:00Z' }]);
    await h.handlers['creative.plan'](h.task('creative.plan'), { now });
    expect(h.store.creativeExpiringWarnings).toHaveBeenCalledWith(48);
    const sent = h.notifier.send.mock.calls.find(([item]) => item.dedupeKey === 'creative:expiring:2026-11-09')[0];
    expect(sent).toMatchObject({ severity: 'warning', subject: '1 image with a warning expires soon' });
    expect(sent.blocks[0].rows[0]).toEqual(['CareMetric Intel, meta feed square: Where does your agency rank?', 'expires Tue, Nov 10, 3:00 PM']);
    expect(sent.blocks[1]).toEqual({ type: 'button', label: 'Open the Creative screen', url: 'https://help.caremetric.ai/admin/creative' });
    // Nothing expiring, or the database without the feature: no email.
    const quiet = harness({ model: modelOf() });
    quiet.store.creativeExpiringWarnings = vi.fn(async () => []);
    await quiet.handlers['creative.plan'](quiet.task('creative.plan'), { now });
    expect(quiet.notifier.send.mock.calls.some(([item]) => String(item.dedupeKey).startsWith('creative:expiring:'))).toBe(false);
    const before = harness({ model: modelOf() });
    await before.handlers['creative.plan'](before.task('creative.plan'), { now });
    expect(before.notifier.send.mock.calls.some(([item]) => String(item.dedupeKey).startsWith('creative:expiring:'))).toBe(false);
  });

  it('tells the owner even when the model is not set up', async () => {
    const h = harness();
    h.store.creativeExpiringWarnings = vi.fn(async () => [{ assetId, product: 'carebase', placement: 'linkedin.single_image', headline: '', expiresAt: '2026-11-10T20:00:00Z' },
      { assetId: briefId, product: 'carebase', placement: 'meta.story', headline: 'x', expiresAt: '2026-11-11T02:00:00Z' }]);
    expect((await h.handlers['creative.plan'](h.task('creative.plan'), { now })).result).toEqual({ skipped: 'model_not_configured', expiring: 2 });
    expect(h.notifier.send.mock.calls[0][0].subject).toBe('2 images with a warning expire soon');
  });
});

// Owner direction, December 2, 2026: "I don't want to approve anything."
describe('creative that never waits for the owner', () => {
  const stored = (id, compliance) => ({ id, product: 'caremetric-intel', platform: 'meta', placement: 'meta.feed_square', kind: 'static', layout: 'headline', width: 1080, height: 1080,
    variantLabel: 'A', hookType: 'proof', ...copyOf('proof'), landingUrl: 'https://www.caremetricintel.com/', compliance });

  it('proposes a stored asset with the verdict the database will check, and tells the owner only of work that waits', async () => {
    const h = harness({ autonomy: 'act' });
    h.store.creativeReady.mockResolvedValueOnce([stored('11111111-1111-4111-8111-111111111111', { verdict: 'pass', reasons: [{ rule: 'text_heavy', level: 'note', message: 'n' }] })]);
    h.store.proposeAction.mockResolvedValue({ id: 'auto', status: 'auto_approved', created: true });
    const done = await h.handlers['creative.render'](h.task('creative.render'), { now });
    expect(done.result).toMatchObject({ proposed: 1 });
    // private.creative_handoff hands over a creative.asset only when the stored verdict passed, so the proposal follows the stored verdict.
    expect(h.store.proposeAction.mock.calls[0][0]).toMatchObject({ kind: 'creative.asset', targetId: '11111111-1111-4111-8111-111111111111' });
    // Approved on its own: nothing for the owner to decide, so no "waiting for your approval" email.
    expect(h.notifier.send).not.toHaveBeenCalled();

    const waiting = harness({ autonomy: 'act' });
    waiting.store.creativeReady.mockResolvedValueOnce([stored('33333333-3333-4333-8333-333333333333', { verdict: 'pass', reasons: [] })]);
    await waiting.handlers['creative.render'](waiting.task('creative.render'), { now });
    expect(waiting.notifier.send).toHaveBeenCalledWith(expect.objectContaining({ subject: 'New creative is waiting for your approval' }));
  });
});
