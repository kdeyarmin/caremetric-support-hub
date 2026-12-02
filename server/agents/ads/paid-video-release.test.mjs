import { describe, expect, it, vi } from 'vitest';
import { paidVideoActionKind, paidVideoBinding, paidVideoDestination, paidVideoReleaseExecutors, paidVideoTemplate } from './paid-video-release.mjs';

const now = new Date('2026-12-02T12:00:00Z');
const assetId = '11111111-1111-4111-8111-111111111111';
const binding = paidVideoBinding({ assetId, startAt: '2026-12-02T15:00:00Z' }, now);
const media = 'urn:li:video:synthetic';
const postId = 'urn:li:share:7100000000000000001';
const uploaded = ['video_upload_attempted', 'video_upload_initialized', 'video_finalize_attempted', 'video_finalized']
  .map(stage => ({ stage, execution: 1, providerId: stage === 'video_upload_attempted' ? null : media }));
const drafts = [...uploaded, ...['group_create_attempted', 'group_created', 'campaign_create_attempted', 'campaign_created',
  'video_creative_create_attempted', 'video_creative_created', 'draft_verified'].map(stage => ({ stage, execution: 1,
  providerId: stage === 'group_created' ? '701' : stage === 'campaign_created' ? '702' : stage === 'video_creative_created' ? '703' : null }))];
