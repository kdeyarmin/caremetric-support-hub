/**
 * The Creative Director's work. Nothing here publishes, posts or spends: every handler drafts, renders, checks and proposes, and the owner
 * (or, once a kind of work is handed over after its supervised week, the agent it is trusted to) approves. Times are Eastern.
 *
 * - `creative.plan` (08:30 each morning, and as soon as the Social Media Manager's weekly plan is written): turns marketing plan output
 *   with no creative yet (this week's social posts, the Marketing Manager's approved content briefs) into briefs, one per product and
 *   pillar, and queues a `creative.request` for each.
 * - `creative.request` (one per brief: the plan's, the owner's New brief form, a winner's refresh, or a rejection note's revision):
 *   writes the concept and final copy on the quality tier and two to four more variants on the draft tier, checks every word, and stores
 *   the drafts, one per variant and placement.
 * - `creative.render` (every 10 minutes): proposes rendered assets, collects finished HeyGen renders, and renders drafts (static images and
 *   videos), at most Settings → Creative → "Most renders a day" (default 40), each in its product's brand theme (themes.mjs) with the owner's brand
 *   kit on top. Each finished asset is checked in full (compliance.mjs, specs.mjs), its colors against the brand among the rest: a blocked one
 *   is never shown to the owner; one that passes is proposed for approval, with its warnings if it has any.
 * - `creative.refresh` (09:30, once a week, after the Social Media Manager's report): reads the ad results, joined to assets by
 *   utm_content, proposes retiring tired creative and queues new variants of the winners.
 * - `creative.report` (09:45, once a week): the scorecard by asset (ad results and website leads by utm_content), the learnings it supports
 *   (saved for future briefs and the morning brief), and Intel's week by intended market and by ad campaign, with what names no asset or
 *   more than one market said as such (#368), emailed to the owner.
 *
 * Only products the team markets (marketing.mjs) get creative. Nothing another person wrote reaches the model or a stored record.
 */
import { weekStart, easternDate } from '../accounts/week.mjs';
import { marketedNow, markets } from '../marketing.mjs';
import { delivered } from '../notify.mjs';
import { reviewImage } from './vision.mjs';
import { legacyCreativeReviewFeature, reviewLegacyCreative } from './legacy-review.mjs';
import { dueMoment, permanent, plural, recordRun } from '../tasks/shared.mjs';
import { catalogBlocks, focusFor } from '../content/features.mjs';
import { badgeText, checkAudience, checkCopy, checkData, checkPlatform, checkText, checkVideo, checkVisual, outdatedTerms, termsHold, verdictOf, withoutFigure } from './compliance.mjs';
import { audienceTarget } from '../content/audience.mjs';
import { adImagePlacements } from '../social/content.mjs';

import { withFacts } from './data.mjs';
import {
  audienceFor, namedSegment, segmentFor,
  briefUserMessage, chooseVariants, conceptPromptVersion, conceptSchema, conceptSystem, landingFor, normalizeVariant, planPlacements, rewritePromptVersion,
  rewriteUserMessage, variantsPromptVersion, variantsSchema, variantsSystem,
} from './copy.mjs';
import { heygenScript } from './heygen.mjs';
import { videoRoute } from './narration.mjs';
import { productNames } from './layouts.mjs';
import { offerFor } from './offers.mjs';
import { campaignResults, fatigueReason, joinResults, learningsFrom, marketNames, marketResults, refreshPlan, scorecard } from './performance.mjs';
import { renderStatic } from './render.mjs';
import { placements, videoLengths } from './specs.mjs';
import { captionsVtt, mp4Info, renderVideo } from './video.mjs';
import { effectiveKit } from './themes.mjs';

