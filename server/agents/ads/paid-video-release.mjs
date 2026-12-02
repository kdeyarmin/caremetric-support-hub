/** The owner's single December 2026 Intel video release. No automatic planner uses this path. */
import { createHash } from 'node:crypto';

export const paidVideoReleaseFeature = 'platform.agents.intel-paid-video-release.v1';
export const paidVideoActionKind = 'social.intel_paid_video';
export const paidVideoTemplate = Object.freeze({
  identity: '561614589:147049306',
  sha256: '6fecde562eac35074c882c509c15c14251f4f22f3bf71c5cbda832cc4b73b3ee',
  link: 'https://www.caremetricintel.com/?utm_source=linkedin&utm_medium=paid&utm_campaign=intel-all-markets-video-december-2026',
  cta: 'SIGN_UP',
  title: 'Healthcare intelligence. Clearer next steps.',
  message: 'Know your market. Focus your outreach. CareMetric Intel brings territory research, competitive intelligence, relationship management and recorded marketing results into one workspace for home health, hospice, skilled nursing, personal care homes and assisted living teams. Explore available data for your service line and start a free 30-day trial.',
});
const states = Object.freeze([{ code: 'PA', name: 'Pennsylvania' }]);
const fail = code => Object.assign(new Error('The paid video release could not continue.'), { code, transient: false });
const deferred = () => Object.assign(new Error('LinkedIn is processing the approved video.'), { code: 'action_deferred', reason: 'paid_video_processing' });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function paidVideoBinding({ assetId, startAt }, now = new Date()) {
  const start = Date.parse(startAt);
  const end = start + 10 * 86_400_000;
  if (!uuid.test(assetId ?? '') || typeof startAt !== 'string' || !startAt.endsWith('Z') ||
    !Number.isFinite(start) || start < now.getTime() || start < Date.parse('2026-12-01T05:00:00Z') ||
    end > Date.parse('2027-01-01T05:00:00Z')) throw fail('paid_video_invalid_request');
  return { ...paidVideoTemplate, assetId, startAt: new Date(start).toISOString(), endAt: new Date(end).toISOString() };
}

function checkedBinding(binding, now) {
  if (!binding || !uuid.test(binding.assetId ?? '') || Object.entries(paidVideoTemplate).some(([key, value]) => binding[key] !== value) ||
    Date.parse(binding.endAt) - Date.parse(binding.startAt) !== 10 * 86_400_000 ||
    Date.parse(binding.startAt) < Date.parse('2026-12-01T05:00:00Z') ||
    Date.parse(binding.endAt) > Date.parse('2027-01-01T05:00:00Z') || !(Date.parse(binding.endAt) > now.getTime())) throw fail('paid_video_binding_changed');
  return binding;
}

// The original ten-day authorization remains immutable. This separately reviewed
// start can only shorten its window; it is never recomputed by a worker retry.
function checkedProviderSchedule(context, input, binding) {
  const schedule = context.providerSchedule;
  if (schedule == null) {
    if (Object.hasOwn(input, 'scheduleHash')) throw fail('paid_video_binding_changed');
    return null;
  }
  if (typeof schedule !== 'object' || Array.isArray(schedule) || !uuid.test(schedule.id ?? '') ||
    !/^[a-f0-9]{64}$/.test(schedule.hash ?? '') || !/^[a-f0-9]{64}$/.test(schedule.originalBindingHash ?? '') ||
    schedule.hash !== input.scheduleHash || schedule.originalBindingHash !== input.bindingHash ||
    typeof schedule.startAt !== 'string' || !schedule.startAt.endsWith('Z') ||
    !(Date.parse(schedule.startAt) > Date.parse(binding.startAt)) ||
    !(Date.parse(schedule.startAt) < Date.parse(binding.endAt)) || schedule.endAt !== binding.endAt) {
    throw fail('paid_video_binding_changed');
  }
  return Object.freeze({ ...schedule });
}

/** Check the exact approved destination without following redirects to another destination. */
export async function paidVideoDestination(fetchImpl = fetch) {
  let response;
  try {
    response = await fetchImpl(paidVideoTemplate.link, { method: 'GET', redirect: 'error',
      headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(20_000) });
  } catch { throw fail('paid_video_destination_unavailable'); }
  if (!response.ok || !String(response.headers.get('content-type') ?? '').toLowerCase().startsWith('text/html')) {
    await response.body?.cancel?.().catch(() => {});
    throw fail('paid_video_destination_unavailable');
  }
  // Only an availability check: current trial claims and the exact URL were approved in the release brief.
  await response.body?.cancel?.().catch(() => {});
  return { url: paidVideoTemplate.link, available: true };
}