const html = () => new Response('<!doctype html><title>Intel</title>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
function harness(phase = 'prepare', receipts = uploaded, currentTime = now) {
  const store = {
    intelPaidReleaseContext: vi.fn(async () => ({ phase, binding: { ...binding }, receipts })),
    intelPaidReleaseFile: vi.fn(async () => Buffer.alloc(18_663_730)),
    intelPaidReleaseCheckpoint: vi.fn(async () => true),
    intelPaidReleaseFinish: vi.fn(async () => ({ activationActionId: 'activation', recorded: true })),
  };
  const linkedin = {
    planPaidVideoDraft: vi.fn(async () => ({})), preparePaidVideo: vi.fn(),
    readPaidVideo: vi.fn(async () => ({ ready: true, failed: false })),
    createPaidVideoDraft: vi.fn(async ({ checkpoint }) => {
      for (const [stage, ids] of [['group_create_attempted', {}], ['group_created', { campaignGroupId: '701' }],
        ['campaign_create_attempted', { campaignGroupId: '701' }], ['campaign_created', { campaignGroupId: '701', campaignId: '702' }]])
        await checkpoint({ stage, ...ids });
    }),
    verifyPaidVideoDraft: vi.fn(async () => ({ verified: true })),
    createPaidVideoCreativeDraft: vi.fn(async ({ checkpoint }) => {
      await checkpoint({ stage: 'video_creative_create_attempted' });
      await checkpoint({ stage: 'video_creative_created', creativeId: '703' });
    }),
    verifyPaidVideoCreative: vi.fn(async () => ({ postId, intendedStatus: 'DRAFT', review: null, serving: false })),
    verifyPaidVideoInventory: vi.fn(async () => ({ clear: true })),
    activatePaidVideoRelease: vi.fn(async () => ({ postId, review: 'PENDING', providerServing: false })),
  };
  const fetchImpl = vi.fn(async () => html());
  const execute = paidVideoReleaseExecutors({ store, linkedin, fetchImpl, now: () => currentTime })[paidVideoActionKind];
  const action = { id: 'action', agentKey: 'social_manager', autoApproved: false, execution: 2, input: { phase } };
  return { store, linkedin, fetchImpl, action, execute };
}

const providerSchedule = Object.freeze({ id: '22222222-2222-4222-8222-222222222222', hash: 'b'.repeat(64),
  originalBindingHash: 'a'.repeat(64), startAt: '2026-12-02T16:00:00.000Z', endAt: binding.endAt });
function amendedHarness(phase = 'prepare', receipts = uploaded, currentTime = now) {
  const h = harness(phase, receipts, currentTime);
  h.action.input = { ...h.action.input, bindingHash: providerSchedule.originalBindingHash, scheduleHash: providerSchedule.hash };
  h.store.intelPaidReleaseContext.mockResolvedValue({ phase, binding: { ...binding }, receipts, providerSchedule });
  return h;
}

describe('the exact owner-reviewed paid release', () => {
  it('binds one unchanged flagship, approved copy and a ten-day December schedule', () => {
    expect(binding).toEqual({ ...paidVideoTemplate, assetId, startAt: '2026-12-02T15:00:00.000Z', endAt: '2026-12-12T15:00:00.000Z' });
    for (const startAt of ['2026-12-02T10:00:00Z', '2026-12-25T15:00:00Z', '2026-12-02T15:00:00-05:00', 'invalid'])
      expect(() => paidVideoBinding({ assetId, startAt }, now)).toThrow();
    expect(() => paidVideoBinding({ assetId: 'other', startAt: binding.startAt }, now)).toThrow();
  });
  it('refuses automatic approval, another agent or a changed immutable binding before provider work', async () => {
    const h = harness();
    for (const change of [{ autoApproved: true }, { agentKey: 'creative_director' }, { input: { phase: 'launch' } }])
      await expect(h.execute({ ...h.action, ...change })).rejects.toMatchObject({ code: 'approval_required' });
    expect(h.store.intelPaidReleaseContext).not.toHaveBeenCalled();
    h.store.intelPaidReleaseContext.mockResolvedValue({ phase: 'prepare', binding: { ...binding, link: 'https://other.example/' }, receipts: [] });
    await expect(h.execute(h.action)).rejects.toMatchObject({ code: 'paid_video_binding_changed' });
    expect(h.fetchImpl).not.toHaveBeenCalled();
  });
  it('rejects bytes that do not match the frozen master before uploading them', async () => {
    const h = harness('prepare', []);
    await expect(h.execute(h.action)).rejects.toMatchObject({ code: 'paid_video_binding_changed' });
    expect(h.linkedin.planPaidVideoDraft).toHaveBeenCalledOnce();
    expect(h.linkedin.preparePaidVideo).not.toHaveBeenCalled();
  });
  it('never repeats an uncertain upload or partially created flight', async () => {
    for (const receipts of [[uploaded[0]], [...uploaded, { stage: 'group_create_attempted', providerId: null }]]) {
      const h = harness('prepare', receipts);
      await expect(h.execute(h.action)).rejects.toMatchObject({ code: 'paid_video_reconciliation_required' });
      expect(h.linkedin.preparePaidVideo).not.toHaveBeenCalled();
      expect(h.linkedin.createPaidVideoDraft).not.toHaveBeenCalled();
      expect(h.linkedin.activatePaidVideoRelease).not.toHaveBeenCalled();
    }
  });
  it('defers only provider processing, preserving uploaded media and the reservation', async () => {
    const h = harness();
    h.linkedin.readPaidVideo.mockResolvedValue({ ready: false, failed: false });
    await expect(h.execute(h.action)).rejects.toMatchObject({ code: 'action_deferred', reason: 'paid_video_processing' });
    expect(h.linkedin.createPaidVideoDraft).not.toHaveBeenCalled();
    await expect(h.execute({ ...h.action, execution: 12 })).rejects.toMatchObject({ code: 'paid_video_processing_timeout' });
    h.linkedin.readPaidVideo.mockResolvedValue({ ready: false, failed: true });
    await expect(h.execute(h.action)).rejects.toMatchObject({ code: 'paid_video_processing_failed' });
  });
  it('prepares exact drafts and proposes a separate activation without ever activating', async () => {
    const h = harness();
    await expect(h.execute(h.action)).resolves.toMatchObject({ prepared: true, launched: false, deliveryObserved: false, activationActionId: 'activation' });
    expect(h.linkedin.preparePaidVideo).not.toHaveBeenCalled();
    expect(h.linkedin.activatePaidVideoRelease).not.toHaveBeenCalled();
    expect(h.store.intelPaidReleaseFinish).toHaveBeenCalledWith('action', 2, expect.objectContaining({ campaignGroupId: '701', campaignId: '702', creativeId: '703', videoId: media }));
    expect(h.store.intelPaidReleaseCheckpoint.mock.calls.at(-1)[2]).toEqual({ stage: 'draft_verified', identity: binding.identity, campaignGroupId: '701', campaignId: '702', creativeId: '703', videoId: media });
  });
  it('stops when the database refuses a checkpoint or readback shows a changed draft', async () => {
    const h = harness();
    h.store.intelPaidReleaseCheckpoint.mockResolvedValue(false);
    await expect(h.execute(h.action)).rejects.toMatchObject({ code: 'paid_video_checkpoint_refused' });
    expect(h.store.intelPaidReleaseFinish).not.toHaveBeenCalled();
    const changed = harness('prepare', drafts);
    changed.linkedin.verifyPaidVideoCreative.mockResolvedValue({ postId, intendedStatus: 'ACTIVE', review: 'PENDING', serving: false });
    await expect(changed.execute(changed.action)).rejects.toMatchObject({ code: 'paid_video_draft_changed' });
  });
  it('activates only recorded IDs after the separate decision and never equates activation with delivery', async () => {
    const h = harness('activate', drafts);
    const result = await h.execute(h.action);
    expect(h.linkedin.createPaidVideoDraft).not.toHaveBeenCalled();
    expect(h.linkedin.createPaidVideoCreativeDraft).not.toHaveBeenCalled();
    expect(h.linkedin.activatePaidVideoRelease).toHaveBeenCalledWith(expect.objectContaining({ campaignGroupId: '701', campaignId: '702', creativeId: '703', videoId: media,
      link: binding.link, cta: binding.cta, title: binding.title, message: binding.message, expectedPaidIdentity: binding.identity }));
    expect(result).toMatchObject({ launched: true, review: 'PENDING', providerServing: false, deliveryObserved: false });
    const missing = harness('activate', uploaded);
    await expect(missing.execute(missing.action)).rejects.toMatchObject({ code: 'paid_video_draft_changed' });
    expect(missing.linkedin.activatePaidVideoRelease).not.toHaveBeenCalled();
  });
  it('checks the approved trial destination without following redirects', async () => {
    const fetchImpl = vi.fn(async () => html());
    await expect(paidVideoDestination(fetchImpl)).resolves.toEqual({ available: true, url: paidVideoTemplate.link });
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ method: 'GET', redirect: 'error' });
    await expect(paidVideoDestination(async () => new Response('{}', { headers: { 'content-type': 'application/json' } }))).rejects.toMatchObject({ code: 'paid_video_destination_unavailable' });
    await expect(paidVideoDestination(async () => { throw new Error('redirect'); })).rejects.toMatchObject({ code: 'paid_video_destination_unavailable' });
  });

  it('carries one separately approved later start through every draft step without changing the original binding or uploading again', async () => {
    const h = amendedHarness();
    await expect(h.execute(h.action)).resolves.toMatchObject({ prepared: true, launched: false, scheduleHash: providerSchedule.hash });
    for (const method of ['createPaidVideoDraft', 'verifyPaidVideoDraft', 'createPaidVideoCreativeDraft', 'verifyPaidVideoCreative', 'verifyPaidVideoInventory']) {
      expect(h.linkedin[method]).toHaveBeenCalledWith(expect.objectContaining({ startAt: binding.startAt, endAt: binding.endAt, providerSchedule }));
    }
    expect(h.linkedin.createPaidVideoDraft).toHaveBeenCalledWith(expect.objectContaining({ videoId: media }));
    expect(h.linkedin.preparePaidVideo).not.toHaveBeenCalled();
    expect(h.store.intelPaidReleaseFile).not.toHaveBeenCalled();
    for (const [, , event] of h.store.intelPaidReleaseCheckpoint.mock.calls) expect(event.scheduleHash).toBe(providerSchedule.hash);
    expect(h.store.intelPaidReleaseFinish).toHaveBeenCalledWith('action', 2, expect.objectContaining({ scheduleHash: providerSchedule.hash }));
    expect(binding.startAt).toBe('2026-12-02T15:00:00.000Z');
    expect(binding.endAt).toBe('2026-12-12T15:00:00.000Z');
  });

  it('refuses extended, shortened-end, earlier, unbound or changed schedule amendments before any destination or provider call', async () => {
    for (const change of [
      { endAt: '2026-12-12T16:00:00.000Z' }, { endAt: '2026-12-12T14:00:00.000Z' },
      { startAt: binding.startAt }, { startAt: binding.endAt }, { startAt: 'invalid' },
      { hash: 'c'.repeat(64) }, { originalBindingHash: 'd'.repeat(64) }, { id: 'unbound' },
    ]) {
      const h = amendedHarness();
      h.store.intelPaidReleaseContext.mockResolvedValue({ phase: 'prepare', binding, receipts: uploaded, providerSchedule: { ...providerSchedule, ...change } });
      await expect(h.execute(h.action)).rejects.toMatchObject({ code: 'paid_video_binding_changed' });
      expect(h.fetchImpl).not.toHaveBeenCalled();
      expect(h.linkedin.createPaidVideoDraft).not.toHaveBeenCalled();
    }
    const missingApproval = amendedHarness();
    delete missingApproval.action.input.scheduleHash;
    await expect(missingApproval.execute(missingApproval.action)).rejects.toMatchObject({ code: 'paid_video_binding_changed' });
    const missingAmendment = amendedHarness();
    missingAmendment.store.intelPaidReleaseContext.mockResolvedValue({ phase: 'prepare', binding, receipts: uploaded });
    await expect(missingAmendment.execute(missingAmendment.action)).rejects.toMatchObject({ code: 'paid_video_binding_changed' });
  });

  it('stops a stale frozen start before new flight creation but permits verification and activation of recorded objects after it', async () => {
    const later = new Date('2026-12-02T17:00:00Z');
    const stale = amendedHarness('prepare', uploaded, later);
    await expect(stale.execute(stale.action)).rejects.toMatchObject({ code: 'paid_video_start_elapsed' });
    expect(stale.linkedin.createPaidVideoDraft).not.toHaveBeenCalled();
    expect(stale.store.intelPaidReleaseCheckpoint).not.toHaveBeenCalled();
    const prepared = amendedHarness('prepare', drafts, later);
    await expect(prepared.execute(prepared.action)).resolves.toMatchObject({ prepared: true, launched: false, scheduleHash: providerSchedule.hash });
    expect(prepared.linkedin.createPaidVideoDraft).not.toHaveBeenCalled();
    const active = amendedHarness('activate', drafts, later);
    await expect(active.execute(active.action)).resolves.toMatchObject({ launched: true, review: 'PENDING', deliveryObserved: false, scheduleHash: providerSchedule.hash });
    expect(active.linkedin.activatePaidVideoRelease).toHaveBeenCalledWith(expect.objectContaining({ startAt: binding.startAt, endAt: binding.endAt, providerSchedule }));
    expect(active.store.intelPaidReleaseFinish).toHaveBeenCalledWith('action', 2, expect.objectContaining({ scheduleHash: providerSchedule.hash }));
  });

  it('retains the immutable finalized-media prerequisite and refuses contradictory provider schedule checkpoints', async () => {
    const missing = amendedHarness('prepare', []);
    await expect(missing.execute(missing.action)).rejects.toMatchObject({ code: 'paid_video_reconciliation_required' });
    expect(missing.linkedin.preparePaidVideo).not.toHaveBeenCalled();
    for (const change of [{ startAt: binding.startAt }, { endAt: '2026-12-12T16:00:00.000Z' }, { scheduleHash: 'c'.repeat(64) }]) {
      const h = amendedHarness();
      h.linkedin.createPaidVideoDraft.mockImplementation(async ({ checkpoint }) => checkpoint({ stage: 'group_create_attempted', ...change }));
      await expect(h.execute(h.action)).rejects.toMatchObject({ code: 'paid_video_binding_changed' });
      expect(h.store.intelPaidReleaseCheckpoint).not.toHaveBeenCalled();
    }
    const complete = amendedHarness();
    const proof = { inventorySha256: 'e'.repeat(64), checkedAt: now.toISOString() };
    complete.linkedin.createPaidVideoDraft.mockImplementation(async ({ checkpoint }) => {
      await checkpoint({ stage: 'group_create_attempted', startAt: providerSchedule.startAt, endAt: providerSchedule.endAt, inventoryProof: proof });
    });
    await expect(complete.execute(complete.action)).rejects.toMatchObject({ code: 'paid_video_reconciliation_required' });
    expect(complete.store.intelPaidReleaseCheckpoint).toHaveBeenCalledWith('action', 2,
      { stage: 'group_create_attempted', startAt: providerSchedule.startAt, endAt: providerSchedule.endAt, inventoryProof: proof, scheduleHash: providerSchedule.hash });
  });
});