export const creativeProducts = Object.freeze(['carebase', 'caremetric-intel']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const day = 86_400_000;
const modelAttempts = 3;
const legacyAssetDeferrals = new Set(['not_legacy_review', 'file_unavailable', 'file_changed', 'layout_context_changed', 'layout_context_unavailable', 'image_too_large']);
const platformNames = { meta: 'Meta', linkedin: 'LinkedIn', google: 'Google display', youtube: 'YouTube' };
export const creativeGoals = {
  tip: 'Earn attention with a practical tip and send people to the product page', capability: 'Show one capability and drive free-trial starts',
  engagement: 'Build familiarity with the product among the people it is for', offer: 'Drive paid activations with the offer the fact sheet lists for this product, or its free trial when it lists none',
  resource: 'Send people to a useful resource page',
  data: 'Share one piece of Medicare data news and send people to the free county report',
};
const socialPlatform = { facebook: 'meta', instagram: 'meta', linkedin: 'linkedin' };
// A used-up budget waits for the next Eastern day, which is when the budget starts again.
const nextBudgetDay = (task, moment) => {
  const start = new Date(task.budget?.dayStart ?? NaN);
  return Number.isNaN(start.getTime()) ? new Date(moment.getTime() + day) : new Date(start.getTime() + day + 5 * 60_000);
};
const aborted = () => Object.assign(new Error('The agent task is no longer running.'), { code: 'task_cancelled' });

// A brief has one drafting task. Temporary configuration or provider failures must keep that task
// queued; completing it leaves the brief open forever because plan inputs already exclude it.
export const deferCreativeRequest = (reason, briefId, moment = new Date()) => ({ status: 'queued',
  retryAt: new Date(moment.getTime() + 30 * 60_000), result: { deferred: reason, ...(briefId ? { briefId } : {}) } });

/**
 * The copy rules for one asset's words, the same when it is drafted and when it is rendered. A county snapshot (`facts`, data.mjs) is
 * read without its code-printed figure and alt text, and the figure is checked against the data instead.
 */
export function copyFindings({ product, platform, copy, offerCode = null, kit = {}, facts = null }) {
  if (!facts?.stat) return checkCopy({ product, platform, copy, offerCode, brandKit: kit });
  return [...checkCopy({ product, platform, copy: withoutFigure(copy, facts), offerCode, brandKit: kit }), ...checkData({ copy, facts })];
}

/**
 * @param {object} options
 * @param {object} options.settings { dailyRenderCap, videoProvider: 'internal' | 'heygen' | 'narrated' | 'hybrid' }
 * @param {object} [options.heygen] heygen.mjs client (used only when the provider is heygen and it is configured)
 * @param {object} [options.meta] @param {object} [options.linkedin] the Social Media Manager's clients, read for ad results
 */
export function creativeHandlers({ store, notifier, model = null, meta = null, linkedin = null, heygen = null, narrator = null, settings = {}, publicOrigin = null, marketed = null, features = null,
  renderBudgetMs = 150_000, log = line => console.warn(line) }) {
  // Read on each run: the cap and the video provider are Hub settings (Settings → Creative) that change without a restart.
  const capNow = () => (Number.isInteger(settings.dailyRenderCap) && settings.dailyRenderCap >= 0 ? settings.dailyRenderCap : 40);
  // Settings → Creative: the vision review and the least score it lets through without a warning. On without a model, an image is shown
  // with a warning that it was not reviewed, never passed unseen (so it is never approved on its own).
  const visionNow = () => settings.visionReview === true;
  // Settings → Creative → Weeks of creative to keep ready (0 to 8, default 2; AI workforce review, 2026-12-09).
  const stockWeeksNow = () => (Number.isInteger(settings.stockWeeks) && settings.stockWeeks >= 0 && settings.stockWeeks <= 8 ? settings.stockWeeks : 2);
  const visionMinScore = () => (Number.isInteger(settings.visionMinScore) && settings.visionMinScore >= 1 && settings.visionMinScore <= 5 ? settings.visionMinScore : 3);
  const offeredNow = async () => { const list = await marketedNow(marketed); return creativeProducts.filter(product => markets(list, product)); };
  // Ad copy the public reads: high effort unless the agent's own setting says otherwise.
  const effort = task => (['low', 'medium', 'high'].includes(task.agent?.config?.effort) ? task.agent.config.effort : 'high');
  const origin = /^https:\/\//i.test(publicOrigin ?? '') ? publicOrigin.replace(/\/+$/, '') : null;
  const routeFor = (kit, asset) => videoRoute(settings.videoProvider, asset, heygen?.configured === true && Boolean(kit?.videoAvatarId) && Boolean(kit?.videoVoiceId));
  // When the image review last found the budget spent (the agent's day or the team's month): until the next budget day, no new render
  // starts while the review is on, since an image the review cannot look at is never used (AI workforce review, 2026-12-09: four images
  // were rendered and blocked on December 5 only because the review had no budget left). Held in this process; a restart costs one render.
  let reviewBudgetBackAt = 0;

  async function runModel(task, request, signal) {
    try {
      return await model.run(task, request, { signal });
    } catch (error) {
      if (signal?.aborted || (error?.transient === true && (task.attempts ?? 1) < modelAttempts)) throw error;
      return { outcome: 'unavailable', code: /^[a-z][a-z_]{0,59}$/.test(error?.code ?? '') ? error.code : 'ai_error' };
    }
  }

  /**
   * Proposes a rendered asset: one that passed is approved on its own while the owner's "Creative approvals" step is automatic.
   * `counts.waiting` counts the proposals the owner would still have to decide.
   */
  async function propose(task, asset, verdict, counts = null) {
    const spec = placements[asset.placement];
    const lines = [
      `${platformNames[asset.platform]} ${spec?.label ?? asset.placement} for ${productNames[asset.product]} (${asset.width} x ${asset.height}${asset.kind === 'video' ? `, ${Number(asset.durationSeconds ?? 0).toFixed(1)}-second video` : ''}), variant ${asset.variantLabel}, ${asset.hookType} hook.`,
      `Compliance: ${badgeText(verdict)}.${verdict.reasons.length ? ` ${verdict.reasons.map(reason => reason.message).join(' ')}` : ''}`,
      '', `Headline: ${asset.headline}`, `Primary text: ${asset.primaryText}`, ...(asset.description ? [`Description: ${asset.description}`] : []), `Call to action: ${asset.cta}`,
      ...(asset.landingUrl ? [`Landing page: ${asset.landingUrl}`] : []),
      ...(origin ? ['', `See it on the Creative screen: ${origin}/admin/creative?asset=${asset.id}`] : []),
      '', 'Approving hands it to the Social Media Manager. Rejecting with a note asks for a revision.',
    ];
    try {
      const proposal = await store.proposeAction({ taskId: task.id, kind: verdict.verdict === 'pass' ? 'creative.asset' : 'creative.asset_review', targetKind: 'creative_asset',
        targetId: asset.id, preview: lines.join('\n').slice(0, 6000),
        input: { assetId: asset.id, product: asset.product, platform: asset.platform, placement: asset.placement, kind: asset.kind, compliance: verdict.verdict, headline: String(asset.headline).slice(0, 200) } });
      if (!proposal) return false;
      await store.creativeAssetProposed(asset.id, proposal.id);
      if (counts && proposal.status === 'proposed') counts.waiting = (counts.waiting ?? 0) + 1;
      return true;
    } catch (error) {
      // An observe-only agent cannot propose: the asset waits, rendered, until the owner lets it.
      if (error?.code === '42501') return false;
      throw error;
    }
  }

  // ---- Plan: marketing plan output becomes briefs -----------------------------------------------------------------------------------
  /**
   * Images waiting for the owner with a compliance warning, whose proposal expires within two days (reach, team review 2026-11-17, stage 6):
   * such an image is never approved on its own, and it lapsed after seven days unseen. Listed once a day; nothing when there are none.
   */
  async function tellExpiring(task, moment) {
    if (typeof store.creativeExpiringWarnings !== 'function' || !notifier) return 0;
    let list;
    try { list = await store.creativeExpiringWarnings(48); }
    catch (error) { if (error?.transient) throw error; log(JSON.stringify({ event: 'hub_creative_expiring_unread', code: codeOf(error) })); return 0; }
    if (!Array.isArray(list) || !list.length) return 0;
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const rows = list.map(item => [`${productNames[item.product] ?? item.product}, ${String(item.placement ?? '').replace(/[._]/g, ' ')}${item.headline ? `: ${item.headline}` : ''}`, `expires ${fmt.format(new Date(item.expiresAt))}`]);
    try {
      await notifier.send({ severity: 'warning', subject: `${plural(list.length, 'image')} with a warning ${list.length === 1 ? 'expires' : 'expire'} soon`,
        body: `${plural(list.length, 'image')} the Creative Director made ${list.length === 1 ? 'is' : 'are'} waiting for you with a compliance warning, and ${list.length === 1 ? 'it expires' : 'they expire'} within two days. An image with a warning is never approved on its own: approve or reject ${list.length === 1 ? 'it' : 'them'} on the Creative screen, or ${list.length === 1 ? 'it lapses' : 'they lapse'}.`,
        blocks: [{ type: 'details', rows }, ...(origin ? [{ type: 'button', label: 'Open the Creative screen', url: `${origin}/admin/creative` }] : [])],
        dedupeKey: `creative:expiring:${easternDate(moment)}`, agentKey: task.agentKey, taskId: task.id, attention: 'decision' });
    } catch { log(JSON.stringify({ event: 'hub_creative_expiring_unsent' })); }
    return list.length;
  }

  async function plan(task, { now = () => new Date() } = {}) {
    const expiring = await tellExpiring(task, now());
    if (!model?.configured) return { result: { skipped: 'model_not_configured', ...(expiring ? { expiring } : {}) } };
    if (task.agent?.autonomy === 'observe') return { result: { skipped: 'observe_only' } };
    const offered = await offeredNow();
    if (!offered.length) return { result: { skipped: 'no_marketed_product' } };
    const week = weekStart(dueMoment(task) ?? now());
    // A story post reuses an approved story image: it is no plan for new creative.
    const inputs = (await store.creativePlanInputs(7)).filter(item => offered.includes(item.product) && item.pillar !== 'story');
    const groups = new Map();
    for (const item of inputs) {
      // A week's Intel posts of one pillar are one brief per kind of organization they name, so the creative is for the readers its posts are
      // for (until December 5, 2026 one brief took every tip post, and the first kind its joined text named, usually home health).
      const segment = item.source === 'social.plan' ? namedSegment(item.product, item.text) : null;
      const key = item.source === 'social.plan' ? `social:${item.product}:${item.pillar ?? 'tip'}${segment ? `:${segment}` : ''}:${week}` : `growth:${item.ref}`;
      groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    let created = 0, stocked = 0;
    // Enough approved creative ready (AI workforce review, 2026-12-09: 183 assets made in two weeks, 10 used): the week's posts take
    // approved creative first (social/tasks.mjs), so a brief of the week's posts is opened only while what is ready for each of its
    // platforms covers less than the setting's weeks of that platform's planned posts this week (with 0 weeks, only when none is ready).
    // The planner reads at most 20 approved assets a product and platform, so no more than 20 are ever asked for.
    const weeks = stockWeeksNow();
    const weekly = new Map();
    for (const item of inputs) {
      const platform = item.source === 'social.plan' ? socialPlatform[item.platform] : null;
      if (platform) weekly.set(`${item.product}:${platform}`, (weekly.get(`${item.product}:${platform}`) ?? 0) + 1);
    }
    const ready = new Map();
    const readyFor = async (product, platform) => {
      const key = `${product}:${platform}`;
      if (!ready.has(key)) {
        let count = 0;
        try {
          if (typeof store.creativeApproved === 'function') {
            // What a week's post can take: a feed image of that platform (social/tasks.mjs, approvedImages), never a story image or a video.
            count = (await store.creativeApproved({ product, platform, limit: 20 })).filter(asset => /^[0-9a-f]{64}$/.test(asset.token ?? '')
              && asset.kind === 'static' && (adImagePlacements[platform] ?? []).includes(asset.placement) && termsHold(asset)).length;
          }
        } catch (error) {
          if (error?.transient) throw error;
          log(JSON.stringify({ event: 'hub_creative_stock_unread', code: codeOf(error) }));
        }
        ready.set(key, count);
      }
      return ready.get(key);
    };
    const covered = async (product, platforms) => {
      for (const platform of platforms) {
        const wanted = Math.min(20, Math.max(1, weeks * (weekly.get(`${product}:${platform}`) ?? 1)));
        if (await readyFor(product, platform) < wanted) return false;
      }
      return true;
    };
    // Intel's briefs take turns across the kinds of organization it is for (a plan item that names one keeps it): the turn starts from the
    // week, so successive weeks begin with a different one.
    const chosen = [...groups].slice(0, 4);
    const textOf = items => items.map(item => item.text).join(' ');
    let turn = Math.floor(Date.parse(week) / (7 * day));
    // The segments plan items name are taken first, so a brief that takes its turn does not repeat one.
    const used = new Set(chosen.map(([, items]) => namedSegment(items[0].product, textOf(items))).filter(Boolean));
    // Each brief also leads with one part of what its product does (the site's "why it matters" pillars): the one its plan text is about,
    // else the next in turn, so the week's briefs show different features rather than territory analysis every time.
    const focused = new Set();
    let focusTurn = turn;
    for (const [key, items] of chosen) {
      const first = items[0];
      const pillar = creativeGoals[first.pillar] ? first.pillar : 'tip';
      const platforms = [...new Set(items.map(item => socialPlatform[item.platform]).filter(Boolean))];
      // Only the briefs of the week's posts wait for stock to run down; an approved content brief (an ad) is always made.
      if (first.source === 'social.plan' && await covered(first.product, platforms.length ? platforms : ['meta', 'linkedin'])) { stocked += 1; continue; }
      const segment = segmentFor(first.product, textOf(items), turn, used);
      if (segment) { used.add(segment); turn += 1; }
      const focus = focusFor(first.product, textOf(items), focusTurn, focused);
      if (focus) { focused.add(focus.title); focusTurn += 1; }
      const brief = {
        product: first.product, goal: creativeGoals[pillar], audience: audienceFor(first.product, segment), offerCode: pillar === 'offer' && offerFor('FOUNDERS75')?.products.includes(first.product) ? 'FOUNDERS75' : null,
        platforms: platforms.length ? platforms : ['meta', 'linkedin'], formats: ['capability', 'offer'].includes(pillar) ? ['static', 'video'] : ['static'], videoLengths: ['15s'],
        angle: `${focus ? `Feature focus: ${focus.title} (${focus.area}). ` : ''}From the ${first.source === 'social.plan' ? `week's ${pillar} posts` : 'approved content brief'}: ${items.map(item => item.text).join(' / ')}`.slice(0, 500),
        source: first.source === 'social.plan' ? 'social.plan' : 'growth.plan', planRef: first.ref, requestKey: `plan:${key}`,
      };
      const saved = await store.creativeBriefCreate(brief);
      if (saved?.created) {
        created += 1;
        await store.enqueue(task.agentKey, 'creative.request', `creative:brief:${saved.id}`, { payload: { briefId: saved.id }, priority: 5, sourceKind: 'agent', sourceRef: 'creative.plan' });
      }
    }
    await recordRun({ store, log }, task, { promptVersion: 'creative-plan.1', summary: `Read ${plural(inputs.length, 'plan item')} and opened ${plural(created, 'creative brief')}`
      + `${stocked ? `; ${plural(stocked, 'brief')} not opened because enough approved creative is ready` : ''}.` });
    return { result: { week, inputs: inputs.length, briefs: created, ...(stocked ? { stocked } : {}) } };
  }

  const codeOf = error => (/^[a-z][a-z_]{0,59}$/.test(error?.code ?? '') ? error.code : 'store_error');

  // ---- Request: one brief becomes checked drafts -------------------------------------------------------------------------------------
  async function request(task, { now = () => new Date(), signal } = {}) {
    const briefId = task.payload?.briefId;
    if (typeof briefId !== 'string' || !uuid.test(briefId)) throw permanent('invalid_payload');
    const context = await store.creativeBriefContext(briefId);
    if (!context) return { result: { skipped: 'brief_missing' } };
    const brief = context.brief;
    if (['done', 'cancelled', 'skipped'].includes(brief.status)) return { result: { skipped: 'already_drafted', briefId } };
    if (!model?.configured) return deferCreativeRequest('model_not_configured', briefId, now());
    if (task.agent?.autonomy === 'observe') return deferCreativeRequest('observe_only', briefId, now());
    if (!(await offeredNow()).includes(brief.product)) {
      await store.creativeBriefFinish(briefId, 'skipped', { reason: 'product_not_marketed' });
      return { result: { skipped: 'product_not_marketed', briefId } };
    }
    const offer = brief.offerCode ? offerFor(brief.offerCode) : null;
    if (brief.offerCode && (!offer || !offer.products.includes(brief.product))) {
      await store.creativeBriefFinish(briefId, 'skipped', { reason: 'offer_not_live' });
      return { result: { skipped: 'offer_not_live', briefId } };
    }
    await store.creativeBriefFinish(briefId, 'drafting', null);
    const kit = context.brandKit ?? {};
    const screenshots = Array.isArray(kit.screenshots) ? kit.screenshots : [];
    const user = briefUserMessage(context, { screenshots });
    const moment = now();
    // The product's own catalog follows the prompt as its own cached block.
    const system = [{ text: conceptSystem, cache: true }, ...catalogBlocks([brief.product])];
    const concept = await runModel(task, { promptVersion: conceptPromptVersion, tier: 'quality', system, user, schema: conceptSchema,
      maxTokens: 4000, effort: effort(task), describe: output => `Wrote a ${output.hero.hook} concept (${output.hero.layout} layout) for a ${productNames[brief.product]} brief.` }, signal);
    if (concept.outcome === 'budget_exhausted') { await store.creativeBriefFinish(briefId, 'open', null); return { status: 'queued', retryAt: nextBudgetDay(task, moment), result: { deferred: 'budget', briefId } }; }
    if (concept.outcome !== 'completed') {
      await store.creativeBriefFinish(briefId, 'open', null);
      const reason = concept.code ?? concept.outcome;
      if (concept.outcome === 'unavailable') return deferCreativeRequest(reason, briefId, moment);
      // A refusal or invalid answer is visible as failed work, never a successfully completed brief.
      return { status: 'failed', errorCode: reason, result: { skipped: reason, briefId } };
    }
    if (signal?.aborted) throw aborted();
    // A county snapshot is drawn as its figure, whatever layout the model chose (data.mjs).
    const facts = brief.facts?.stat ? brief.facts : null;
    // Whom the brief is for: every variant's kicker names it, and its copy must too (checkAudience).
    const target = audienceTarget(brief.product, brief.audience);
    const hero = withFacts({ ...normalizeVariant(concept.output.hero, { screenshots, offer, target }), concept: String(concept.output.concept.bigIdea ?? '').slice(0, 500) }, facts);
    // The variants are four of the five ads the owner sees, so they are written on the top tier like the concept (the draft tier until
    // December 2, 2026).
    const more = await runModel(task, { promptVersion: variantsPromptVersion, tier: 'quality', system: [{ text: variantsSystem, cache: true }, ...catalogBlocks([brief.product])], schema: variantsSchema, maxTokens: 5000, effort: effort(task),
      user: JSON.stringify({ ...JSON.parse(user), concept: concept.output.concept, hero: concept.output.hero, variantsWanted: 4 }),
      describe: output => `Wrote ${plural(output.variants.length, 'variant')} of the concept.` }, signal);
    if (more.outcome === 'budget_exhausted') { await store.creativeBriefFinish(briefId, 'open', null); return { status: 'queued', retryAt: nextBudgetDay(task, moment), result: { deferred: 'budget', briefId } }; }
    if (signal?.aborted) throw aborted();
    const others = more.outcome === 'completed' ? (more.output.variants ?? []).map(raw => withFacts({ ...normalizeVariant(raw, { screenshots, offer, target }), concept: hero.concept }, facts)) : [];
    let chosen = chooseVariants(hero, others);
    const provider = 'internal';
    // A county snapshot goes to the page its facts name (Intel's free county report); other briefs to the concept's choice.
    const landingBase = landingFor(brief.product, facts?.landing ?? concept.output.concept.landingPageId);
    const checked = variants => planPlacements({ brief, variants, landingBase, provider }).map(row => {
      const copy = { layout: row.layout, headline: row.headline, primaryText: row.primaryText, description: row.description, cta: row.cta, altText: row.altText, overlay: row.overlay };
      return { ...row, provider: row.kind === 'video' && routeFor(kit, row) === 'heygen' ? 'heygen' : 'internal', compliance: verdictOf([...copyFindings({ product: brief.product, platform: row.platform, copy, offerCode: brief.offerCode, kit, facts }), ...checkText(row.platform, copy),
        ...checkAudience({ copy, target })]) };
    });
    const blockedRows = (rows, hook) => rows.filter(row => row.hookType === hook && row.compliance.verdict === 'block');
    let rows = checked(chosen);
    // One rewrite before giving up (AI workforce review, 2026-12-09): the variants a check blocked go back once, each with the checks' own
    // words for what it failed. A rewrite replaces its variant only when none of its placements is blocked; no answer, a refusal or no
    // budget left keeps the first result, so a brief is never held back by its rewrite.
    let rewritten = 0;
    const failing = chosen.map(variant => ({ variant, problems: blockedRows(rows, variant.hook).flatMap(row => row.compliance.reasons.filter(item => item.level === 'block').map(item => item.message)) }))
      .filter(item => item.problems.length);
    if (failing.length) {
      const again = await runModel(task, { promptVersion: rewritePromptVersion, tier: 'quality', system: [{ text: variantsSystem, cache: true }, ...catalogBlocks([brief.product])], schema: variantsSchema,
        maxTokens: 5000, effort: effort(task), user: rewriteUserMessage(user, concept.output.concept, failing),
        describe: output => `Rewrote ${plural(output.variants.length, 'variant')} the checks blocked.` }, signal);
      if (signal?.aborted) throw aborted();
      if (again.outcome === 'completed') {
        const fixes = new Map();
        for (const raw of again.output.variants ?? []) {
          const fixed = withFacts({ ...normalizeVariant(raw, { screenshots, offer, target }), concept: hero.concept }, facts);
          if (fixed.headline && failing.some(item => item.variant.hook === fixed.hook) && !fixes.has(fixed.hook)) fixes.set(fixed.hook, fixed);
        }
        const tried = chosen.map(variant => (fixes.has(variant.hook) ? { ...fixes.get(variant.hook), label: variant.label } : variant));
        const triedRows = checked(tried);
        const kept = tried.map((variant, index) => (fixes.has(variant.hook) && !blockedRows(triedRows, variant.hook).length ? variant : chosen[index]));
        rewritten = kept.filter((variant, index) => variant !== chosen[index]).length;
        if (rewritten) { chosen = kept; rows = checked(chosen); }
      }
    }
    const saved = rows.length ? await store.creativeDraftsSave(briefId, task.id, rows) : [];
    const blocked = rows.filter(row => row.compliance.verdict === 'block').length;
    await store.creativeBriefFinish(briefId, 'done', { variants: chosen.length, drafts: rows.length - blocked, blocked, ...(rewritten ? { rewritten } : {}) });
    if (rows.length > blocked) await store.enqueue(task.agentKey, 'creative.render', `creative:render:${briefId}`, { priority: 4, sourceKind: 'agent', sourceRef: 'creative.request' });
    return { result: { briefId, variants: chosen.length, drafts: rows.length - blocked, blocked, saved: saved.length, provider, ...(rewritten ? { rewritten } : {}) } };
  }

  // ---- Render ----------------------------------------------------------------------------------------------------------------------
  async function brandFiles(asset, kit) {
    const files = {};
    if (kit.logoFileId) {
      const bytes = await store.creativeBrandFile(kit.logoFileId);
      if (bytes) files.logo = { bytes, type: 'image/png' };
    }
    const shots = Array.isArray(kit.screenshots) ? kit.screenshots : [];
    const wanted = asset.overlay?.screenshotId || (asset.kind === 'video' && asset.hookType === 'demo' ? shots[0]?.id : null);
    const shot = shots.find(item => item.id === wanted);
    if (shot) {
      const bytes = await store.creativeBrandFile(shot.id);
      // Only a screenshot the owner attested is kept on the brand kit at all (the database refuses any other).
      if (bytes) files.screenshots = { [shot.id]: { bytes, type: shot.contentType ?? 'image/png', attested: true } };
    }
    return files;
  }
  const contentOf = asset => ({ headline: asset.headline, primaryText: asset.primaryText, description: asset.description, cta: asset.cta, altText: asset.altText, overlay: asset.overlay ?? {} });
  // A stat image from a county snapshot carries its brief's data (data.mjs); any other asset has none.
  async function factsOf(asset) {
    if (asset.layout !== 'stat' || typeof asset.briefId !== 'string' || !uuid.test(asset.briefId)) return null;
    const context = await store.creativeBriefContext(asset.briefId);
    return context?.brief?.facts?.stat ? context.brief.facts : null;
  }

  async function renderOne(task, asset, signal, counts = null, now = () => new Date()) {
    const kit = asset.brandKit ?? {};
    const content = contentOf(asset);
    // The same checks the draft passed: a county snapshot's figure against its data, the copy rules on the words around it (review
    // 2026-11-17: the render used to read the code-printed figure as an unlisted number and block every snapshot).
    const findings = copyFindings({ product: asset.product, platform: asset.platform, copy: { ...content, layout: asset.layout }, offerCode: asset.offerCode, kit, facts: await factsOf(asset) });
    if (findings.some(item => item.level === 'block')) {
      await store.creativeRenderFinish(asset.id, 'blocked', null, null, verdictOf(findings), {});
      return 'blocked';
    }
    let file;
    let type;
    let report = null;
    const meta = { provider: 'internal' };
    const mode = settings.videoProvider;
    const route = asset.kind === 'video' ? routeFor(kit, asset) : 'internal';
    const narrated = route === 'narrated';
    try {
      const files = await brandFiles(asset, kit);
      if (asset.kind === 'static') {
        const out = await renderStatic({ layout: asset.layout, width: asset.width, height: asset.height, product: asset.product, content, kit, files });
        findings.push(...checkVisual(out.report), ...checkPlatform({ placement: asset.placement, width: out.width, height: out.height, bytes: out.png.length, contentType: 'image/png', copy: content }));
        file = out.png; type = 'image/png'; report = out.report;
      } else if (route === 'heygen') {
        const seconds = videoLengths[asset.lengthKey]?.target ?? 15;
        const job = await heygen.submit({ script: heygenScript(content, seconds), avatarId: kit.videoAvatarId, voiceId: kit.videoVoiceId, width: asset.width, height: asset.height,
          background: effectiveKit(asset.product, kit).colors.background, title: `${productNames[asset.product]} ${asset.variantLabel}` }, { signal });
        await store.creativeRenderJob(asset.id, { provider: 'heygen', videoId: job.videoId, submittedAt: new Date().toISOString(), ...(mode === 'hybrid' ? { studioReview: true } : {}) });
        return 'submitted';
      } else {
        if (narrated && narrator?.configured !== true) throw Object.assign(new Error('Narration is not configured.'), { code: 'narration_not_configured' });
        // The database increments renderAttempts at claim time. Do not risk a
        // second paid request after an interrupted or ambiguous first attempt.
        if (narrated && asset.renderAttempts !== 1) throw Object.assign(new Error('Narration already attempted.'), { code: 'narration_retry_refused' });
        if (narrated && kit.captionsDefault === false) throw Object.assign(new Error('Narration requires captions.'), { code: 'narration_captions_required' });
        const out = await renderVideo({ id: asset.id, width: asset.width, height: asset.height, product: asset.product, content, kit, files, lengthKey: asset.lengthKey,
          captions: kit.captionsDefault !== false, signal, narrator: narrated ? narrator : null });
        if (out.narrated) findings.push({ level: 'warn', rule: 'studio_narration_review', message: 'Listen to the AI narration and check its captions and timing before approving this video.' });
        findings.push(...checkVisual(out.report), ...checkVideo({ burned: out.burned, cues: out.cues }),
          ...checkPlatform({ placement: asset.placement, width: out.width, height: out.height, bytes: out.mp4.length, contentType: 'video/mp4', durationSeconds: out.durationSeconds,
            lengthKey: asset.lengthKey, captions: out.burned, copy: content }));
        file = out.mp4; type = 'video/mp4';
        Object.assign(meta, { durationSeconds: Number(out.durationSeconds.toFixed(2)), captions: out.captions });
      }
    } catch (error) {
      if (signal?.aborted) { await store.creativeRenderFinish(asset.id, narrated ? 'failed' : 'retry', null, null, null, { error: 'render_aborted' }).catch(() => {}); throw aborted(); }
      const code = /^[a-z][a-z_]{0,59}$/.test(error?.code ?? '') ? error.code : 'render_failed';
      log(JSON.stringify({ event: 'hub_creative_render_error', asset: asset.id, code }));
      await store.creativeRenderFinish(asset.id, error?.transient || ['renderer_unavailable', 'video_unavailable', 'heygen_unavailable'].includes(code) ? 'retry' : 'failed', null, null, null, { error: code });
      return 'failed';
    }
    let verdict = verdictOf(findings);
    // The vision review (vision.mjs), while it is on: a model looks at a finished image that passed every coded check, before the owner does.
    if (verdict.verdict !== 'block' && asset.kind === 'static' && visionNow()) {
      if (signal?.aborted) throw aborted();
      // An image the model could not look at is never used (vision.mjs). When the budget was what stopped it, the image goes back to the
      // queue, rendered again on a later budget day (its third render that finds no budget fails it, private.creative_render_finish).
      const run = async request => {
        if (!model?.configured) return { outcome: 'unavailable', code: 'model_not_configured' };
        try { return await model.run(task, request, { signal }); }
        catch (error) { if (signal?.aborted) throw aborted(); return { outcome: 'unavailable', code: /^[a-z][a-z_]{0,59}$/.test(error?.code ?? '') ? error.code : 'ai_error' }; }
      };
      const reviewed = await reviewImage({ run, asset, png: file, report, minScore: visionMinScore() });
      if (reviewed.review?.skipped === 'budget_exhausted') {
        reviewBudgetBackAt = nextBudgetDay(task, now()).getTime();
        await store.creativeRenderFinish(asset.id, 'retry', null, null, null, { error: 'review_budget' });
        return 'reviewDeferred';
      }
      verdict = { ...verdictOf([...findings, ...reviewed.findings]), review: reviewed.review };
      if (verdict.verdict === 'block') log(JSON.stringify({ event: 'hub_creative_vision_blocked', asset: asset.id, layout: asset.layout, placement: asset.placement,
        defects: (reviewed.review.defects ?? []).map(item => item.kind) }));
    }
    if (verdict.verdict === 'block') {
      await store.creativeRenderFinish(asset.id, 'blocked', null, null, verdict, {});
      return 'blocked';
    }
    await store.creativeRenderFinish(asset.id, 'ready', file, type, verdict, meta);
    if (signal?.aborted) throw aborted();
    return (await propose(task, { ...asset, durationSeconds: meta.durationSeconds ?? null }, verdict, counts)) ? 'proposed' : 'ready';
  }

  async function collectJobs(task, counts, signal) {
    if (!heygen?.configured) return;
    for (const asset of await store.creativeRenderJobs(5)) {
      signal?.throwIfAborted();
      const job = asset.renderJob ?? {};
      let state;
      try { state = await heygen.status(job.videoId, { signal }); }
      catch (error) { if (error?.transient) continue; await store.creativeRenderFinish(asset.id, 'failed', null, null, null, { error: error?.code ?? 'heygen_failed' }); counts.failed += 1; continue; }
      if (state.state === 'working') {
        if (Date.now() - (Date.parse(job.submittedAt ?? '') || Date.now()) > 3 * 3_600_000) { await store.creativeRenderFinish(asset.id, 'failed', null, null, null, { error: 'heygen_timeout' }); counts.failed += 1; }
        continue;
      }
      if (state.state === 'failed' || !state.url) { await store.creativeRenderFinish(asset.id, 'failed', null, null, null, { error: 'heygen_failed' }); counts.failed += 1; continue; }
      let bytes;
      try { bytes = await heygen.download(state.url, { signal }); }
      catch (error) { if (error?.transient) continue; await store.creativeRenderFinish(asset.id, 'failed', null, null, null, { error: error?.code ?? 'heygen_failed' }); counts.failed += 1; continue; }
      const info = mp4Info(bytes) ?? {};
      const content = contentOf(asset);
      const script = heygenScript(content, videoLengths[asset.lengthKey]?.target ?? 15);
      const verdict = verdictOf([...checkCopy({ product: asset.product, platform: asset.platform, copy: { ...content, overlay: { ...content.overlay, beats: [script] } }, brandKit: asset.brandKit ?? {} }),
        ...checkVideo({ burned: state.captioned, cues: state.captioned ? 1 : 0 }),
        ...(job.studioReview ? [{ level: 'warn', rule: 'studio_presenter_review', message: 'Review the presenter, spoken copy and captions before approving this video.' }] : []),
        ...checkPlatform({ placement: asset.placement, width: info.width, height: info.height, bytes: bytes.length, contentType: 'video/mp4', durationSeconds: info.durationSeconds ?? state.durationSeconds, lengthKey: null, captions: state.captioned, copy: content })]);
      if (verdict.verdict === 'block') { await store.creativeRenderFinish(asset.id, 'blocked', null, null, verdict, {}); counts.blocked += 1; continue; }
      const durationSeconds = Number((info.durationSeconds ?? state.durationSeconds ?? 0).toFixed(2));
      await store.creativeRenderFinish(asset.id, 'ready', bytes, 'video/mp4', verdict, { provider: 'heygen', durationSeconds,
        captions: captionsVtt({ scenes: [{ text: script, start: 0, end: durationSeconds }] }) });
      if (await propose(task, { ...asset, durationSeconds }, verdict, counts)) counts.proposed += 1;
    }
  }

  async function render(task, { now = () => new Date(), signal } = {}) {
    if (task.agent?.autonomy === 'observe') return { result: { skipped: 'observe_only' } };
    const started = Date.now();
    const offered = await offeredNow();
    const counts = { rendered: 0, proposed: 0, blocked: 0, failed: 0, submitted: 0 };
    const cap = capNow();
    // November's stored warnings predate the owner's block-or-note policy. Recheck at most five original PNGs per scheduled sweep;
    // the database compares the action, asset version and file hash before replacing the obsolete proposal. Normal proposal/execution
    // still decides whether a passing asset may be handed over. Neither this step nor its SQL operation publishes anything.
    const legacy = features instanceof Set ? features.has(legacyCreativeReviewFeature) : Array.isArray(features) && features.includes(legacyCreativeReviewFeature);
    if (legacy && task.agent?.autonomy === 'act' && cap > 0 && visionNow() && model?.configured
      && typeof store.creativeLegacyReviews === 'function' && typeof store.creativeLegacyReviewFinish === 'function'
      && typeof store.creativeLegacyReviewDefer === 'function') {
      for (const asset of await store.creativeLegacyReviews(5, offered)) {
        signal?.throwIfAborted();
        if (Date.now() - started >= renderBudgetMs) break;
        const findings = copyFindings({ product: asset.product, platform: asset.platform,
          copy: { ...contentOf(asset), layout: asset.layout }, offerCode: asset.offerCode, kit: asset.brandKit ?? {}, facts: await factsOf(asset) });
        const result = await reviewLegacyCreative({ asset, findings, files: await brandFiles(asset, asset.brandKit ?? {}), minScore: visionMinScore(), run: async request => {
          try { return await model.run(task, request, { signal }); }
          catch (error) { if (signal?.aborted) throw aborted(); return { outcome: 'unavailable', code: error?.code }; }
        } });
        signal?.throwIfAborted();
        if (result.deferred) {
          counts.legacyDeferred = (counts.legacyDeferred ?? 0) + 1;
          // Preserve the asset and record a snapshot-specific backoff, so five persistent failures cannot hide later candidates.
          // Shared reviewer/budget failures stop further model calls; a local file/layout failure only defers this asset.
          if (legacyAssetDeferrals.has(result.deferred)) {
            await store.creativeLegacyReviewDefer(asset.id, asset.actionId, asset.updatedAt, asset.fileSha256, result.deferred);
            continue;
          }
          break;
        }
        const saved = await store.creativeLegacyReviewFinish(asset.id, asset.actionId, asset.updatedAt, asset.fileSha256, result.compliance);
        if (saved?.changed) {
          counts.rechecked = (counts.rechecked ?? 0) + 1;
          if (saved.status === 'blocked') counts.blocked += 1;
        }
      }
    }
    // Images blocked only by checks this release corrects (the first image review, a snapshot's figure read as a number) go back to the
    // queue once (20261117180000_work_recovery.sql); the vision-blocked ones only while the review is on, so none passes unseen.
    if (typeof store.creativeRenderRequeue === 'function') {
      const requeued = Number(await store.creativeRenderRequeue(visionNow())) || 0;
      if (requeued) counts.requeued = requeued;
    }
    await collectJobs(task, counts, signal);
    // Rendered before, not yet proposed (the agent was observing, or proposing failed), with the verdict stored when it rendered: the
    // database hands over only an asset whose stored verdict passed (private.creative_handoff). Since December 2, 2026 a render stores
    // pass or block, never warn; on that day no rendered asset was waiting to be proposed.
    for (const asset of await store.creativeReady(10, offered)) {
      signal?.throwIfAborted();
      if (await propose(task, asset, asset.compliance?.verdict ? asset.compliance : verdictOf([]), counts)) counts.proposed += 1;
    }
    // Every product has its theme, so nothing waits for the owner's brand kit: a blank field uses the theme.
    const ready = offered;
    let renderedToday = 0;
    while (ready.length && Date.now() - started < renderBudgetMs) {
      signal?.throwIfAborted();
      // The review's budget is spent until the next budget day: render nothing it would have to look at (videos wait with the images).
      if (visionNow() && now().getTime() < reviewBudgetBackAt) { counts.reviewWaits = true; break; }
      const claim = await store.creativeRenderClaim(1, cap, ready);
      renderedToday = claim.renderedToday;
      const asset = claim.claimed?.[0];
      if (!asset) break;
      const outcome = await renderOne(task, asset, signal, counts, now);
      if (outcome === 'proposed') { counts.rendered += 1; counts.proposed += 1; }
      else if (outcome === 'ready') counts.rendered += 1;
      else if (outcome === 'submitted') counts.submitted += 1;
      else counts[outcome] = (counts[outcome] ?? 0) + 1;
    }
    // Only work that waits for the owner is announced: creative approved on its own needs nothing from them.
    if (counts.waiting && notifier) {
      const sent = await notifier.send({ severity: 'info', subject: 'New creative is waiting for your approval',
        body: `The Creative Director finished new ads that passed the compliance checks. Review, approve or ask for changes on the Creative screen${origin ? `: ${origin}/admin/creative` : ''}. Anything that failed a check was blocked and is not shown.`,
        dedupeKey: `creative:ready:${easternDate(now())}`, agentKey: task.agentKey, taskId: task.id, attention: 'decision' });
      if (!sent.some(delivered) && !sent.some(item => item.delivery === 'duplicate')) log(JSON.stringify({ event: 'hub_creative_ready_unsent' }));
    }
    // A run that only waited for the review's budget records nothing: it would every few minutes until the next budget day.
    if (Object.entries(counts).some(([key, value]) => key !== 'legacyDeferred' && key !== 'reviewWaits' && Boolean(value))) {
      await recordRun({ store, log }, task, { promptVersion: 'creative-render.1', summary: `Rendered ${plural(counts.rendered, 'asset')}, proposed ${counts.proposed}, blocked ${counts.blocked}, failed ${counts.failed}${counts.submitted ? `, ${counts.submitted} sent to HeyGen` : ''}${counts.requeued ? `, ${plural(counts.requeued, 'blocked image')} queued again` : ''}${counts.rechecked ? `, ${plural(counts.rechecked, 'legacy image')} checked again` : ''}${counts.reviewDeferred ? `, ${plural(counts.reviewDeferred, 'image')} back in the queue until the budget allows its review` : ''}; ${renderedToday} of ${cap} renders today.` });
    }
    return { result: { ...counts, renderedToday, cap } };
  }

  // ---- Weekly refresh and report ----------------------------------------------------------------------------------------------------
  const adSources = () => [
    { platform: 'meta', client: meta, on: Boolean(meta?.configured?.ads) },
    { platform: 'linkedin', client: linkedin, on: Boolean(linkedin?.configured?.ads) },
  ].filter(source => source.on);

  // The refresh acts on what it reads (retirements, new briefs), so it joins only the links the daily ad review reads; the report measures
  // video ads too, by their landing pages (performance.mjs, joinResults).
  async function readResults(signal, moment, { landingPages = false } = {}) {
    const overviews = [];
    const notes = [];
    for (const source of adSources()) {
      try { overviews.push({ platform: source.platform, overview: await source.client.adsOverview({ signal, now: moment }) }); }
      catch (error) { if (signal?.aborted || error?.transient) throw error; notes.push(`${platformNames[source.platform]} ads could not be read (${String(error?.code ?? 'social_error').replaceAll('_', ' ')}).`); }
    }
    return { results: joinResults(overviews, { landingPages }), overviews, notes, sources: overviews.length };
  }

  const dollars = cents => `$${(cents / 100).toFixed(2)}`;
  const reasonWords = { no_asset_id: 'no asset id in its link', asset_not_live: 'an asset no longer approved in its link', no_link_read: 'a destination that could not be read' };
  const campaignMarket = campaign => campaign.market === 'overlap' ? `${marketNames.overlap} (${campaign.markets.map(market => marketNames[market]).join(', ')})`
    : campaign.market === 'unknown' && campaign.markets.length ? `${marketNames.unknown} (its assets: ${campaign.markets.map(market => marketNames[market]).join(', ')})`
      : marketNames[campaign.market];
  const unattributedWords = campaign => Object.entries(campaign.unattributed.reasons).map(([reason, count]) => `${plural(count, 'ad')} with ${reasonWords[reason] ?? reason}`).join(', ');
  /**
   * Intel's week by intended market and by ad campaign (#368). A market is the one recorded on each asset; spend, impressions, clicks and
   * conversions are the platforms' own figures; website leads and trials come from each asset's id in the link. Leads from a link that
   * names no asset are listed as their link names them, with no market. Nothing is estimated or shared out between markets.
   */
  async function intelWeek(rows, overviews, assets, since, until, notes) {
    const campaigns = campaignResults(overviews, assets);
    const { markets: byMarket, overlapCampaigns } = marketResults(rows, campaigns);
    let unnamed = null;
    try { unnamed = await store.creativeIntelCampaignLeads(since, until); }
    catch (error) {
      // Before the database declares the count (20261204001000_creative_intel_campaign_leads.sql), say so instead of reporting none.
      if (error?.code !== '42883') throw error;
      notes.push('Intel leads from campaign links that name no asset could not be counted yet: the database does not declare that count.');
    }
    const groups = (unnamed?.groups ?? []).slice(0, 10);
    const unknownCampaigns = campaigns.filter(campaign => campaign.market === 'unknown').length;
    const unattributedAds = campaigns.reduce((sum, campaign) => sum + campaign.unattributed.ads, 0);
    const blocks = [
      ...(byMarket.length ? [{ type: 'paragraph', text: 'CareMetric Intel by intended market' }, { type: 'details', rows: byMarket.map(row => [marketNames[row.market],
        `${[row.assets ? plural(row.assets, 'asset') : '', row.unattributedAds ? `${plural(row.unattributedAds, 'ad')} not tied to an asset` : ''].filter(Boolean).join(' and ')}: ${row.impressions} impressions, ${row.clicks} clicks, ${dollars(row.spendCents)} spent, ${plural(row.results, 'platform conversion')}, ${plural(row.leads, 'website lead')} (${plural(row.trials, 'trial')})`]) }] : []),
      ...(campaigns.length ? [{ type: 'paragraph', text: 'Intel ad campaigns this week' }, { type: 'details', rows: campaigns.slice(0, 12).map(campaign => [`${platformNames[campaign.platform] ?? campaign.platform}: ${campaign.name}`,
        `${campaignMarket(campaign)}. ${campaign.impressions} impressions, ${campaign.clicks} clicks, ${dollars(campaign.spendCents)} spent, ${plural(campaign.results, 'platform conversion')}${campaign.unattributed.ads ? `. Not tied to an asset: ${unattributedWords(campaign)} (${dollars(campaign.unattributed.spendCents)} of the spend)` : ''}`]) },
        ...(campaigns.length > 12 ? [{ type: 'paragraph', text: `${plural(campaigns.length - 12, 'more campaign')} not listed.` }] : [])] : []),
      ...(unnamed?.leads ? [{ type: 'paragraph', text: `Intel website leads from ad and social links that name no asset: ${plural(Number(unnamed.leads), 'lead')} (${plural(Number(unnamed.trials), 'trial')}). Their market is not known; they are shown as the link names them.` },
        { type: 'details', rows: groups.map(group => [`${group.source} / ${group.medium ?? 'no medium'}: ${String(group.campaign).slice(0, 80)}${group.content ? ` (${String(group.content).slice(0, 60)})` : ''}`, `${plural(Number(group.leads), 'lead')}, ${plural(Number(group.trials), 'trial')}`]) }] : []),
      ...(byMarket.length || campaigns.length || unnamed?.leads ? [{ type: 'paragraph', text: 'An Intel asset\'s market is the one recorded when it was added, never read from an ad\'s name, words or address. "More than one market" is a campaign whose assets were made for different markets; "Market not recorded" is an asset added without one or an ad that names no asset. Spend, impressions, clicks and conversions are the platforms\' own figures; website leads are counted by the asset id in the link.' }] : []),
    ];
    const summary = campaigns.length ? ` Intel: ${plural(campaigns.length, 'ad campaign')} this week${overlapCampaigns ? `, ${overlapCampaigns} with more than one market` : ''}${unknownCampaigns ? `, ${unknownCampaigns} whose market is not recorded` : ''}${unattributedAds ? ` (${plural(unattributedAds, 'ad')} not tied to an asset)` : ''}.` : '';
    return { blocks, summary, campaigns, unnamedLeads: Number(unnamed?.leads ?? 0), unattributedAds, overlapCampaigns };
  }

  async function weeklyGate(task, key) {
    if (task.sourceKind === 'owner') return false;
    return await store.notificationCount({ prefix: key, channel: 'email', since: new Date(0) }) > 0;
  }

  /**
   * Proposes retiring each approved or live asset whose words state a price, offer or trial that is no longer true (compliance.mjs,
   * outdatedTerms): the Social Media Manager and the ads already leave such creative out, and retiring it takes it off the approved list
   * for good. A live asset is already posted; retiring it does not take the post down, so the preview says so. Returns how many it proposed.
   */
  async function proposeOutdated(task, assets, open, signal) {
    let proposed = 0;
    for (const asset of assets ?? []) {
      signal?.throwIfAborted();
      if (!/^[0-9a-f-]{36}$/.test(asset?.id ?? '') || open.has(`creative.retire:${asset.id}`)) continue;
      const reasons = [...new Set(outdatedTerms(asset).map(finding => finding.message))];
      if (!reasons.length) continue;
      const posted = asset.status === 'live' ? ' It is already posted: retiring it does not take the post down, so delete the post on the platform if it should come down.' : '';
      try {
        const proposal = await store.proposeAction({ taskId: task.id, kind: 'creative.retire', targetKind: 'creative_asset', targetId: asset.id,
          preview: `Retire ${productNames[asset.product] ?? asset.product} ${platformNames[asset.platform] ?? asset.platform} creative "${String(asset.headline ?? '').slice(0, 80)}": its words are no longer true (${reasons.join(' ')}).${posted} Retiring stops the Social Media Manager from using it.`,
          input: { assetId: asset.id, outdated: reasons } });
        if (proposal) { proposed += 1; open.add(`creative.retire:${asset.id}`); }
      } catch (error) { if (error?.code !== '42501') throw error; }
    }
    return proposed;
  }

  async function refresh(task, { now = () => new Date(), signal } = {}) {
    if (task.agent?.autonomy === 'observe') return { result: { skipped: 'observe_only' } };
    const moment = now();
    const week = weekStart(dueMoment(task) ?? moment);
    const key = `creative:refresh:${week}`;
    if (await weeklyGate(task, key)) return { result: { skipped: 'already_refreshed', week } };
    const offered = await offeredNow();
    const assets = await store.creativeLiveAssets(offered);
    const open = new Set(await store.creativeOpenTargets());
    // Creative that states a price, offer or trial that is no longer true is proposed for retirement whether or not the ads can be read.
    const outdated = await proposeOutdated(task, assets, open, signal);
    const { results, notes, sources } = await readResults(signal, moment);
    if (!sources) return { result: { skipped: 'ads_not_configured', week, outdated } };
    const rows = scorecard(assets, results);
    const { retire, winners } = refreshPlan(rows);
    let retired = 0;
    for (const row of retire) {
      signal?.throwIfAborted();
      if (open.has(`creative.retire:${row.id}`)) continue;
      try {
        const proposal = await store.proposeAction({ taskId: task.id, kind: 'creative.retire', targetKind: 'creative_asset', targetId: row.id,
          preview: `Retire ${productNames[row.product]} ${platformNames[row.platform]} variant ${row.variantLabel} ("${row.headline.slice(0, 80)}"): it is tired (${fatigueReason(row.signals)}). Retiring stops the Social Media Manager from using it; the Social Media Manager's daily ad review pauses the ad itself.`,
          input: { assetId: row.id, signals: row.signals } });
        if (proposal) retired += 1;
      } catch (error) { if (error?.code !== '42501') throw error; }
    }
    let refreshed = 0;
    for (const row of winners) {
      const asset = assets.find(item => item.id === row.id);
      const brief = await store.creativeBriefCreate({ product: row.product, goal: 'Make new variants of creative that is winning', audience: audienceFor(row.product), offerCode: null,
        platforms: [row.platform], formats: [row.kind], videoLengths: row.kind === 'video' ? [row.lengthKey ?? '15s'] : [], angle: `Keep what works in "${row.headline.slice(0, 120)}" (${row.hookType} hook, ${row.layout} layout) and try new hooks.`,
        source: 'refresh', planRef: `asset:${row.id}`, requestKey: `refresh:${row.id}:${week}`, parentAssetId: asset?.id ?? row.id,
        revisionNote: `This variant won: ${(row.ctr * 100).toFixed(2)}% click-through rate on ${row.impressions} impressions${row.leads ? ` and ${plural(row.leads, 'lead')}` : ''}. Write new variants that keep its strength.` });
      if (brief?.created) {
        refreshed += 1;
        await store.enqueue(task.agentKey, 'creative.request', `creative:brief:${brief.id}`, { payload: { briefId: brief.id }, priority: 5, sourceKind: 'agent', sourceRef: 'creative.refresh' });
      }
    }
    await store.creativePerformanceSave(rows.map(row => ({ id: row.id, performance: { week, impressions: row.impressions, clicks: row.clicks, ctr: row.ctr, cpmCents: row.cpmCents, frequency: Number(row.frequency.toFixed(2)), spendCents: row.spendCents, fatigued: row.fatigued, signals: row.signals } })));
    const stale = outdated ? ` ${plural(outdated, 'retirement')} proposed for creative whose price, offer or trial wording is no longer true.` : '';
    const body = `${plural(rows.length, 'live asset')} read: ${plural(retired, 'retirement')} proposed for tired creative and ${plural(refreshed, 'new brief')} for variants of the winners.${stale}${notes.length ? ` ${notes.join(' ')}` : ''}`;
    // Nothing to retire, nothing to build on and nothing that could not be read: no email (email review 2026-11-17: "Creative refresh: 0
    // assets to retire, 0 winners to build on" arrived every week). A refresh the owner asked for always answers.
    if (retired || refreshed || outdated || notes.length || task.sourceKind === 'owner') {
      await notifier.send({ severity: 'info', subject: `Creative refresh: ${plural(retired + outdated, 'asset')} to retire, ${plural(refreshed, 'winner')} to build on`, body,
        dedupeKey: task.sourceKind === 'owner' ? `creative:refresh:run:${task.id}` : key, agentKey: task.agentKey, taskId: task.id,
        attention: task.sourceKind === 'owner' ? 'now' : retired || refreshed || outdated ? 'decision' : 'update' });
    }
    await recordRun({ store, log }, task, { promptVersion: 'creative-refresh.2', summary: body });
    return { result: { week, assets: rows.length, retired, refreshed, outdated } };
  }

  async function report(task, { now = () => new Date(), signal } = {}) {
    const moment = now();
    const week = weekStart(dueMoment(task) ?? moment);
    const key = `creative:report:${week}`;
    if (await weeklyGate(task, key)) return { result: { skipped: 'already_sent', week } };
    const offered = await offeredNow();
    const assets = await store.creativeLiveAssets(offered);
    const { results, overviews, notes } = await readResults(signal, moment, { landingPages: true });
    const until = new Date(moment.getTime());
    const since = new Date(until.getTime() - 7 * day);
    const leads = await store.creativeLeads(since, until);
    const rows = scorecard(assets, results, leads);
    const intel = offered.includes('caremetric-intel') ? await intelWeek(rows, overviews, assets, since, until, notes) : null;
    const learned = learningsFrom(rows);
    if (learned.length) await store.creativeLearningsSave(learned);
    if (rows.length) await store.creativePerformanceSave(rows.map(row => ({ id: row.id, performance: { week, impressions: row.impressions, clicks: row.clicks, ctr: row.ctr, cpmCents: row.cpmCents, frequency: Number(row.frequency.toFixed(2)), spendCents: row.spendCents, leads: row.leads, trials: row.trials, fatigued: row.fatigued, signals: row.signals,
      ...(row.market ? { market: row.market, campaigns: row.campaigns.slice(0, 5) } : {}) } })));
    const facts = await store.creativeBriefFacts();
    const top = [...rows].sort((a, b) => b.leads - a.leads || b.ctr - a.ctr).slice(0, 8);
    const wins = learned.filter(item => item.verdict === 'win').slice(0, 5);
    const losses = learned.filter(item => item.verdict === 'lose').slice(0, 5);
    const totals = rows.reduce((sum, row) => ({ impressions: sum.impressions + row.impressions, clicks: sum.clicks + row.clicks, leads: sum.leads + row.leads }), { impressions: 0, clicks: 0, leads: 0 });
    const body = `${plural(rows.length, 'live asset')}: ${totals.impressions} impressions, ${totals.clicks} clicks and ${plural(totals.leads, 'website lead')} this week. ${plural(Number(facts.waiting ?? 0), 'asset')} waiting for your approval. ${plural(wins.length, 'pattern')} winning, ${losses.length} losing.${intel?.summary ?? ''}`;
    const blocks = [
      { type: 'callout', tone: 'info', title: 'Creative this week.', text: body },
      ...(top.length ? [{ type: 'paragraph', text: 'Scorecard (by leads, then click-through rate)' }, { type: 'details', rows: top.map(row => [`${productNames[row.product]}, ${platformNames[row.platform]}, ${row.variantLabel} (${row.hookType}, ${row.layout})`, `${row.impressions} impressions, ${(row.ctr * 100).toFixed(2)}% CTR, ${plural(row.leads, 'lead')}${row.fatigued ? ', tired' : ''}`]) }] : []),
      ...(wins.length ? [{ type: 'paragraph', text: 'What is working' }, { type: 'details', rows: wins.map(item => [`${productNames[item.product]}, ${platformNames[item.platform]}: ${item.kind} ${item.value}`, `${Math.round(item.score * 100)}% better than average, ${plural(item.samples, 'asset')}`]) }] : []),
      ...(losses.length ? [{ type: 'paragraph', text: 'What is not' }, { type: 'details', rows: losses.map(item => [`${productNames[item.product]}, ${platformNames[item.platform]}: ${item.kind} ${item.value}`, `${Math.round(-item.score * 100)}% worse than average, ${plural(item.samples, 'asset')}`]) }] : []),
      ...(intel?.blocks ?? []),
      { type: 'paragraph', text: 'Results are joined to each asset by utm_content (the asset\'s id in its landing address). Learnings feed the next briefs and the morning brief.' },
      ...notes.map(text => ({ type: 'paragraph', text })),
      ...(origin ? [{ type: 'button', label: 'Open the Creative screen', url: `${origin}/admin/creative` }] : []),
    ];
    // No live asset, nothing waiting for approval and nothing that could not be read: no email ("Creative weekly: 0 live assets, 0 leads",
    // email review 2026-11-17). An Intel ad campaign or lead that names no asset is still reported (#368). A report the owner asked for always answers.
    if (!rows.length && !Number(facts.waiting ?? 0) && !notes.length && !intel?.campaigns.length && !intel?.unnamedLeads && task.sourceKind !== 'owner') {
      await recordRun({ store, log }, task, { promptVersion: 'creative-report.2', summary: 'Nothing to report this week: no live creative and nothing waiting for approval.' });
      return { result: { skipped: 'nothing_to_report', week } };
    }
    const sent = await notifier.send({ severity: 'info', subject: `Creative weekly: ${plural(rows.length, 'live asset')}, ${plural(totals.leads, 'lead')}`, body, blocks,
      dedupeKey: task.sourceKind === 'owner' ? `creative:report:run:${task.id}` : key, agentKey: task.agentKey, taskId: task.id,
      attention: task.sourceKind === 'owner' ? 'now' : 'update' });
    if (task.sourceKind !== 'owner' && sent.every(item => item.delivery === 'duplicate')) return { result: { skipped: sent.some(delivered) ? 'already_sent' : 'earlier_attempt_unconfirmed', week } };
    await recordRun({ store, log }, task, { promptVersion: 'creative-report.2', summary: `Sent the weekly creative report: ${body}` });
    return { result: { week, assets: rows.length, learnings: learned.length, leads: totals.leads,
      ...(intel ? { intelCampaigns: intel.campaigns.length, overlapCampaigns: intel.overlapCampaigns, unattributedAds: intel.unattributedAds, unnamedLeads: intel.unnamedLeads } : {}) } };
  }

  return { 'creative.plan': plan, 'creative.request': request, 'creative.render': render, 'creative.refresh': refresh, 'creative.report': report };
}