export function paidVideoReleaseExecutors({ store, linkedin, fetchImpl = fetch, now = () => new Date() }) {
  return { [paidVideoActionKind]: async execution => {
    if (execution.autoApproved === true || execution.agentKey !== 'social_manager' ||
      !['prepare', 'activate'].includes(execution.input?.phase)) throw fail('approval_required');
    const context = await store.intelPaidReleaseContext(execution.id, execution.execution);
    if (!context || context.phase !== execution.input.phase) throw fail('paid_video_binding_changed');
    const binding = checkedBinding(context.binding, now());
    const providerSchedule = checkedProviderSchedule(context, execution.input, binding);
    const scheduleReference = providerSchedule ? { scheduleHash: providerSchedule.hash } : {};
    const parameters = { expectedPaidIdentity: binding.identity, states, startAt: binding.startAt, endAt: binding.endAt,
      ...(providerSchedule ? { providerSchedule } : {}) };
    const receipts = new Map(context.receipts.map(item => [item.stage, item]));
    const checkpoint = async event => {
      if (providerSchedule && ((Object.hasOwn(event, 'scheduleHash') && event.scheduleHash !== providerSchedule.hash) ||
        (Object.hasOwn(event, 'startAt') && event.startAt !== providerSchedule.startAt) ||
        (Object.hasOwn(event, 'endAt') && event.endAt !== providerSchedule.endAt))) throw fail('paid_video_binding_changed');
      const accepted = await store.intelPaidReleaseCheckpoint(execution.id, execution.execution, { ...event, ...scheduleReference });
      if (accepted !== true) throw fail('paid_video_checkpoint_refused');
      receipts.set(event.stage, { stage: event.stage, execution: execution.execution, providerId: event.creativeId ?? event.campaignId ?? event.campaignGroupId ?? event.videoId ?? null });
      return true;
    };
    const id = stage => receipts.get(stage)?.providerId ?? null;
    await paidVideoDestination(fetchImpl);
    if (context.phase === 'prepare') {
      if (providerSchedule && !receipts.has('video_finalized')) throw fail('paid_video_reconciliation_required');
      // The first provider mutation is preceded by a fresh account/Page/audience/inventory read,
      // then a durable intent. A half-finished upload is never uploaded again.
      if (!receipts.size) {
        await linkedin.planPaidVideoDraft(parameters);
        const bytes = await store.intelPaidReleaseFile(execution.id, execution.execution);
        if (!Buffer.isBuffer(bytes) || bytes.length !== 18_663_730 || createHash('sha256').update(bytes).digest('hex') !== binding.sha256) throw fail('paid_video_binding_changed');
        await linkedin.preparePaidVideo({ bytes, sha256: binding.sha256, expectedPaidIdentity: binding.identity, checkpoint });
      }
      if (!receipts.has('video_finalized')) throw fail('paid_video_reconciliation_required');
      const videoId = id('video_upload_initialized');
      const media = await linkedin.readPaidVideo(videoId, { expectedPaidIdentity: binding.identity });
      if (media.failed) throw fail('paid_video_processing_failed');
      if (!media.ready) {
        if (execution.execution >= 12) throw fail('paid_video_processing_timeout');
        throw deferred();
      }
      if (!receipts.has('group_create_attempted')) {
        if (providerSchedule && !(Date.parse(providerSchedule.startAt) > now().getTime())) throw fail('paid_video_start_elapsed');
        await linkedin.createPaidVideoDraft({ ...parameters, videoId, checkpoint });
      }
      if (!receipts.has('campaign_created')) throw fail('paid_video_reconciliation_required');
      const campaignGroupId = id('group_created'), campaignId = id('campaign_created');
      await linkedin.verifyPaidVideoDraft({ ...parameters, campaignGroupId, campaignId });
      const creative = { ...parameters, campaignGroupId, campaignId, videoId, sha256: binding.sha256,
        link: binding.link, cta: binding.cta, title: binding.title, message: binding.message };
      if (!receipts.has('video_creative_create_attempted')) await linkedin.createPaidVideoCreativeDraft({ ...creative, checkpoint });
      if (!receipts.has('video_creative_created')) throw fail('paid_video_reconciliation_required');
      const creativeId = id('video_creative_created');
      const readback = await linkedin.verifyPaidVideoCreative({ ...creative, creativeId });
      if (readback.intendedStatus !== 'DRAFT' || readback.review !== null || readback.serving) throw fail('paid_video_draft_changed');
      await linkedin.verifyPaidVideoInventory({ ...parameters, campaignGroupId, campaignId, creativeId });
      if (!receipts.has('draft_verified')) await checkpoint({ stage: 'draft_verified', identity: binding.identity, campaignGroupId, campaignId, creativeId, videoId });
      const result = { campaignGroupId, campaignId, creativeId, videoId, postId: readback.postId,
        prepared: true, launched: false, review: null, providerServing: false, deliveryObserved: false, checkedAt: now().toISOString(), ...scheduleReference };
      const finished = await store.intelPaidReleaseFinish(execution.id, execution.execution, result);
      if (!finished?.activationActionId) throw fail('paid_video_checkpoint_refused');
      return { ...result, activationActionId: finished.activationActionId };
    }
    if (!receipts.has('draft_verified')) throw fail('paid_video_draft_changed');
    const campaignGroupId = id('group_created'), campaignId = id('campaign_created'), creativeId = id('video_creative_created'), videoId = id('video_upload_initialized');
    const result = await linkedin.activatePaidVideoRelease({ ...parameters, campaignGroupId, campaignId, creativeId, videoId,
      link: binding.link, cta: binding.cta, title: binding.title, message: binding.message,
      checkpoint, stages: [...receipts.keys()] });
    const receipt = { ...result, campaignGroupId, campaignId, creativeId, videoId,
      prepared: true, launched: true, deliveryObserved: false, checkedAt: now().toISOString(), ...scheduleReference };
    if (!(await store.intelPaidReleaseFinish(execution.id, execution.execution, receipt))?.recorded) throw fail('paid_video_checkpoint_refused');
    return receipt;
  } };
}
