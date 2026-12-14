import { describe, expect, it, vi } from 'vitest';
import { brandImagesFor, linkedinDue, releaseSlots, slotFor, socialHandlers } from './tasks.mjs';
import { socialConfig, socialTeam } from './index.mjs';
import { catalogBlocks } from '../content/features.mjs';

const canary = 'CANARY-9d41e7';
const now = () => new Date('2026-11-09T13:15:00Z'); // Monday 08:15 Eastern
const task = (kind, over = {}) => ({ id: 't1', agentKey: 'social_manager', kind, attempts: 1, sourceKind: 'schedule', requestKey: 'x', agent: { autonomy: 'propose', config: {} }, payload: {}, ...over });
const metaOf = (over = {}) => ({
  configured: { pages: true, instagram: true, ads: true },
  recentPosts: vi.fn(async () => [{ platform: 'facebook', id: 'p1', text: 'Which training is due next? Tell us below.', at: '2026-11-05T15:00:00Z', reactions: 12, comments: 5, shares: 2, url: 'https://facebook.com/p1' }]),
  recentInbox: vi.fn(async () => []),
  readItem: vi.fn(async () => ({ text: `How much is CareBase? ${canary}`, fromPage: false, answered: false, history: [] })),
  adsOverview: vi.fn(async () => ({ adsets: [], ads: [], current: [], previous: [] })),
  ...over,
});
const linkedinPost = 'urn:li:share:7100000000000000001';
const linkedinComment = 'urn:li:comment:(urn:li:activity:7100000000000000009,7200000000000000002)';
const linkedinOf = (over = {}) => ({
  configured: { page: true, ads: true },
  recentPosts: vi.fn(async () => [{ platform: 'linkedin', id: linkedinPost, text: 'Referral sources you can see in one place.', at: '2026-11-04T13:45:00Z', reactions: 9, comments: 2, shares: 0, url: 'https://www.linkedin.com/feed/update/x/' }]),
  recentInbox: vi.fn(async () => []),
  readItem: vi.fn(async () => ({ text: `Does this work for hospice? ${canary}`, fromPage: false, answered: false, history: [] })),
  adsOverview: vi.fn(async () => ({ adsets: [], ads: [], current: [], previous: [] })),
  ...over,
});
const harness = ({ meta = metaOf(), linkedin = null, model = null, customerTextToAi = false, settings = {}, imageUrls = ['https://cdn.example.com/brand-1.jpg'], openTargets = [], marketed = null, creative = null, videos = false } = {}) => {
  const sent = [];
  let next = 0;
  const store = {
    ...(videos ? { socialVideoStage: vi.fn() } : {}),
    socialOpenTargets: vi.fn(async () => openTargets), socialSchedule: vi.fn(async () => true), notificationCount: vi.fn(async () => 0),
    proposeAction: vi.fn(async () => ({ id: `a${++next}`, status: 'proposed', created: true })), enqueue: vi.fn(async () => `task-${++next}`),
    startRun: vi.fn(async () => 'r'), finishRun: vi.fn(async () => undefined),
  };
  const notifier = { send: vi.fn(async input => { sent.push(input); return [{ channel: 'email', delivery: 'sent' }]; }) };
  const handlers = socialHandlers({ store, notifier, model, meta, linkedin, settings, imageUrls, customerTextToAi, publicOrigin: 'https://help.caremetric.ai', marketed, log: () => {}, creative,
    fetchImpl: async () => new Response('Not found', { status: 404 }) });
  return { store, notifier, sent, meta, linkedin, handlers };
};
const modelReturning = output => ({ configured: true, run: vi.fn(async () => ({ outcome: 'completed', output })) });

describe('the weekly social plan', () => {
  const posts = [
    { platform: 'facebook', product: 'carebase', pillar: 'tip', day: 2, text: 'Annual training hours piling up? Keep each staff member\'s training in one place.', linkId: 'carebase-training-requirements', hashtags: ['PersonalCareHome'] },
    { platform: 'instagram', product: 'caremetric-intel', pillar: 'engagement', audience: 'home health agencies', day: 3, text: 'Home health teams: which county is your team focusing on this month? Link in bio.', linkId: '', hashtags: ['HomeHealth', 'Hospice'] },
    { platform: 'facebook', product: 'carebase', pillar: 'offer', day: 4, text: 'CareBase ensures compliance in every home.', linkId: '', hashtags: [] },
    { platform: 'linkedin', product: 'caremetric-intel', pillar: 'capability', audience: 'hospice agencies', day: 2, text: 'Hospice marketing teams: CareMetric Intel keeps outreach, follow-up and recorded referrals in one place.', linkId: 'intel-home', hashtags: ['HomeHealth'] },
    { platform: 'facebook', product: 'carebase', pillar: 'tip', day: 5, text: 'See https://example.org', linkId: 'not-a-page', hashtags: [] },
  ];

  it('tags a product link the model wrote into a post\'s text, replacing any tags it wrote', async () => {
    const model = modelReturning({ posts: [{ platform: 'facebook', product: 'carebase', pillar: 'offer', day: 2, text: 'Start a 30-day free trial: https://cmcarebase.com/signup?utm_source=x&utm_medium=y&utm_campaign=z', linkId: '', hashtags: [] }] });
    const h = harness({ model });
    await h.handlers['social.plan'](task('social.plan'), { now });
    expect(h.store.proposeAction.mock.calls[0][0].input).toMatchObject({ link: null,
      message: 'Start a 30-day free trial: https://cmcarebase.com/signup?utm_source=facebook&utm_medium=social&utm_campaign=social-carebase&utm_content=post' });
  });

  it('proposes checked Facebook and Instagram posts held for their time slots, and emails LinkedIn posts to paste', async () => {
    const model = modelReturning({ posts });
    const h = harness({ model });
    const outcome = await h.handlers['social.plan'](task('social.plan'), { now });
    const request = model.run.mock.calls[0][1];
    expect(request.promptVersion).toBe('social-plan.19');
    // Each marketed product's published catalog follows the prompt (content/features.mjs).
    expect(request.system.slice(1)).toEqual(catalogBlocks(JSON.parse(request.user).products));
    expect(request.system.length).toBeGreaterThan(1);
    expect(JSON.parse(request.user)).toMatchObject({ weekStarting: '2026-11-09', postsToWrite: { facebook: 4, instagram: 3, linkedin: 4 }, bestRecent: [{ platform: 'facebook', engagement: 28 }] });
    expect(h.store.proposeAction).toHaveBeenCalledTimes(2);
    const [facebook, instagram] = h.store.proposeAction.mock.calls.map(call => call[0]);
    expect(facebook).toMatchObject({ kind: 'social.post', targetKind: 'social_post', targetId: 'facebook:2026-11-09:1',
      input: { platform: 'facebook', product: 'carebase', link: 'https://cmcarebase.com/pa-training-requirements?utm_source=facebook&utm_medium=social&utm_campaign=social-carebase&utm_content=post', scheduledFor: '2026-11-10T15:30:00.000Z', imageUrl: null } });
    expect(facebook.input.message).toMatch(/#PersonalCareHome$/);
    expect(instagram).toMatchObject({ targetId: 'instagram:2026-11-09:1', input: { platform: 'instagram', link: null, imageUrl: 'https://cdn.example.com/brand-1.jpg', scheduledFor: '2026-11-11T17:15:00.000Z' } });
    expect(h.store.socialSchedule.mock.calls).toEqual([['a1', null], ['a2', null]]);
    expect(h.sent[0]).toMatchObject({ subject: 'Social plan: 2 posts to approve', dedupeKey: 'social:plan:2026-11-09' });
    expect(JSON.stringify(h.sent[0].blocks)).toContain('Hospice marketing teams: CareMetric Intel keeps outreach, follow-up and recorded referrals in one place.\\n\\nGet your free county report.\\n\\nhttps://www.caremetricintel.com/county-report?utm_source=linkedin&utm_medium=social&utm_campaign=social-intel&utm_content=post\\n\\n#HomeHealth');
    expect(outcome).toMatchObject({ status: 'awaiting_approval', result: { proposed: 2, linkedin: 1, rejected: { compliance_assurance: 1, link: 1 } } });
  });

  it('says the posts are scheduled, and waits for nothing, when the owner has handed posting over', async () => {
    const model = modelReturning({ posts });
    const h = harness({ model });
    h.store.proposeAction.mockImplementation(async () => ({ id: `h${h.store.proposeAction.mock.calls.length}`, status: 'auto_approved', created: true }));
    const outcome = await h.handlers['social.plan'](task('social.plan'), { now });
    expect(h.sent[0]).toMatchObject({ subject: 'Social plan: 2 posts scheduled', attention: 'now' });
    expect(h.sent[0].body).toMatch(/^2 posts scheduled/);
    const words = JSON.stringify(h.sent[0].blocks);
    expect(words).toContain('Each post publishes on its own at its time slot, after its checks.');
    expect(words).not.toContain('Approve each');
    expect(outcome).toMatchObject({ status: 'done', result: { proposed: 2 } });
    expect(outcome.result.waiting).toBeUndefined();
  });

  it('plans once a week unless the owner asks, and needs a model', async () => {
    const h = harness({ model: modelReturning({ posts }) });
    h.store.notificationCount.mockResolvedValue(1);
    expect((await h.handlers['social.plan'](task('social.plan'), { now })).result).toEqual({ skipped: 'already_planned', week: '2026-11-09' });
    expect((await h.handlers['social.plan'](task('social.plan', { sourceKind: 'owner' }), { now })).result.proposed).toBe(2);
    expect((await harness().handlers['social.plan'](task('social.plan'), { now })).result).toEqual({ skipped: 'model_not_configured' });
  });

  it('skips Instagram without images, and never proposes a target that is still open', async () => {
    const h = harness({ model: modelReturning({ posts }), imageUrls: [], openTargets: ['social.post:facebook:2026-11-09:1'] });
    const outcome = await h.handlers['social.plan'](task('social.plan'), { now });
    expect(h.store.proposeAction).not.toHaveBeenCalled();
    expect(outcome.result.proposed).toBe(0);
  });

  it('with LinkedIn connected, proposes LinkedIn posts too (the link beside the text, as a card) and learns from their engagement', async () => {
    const model = modelReturning({ posts });
    const linkedin = linkedinOf();
    const h = harness({ model, linkedin });
    const outcome = await h.handlers['social.plan'](task('social.plan'), { now });
    expect(linkedin.recentPosts).toHaveBeenCalled();
    expect(JSON.parse(model.run.mock.calls[0][1].user).bestRecent.map(post => post.platform)).toEqual(['facebook', 'linkedin']);
    const proposed = h.store.proposeAction.mock.calls.map(call => call[0]);
    expect(proposed.map(call => call.targetId)).toEqual(['facebook:2026-11-09:1', 'instagram:2026-11-09:1', 'linkedin:2026-11-09:1']);
    expect(proposed[2]).toMatchObject({ kind: 'social.post', input: { platform: 'linkedin', product: 'caremetric-intel', link: 'https://www.caremetricintel.com/county-report?utm_source=linkedin&utm_medium=social&utm_campaign=social-intel&utm_content=post', linkLabel: expect.any(String),
      scheduledFor: '2026-11-10T13:45:00.000Z', imageUrl: 'https://cdn.example.com/brand-1.jpg' } });
    expect(proposed[2].preview).toContain('Image: https://cdn.example.com/brand-1.jpg');
    expect(proposed[2].input.message).not.toContain('https://');
    expect(outcome.result).toMatchObject({ proposed: 3, linkedin: 0 });
    expect(JSON.stringify(h.sent[0].blocks)).not.toContain('LinkedIn post 1');
  });

  it('uses a brand image only for its own product: never another product\'s, nor the Advisors card', async () => {
    const library = ['https://caremetricadvisors.com/assets/social-card.jpg', 'https://cmcarebase.com/social/training.jpg',
      'https://www.caremetricintel.com/marketing/social/referral-relationship.jpg', 'https://cdn.example.com/neutral.jpg'];
    expect(brandImagesFor(library, 'caremetric-intel')).toEqual(['https://www.caremetricintel.com/marketing/social/referral-relationship.jpg', 'https://cdn.example.com/neutral.jpg']);
    expect(brandImagesFor(library, 'carebase')).toEqual(['https://cmcarebase.com/social/training.jpg', 'https://cdn.example.com/neutral.jpg']);
    expect(brandImagesFor(['https://caremetricadvisors.com/assets/social-card.jpg'], 'caremetric-intel')).toEqual([]);
    expect(brandImagesFor(undefined, 'carebase')).toEqual([]);
    const h = harness({ model: modelReturning({ posts }), linkedin: linkedinOf(), imageUrls: library.slice(0, 3) });
    await h.handlers['social.plan'](task('social.plan'), { now });
    const pictured = h.store.proposeAction.mock.calls.map(call => call[0].input).filter(input => input.product === 'caremetric-intel');
    expect(pictured.map(input => input.imageUrl)).toEqual(['https://www.caremetricintel.com/marketing/social/referral-relationship.jpg', 'https://www.caremetricintel.com/marketing/social/referral-relationship.jpg']);
    // Only the Advisors card is approved: Instagram, which needs an image, is not planned at all.
    const advisorsModel = modelReturning({ posts });
    const advisorsOnly = harness({ model: advisorsModel, imageUrls: [library[0]] });
    await advisorsOnly.handlers['social.plan'](task('social.plan'), { now });
    expect(JSON.parse(advisorsModel.run.mock.calls[0][1].user).postsToWrite.instagram).toBe(0);
    expect(advisorsOnly.store.proposeAction.mock.calls.map(call => call[0].input.platform)).toEqual(['facebook']);
  });

  it('counts the week\'s Intel feature videos in the plan: fewer posts to write, on other days', async () => {
    expect(releaseSlots('2026-11-30').map(slot => `${slot.platform}:${slot.date}`)).toEqual(['linkedin:2026-12-03', 'facebook:2026-12-03', 'instagram:2026-12-03']);
    expect(releaseSlots('2026-12-14').map(slot => slot.title)).toEqual(['Give your marketing team a clear plan', 'Give your marketing team a clear plan', 'Give your marketing team a clear plan',
      'Bring context to performance reports', 'Bring context to performance reports', 'Bring context to performance reports']);
    expect(releaseSlots('2026-12-28')).toEqual([]);
    expect(releaseSlots('2026-12-07', { product: 'caremetric-intel', destinations: { facebook: '1' }, posts: [{ title: 'No file', sha256: null, scheduledFor: '2026-12-08T15:00:00Z' }] })).toEqual([]);
    const monday = () => new Date('2026-12-07T13:15:00Z'); // 08:15 Eastern, the plan's own hour
    const model = modelReturning({ posts: [
      { platform: 'facebook', product: 'caremetric-intel', pillar: 'tip', audience: 'nursing homes', day: 1, text: 'Nursing home admissions teams: which county are you focusing on this month? Tell us below.', linkId: 'intel-county-report', hashtags: [] },
      { platform: 'facebook', product: 'caremetric-intel', pillar: 'engagement', audience: 'assisted living facilities', day: 2, text: 'Assisted living marketing teams: what makes a referral partner meeting worth the drive? Tell us below.', linkId: '', hashtags: [] },
      { platform: 'instagram', product: 'caremetric-intel', pillar: 'engagement', audience: 'home health agencies', day: 4, text: 'Home health marketers: which county is your team focusing on this month? Find your free county report at caremetricintel.com.', linkId: '', hashtags: ['HomeHealth'] },
    ] });
    const h = harness({ model, marketed: ['caremetric-intel'], imageUrls: ['https://www.caremetricintel.com/marketing/social/healthcare-strategy.jpg'] });
    const outcome = await h.handlers['social.plan'](task('social.plan'), { now: monday });
    const request = JSON.parse(model.run.mock.calls[0][1].user);
    expect(request.postsToWrite).toEqual({ facebook: 1, instagram: 0, linkedin: 1 });
    expect(request.alreadyScheduled).toHaveLength(9);
    expect(request.alreadyScheduled[0]).toEqual({ platform: 'linkedin', product: 'caremetric-intel', date: '2026-12-07', topic: 'Put competitive research in context' });
    // Monday has the first video: the plan's own Facebook post moves to Tuesday, and only one is written.
    expect(h.store.proposeAction.mock.calls.map(call => [call[0].targetId, call[0].input.scheduledFor])).toEqual([['facebook:2026-12-07:1', '2026-12-08T15:30:00.000Z']]);
    expect(outcome.result).toMatchObject({ proposed: 1, release: 9 });
    expect(JSON.stringify(h.sent[0].blocks)).toContain('The CareMetric Intel feature videos are part of this week too, each on LinkedIn, Facebook and Instagram: Put competitive research in context');
    // A plan that does not market Intel leaves the release out.
    const carebase = modelReturning({ posts: [] });
    await harness({ model: carebase, marketed: ['carebase'] }).handlers['social.plan'](task('social.plan'), { now: monday });
    expect(JSON.parse(carebase.run.mock.calls[0][1].user)).not.toHaveProperty('alreadyScheduled');
  });

  it('schedules each post at least an hour ahead and within the week', () => {
    expect(slotFor({ week: '2026-12-07', day: 3, platform: 'facebook', now: new Date('2026-12-07T13:15:00Z'), taken: ['2026-12-09', '2026-12-10'] })).toBe('2026-12-11T15:30:00.000Z');
    expect(slotFor({ week: '2026-11-09', day: 1, platform: 'facebook', now: new Date('2026-11-09T15:00:00Z') })).toBe('2026-11-10T15:30:00.000Z');
    expect(slotFor({ week: '2026-11-09', day: 7, platform: 'instagram', now: now() })).toBe('2026-11-15T17:15:00.000Z');
  });
});

describe('comments and messages', () => {
  const item = { platform: 'facebook', kind: 'comment', id: '1_10', parentId: '1111_1', url: 'https://facebook.com/c/10' };

  it('gives each new comment or message its own task, by id only, and tells the owner once', async () => {
    const meta = metaOf({ recentInbox: vi.fn(async () => [item, { platform: 'messenger', kind: 'message', id: 'm_1', parentId: 't_1', url: null }]) });
    const h = harness({ meta });
    const outcome = await h.handlers['social.inbox'](task('social.inbox'), { now });
    expect(h.store.enqueue.mock.calls[0]).toEqual(['social_manager', 'social.interaction', 'social:facebook:comment:1_10',
      { payload: item, priority: 4, sourceKind: 'agent', sourceRef: 'facebook:comment' }]);
    expect(outcome.result).toEqual({ seen: 2, enqueued: 2, comments: 1, messages: 1 });
    expect(h.sent[0].subject).toBe('2 new social comments and messages');
  });

  it('reads whether Meta is connected on each run, so a Page connected in Settings is used without a restart', async () => {
    const meta = metaOf({ configured: { pages: false, instagram: false, ads: false }, recentInbox: vi.fn(async () => [item]) });
    const h = harness({ meta });
    expect((await h.handlers['social.inbox'](task('social.inbox'), { now })).result).toEqual({ skipped: 'meta_not_configured' });
    meta.configured = { pages: true, instagram: false, ads: false };
    expect((await h.handlers['social.inbox'](task('social.inbox'), { now })).result).toEqual({ seen: 1, enqueued: 1, comments: 1, messages: 0 });
  });

  it('warns the owner once a day when Meta refuses the token', async () => {
    const meta = metaOf({ recentInbox: vi.fn(async () => { throw Object.assign(new Error('x'), { code: 'meta_token_invalid' }); }) });
    const h = harness({ meta });
    expect((await h.handlers['social.inbox'](task('social.inbox'), { now })).result).toEqual({ skipped: 'meta_token_invalid' });
    expect(h.sent[0]).toMatchObject({ severity: 'warning', dedupeKey: 'social:access:meta_token_invalid:2026-11-09' });
  });

  it('reads LinkedIn comments beside Meta\'s, and one platform refusing does not stop the other', async () => {
    const onLinkedIn = { platform: 'linkedin', kind: 'comment', id: linkedinComment, parentId: linkedinPost, url: 'https://www.linkedin.com/feed/update/x/' };
    const both = harness({ meta: metaOf({ recentInbox: vi.fn(async () => [item]) }), linkedin: linkedinOf({ recentInbox: vi.fn(async () => [onLinkedIn]) }) });
    expect((await both.handlers['social.inbox'](task('social.inbox'), { now })).result).toEqual({ seen: 2, enqueued: 2, comments: 2, messages: 0 });
    expect(both.store.enqueue.mock.calls[1][2]).toBe(`social:linkedin:comment:${linkedinComment}`);
    const refused = harness({ meta: metaOf({ recentInbox: vi.fn(async () => [item]) }),
      linkedin: linkedinOf({ recentInbox: vi.fn(async () => { throw Object.assign(new Error('x'), { code: 'linkedin_token_invalid' }); }) }) });
    expect((await refused.handlers['social.inbox'](task('social.inbox'), { now })).result).toEqual({ seen: 1, enqueued: 1, comments: 1, messages: 0, refused: ['linkedin_token_invalid'] });
    expect(refused.sent[0]).toMatchObject({ severity: 'warning', subject: 'The Social Media Manager cannot reach LinkedIn', dedupeKey: 'social:access:linkedin_token_invalid:2026-11-09' });
    expect(refused.sent[0].body).toContain('Settings → Social media → LinkedIn');
  });

  it('on LinkedIn\'s Development tier, reads LinkedIn at one scheduled run every two hours and whenever the owner runs it, and Meta every run', async () => {
    const scheduled = at => task('social.inbox', { requestKey: `schedule:11111111-1111-4111-8111-111111111111:${at}` });
    // A grid of 15-minute runs with any offset: exactly one in each two hours reads LinkedIn.
    for (const offset of [0, 7, 14]) {
      const reads = Array.from({ length: 96 }, (_, i) => new Date(Date.UTC(2026, 10, 9, 0, offset + i * 15)))
        .filter(moment => linkedinDue(scheduled(moment.toISOString().replace(/[-:]|\.\d{3}/g, '')), 'development'));
      expect(reads.length, `offset ${offset}`).toBe(12);
      expect(reads.every(moment => moment.getUTCHours() % 2 === 0 && moment.getUTCMinutes() === offset)).toBe(true);
    }
    expect(linkedinDue(scheduled('20261109T131500Z'), 'standard')).toBe(true);
    expect(linkedinDue(task('social.inbox', { sourceKind: 'owner', requestKey: 'owner:run' }), 'development')).toBe(true);

    const onLinkedIn = { platform: 'linkedin', kind: 'comment', id: linkedinComment, parentId: linkedinPost, url: 'https://www.linkedin.com/feed/update/x/' };
    const linkedin = linkedinOf({ tier: 'development', recentInbox: vi.fn(async () => [onLinkedIn]) });
    const both = harness({ meta: metaOf({ recentInbox: vi.fn(async () => [item]) }), linkedin });
    expect((await both.handlers['social.inbox'](scheduled('20261109T131500Z'), { now })).result).toEqual({ seen: 1, enqueued: 1, comments: 1, messages: 0 });
    expect(linkedin.recentInbox).not.toHaveBeenCalled();
    expect((await both.handlers['social.inbox'](scheduled('20261109T140000Z'), { now })).result).toEqual({ seen: 2, enqueued: 2, comments: 2, messages: 0 });
    expect(linkedin.recentInbox).toHaveBeenCalledTimes(1);
    // With LinkedIn alone, a run between its two-hourly reads skips without a call.
    const alone = harness({ meta: metaOf({ configured: { pages: false, instagram: false, ads: false } }), linkedin });
    expect((await alone.handlers['social.inbox'](scheduled('20261109T151500Z'), { now })).result).toEqual({ skipped: 'linkedin_not_due' });
    expect(linkedin.recentInbox).toHaveBeenCalledTimes(1);
  });

  it('on LinkedIn, replies through LinkedIn and proposes deleting spam (LinkedIn has no hide), but never once deletions would be automatic', async () => {
    const onLinkedIn = { platform: 'linkedin', kind: 'comment', id: linkedinComment, parentId: linkedinPost, url: 'https://www.linkedin.com/feed/update/x/' };
    const reply = harness({ customerTextToAi: true, linkedin: linkedinOf(), model: modelReturning({ intent: 'question', possiblePhi: false, needsOwner: false, hide: false, product: 'caremetric-intel',
      reply: 'Yes, it is built for home health and hospice teams. You can start a 30-day free trial: https://www.caremetricintel.com/' }) });
    await reply.handlers['social.interaction'](task('social.interaction', { payload: onLinkedIn }), { now });
    expect(reply.linkedin.readItem).toHaveBeenCalled();
    expect(reply.meta.readItem).not.toHaveBeenCalled();
    expect(reply.store.proposeAction).toHaveBeenCalledWith(expect.objectContaining({ kind: 'social.reply', targetId: `linkedin:${linkedinComment}`,
      input: expect.objectContaining({ platform: 'linkedin', kind: 'comment', id: linkedinComment, parentId: linkedinPost }) }));
    const spamReading = { intent: 'spam', possiblePhi: false, needsOwner: false, hide: true, product: 'unknown', reply: '' };
    const spam = harness({ customerTextToAi: true, linkedin: linkedinOf(), model: modelReturning(spamReading) });
    await spam.handlers['social.interaction'](task('social.interaction', { payload: onLinkedIn }), { now });
    expect(spam.store.proposeAction.mock.calls[0][0]).toMatchObject({ kind: 'social.moderate', input: { operation: 'delete', platform: 'linkedin', id: linkedinComment, parentId: linkedinPost, reason: 'spam' } });
    expect(spam.store.proposeAction.mock.calls[0][0].preview).toMatch(/^Delete a LinkedIn comment/);
    const trusted = { autonomy: 'act', config: { auto_approve_kinds: ['social.reply', 'social.moderate'] } };
    const handedOver = harness({ customerTextToAi: true, linkedin: linkedinOf(), model: modelReturning(spamReading) });
    expect((await handedOver.handlers['social.interaction'](task('social.interaction', { payload: onLinkedIn, agent: trusted }), { now })).result).toMatchObject({ outcome: 'left_for_owner', reason: 'spam' });
    expect(handedOver.store.proposeAction).not.toHaveBeenCalled();
    const personal = harness({ customerTextToAi: true, model: modelReturning({}), linkedin: linkedinOf({ readItem: vi.fn(async () => ({ text: 'Dad\'s MRN 1234567', fromPage: false, answered: false, history: [] })) }) });
    expect((await personal.handlers['social.interaction'](task('social.interaction', { payload: onLinkedIn, agent: trusted }), { now })).result).toMatchObject({ outcome: 'left_for_owner', reason: 'personal_information' });
    expect(personal.store.proposeAction).not.toHaveBeenCalled();
    expect(personal.sent[0].body).toContain('Please delete it yourself');
    // A hidden Meta comment can be shown again, so hiding stays automatic once handed over.
    const meta = harness({ customerTextToAi: true, model: modelReturning(spamReading) });
    await meta.handlers['social.interaction'](task('social.interaction', { payload: item, agent: trusted }), { now });
    expect(meta.store.proposeAction).toHaveBeenCalledWith(expect.objectContaining({ kind: 'social.moderate', input: expect.objectContaining({ operation: 'hide' }) }));
    await expect(harness().handlers['social.interaction'](task('social.interaction', { payload: { ...onLinkedIn, kind: 'message' } }), { now })).rejects.toMatchObject({ code: 'invalid_payload' });
  });

  it('drafts a checked reply when customer text may reach the model, and keeps no word of the comment', async () => {
    const model = modelReturning({ intent: 'pricing', possiblePhi: false, needsOwner: false, hide: false, product: 'carebase',
      reply: 'Thanks for asking. CareBase Core is $199 per facility per month, and you can start a 30-day free trial: https://cmcarebase.com/signup' });
    const h = harness({ model, customerTextToAi: true });
    const outcome = await h.handlers['social.interaction'](task('social.interaction', { payload: item }), { now });
    expect(model.run.mock.calls[0][1].user).toContain(`How much is CareBase? ${canary}`);
    expect(h.store.proposeAction).toHaveBeenCalledWith(expect.objectContaining({ kind: 'social.reply', targetKind: 'social_item', targetId: 'facebook:1_10',
      input: expect.objectContaining({ platform: 'facebook', kind: 'comment', id: '1_10', intent: 'pricing', product: 'carebase' }) }));
    // The reply's product link carries the Social Media Manager's tags for the platform it answers on.
    expect(h.store.proposeAction.mock.calls[0][0].input.message).toMatch(/free trial: https:\/\/cmcarebase\.com\/signup\?utm_source=facebook&utm_medium=social&utm_campaign=social-carebase&utm_content=reply$/);
    expect(outcome).toMatchObject({ status: 'awaiting_approval', result: { reply: 'drafted', intent: 'pricing' } });
    expect(JSON.stringify([h.store.proposeAction.mock.calls, h.sent, outcome])).not.toContain(canary);
  });

  it('leaves it to the owner without the switch, when the model says so, or when the draft fails a check', async () => {
    expect((await harness().handlers['social.interaction'](task('social.interaction', { payload: item }), { now })).result).toMatchObject({ outcome: 'left_for_owner', reason: 'customer_text_to_ai_off' });
    const owner = harness({ model: modelReturning({ intent: 'complaint', possiblePhi: false, needsOwner: true, hide: false, product: 'unknown', reply: '' }), customerTextToAi: true });
    expect((await owner.handlers['social.interaction'](task('social.interaction', { payload: item }), { now })).result).toMatchObject({ reason: 'needs_owner', intent: 'complaint' });
    const bad = harness({ model: modelReturning({ intent: 'question', possiblePhi: false, needsOwner: false, hide: false, product: 'carebase', reply: 'We guarantee you will pass.' }), customerTextToAi: true });
    expect((await bad.handlers['social.interaction'](task('social.interaction', { payload: item }), { now })).result).toMatchObject({ reason: 'draft_guarantee' });
    expect(bad.store.proposeAction).not.toHaveBeenCalled();
  });

  it('proposes hiding spam, and hiding a public comment with personal information before any model sees it', async () => {
    const spam = harness({ model: modelReturning({ intent: 'spam', possiblePhi: false, needsOwner: false, hide: true, product: 'unknown', reply: '' }), customerTextToAi: true });
    await spam.handlers['social.interaction'](task('social.interaction', { payload: item }), { now });
    expect(spam.store.proposeAction).toHaveBeenCalledWith(expect.objectContaining({ kind: 'social.moderate', input: expect.objectContaining({ operation: 'hide', reason: 'spam' }) }));
    const model = modelReturning({});
    const personal = harness({ model, customerTextToAi: true, meta: metaOf({ readItem: vi.fn(async () => ({ text: 'Mom\'s DOB 01/01/1900, MRN 1234567', fromPage: false, answered: false, history: [] })) }) });
    await personal.handlers['social.interaction'](task('social.interaction', { payload: item }), { now });
    expect(model.run).not.toHaveBeenCalled();
    expect(personal.store.proposeAction).toHaveBeenCalledWith(expect.objectContaining({ kind: 'social.moderate', input: expect.objectContaining({ reason: 'personal_information' }) }));
    expect(personal.sent[0]).toMatchObject({ severity: 'warning', subject: 'A Facebook comment may contain personal information' });
    expect(JSON.stringify(personal.sent)).not.toMatch(/1900|1234567/);
  });

  it('skips what was answered, deleted, its own or past the reply window', async () => {
    for (const [read, reason] of [[{ answered: true }, 'answered'], [{ gone: true }, 'gone'], [{ fromPage: true }, 'own']]) {
      const h = harness({ meta: metaOf({ readItem: vi.fn(async () => ({ text: 'x', history: [], ...read })) }) });
      expect((await h.handlers['social.interaction'](task('social.interaction', { payload: item }), { now })).result).toMatchObject({ outcome: 'skipped', reason });
    }
    const closed = harness({ meta: metaOf({ readItem: vi.fn(async () => ({ text: 'x', history: [], open: false, answered: false })) }) });
    expect((await closed.handlers['social.interaction'](task('social.interaction', { payload: { platform: 'messenger', kind: 'message', id: 'm_1', parentId: 't_1' } }), { now })).result.reason).toBe('window_closed');
    await expect(harness().handlers['social.interaction'](task('social.interaction', { payload: { platform: 'tiktok', kind: 'comment', id: '1' } }), { now })).rejects.toMatchObject({ code: 'invalid_payload' });
  });
});

describe('the daily ad review', () => {
  const overview = {
    adsets: [{ id: '40', name: 'PA operators', active: true, dailyBudget: 2000, objective: 'OUTCOME_LEADS' }],
    ads: [
      { id: '50', name: 'Training hook', adsetId: '40', active: true, createdAt: '2026-10-01T00:00:00Z', imageHash: 'img1', copy: { message: 'Track annual training hours across your homes.', headline: 'Start free', description: '30-day trial', link: 'https://cmcarebase.com/signup' } },
      { id: '51', name: 'Generic', adsetId: '40', active: true, createdAt: '2026-10-01T00:00:00Z', imageHash: 'img2', copy: { message: 'Software for care homes.', headline: 'Learn more', description: '', link: 'https://cmcarebase.com/' } },
    ],
    current: [{ adId: '50', impressions: 6000, clicks: 120, spendCents: 4000, frequency: 1.6, results: 5 }, { adId: '51', impressions: 6000, clicks: 20, spendCents: 3500, frequency: 1.6, results: 0 }],
    previous: [],
  };

  it('proposes pausing the loser and new copy for the ad set it leaves with one ad, using the winner\'s image', async () => {
    const model = modelReturning({ variants: [
      { angle: 'survey readiness', message: 'Getting ready for your next DHS inspection? CareBase keeps staff training, resident records and survey documentation in one place.', headline: 'Try CareBase free', description: '30-day free trial', callToAction: 'SIGN_UP' },
      { angle: 'bad', message: 'Are you struggling with debt? CareBase is the answer for every home in Pennsylvania today.', headline: 'Try it', description: 'Free', callToAction: 'LEARN_MORE' },
    ] });
    const h = harness({ model, meta: metaOf({ adsOverview: vi.fn(async () => overview) }) });
    const outcome = await h.handlers['social.ads'](task('social.ads'), { now });
    const calls = h.store.proposeAction.mock.calls.map(call => call[0]);
    expect(calls[0]).toMatchObject({ kind: 'social.ad_pause', targetKind: 'social_ad', targetId: '51', input: { adId: '51', adsetId: '40' } });
    expect(calls[0].preview).toMatch(/^Pause the Meta ad "Generic" in the ad set "PA operators": it spent \$35\.00 in 7 days with no result\.$/);
    expect(calls[1]).toMatchObject({ kind: 'social.ad_create', targetKind: 'social_adset', targetId: '40:2026-11-09:1',
      input: { adsetId: '40', imageHash: 'img1', link: 'https://cmcarebase.com/signup?utm_source=facebook&utm_medium=paid_social&utm_campaign=social-carebase&utm_content=ad', callToAction: 'SIGN_UP', product: 'carebase', basedOn: '50' } });
    expect(outcome.result).toMatchObject({ pause: 1, create: 1, rejected: 1, budget: 0 });
    // Done, not waiting: an undecided proposal must never stop tomorrow's review from pausing a losing ad.
    expect(outcome.status).toBe('done');
    expect(h.sent[0]).toMatchObject({ subject: 'Ad review: 2 changes to approve', dedupeKey: 'social:ads:2026-11-09' });
  });

  it('says ad changes were made, not that they wait, when pauses and new ads are handed over', async () => {
    const model = modelReturning({ variants: [
      { angle: 'survey readiness', message: 'Getting ready for your next DHS inspection? CareBase keeps staff training, resident records and survey documentation in one place.', headline: 'Try CareBase free', description: '30-day free trial', callToAction: 'SIGN_UP' },
    ] });
    const h = harness({ model, meta: metaOf({ adsOverview: vi.fn(async () => overview) }) });
    h.store.proposeAction.mockImplementation(async () => ({ id: `h${h.store.proposeAction.mock.calls.length}`, status: 'auto_approved', created: true }));
    await h.handlers['social.ads'](task('social.ads'), { now });
    expect(h.sent[0]).toMatchObject({ subject: 'Ad review: 2 changes made', attention: 'update' });
    expect(h.sent[0].body).toMatch(/They go out on their own after their checks\.$/);
  });

  it('proposes a measured budget increase only under the owner\'s cap, and nothing twice', async () => {
    const winning = { ...overview, current: [{ ...overview.current[0] }, { adId: '51', impressions: 6000, clicks: 110, spendCents: 3000, frequency: 1.6, results: 4 }] };
    const h = harness({ settings: { targetCostCents: 2000, maxDailyBudgetCents: 3000 }, meta: metaOf({ adsOverview: vi.fn(async () => winning) }) });
    await h.handlers['social.ads'](task('social.ads'), { now });
    expect(h.store.proposeAction.mock.calls[0][0]).toMatchObject({ kind: 'social.ad_budget', targetId: '40', input: { adsetId: '40', from: 2000, to: 2400 } });
    expect(h.store.proposeAction.mock.calls[0][0].preview).toContain('Only you can approve a budget change.');
    const again = harness({ settings: { targetCostCents: 2000, maxDailyBudgetCents: 3000 }, openTargets: ['social.ad_budget:40'], meta: metaOf({ adsOverview: vi.fn(async () => winning) }) });
    expect((await again.handlers['social.ads'](task('social.ads'), { now })).result).toMatchObject({ budget: 0, skipped: 1, skips: { already_proposed: 1 } });
  });

  it('refuses a budget increase when any destination in the ad set could not be read', async () => {
    const winning = { ...overview, ads: overview.ads.map((ad, index) => index ? { ...ad, copy: { ...ad.copy, link: null } } : ad),
      current: [overview.current[0], { adId: '51', impressions: 6000, clicks: 110, spendCents: 3000, frequency: 1.6, results: 4 }] };
    const h = harness({ settings: { targetCostCents: 2000, maxDailyBudgetCents: 3000 }, meta: metaOf({ adsOverview: vi.fn(async () => winning) }) });
    expect((await h.handlers['social.ads'](task('social.ads'), { now })).result).toMatchObject({ budget: 0, skips: { no_ad_link: 1 } });
    expect(h.store.proposeAction).not.toHaveBeenCalled();
  });

  // Review 2026-11-18: LinkedIn reads the link of active creatives only, so a paused creative has none and must not block the ad set.
  it('ignores ads that cannot spend when checking destinations before a budget increase', async () => {
    const paused = { id: '52', name: 'Paused', adsetId: '40', active: false, createdAt: '2026-10-01T00:00:00Z', copy: { message: '', headline: '', description: '', link: null } };
    const current = [overview.current[0], { adId: '51', impressions: 6000, clicks: 110, spendCents: 3000, frequency: 1.6, results: 4 }];
    const settings = { targetCostCents: 2000, maxDailyBudgetCents: 3000 };
    const h = harness({ settings, meta: metaOf({ adsOverview: vi.fn(async () => ({ ...overview, ads: [...overview.ads, paused], current })) }) });
    await h.handlers['social.ads'](task('social.ads'), { now });
    expect(h.store.proposeAction.mock.calls[0][0]).toMatchObject({ kind: 'social.ad_budget', targetId: '40', input: { adsetId: '40', from: 2000, to: 2400 } });
    const idle = harness({ settings, meta: metaOf({ adsOverview: vi.fn(async () => ({ ...overview, ads: overview.ads.map(ad => ({ ...ad, active: false })), current })) }) });
    expect((await idle.handlers['social.ads'](task('social.ads'), { now })).result).toMatchObject({ budget: 0, skips: { no_active_ad: 1 } });
    expect(idle.store.proposeAction).not.toHaveBeenCalled();
  });

  // The retired market review (2026-11-19) is no page of Intel's any more: an ad still pointing to it is never refreshed.
  it.each(['https://www.caremetricintel.com/county-report?offer=county', 'https://www.caremetricintel.com/articles/report', 'https://www.caremetricintel.com/market-review'])('does not replace unsupported destination %s with a default page', async link => {
    const model = modelReturning({ variants: [] });
    const snapshot = { adsets: [{ id: '40', name: 'Report', active: true, dailyBudget: 2000 }],
      ads: [{ id: '50', adsetId: '40', active: true, copy: { link } }], current: [], previous: [] };
    const h = harness({ model, meta: metaOf({ adsOverview: vi.fn(async () => snapshot) }) });
    expect((await h.handlers['social.ads'](task('social.ads'), { now })).result).toMatchObject({ create: 0, skips: { destination_not_supported: 1 } });
    expect(h.store.proposeAction).not.toHaveBeenCalled();
    expect(model.run).not.toHaveBeenCalled();
  });

  it('keeps generated report copy on its report destination', async () => {
    const model = modelReturning({ variants: [{ angle: 'market', message: 'See referral patterns and agency market information in a report for your team.',
      headline: 'Your agency market report', description: 'Agency market information', callToAction: 'LEARN_MORE' }] });
    const snapshot = { adsets: [{ id: '40', name: 'Report', active: true, dailyBudget: 2000 }],
      ads: [{ id: '50', adsetId: '40', active: true, copy: { link: 'https://www.caremetricintel.com/county-report/?utm_source=linkedin' } }], current: [], previous: [] };
    const h = harness({ model, meta: metaOf({ adsOverview: vi.fn(async () => snapshot) }) });
    await h.handlers['social.ads'](task('social.ads'), { now });
    expect(h.store.proposeAction).toHaveBeenCalledTimes(1);
    expect(new URL(h.store.proposeAction.mock.calls[0][0].input.link).pathname).toBe('/county-report');
  });
});

describe('the daily ad review on LinkedIn', () => {
  it.each(['linkedin', 'meta'])('checks freshly written %s copy against that platform\'s lengths', async platform => {
    const overview = { adsets: [{ id: '40', name: 'Operators', active: true, dailyBudget: 2000 }],
      ads: [{ id: '50', adsetId: '40', active: true, copy: { link: 'https://cmcarebase.com/signup' } }], current: [], previous: [] };
    const model = modelReturning({ variants: [{ angle: 'training', message: 'CareBase keeps staff training, resident records and survey documentation in one place.',
      headline: 'Keep staff training and resident records together', description: 'Keep training records ready for review.', callToAction: 'SIGN_UP' }] });
    const h = harness({ model, meta: metaOf({ adsOverview: vi.fn(async () => platform === 'meta' ? overview : { adsets: [], ads: [], current: [], previous: [] }) }),
      ...(platform === 'linkedin' ? { linkedin: linkedinOf({ adsOverview: vi.fn(async () => overview) }) } : {}) });
    const result = await h.handlers['social.ads'](task('social.ads'), { now });
    expect(result.result).toMatchObject(platform === 'linkedin' ? { create: 1, rejected: 0 } : { create: 0, rejected: 1 });
    expect(model.run.mock.calls[0][1].system[0].text).toContain('For LinkedIn, headline and description each up to 70');
  });

  it('reviews LinkedIn creatives with the same rules, under targets that never collide with Meta\'s', async () => {
    const overview = {
      adsets: [{ id: '610001', name: 'PA operators', active: true, dailyBudget: 2000, currency: 'USD', objective: 'WEBSITE_VISIT' }],
      ads: [
        { id: '820001', name: 'Survey', adsetId: '610001', active: true, createdAt: '2026-10-01T00:00:00Z', imageHash: null, copy: { message: 'Track annual training hours across your homes.', headline: 'Start free', description: '30-day trial', link: 'https://cmcarebase.com/signup' } },
        { id: '820002', name: 'Generic', adsetId: '610001', active: true, createdAt: '2026-10-01T00:00:00Z', imageHash: null, copy: { message: 'Software for care homes.', headline: 'Learn more', description: '', link: 'https://cmcarebase.com/' } },
      ],
      current: [{ adId: '820001', impressions: 6000, clicks: 120, spendCents: 4000, frequency: 1.6, results: 5 }, { adId: '820002', impressions: 6000, clicks: 20, spendCents: 3500, frequency: 1.6, results: 0 }],
      previous: [],
    };
    const linkedin = linkedinOf({ adsOverview: vi.fn(async () => overview) });
    const h = harness({ linkedin, meta: metaOf({ configured: { pages: true, instagram: true, ads: false } }), model: modelReturning({ variants: [] }) });
    const outcome = await h.handlers['social.ads'](task('social.ads'), { now });
    expect(h.meta.adsOverview).not.toHaveBeenCalled();
    const [pause] = h.store.proposeAction.mock.calls.map(call => call[0]);
    expect(pause).toMatchObject({ kind: 'social.ad_pause', targetKind: 'social_ad', targetId: 'linkedin:820002', input: { adId: '820002', adsetId: '610001', platform: 'linkedin' } });
    expect(pause.preview).toMatch(/^Pause the LinkedIn ad "Generic" in the LinkedIn campaign "PA operators"/);
    expect(outcome.result).toMatchObject({ adsets: 1, pause: 1 });
    const again = harness({ linkedin, openTargets: ['social.ad_pause:linkedin:820002'], meta: metaOf({ configured: { pages: true, instagram: true, ads: false } }) });
    expect((await again.handlers['social.ads'](task('social.ads'), { now })).result).toMatchObject({ pause: 0 });
  });
});

describe('only the products the team markets', () => {
  const intelOnly = ['caremetric-intel'];
  it('plans posts for Intel only while CareBase is in its pilot, and leaves a question about CareBase to the owner', async () => {
    const model = modelReturning({ posts: [
      { platform: 'facebook', product: 'carebase', pillar: 'tip', day: 2, text: 'Annual training hours piling up? Keep each staff member\'s training in one place.', linkId: '', hashtags: [] },
      { platform: 'facebook', product: 'caremetric-intel', pillar: 'capability', audience: 'hospice agencies', day: 3, text: 'Hospice marketing teams: CareMetric Intel keeps outreach, follow-up and recorded referrals in one place.', linkId: 'intel-home', hashtags: ['HomeHealth'] },
    ] });
    const h = harness({ model, marketed: intelOnly });
    const outcome = await h.handlers['social.plan'](task('social.plan'), { now });
    const user = JSON.parse(model.run.mock.calls[0][1].user);
    expect(user.products).toEqual(['caremetric-intel']);
    expect(Object.keys(user.links)).toEqual(['caremetric-intel']);
    expect(h.store.proposeAction.mock.calls.map(call => call[0].input.product)).toEqual(['caremetric-intel']);
    expect(outcome.result.rejected).toEqual({ not_marketed: 1 });
    expect((await harness({ model, marketed: [] }).handlers['social.plan'](task('social.plan'), { now })).result).toEqual({ skipped: 'no_marketed_product' });

    const item = { platform: 'facebook', kind: 'comment', id: '1_10', parentId: '1111_1', url: 'https://facebook.com/c/10' };
    const question = harness({ customerTextToAi: true, marketed: intelOnly, model: modelReturning({ intent: 'pricing', possiblePhi: false, needsOwner: false, hide: false, product: 'carebase', reply: 'Thanks for asking. You can start a 30-day free trial: https://cmcarebase.com/signup' }) });
    expect((await question.handlers['social.interaction'](task('social.interaction', { payload: item }), { now })).result).toMatchObject({ outcome: 'left_for_owner', reason: 'product_not_marketed' });
    expect(question.store.proposeAction).not.toHaveBeenCalled();
  });

  it('writes no new CareBase ad and raises no CareBase budget, but may still pause a losing CareBase ad', async () => {
    const overview = {
      adsets: [{ id: '40', name: 'PA operators', active: true, dailyBudget: 2000, objective: 'OUTCOME_LEADS' }],
      ads: [
        { id: '50', name: 'Training hook', adsetId: '40', active: true, createdAt: '2026-10-01T00:00:00Z', imageHash: 'img1', copy: { message: 'Track annual training hours across your homes.', headline: 'Start free', description: '30-day trial', link: 'https://cmcarebase.com/signup' } },
        { id: '51', name: 'Generic', adsetId: '40', active: true, createdAt: '2026-10-01T00:00:00Z', imageHash: 'img2', copy: { message: 'Software for care homes.', headline: 'Learn more', description: '', link: 'https://cmcarebase.com/' } },
      ],
      current: [{ adId: '50', impressions: 6000, clicks: 120, spendCents: 4000, frequency: 1.6, results: 5 }, { adId: '51', impressions: 6000, clicks: 20, spendCents: 3500, frequency: 1.6, results: 0 }],
      previous: [],
    };
    const model = modelReturning({ variants: [{ angle: 'survey readiness', message: 'Getting ready for your next DHS inspection? CareBase keeps staff training, resident records and survey documentation in one place.', headline: 'Try CareBase free', description: '30-day free trial', callToAction: 'SIGN_UP' }] });
    const h = harness({ model, marketed: intelOnly, meta: metaOf({ adsOverview: vi.fn(async () => overview) }) });
    await h.handlers['social.ads'](task('social.ads'), { now });
    expect(h.store.proposeAction.mock.calls.map(call => call[0].kind)).toEqual(['social.ad_pause']);
    expect(model.run).not.toHaveBeenCalled();
    const winning = { ...overview, current: [overview.current[0], { adId: '51', impressions: 6000, clicks: 110, spendCents: 3000, frequency: 1.6, results: 4 }] };
    const budget = harness({ marketed: intelOnly, settings: { targetCostCents: 2000, maxDailyBudgetCents: 3000 }, meta: metaOf({ adsOverview: vi.fn(async () => winning) }) });
    expect((await budget.handlers['social.ads'](task('social.ads'), { now })).result).toMatchObject({ budget: 0 });
    expect(budget.store.proposeAction).not.toHaveBeenCalled();
    // The same holds when the ads send people to the product's other sites, or to a site that is no marketed product's.
    for (const link of ['https://home.cmcarebase.com/pricing', 'https://caremetrictrain.com/', 'https://caremetricadvisors.com/contact']) {
      const elsewhere = { ...winning, ads: winning.ads.map(ad => ({ ...ad, copy: { ...ad.copy, link } })) };
      const held = harness({ marketed: intelOnly, settings: { targetCostCents: 2000, maxDailyBudgetCents: 3000 }, meta: metaOf({ adsOverview: vi.fn(async () => elsewhere) }) });
      expect((await held.handlers['social.ads'](task('social.ads'), { now })).result, link).toMatchObject({ budget: 0 });
      expect(held.store.proposeAction, link).not.toHaveBeenCalled();
    }
  });
});

describe('the weekly social report', () => {
  it('reports posts, ads and what waits for the owner, once a week', async () => {
    const h = harness({ openTargets: ['social.post:facebook:2026-11-09:1'] });
    const outcome = await h.handlers['social.report'](task('social.report'), { now });
    expect(h.sent[0]).toMatchObject({ subject: 'Social media weekly: 1 post, $0.00 ad spend', dedupeKey: 'social:report:2026-11-09' });
    expect(h.sent[0].body).toBe('1 post in the last 7 days with 28 engagement points; ads spent $0.00 for 0 results. 1 change waiting for you.');
    expect(outcome.result).toMatchObject({ posts: 1, waiting: 1 });
  });
});

describe('registration', () => {
  it('registers nothing without the feature, and reads its configuration from the environment', () => {
    expect(socialTeam({ features: new Set() }).handlers({})).toEqual({});
    const config = socialConfig({ HUB_META_ACCESS_TOKEN: 'EAAG-system-user-token-0123456789', HUB_META_PAGE_ID: '1111', HUB_SOCIAL_IMAGE_URLS: 'https://cdn.example.com/a.jpg, http://insecure.example.com/b.jpg,nope',
      HUB_SOCIAL_AD_MAX_DAILY_BUDGET_CENTS: '5000', HUB_SOCIAL_TARGET_COST_PER_RESULT_CENTS: 'abc' });
    expect(config.imageUrls).toEqual(['https://cdn.example.com/a.jpg']);
    expect(config.settings).toEqual({ maxDailyBudgetCents: 5000, targetCostCents: null, eventPosts: false, adComments: false, founderPosts: false, founderPostsPerWeek: 3 });
    const team = socialTeam({ social: config, features: new Set(['platform.agents.social.v1']) });
    expect(team.meta.configured).toEqual({ pages: true, instagram: false, ads: false });
    expect(Object.keys(team.handlers({ store: {}, notifier: {} })).sort()).toEqual(['social.ads', 'social.inbox', 'social.interaction', 'social.plan', 'social.report']);
    expect(Object.keys(team.executors({})).sort()).toEqual(['social.ad_budget', 'social.ad_create', 'social.ad_pause', 'social.founder_post', 'social.moderate', 'social.post', 'social.reply']);
    expect(team.linkedin.configured).toEqual({ page: false, ads: false, member: false });
    const withLinkedIn = socialConfig({ HUB_LINKEDIN_ACCESS_TOKEN: 'AQX-linkedin-member-token-0123456789', HUB_LINKEDIN_ORGANIZATION_ID: '5550001', HUB_LINKEDIN_AD_ACCOUNT_ID: '5080001' });
    expect(withLinkedIn.linkedin).toMatchObject({ organizationId: '5550001', adAccountId: '5080001', version: '202609' });
    expect(socialTeam({ social: withLinkedIn, features: ['platform.agents.social.v1'] }).linkedin.configured).toEqual({ page: true, ads: true, member: false });
  });
});

describe('approved creative from the Creative Director', () => {
  const token = 'f'.repeat(64);
  const approvedAsset = (over = {}) => ({ id: '22222222-2222-4222-8222-222222222222', token, product: 'caremetric-intel', platform: 'meta', placement: 'meta.feed_square', kind: 'static',
    headline: 'Territory plans from Medicare data', primaryText: 'CareMetric Intel brings targeted marketing and territory analysis into one place for your team.',
    description: 'Free trial', cta: 'Start free trial', landingUrl: 'https://www.caremetricintel.com/?utm_source=meta&utm_medium=paid&utm_campaign=creative-1&utm_content=22222222-2222-4222-8222-222222222222', overlay: {}, ...over });
  const planModel = () => modelReturning({ posts: [{ platform: 'instagram', product: 'caremetric-intel', pillar: 'tip', audience: 'home health agencies', day: 2, text: 'Home health marketers: which county sends your agency the most referrals? Map it before you plan the week.', linkId: '', hashtags: ['homehealth'] }] });

  it.each(['facebook', 'instagram', 'linkedin'])('proposes an approved %s video with its exact URL and captions', async platform => {
    const asset = approvedAsset({ kind: 'video', videoScope: 'all_markets', contentType: 'video/mp4', placement: platform === 'linkedin' ? 'linkedin.video_square' : 'meta.video_vertical', platform: platform === 'linkedin' ? 'linkedin' : 'meta' });
    const creative = { approved: vi.fn(async ({ platform: wanted }) => wanted === asset.platform ? [asset] : []) };
    const model = modelReturning({ posts: [{ platform, product: 'caremetric-intel', pillar: 'capability', audience: 'healthcare organizations', day: 2,
      text: 'Healthcare marketing teams: CareMetric Intel brings territory planning and outreach into one place.', linkId: 'intel-home', hashtags: [] }] });
    const h = harness({ creative, model, videos: true, imageUrls: [], linkedin: linkedinOf() });
    await h.handlers['social.plan'](task('social.plan'), { now });
    expect(h.store.proposeAction).toHaveBeenCalledTimes(1);
    const post = h.store.proposeAction.mock.calls[0][0];
    expect(post.input).toMatchObject({ videoUrl: `https://help.caremetric.ai/api/creative/a/${token}.mp4`, imageUrl: null, creativeAssetId: asset.id });
    expect(post.preview).toContain('Video: approved creative');
    if (platform === 'instagram') {
      expect(post.input.message).toContain('caremetricintel.com/county-report');
      expect(post.input.link).toBeNull();
    } else {
      expect(post.input.message).toContain(`https://www.caremetricintel.com/county-report?utm_source=${platform}&utm_medium=social&`);
    }
  });

  it.each([['facebook', 'meta', 'meta.video_landscape'], ['linkedin', 'linkedin', 'linkedin.video_landscape']])('uses the owner\'s own 16:9 video for a %s post', async (platform, assetPlatform, placement) => {
    const asset = approvedAsset({ kind: 'video', videoScope: 'all_markets', contentType: 'video/mp4', placement, platform: assetPlatform, width: 1920, height: 1080 });
    const creative = { approved: vi.fn(async ({ platform: wanted }) => wanted === assetPlatform ? [asset] : []) };
    const model = modelReturning({ posts: [{ platform, product: 'caremetric-intel', pillar: 'capability', audience: 'healthcare organizations', day: 2,
      text: 'Healthcare marketing teams: CareMetric Intel brings territory planning and outreach into one place.', linkId: 'intel-home', hashtags: [] }] });
    const h = harness({ creative, model, videos: true, imageUrls: [], linkedin: linkedinOf() });
    await h.handlers['social.plan'](task('social.plan'), { now });
    expect(h.store.proposeAction.mock.calls[0][0].input).toMatchObject({ videoUrl: `https://help.caremetric.ai/api/creative/a/${token}.mp4`, creativeAssetId: asset.id });
  });

  it.each([undefined, 'home_health', 'hospice', 'skilled_nursing', 'personal_care', 'assisted_living', 'unknown'])('holds a non-general Intel video (%s) even if returned by the creative reader', async videoScope => {
    const creative = { approved: vi.fn(async () => [approvedAsset({ kind: 'video', videoScope, contentType: 'video/mp4', placement: 'meta.video_vertical' })]) };
    const h = harness({ creative, videos: true, model: planModel(), imageUrls: [] });
    await h.handlers['social.plan'](task('social.plan'), { now });
    expect(h.store.proposeAction).not.toHaveBeenCalled();
  });

  it('never puts a 16:9 video on Instagram, which takes Reels', async () => {
    const creative = { approved: vi.fn(async () => [approvedAsset({ kind: 'video', contentType: 'video/mp4', placement: 'meta.video_landscape' })]) };
    const h = harness({ creative, videos: true, model: planModel(), imageUrls: [] });
    await h.handlers['social.plan'](task('social.plan'), { now });
    expect(h.store.proposeAction).not.toHaveBeenCalled();
  });

  it('does not select videos without the durable video feature or unsupported Instagram shapes', async () => {
    const creative = { approved: vi.fn(async () => [approvedAsset({ kind: 'video', contentType: 'video/mp4', placement: 'meta.video_square' })]) };
    for (const videos of [false, true]) {
      const h = harness({ creative, videos, model: planModel(), imageUrls: [] });
      await h.handlers['social.plan'](task('social.plan'), { now });
      expect(h.store.proposeAction).not.toHaveBeenCalled();
    }
  });

  it('uses an approved image for an Instagram post, marks the post with the asset, and tells the Creative Director the plan was written', async () => {
    const creative = { approved: vi.fn(async ({ platform }) => (platform === 'meta' ? [approvedAsset()] : [])), planned: vi.fn(async () => 'task') };
    const { store, handlers } = harness({ model: planModel(), imageUrls: [], creative });
    await handlers['social.plan'](task('social.plan'), { now });
    const post = store.proposeAction.mock.calls.map(([input]) => input).find(input => input.input.platform === 'instagram');
    expect(post.input.imageUrl).toBe(`https://help.caremetric.ai/api/creative/a/${token}.png`);
    expect(post.input.creativeAssetId).toBe(approvedAsset().id);
    expect(creative.planned).toHaveBeenCalledWith('2026-11-09');
  });

  // Owner direction, December 5, 2026: "It needs to define who you are talking to."
  it('refuses an Intel post whose opening never says who it is for, or names another kind than its audience', async () => {
    const post = (audience, text) => ({ platform: 'facebook', product: 'caremetric-intel', pillar: 'tip', audience, day: 2, text, linkId: '', hashtags: [] });
    const model = modelReturning({ posts: [
      post('hospice agencies', 'Hospice marketing teams: which hospitals send your county\'s patients? Map them before you plan the week.'),
      post('hospice agencies', 'Marketing teams: which hospitals send your county\'s patients? Map them before you plan the week.'),
      post('hospice agencies', 'Home health marketers: which hospitals send your county\'s patients? Map them before you plan the week.'),
      post('healthcare organizations', 'Your team: which hospitals send your county\'s patients? Map them before you plan the week.'),
    ] });
    const { store, handlers } = harness({ model, marketed: ['caremetric-intel'] });
    const outcome = await handlers['social.plan'](task('social.plan'), { now });
    expect(outcome.result.rejected).toEqual({ audience: 3 });
    expect(store.proposeAction).toHaveBeenCalledTimes(1);
    expect(store.proposeAction.mock.calls[0][0].preview).toContain('(tip) for hospice agencies, to publish');
  });

  it('gives a post the approved image made for its audience, then one that names none, never one made for another kind', async () => {
    const nursing = approvedAsset({ id: '44444444-4444-4444-8444-444444444444', overlay: { kicker: 'For nursing home marketing teams' } });
    const general = approvedAsset({ id: '55555555-5555-4555-8555-555555555555', overlay: {} });
    const homeHealth = approvedAsset({ id: '66666666-6666-4666-8666-666666666666', overlay: { kicker: 'For home health marketing teams' } });
    const chosen = async assets => {
      const creative = { approved: vi.fn(async ({ platform }) => (platform === 'meta' ? assets : [])), planned: vi.fn(async () => 'task') };
      const { store, handlers } = harness({ model: planModel(), imageUrls: [], creative });
      await handlers['social.plan'](task('social.plan'), { now });
      return store.proposeAction.mock.calls.map(([input]) => input.input).find(input => input.platform === 'instagram')?.creativeAssetId ?? null;
    };
    expect(await chosen([nursing, general, homeHealth])).toBe(homeHealth.id);
    expect(await chosen([nursing, general])).toBe(general.id);
    // Only an image for nursing homes: the home health post has no image, and Instagram needs one.
    expect(await chosen([nursing])).toBeNull();
  });

  it('never uses approved creative whose price, offer or trial wording changed after it was approved', async () => {
    const outdated = approvedAsset({ id: '33333333-3333-4333-8333-333333333333', overlay: { offerLine: 'Founders Sale: 50% off the first 12 months of paid service.' } });
    const current = approvedAsset();
    const creative = { approved: vi.fn(async ({ platform }) => (platform === 'meta' ? [outdated, current] : [])), planned: vi.fn(async () => 'task') };
    const { store, handlers } = harness({ model: planModel(), imageUrls: [], creative });
    await handlers['social.plan'](task('social.plan'), { now });
    const ids = store.proposeAction.mock.calls.map(([input]) => input.input.creativeAssetId).filter(Boolean);
    expect(ids).toContain(current.id);
    expect(ids).not.toContain(outdated.id);
  });

  it('plans exactly as before without the Creative Director', async () => {
    const { store, handlers } = harness({ model: planModel() });
    await handlers['social.plan'](task('social.plan'), { now });
    const post = store.proposeAction.mock.calls.map(([input]) => input).find(input => input.input.platform === 'instagram');
    expect(post.input.imageUrl).toBe('https://cdn.example.com/brand-1.jpg');
    expect(post.input).not.toHaveProperty('creativeAssetId');
  });

  it.each([true, false])('starts a new ad from approved creative when the model is configured: %s', async configured => {
    const adset = { id: '120200000000001', name: 'Intel prospecting', effective_status: 'ACTIVE' };
    const meta = metaOf({ adsOverview: vi.fn(async () => ({
      adsets: [{ id: adset.id, name: adset.name, active: true, dailyBudget: 2000 }],
      ads: [{ id: '1', name: 'Only ad', adsetId: adset.id, active: true, createdAt: '2026-10-01T00:00:00Z', imageHash: null, copy: { message: 'm', headline: 'h', description: 'd', link: 'https://www.caremetricintel.com/' } }],
      current: [], previous: [],
    })) });
    const model = modelReturning({ variants: [] });
    model.configured = configured;
    const creative = { approved: vi.fn(async ({ platform }) => (platform === 'meta' ? [approvedAsset()] : [])) };
    const { store, handlers } = harness({ meta, model, creative });
    await handlers['social.ads'](task('social.ads'), { now });
    const created = store.proposeAction.mock.calls.map(([input]) => input).find(input => input.kind === 'social.ad_create');
    expect(created.input).toMatchObject({ creativeAssetId: approvedAsset().id, imageUrl: `https://help.caremetric.ai/api/creative/a/${token}.png`, link: approvedAsset().landingUrl, callToAction: 'SIGN_UP' });
    expect(model.run).not.toHaveBeenCalled();
  });

  it('keeps a report refresh on the report and finds matching creative after the first twenty', async () => {
    const destination = 'https://www.caremetricintel.com/county-report';
    const meta = metaOf({ adsOverview: vi.fn(async () => ({
      adsets: [{ id: '40', name: 'Intel report', active: true, dailyBudget: 2000 }],
      ads: [{ id: '1', adsetId: '40', active: true, copy: { link: destination } }], current: [], previous: [],
    })) });
    const h = harness({ meta, creative: { approved: vi.fn(async () => [approvedAsset()]) } });
    const report = approvedAsset({ status: 'approved', landingUrl: `${destination}?utm_source=meta&utm_medium=paid&utm_campaign=report` });
    h.store.creativeLiveAssets = vi.fn(async () => [...Array.from({ length: 25 }, () => approvedAsset({ status: 'approved' })), report]);
    await h.handlers['social.ads'](task('social.ads'), { now });
    expect(h.store.proposeAction).toHaveBeenCalledTimes(1);
    expect(h.store.proposeAction.mock.calls[0][0].input.link).toBe(report.landingUrl);
    h.store.proposeAction.mockClear();
    h.store.creativeLiveAssets.mockResolvedValue([approvedAsset({ status: 'approved' })]);
    const outcome = await h.handlers['social.ads'](task('social.ads'), { now });
    expect(h.store.proposeAction).not.toHaveBeenCalled();
    expect(outcome.result.skips).toMatchObject({ model_not_configured: 1 });
  });

  it('never publishes creative approved for the retired market review again, even to refresh an ad that still points to it (2026-11-19)', async () => {
    const retired = 'https://www.caremetricintel.com/market-review';
    const meta = metaOf({ adsOverview: vi.fn(async () => ({
      adsets: [{ id: '40', name: 'Intel report', active: true, dailyBudget: 2000 }],
      ads: [{ id: '1', adsetId: '40', active: true, copy: { link: retired } }], current: [], previous: [],
    })) });
    const h = harness({ meta, creative: { approved: vi.fn(async () => []) } });
    h.store.creativeLiveAssets = vi.fn(async () => [approvedAsset({ status: 'approved', landingUrl: `${retired}?utm_source=meta&utm_medium=paid&utm_campaign=report` })]);
    const outcome = await h.handlers['social.ads'](task('social.ads'), { now });
    expect(h.store.proposeAction).not.toHaveBeenCalled();
    expect(outcome.result.skips).toMatchObject({ model_not_configured: 1 });
  });

  it('skips a refresh without a model or usable approved creative', async () => {
    const meta = metaOf({ adsOverview: vi.fn(async () => ({
      adsets: [{ id: '40', name: 'Intel prospecting', active: true, dailyBudget: 2000 }],
      ads: [{ id: '1', name: 'Only ad', adsetId: '40', active: true, createdAt: '2026-10-01T00:00:00Z', copy: { link: 'https://www.caremetricintel.com/' } }],
      current: [], previous: [],
    })) });
    const creative = { approved: vi.fn(async () => [approvedAsset({ primaryText: 'We guarantee results.' })]) };
    const { store, handlers } = harness({ meta, model: null, creative });
    const outcome = await handlers['social.ads'](task('social.ads'), { now });
    expect(creative.approved).toHaveBeenCalled();
    expect(store.proposeAction).not.toHaveBeenCalled();
    expect(outcome.result).toMatchObject({ create: 0, skipped: 1, skips: { model_not_configured: 1 } });
  });

  it('uses an untested asset when the first approved creative already ran in this ad set', async () => {
    const used = approvedAsset();
    const fresh = approvedAsset({ id: '33333333-3333-4333-8333-333333333333', landingUrl: used.landingUrl.replaceAll(used.id, '33333333-3333-4333-8333-333333333333') });
    const meta = metaOf({ adsOverview: vi.fn(async () => ({
      adsets: [{ id: '40', name: 'Intel', active: true, dailyBudget: 2000 }],
      ads: [{ id: '1', adsetId: '40', active: true, copy: { link: used.landingUrl } }], current: [], previous: [],
    })) });
    const h = harness({ meta, creative: { approved: vi.fn(async () => [used, fresh]) } });
    await h.handlers['social.ads'](task('social.ads'), { now });
    expect(h.store.proposeAction.mock.calls[0][0].input.creativeAssetId).toBe(fresh.id);
  });

  // Review 2026-11-17: the review skipped 18 of 18 recommendations every day, and nothing said why.
  it('counts each skipped recommendation by its reason', async () => {
    const overviewOf = link => ({
      adsets: [{ id: '40', name: 'Ad set', active: true, dailyBudget: 2000 }],
      ads: [{ id: '1', name: 'Only ad', adsetId: '40', active: true, createdAt: '2026-10-01T00:00:00Z', copy: { link } }],
      current: [], previous: [],
    });
    const result = async (link, marketed = undefined) => (await harness({ meta: metaOf({ adsOverview: vi.fn(async () => overviewOf(link)) }), model: null, ...(marketed ? { marketed } : {}) })
      .handlers['social.ads'](task('social.ads'), { now })).result;
    expect(await result('not a URL')).toMatchObject({ skipped: 1, skips: { no_ad_link: 1 } });
    expect(await result('https://example.com/form?campaign=x')).toMatchObject({ skipped: 1, skips: { leads_elsewhere: 1 } });
    expect(await result('https://www.cmcarebase.com/', ['caremetric-intel'])).toMatchObject({ skipped: 1, skips: { product_not_marketed: 1 } });
    // Review 2026-11-18: an ad whose link the review cannot read (a boosted post, a video ad) is not one that leads elsewhere, and the
    // receipt says which platform each came from and, for one that leads elsewhere, only the host it leads to.
    const unread = await result(null);
    expect(unread).toMatchObject({ skipped: 1, skips: { no_ad_link: 1 }, platforms: { meta: { adsets: 1, ads: 1, noLink: 1, skips: { no_ad_link: 1 }, elsewhere: {} } } });
    expect(unread.skips).not.toHaveProperty('leads_elsewhere');
    expect(unread).not.toHaveProperty('platform');
    const away = await result('https://example.com/form?campaign=x');
    expect(away.platforms.meta).toMatchObject({ noLink: 0, skips: { leads_elsewhere: 1 }, elsewhere: { 'example.com': 1 } });
    expect(JSON.stringify(away)).not.toContain('/form');
  });

  // Review 2026-11-19: 18 active Meta ad sets were skipped as no_ad_link, and the receipt could not say what they spent or what their ads were.
  it('lists each ad set it read with its budget, its last seven days and the kind of each active ad whose link it cannot read', async () => {
    const old = '2026-10-01T00:00:00Z';
    const overview = {
      adsets: [{ id: '40', name: `Boosted ${'x'.repeat(100)}`, active: true, dailyBudget: 2000 }, { id: '41', name: 'Flight', active: true, dailyBudget: null, lifetimeBudget: 5000 },
        { id: '42', name: 'Old test', active: false, dailyBudget: 1000 }],
      ads: [{ id: '1', name: 'Post', adsetId: '40', active: true, createdAt: old, shape: 'existing_post', copy: { message: 'Words only the ad carries', link: null } },
        { id: '2', name: 'Video', adsetId: '41', active: true, createdAt: old, shape: 'video', copy: { link: null } },
        { id: '3', name: 'Link', adsetId: '41', active: true, createdAt: old, shape: 'link', copy: { link: 'https://www.caremetricintel.com/' } },
        { id: '4', name: 'Paused video', adsetId: '41', active: false, createdAt: old, shape: 'video', copy: { link: null } },
        { id: '5', name: 'Paused', adsetId: '42', active: false, createdAt: old, copy: { link: null } }],
      // Under the rules' thresholds, so nothing is judged: the one recommendation is ad set 40's refresh (it has one active ad).
      current: [{ adId: '1', impressions: 400, clicks: 4, spendCents: 900, frequency: 1.2, results: 0 }, { adId: '2', impressions: 600, clicks: 9, spendCents: 1200, frequency: 1.1, results: 1 },
        { adId: '3', impressions: 100, clicks: 1, spendCents: 300, frequency: 1, results: 0 }],
      previous: [],
    };
    const { result } = await harness({ meta: metaOf({ adsOverview: vi.fn(async () => overview) }), model: null }).handlers['social.ads'](task('social.ads'), { now });
    const meta = result.platforms.meta;
    expect(meta).toMatchObject({ adsets: 3, noLink: 4, noLinkKinds: { existing_post: 1, video: 2, unknown: 1 }, skips: { no_ad_link: 1 } });
    // Active ad sets first, the one that spent most at the top; the paused one last.
    expect(meta.adsetList.map(row => row.id)).toEqual(['41', '40', '42']);
    // A budget or count that is empty is left out of a row.
    expect(meta.adsetList[0]).toEqual({ id: '41', name: 'Flight', active: true, lifetimeBudgetCents: 5000, activeAds: 2,
      impressions: 700, clicks: 10, spendCents: 1500, results: 1, noLink: { video: 1 } });
    expect(meta.adsetList[1]).toMatchObject({ id: '40', dailyBudgetCents: 2000, activeAds: 1, spendCents: 900, noLink: { existing_post: 1 }, skips: { no_ad_link: 1 } });
    expect(meta.adsetList[1].name).toHaveLength(60);
    // Codex review 2026-11-19: a name cut inside an emoji left half a surrogate pair, which Postgres refuses as JSON.
    const emoji = { ...overview, adsets: [{ id: '40', name: `${'a'.repeat(59)}😀 and more`, active: true, dailyBudget: 2000 }] };
    const cut = (await harness({ meta: metaOf({ adsOverview: vi.fn(async () => emoji) }), model: null }).handlers['social.ads'](task('social.ads'), { now })).result.platforms.meta.adsetList[0].name;
    expect(cut).toBe(`${'a'.repeat(59)}😀`);
    expect(JSON.stringify(cut)).not.toMatch(/\\ud[89ab]/i);
    expect(meta.adsetList[2]).toEqual({ id: '42', name: 'Old test', active: false, dailyBudgetCents: 1000, activeAds: 0, impressions: 0, clicks: 0, spendCents: 0, results: 0 });
    // The receipt keeps the owner's labels and the numbers, never an ad's copy, and nothing of the review's own bookkeeping.
    expect(JSON.stringify(result)).not.toContain('Words only the ad carries');
    expect(result).not.toHaveProperty('adset');

    const many = { adsets: Array.from({ length: 35 }, (_, index) => ({ id: String(100 + index), name: `Set ${index}`, active: false, dailyBudget: 1000 })), ads: [], current: [], previous: [] };
    const capped = (await harness({ meta: metaOf({ adsOverview: vi.fn(async () => many) }), model: null }).handlers['social.ads'](task('social.ads'), { now })).result.platforms.meta;
    expect(capped.adsets).toBe(35);
    expect(capped.adsetList).toHaveLength(30);
  });

  // A task's result may take at most 16 KB as stored (agent_tasks_result_check), about 1.5 times its JSON: a long list must never fail the review.
  it('keeps the ad set rows of every platform within one byte budget, the biggest spenders first', async () => {
    const old = '2026-10-01T00:00:00Z';
    const accountOf = (prefix, count) => ({
      adsets: Array.from({ length: count }, (_, index) => ({ id: `${prefix}${String(index).padStart(16, '0')}`, name: `${'Pennsylvania home health operators '.repeat(3)}${index}`, active: true, dailyBudget: 2500 })),
      ads: Array.from({ length: count }, (_, index) => ({ id: `${prefix}9${index}`, name: 'Ad', adsetId: `${prefix}${String(index).padStart(16, '0')}`, active: true, createdAt: old, shape: 'existing_post', copy: { link: null } })),
      current: Array.from({ length: count }, (_, index) => ({ adId: `${prefix}9${index}`, impressions: 900, clicks: 9, spendCents: 1000 + index, frequency: 1, results: 0 })), previous: [],
    });
    const { result } = await harness({ meta: metaOf({ adsOverview: vi.fn(async () => accountOf('12', 30)) }), linkedin: linkedinOf({ adsOverview: vi.fn(async () => accountOf('6', 30)) }), model: null })
      .handlers['social.ads'](task('social.ads'), { now });
    const { meta, linkedin } = result.platforms;
    expect([meta.adsets, linkedin.adsets]).toEqual([30, 30]);
    expect(JSON.stringify(meta.adsetList).length + JSON.stringify(linkedin.adsetList).length).toBeLessThanOrEqual(7000);
    // Today's account (18 active Meta ad sets) fits whole, and Meta leaves room for LinkedIn's campaigns.
    expect(meta.adsetList.length).toBeGreaterThanOrEqual(18);
    expect(JSON.stringify(meta.adsetList).length).toBeLessThanOrEqual(5800);
    expect(linkedin.adsetList.length).toBeGreaterThanOrEqual(3);
    // The rows cut are the ones that spent least; every row kept says why its recommendation was skipped.
    expect(meta.adsetList[0].spendCents).toBe(1029);
    expect(meta.adsetList.every((row, index) => index === 0 || row.spendCents <= meta.adsetList[index - 1].spendCents)).toBe(true);
    expect(meta.adsetList.every(row => row.skips?.no_ad_link === 1 && row.noLink?.existing_post === 1)).toBe(true);
    // 1.45 times this is under 11.6 KB as stored, inside the 16 KB a task's result may take.
    expect(JSON.stringify(result).length).toBeLessThan(8000);
  });
});

const readyArticleResponse = url => new Response('<html><head><title>County market basics</title><link rel="canonical" href="' + url + '"><script type="application/ld+json">{"@type":"BlogPosting"}</script></head><body><h1>County market basics</h1><p>' + 'Verified market research supports useful planning. '.repeat(20) + '</p></body></html>', { headers: { 'content-type': 'text/html' } });

describe('event posts, article links and stories', () => {
  const token = 'c'.repeat(64);
  const storyAsset = { id: '33333333-3333-4333-8333-333333333333', token, product: 'caremetric-intel', platform: 'meta', placement: 'meta.story', kind: 'static', overlay: {} };
  const feed = { configured: true,
    releases: vi.fn(async () => ({ releases: [{ dataset: 'home_health_compare', title: 'Home Health Care Agencies', data_year: '2026', period_start: null, period_end: null, published: '2026-10-28', loaded: '2026-11-02' }] })),
    observances: vi.fn(async () => ({ observances: [{ id: 'np-week', name: 'National Nurse Practitioner Week', category: 'people', audience: 'Nurse practitioners', sponsor: 'AANP', start: '2026-11-15', end: '2026-11-21', idea: 'x' }] })) };
  const setup = ({ posts = [], eventPosts = true, articles = [], stories = [storyAsset], fetchImpl = async url => readyArticleResponse(url) } = {}) => {
    const model = modelReturning({ posts });
    const creative = { approved: vi.fn(async ({ platform }) => (platform === 'meta' ? stories : [])) };
    const sent = [];
    let next = 0;
    const store = { socialOpenTargets: vi.fn(async () => []), socialSchedule: vi.fn(async () => true), notificationCount: vi.fn(async () => 0),
      proposeAction: vi.fn(async () => ({ id: `a${++next}`, status: 'proposed', created: true })), startRun: vi.fn(async () => 'r'), finishRun: vi.fn(async () => undefined),
      socialRecentArticles: vi.fn(async () => articles) };
    const meta = metaOf({ publishStory: vi.fn() });
    const handlers = socialHandlers({ store, notifier: { send: vi.fn(async input => { sent.push(input); return [{ channel: 'email', delivery: 'sent' }]; }) }, model, meta, linkedin: null,
      settings: { eventPosts }, imageUrls: [], publicOrigin: 'https://help.caremetric.ai', marketed: ['caremetric-intel'], log: () => {}, creative, feed, fetchImpl });
    return { handlers, store, model, sent };
  };

  it('offers the week\'s releases and observances only while the owner\'s setting is on, and keeps the data pillar to one post about them', async () => {
    const data = (day, text) => ({ platform: 'facebook', product: 'caremetric-intel', pillar: 'data', audience: 'healthcare organizations', day, text, linkId: '', hashtags: [] });
    const on = setup({ posts: [data(2, 'Home health and hospice teams: National Nurse Practitioner Week starts November 15. Thank the nurse practitioners who refer to you.'), data(4, 'Home health and hospice teams: CMS released new home health agency data for 2026.')] });
    const done = await on.handlers['social.plan'](task('social.plan'), { now });
    expect(JSON.parse(on.model.run.mock.calls[0][1].user).events).toEqual({ releases: [{ title: 'Home Health Care Agencies', dataYear: '2026', published: '2026-10-28' }],
      observances: [{ name: 'National Nurse Practitioner Week', honors: 'Nurse practitioners', start: '2026-11-15', end: '2026-11-21' }] });
    const dataPosts = on.store.proposeAction.mock.calls.filter(([item]) => item.input.pillar === 'data');
    expect(dataPosts).toHaveLength(1);
    expect(done.result.rejected.data_pillar).toBe(1);
    const off = setup({ eventPosts: false, posts: [data(2, 'Home health and hospice teams: National Nurse Practitioner Week starts November 15. Thank the nurse practitioners who refer to you.')] });
    await off.handlers['social.plan'](task('social.plan'), { now });
    expect(JSON.parse(off.model.run.mock.calls[0][1].user).events).toBeUndefined();
    expect(off.store.proposeAction.mock.calls.some(([item]) => item.input.pillar === 'data')).toBe(false);
  });

  it('lets a post link to an article published lately, by id', async () => {
    const articles = [{ slug: 'county-market-basics', product: 'caremetric-intel', title: 'County market basics' }];
    const h = setup({ articles, posts: [{ platform: 'facebook', product: 'caremetric-intel', pillar: 'resource', audience: 'hospice agencies', day: 2, text: 'Hospice marketers: a short guide to reading your county\'s market.', linkId: 'article-county-market-basics', hashtags: [] }] });
    await h.handlers['social.plan'](task('social.plan'), { now });
    expect(JSON.parse(h.model.run.mock.calls[0][1].user).links['caremetric-intel']).toContainEqual({ id: 'article-county-market-basics', label: 'County market basics' });
    const post = h.store.proposeAction.mock.calls.find(([item]) => item.input.pillar === 'resource')[0];
    expect(post.input.link).toBe('https://www.caremetricintel.com/resources/county-market-basics?utm_source=facebook&utm_medium=social&utm_campaign=social-intel&utm_content=post');
  });

  it.each(['county-market-basics', 'targeted-healthcare-marketing-framework'])('discovers native article %s, including static catalog overlap, with attribution and revision', async slug => {
    const url = `https://www.caremetricintel.com/resources/${slug}`;
    const revision = 'a'.repeat(64);
    const inventory = { schemaVersion: 1, source: 'intel-native-insights', product: 'caremetric-intel', articles: [
      { slug, title: 'County market basics', url, published: '2026-11-08', modified: '2026-11-08', revision }] };
    const fetchImpl = vi.fn(async address => {
      if (address.endsWith('/insights-inventory.json')) return Response.json(inventory);
      const html = await readyArticleResponse(address).text();
      return new Response(html.replace('<head>', `<head><meta name="caremetric-insights-revision" content="${revision}">`), { headers: { 'content-type': 'text/html' } });
    });
    const post = { platform: 'facebook', product: 'caremetric-intel', pillar: 'resource', audience: 'hospice agencies', day: 2, text: 'Hospice marketers: a guide to county markets.', linkId: `article-${slug}`, hashtags: [] };
    const ready = setup({ posts: [post], articles: [], stories: [], fetchImpl });
    await ready.handlers['social.plan'](task('social.plan'), { now });
    expect(ready.store.proposeAction).toHaveBeenCalledTimes(1);
    expect(ready.store.proposeAction.mock.calls[0][0]).toMatchObject({ kind: 'social.post', input: {
      link: `${url}?utm_source=facebook&utm_medium=social&utm_campaign=social-intel&utm_content=post`, intelArticleProof: [{ url, revision }] } });
    expect(ready.store.socialSchedule).toHaveBeenCalledWith('a1', null);
    const conflict = setup({ posts: [post], articles: [{ slug, product: 'caremetric-intel', title: 'Hub title' }], stories: [], fetchImpl });
    await conflict.handlers['social.plan'](task('social.plan'), { now });
    expect(conflict.store.proposeAction).not.toHaveBeenCalled();
  });

  it('omits a Hub article until its Intel canonical page is deployed', async () => {
    const articles = [{ slug: 'county-market-basics', product: 'caremetric-intel', title: 'County market basics' }];
    const fetchImpl = vi.fn(async () => new Response('Not found', { status: 404 }));
    const h = setup({ articles, fetchImpl, posts: [{ platform: 'facebook', product: 'caremetric-intel', pillar: 'resource', audience: 'hospice agencies', day: 2, text: 'Hospice marketers: a guide to county markets.', linkId: 'article-county-market-basics', hashtags: [] }] });
    await h.handlers['social.plan'](task('social.plan'), { now });
    expect(fetchImpl).toHaveBeenCalledTimes(2); // inventory plus the existing Hub page probe
    expect(JSON.parse(h.model.run.mock.calls[0][1].user).links['caremetric-intel']).not.toContainEqual({ id: 'article-county-market-basics', label: 'County market basics' });
    expect(h.store.proposeAction.mock.calls.some(([item]) => item.input.pillar === 'resource')).toBe(false);
  });

  it('proposes up to two approved story images a week, Instagram first, each to approve', async () => {
    const h = setup({ stories: [storyAsset, { ...storyAsset, id: '44444444-4444-4444-8444-444444444444' }, { ...storyAsset, id: '55555555-5555-4555-8555-555555555555' }] });
    const done = await h.handlers['social.plan'](task('social.plan'), { now });
    const stories = h.store.proposeAction.mock.calls.map(([item]) => item).filter(item => item.input.format === 'story');
    expect(stories.map(item => [item.input.platform, item.targetId])).toEqual([['instagram', 'instagram:2026-11-09:story1'], ['facebook', 'facebook:2026-11-09:story2']]);
    expect(stories[0].input).toMatchObject({ message: '', link: null, imageUrl: `https://help.caremetric.ai/api/creative/a/${token}.png`, creativeAssetId: storyAsset.id, product: 'caremetric-intel' });
    expect(done.result.stories).toBe(2);
    expect(h.sent[0].body).toContain('(2 stories)');
  });
});

describe('posts for the founder\'s own profile', () => {
  const founderDraft = (day, text) => ({ platform: 'founder', product: 'caremetric-intel', pillar: 'tip', audience: 'home health agencies', day, text, linkId: '', hashtags: ['HomeHealth'] });
  const texts = ['Most home health agencies I talk to plan visits from memory. Writing down which referral sources you saw last month, and which you did not, changes the week.',
    'Building CareMetric taught me that a home health marketer needs one list for the day, not ten reports. That is what we keep trying to make simpler.',
    'For home health teams, CMS and other datasets show where people live and who serves them. It does not show who refers, so record your own referrals as they come in.'];
  const setup = ({ member = true, founderPosts = true, perWeek = 2, readMember = vi.fn(async () => 'urn:li:person:founder') } = {}) => {
    const model = modelReturning({ posts: texts.map((text, index) => founderDraft(index + 2, text)) });
    const linkedin = linkedinOf({ configured: { page: true, ads: true, member }, member: readMember });
    const h = harness({ model, linkedin, settings: { founderPosts, founderPostsPerWeek: perWeek }, marketed: ['caremetric-intel'] });
    return { ...h, model };
  };

  it.each(['linkedin_permission', 'linkedin_token_invalid', 'linkedin_unavailable'])('handles a personal profile read failure (%s) once per plan', async code => {
    const readMember = vi.fn().mockRejectedValue(Object.assign(new Error('provider failure'), { code }));
    const h = setup({ readMember });
    const done = await h.handlers['social.plan'](task('social.plan'), { now });
    expect(readMember).toHaveBeenCalledTimes(1);
    expect(readMember).toHaveBeenCalledWith(expect.objectContaining({ fresh: true }));
    const refused = code !== 'linkedin_unavailable';
    expect(done.result.founderRefusal).toBe(refused ? code : undefined);
    expect(h.store.proposeAction.mock.calls.some(([item]) => item.kind === 'social.founder_post')).toBe(!refused);
    if (refused) expect(JSON.stringify(h.sent[0].blocks)).toContain(texts[0]);
  });

  it('asks for the week\'s number and proposes each as its own post to approve, never automatically', async () => {
    const h = setup();
    const done = await h.handlers['social.plan'](task('social.plan'), { now });
    // Two spares beyond the week's number take the place of a draft the copy checks refuse.
    expect(JSON.parse(h.model.run.mock.calls[0][1].user).postsToWrite.founder).toBe(4);
    const founder = h.store.proposeAction.mock.calls.map(([item]) => item).filter(item => item.kind === 'social.founder_post');
    expect(founder.map(item => [item.targetKind, item.targetId])).toEqual([['social_item', 'founder:2026-11-09:1'], ['social_item', 'founder:2026-11-09:2']]);
    expect(founder[0].input).toMatchObject({ product: 'caremetric-intel', message: `${texts[0]}\n\nGet your free county report.\n\n#HomeHealth`,
      link: 'https://www.caremetricintel.com/county-report?utm_source=linkedin&utm_medium=social&utm_campaign=social-intel&utm_content=post', linkLabel: 'Free county report from CareMetric Intel' });
    expect(founder[0].input.message).not.toContain('https://');
    expect(founder[0].preview).toContain('once you approve it');
    expect(done.result.founder).toBe(2);
    // Only one founder post a week carries a link: the second goes out without one or a county-report line.
    expect(founder[1].input).toMatchObject({ message: `${texts[1]}\n\n#HomeHealth` });
    expect(founder[1].input.link).toBeUndefined();
  });

  // December 2026: the checks refused one or two founder drafts a week and nothing took their place, so five a week came out as two or three.
  it('fills a refused founder draft\'s place with a spare, up to the week\'s number', async () => {
    const long = 'Home health agency leaders, when a referral source goes quiet for a month the reason is usually a change on their side that nobody on your team heard about until the census had already dropped and the month was gone.';
    const model = modelReturning({ posts: [long, ...texts].map((text, index) => founderDraft(index + 2, text)) });
    const linkedin = linkedinOf({ configured: { page: true, ads: true, member: true }, member: vi.fn(async () => 'urn:li:person:founder') });
    const h = harness({ model, linkedin, settings: { founderPosts: true, founderPostsPerWeek: 2 }, marketed: ['caremetric-intel'] });
    const done = await h.handlers['social.plan'](task('social.plan'), { now });
    const founder = h.store.proposeAction.mock.calls.map(([item]) => item).filter(item => item.kind === 'social.founder_post');
    expect(founder.map(item => item.targetId)).toEqual(['founder:2026-11-09:1', 'founder:2026-11-09:2']);
    expect(founder.map(item => item.input.message.split('\n')[0])).toEqual([texts[0], texts[1]]);
    expect(done.result).toMatchObject({ founder: 2, rejected: { long_sentence: 1 } });
  });

  it('gives the week\'s link to its offer post, and strips Intel addresses and sign-up lines from the others', async () => {
    const offer = 'Hospice marketers, the free county report shows who serves your county. Get your free county report.';
    const tip = 'Home health agency leaders, which referral source did you see twice last month? Start your free trial: https://www.caremetricintel.com/start';
    const model = modelReturning({ posts: [{ ...founderDraft(2, tip), linkId: 'intel-signup' }, { ...founderDraft(4, offer), pillar: 'offer', audience: 'hospice agencies', linkId: 'intel-county-report' }] });
    const linkedin = linkedinOf({ configured: { page: true, ads: true, member: true }, member: vi.fn(async () => 'urn:li:person:founder') });
    const h = harness({ model, linkedin, settings: { founderPosts: true, founderPostsPerWeek: 2 }, marketed: ['caremetric-intel'] });
    await h.handlers['social.plan'](task('social.plan'), { now });
    const founder = h.store.proposeAction.mock.calls.map(([item]) => item).filter(item => item.kind === 'social.founder_post');
    expect(founder).toHaveLength(2);
    // The offer is taken first, so it holds the week's first founder slot.
    expect(founder[0].input.link).toBe('https://www.caremetricintel.com/county-report?utm_source=linkedin&utm_medium=social&utm_campaign=social-intel&utm_content=post');
    expect(founder[1].input.link).toBeUndefined();
    expect(founder[1].input.message).toBe('Home health agency leaders, which referral source did you see twice last month?\n\n#HomeHealth');
  });

  // Codex on #489: with spares, an offer written after the week's number of tips was dropped and no post carried the link.
  it('keeps the week\'s offer when the spares come before it, and passes the link on when the checks refuse it', async () => {
    const offerText = 'Hospice marketers, the free county report shows who serves your county. Get your free county report.';
    const offer = { ...founderDraft(4, offerText), pillar: 'offer', audience: 'hospice agencies', linkId: 'intel-county-report' };
    const linkedin = linkedinOf({ configured: { page: true, ads: true, member: true }, member: vi.fn(async () => 'urn:li:person:founder') });
    const link = 'https://www.caremetricintel.com/county-report?utm_source=linkedin&utm_medium=social&utm_campaign=social-intel&utm_content=post';
    const run = async posts => {
      const h = harness({ model: modelReturning({ posts }), linkedin, settings: { founderPosts: true, founderPostsPerWeek: 2 }, marketed: ['caremetric-intel'] });
      const done = await h.handlers['social.plan'](task('social.plan'), { now });
      return { done, founder: h.store.proposeAction.mock.calls.map(([item]) => item).filter(item => item.kind === 'social.founder_post') };
    };
    const kept = await run([founderDraft(2, texts[0]), founderDraft(3, texts[1]), offer, founderDraft(5, texts[2])]);
    expect(kept.founder.map(item => item.input.link ?? null)).toEqual([link, null]);
    expect(kept.founder[1].input.message.startsWith(texts[0])).toBe(true);
    const long = 'Hospice marketers, the free county report shows which hospitals and physicians in your county send the most patients to hospice and how your agency compares with every other one serving the same county residents. Get your free county report.';
    const refused = await run([founderDraft(2, texts[0]), { ...offer, text: long }, founderDraft(5, texts[2])]);
    expect(refused.done.result.rejected).toMatchObject({ long_sentence: 1 });
    expect(refused.founder.map(item => item.input.link ?? null)).toEqual([link, null]);
    expect(refused.founder[0].input.message.startsWith(texts[0])).toBe(true);
  });

  it('says a post publishes on its own once the owner has handed founder posts over, and still emails them without the founder\'s token', async () => {
    const handedOver = { autonomy: 'act', config: { auto_approve_kinds: ['social.founder_post'] } };
    const h = setup();
    await h.handlers['social.plan'](task('social.plan', { agent: handedOver }), { now });
    const founder = h.store.proposeAction.mock.calls.map(([item]) => item).filter(item => item.kind === 'social.founder_post');
    expect(founder).toHaveLength(2);
    expect(founder[0].preview).toContain('on its own (you handed founder posts over)');
    expect(founder[0].preview).not.toContain('once you approve it');
    const unconnected = setup({ member: false });
    await unconnected.handlers['social.plan'](task('social.plan', { agent: handedOver }), { now });
    expect(unconnected.store.proposeAction.mock.calls.some(([item]) => item.kind === 'social.founder_post')).toBe(false);
    expect(JSON.stringify(unconnected.sent[0].blocks)).toContain('they publish at their time slots on their own instead');
  });

  it('emails them to copy without the founder\'s own token, and writes none while the setting is off', async () => {
    const h = setup({ member: false });
    await h.handlers['social.plan'](task('social.plan'), { now });
    expect(h.store.proposeAction.mock.calls.some(([item]) => item.kind === 'social.founder_post')).toBe(false);
    expect(JSON.stringify(h.sent[0].blocks)).toContain('Posts for your own LinkedIn profile, to copy');
    const off = setup({ founderPosts: false });
    await off.handlers['social.plan'](task('social.plan'), { now });
    expect(JSON.parse(off.model.run.mock.calls[0][1].user).postsToWrite.founder).toBeUndefined();
    expect(off.store.proposeAction.mock.calls.some(([item]) => item.kind === 'social.founder_post')).toBe(false);
  });
});

describe('reach outside cold email (team review 2026-11-17, stage 6)', () => {
  const posts = [
    { platform: 'facebook', product: 'carebase', pillar: 'tip', day: 2, text: 'Annual training hours piling up? Keep each staff member\'s training in one place.', linkId: 'carebase-training-requirements', hashtags: ['PersonalCareHome'] },
    { platform: 'linkedin', product: 'caremetric-intel', pillar: 'capability', audience: 'hospice agencies', day: 2, text: 'Hospice marketing teams: CareMetric Intel keeps outreach, follow-up and recorded referrals in one place.', linkId: 'intel-home', hashtags: ['HomeHealth'] },
  ];
  const reachHarness = ({ refusals = null, leads = null, settings = {}, ...over } = {}) => {
    const h = harness({ settings: { reach: true, ...settings }, ...over });
    if (refusals) h.store.adsPlatformRefusals = vi.fn(async () => refusals);
    h.store.socialPostLeads = vi.fn(async () => leads ?? { posts: [], interested: 0, interestedOnAds: 0 });
    h.store.socialInterestRecord = vi.fn(async () => true);
    return h;
  };

  it('gives each post its own utm_content, and posts on Facebook as a photo with the link in its text', async () => {
    const h = reachHarness({ model: modelReturning({ posts: [posts[0]] }) });
    await h.handlers['social.plan'](task('social.plan'), { now });
    const facebook = h.store.proposeAction.mock.calls[0][0];
    const link = 'https://cmcarebase.com/pa-training-requirements?utm_source=facebook&utm_medium=social&utm_campaign=social-carebase&utm_content=post-20261109-facebook-1';
    expect(facebook.input).toMatchObject({ platform: 'facebook', link, imageUrl: 'https://cdn.example.com/brand-1.jpg', utmContent: 'post-20261109-facebook-1' });
    expect(facebook.input.message).toContain(link);
  });

  it('without the feature, every post keeps utm_content=post and Facebook keeps its link card', async () => {
    const h = harness({ model: modelReturning({ posts: [posts[0]] }) });
    await h.handlers['social.plan'](task('social.plan'), { now });
    const facebook = h.store.proposeAction.mock.calls[0][0];
    expect(facebook.input).toMatchObject({ imageUrl: null });
    expect(facebook.input.link).toMatch(/utm_content=post$/);
    expect(facebook.input).not.toHaveProperty('utmContent');
  });

  it('uses an approved creative\'s id as the post\'s utm_content, so its leads count for the creative', async () => {
    const asset = { id: '0f8a5b1c-1111-4111-8111-111111111111', kind: 'static', placement: 'meta.feed_square', token: 'a'.repeat(64), overlay: {} };
    const creative = { approved: vi.fn(async ({ platform }) => (platform === 'meta' ? [asset] : [])) };
    const h = reachHarness({ model: modelReturning({ posts: [posts[0]] }), creative });
    await h.handlers['social.plan'](task('social.plan'), { now });
    expect(h.store.proposeAction.mock.calls[0][0].input).toMatchObject({ creativeAssetId: asset.id, utmContent: asset.id, imageUrl: `https://help.caremetric.ai/api/creative/a/${'a'.repeat(64)}.png` });
  });

  it('emails LinkedIn posts to paste while LinkedIn refuses the team, instead of queueing them to fail', async () => {
    const refusals = { refusals: [{ platform: 'linkedin', code: 'linkedin_permission', at: '2026-11-08T12:00:00Z' }], reconnected: {} };
    const h = reachHarness({ model: modelReturning({ posts }), linkedin: linkedinOf(), refusals });
    const outcome = await h.handlers['social.plan'](task('social.plan'), { now });
    expect(h.store.proposeAction.mock.calls.map(call => call[0].input.platform)).toEqual(['facebook']);
    expect(outcome.result).toMatchObject({ linkedin: 1, linkedinRefused: true });
    const blocks = JSON.stringify(h.sent[0].blocks);
    expect(blocks).toContain('LinkedIn is refusing the team');
    expect(blocks).toContain('utm_content=post-20261109-linkedin-1');
    // Reconnected since: proposed as before.
    const back = reachHarness({ model: modelReturning({ posts }), linkedin: linkedinOf(), refusals: { ...refusals, reconnected: { linkedin: '2026-11-09T00:00:00Z' } } });
    await back.handlers['social.plan'](task('social.plan'), { now });
    expect(back.store.proposeAction.mock.calls.map(call => call[0].input.platform)).toEqual(['facebook', 'linkedin']);
  });

  it('tells the plan which recent posts brought leads', async () => {
    const model = modelReturning({ posts: [posts[0]] });
    const leads = { posts: [{ content: 'post-20261102-facebook-1', leads: 2, platform: 'facebook', pillar: 'tip', firstLine: 'Training hours piling up?' }, { content: 'post-x', leads: 1 }], interested: 0 };
    const h = reachHarness({ model, leads });
    await h.handlers['social.plan'](task('social.plan'), { now });
    expect(h.store.socialPostLeads).toHaveBeenCalledWith('2026-10-12T13:15:00.000Z');
    expect(JSON.parse(model.run.mock.calls[0][1].user).postsThatBroughtLeads).toEqual([{ platform: 'facebook', pillar: 'tip', leads: 2, text: 'Training hours piling up?' }]);
  });

  it('records an interested or pricing comment once and tells the owner with its link, never its words', async () => {
    const reply = { intent: 'pricing', possiblePhi: false, needsOwner: true, hide: false, product: 'carebase', reply: '' };
    const h = reachHarness({ model: modelReturning(reply), customerTextToAi: true });
    const payload = { platform: 'facebook', kind: 'comment', id: '1_10', parentId: '1111_1', url: 'https://facebook.com/c/10', ad: true };
    await h.handlers['social.interaction'](task('social.interaction', { payload }), { now });
    expect(h.store.socialInterestRecord).toHaveBeenCalledWith({ platform: 'facebook', itemId: '1_10', url: 'https://facebook.com/c/10', product: 'carebase', intent: 'pricing', ad: true });
    const alert = h.sent.find(item => item.dedupeKey === 'social:interest:facebook:1_10');
    expect(alert.subject).toBe('A price question on Facebook (on an ad)');
    expect(alert.body).toContain('https://facebook.com/c/10');
    expect(alert.body).not.toContain(canary);
    // Already recorded: no second alert.
    h.store.socialInterestRecord.mockResolvedValue(false);
    await h.handlers['social.interaction'](task('social.interaction', { payload }), { now });
    expect(h.sent.filter(item => item.dedupeKey === 'social:interest:facebook:1_10')).toHaveLength(1);
  });

  it('reads comments on Meta ads only with the switch, and carries the ad mark to the comment\'s task', async () => {
    const meta = metaOf({ recentInbox: vi.fn(async () => [{ platform: 'facebook', kind: 'comment', id: '1_77', parentId: '1111_9', url: null, ad: true }]) });
    const h = reachHarness({ meta, settings: { adComments: true } });
    await h.handlers['social.inbox'](task('social.inbox'), { now });
    expect(meta.recentInbox).toHaveBeenCalledWith(expect.objectContaining({ adComments: true }));
    expect(h.store.enqueue.mock.calls[0][3].payload).toMatchObject({ id: '1_77', ad: true });
    const off = reachHarness({ meta: metaOf() });
    await off.handlers['social.inbox'](task('social.inbox'), { now });
    expect(off.meta.recentInbox.mock.calls[0][0]).not.toHaveProperty('adComments');
  });

  it('counts what the week\'s posts brought in the weekly report', async () => {
    const h = reachHarness({ leads: { posts: [{ content: 'post-a', leads: 2 }, { content: 'post-b', leads: 1 }], interested: 4, interestedOnAds: 1 } });
    const outcome = await h.handlers['social.report'](task('social.report', { sourceKind: 'owner' }), { now });
    expect(outcome.result).toMatchObject({ postLeads: 3, interested: 4 });
    expect(h.sent[0].body).toContain('They brought 3 website leads, and 4 comments or messages read as interest or a price question.');
  });
});
