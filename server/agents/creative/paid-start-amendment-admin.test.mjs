import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAdmin, creativeAdminActions } from './admin.mjs';
import { paidVideoTemplate } from '../ads/paid-video-release.mjs';

const token = 'owner-session';
const releaseId = '11111111-1111-4111-8111-111111111111';
const actionId = '22222222-2222-4222-8222-222222222222';
const reviewerId = '33333333-3333-4333-8333-333333333333';
const bindingHash = 'a'.repeat(64), sourceSha256 = 'b'.repeat(64), scheduleHash = 'c'.repeat(64);
const binding = { ...paidVideoTemplate, assetId: '44444444-4444-4444-8444-444444444444', startAt: '2026-12-02T01:38:00.000Z', endAt: '2026-12-12T01:38:00.000Z' };
const context = { binding, bindingHash, sourceSha256, reviewerId, videoId: 'urn:li:video:synthetic', sourceExecution: 7, already: false };
const providerSchedule = { id: '55555555-5555-4555-8555-555555555555', hash: scheduleHash, startAt: '2026-12-02T03:51:00.000Z', endAt: binding.endAt, originalBindingHash: bindingHash };
const proof = { verified: true, identity: binding.identity, accountType: 'BUSINESS', videoId: context.videoId, videoAvailable: true,
  baselineGroupId: '1262446994', inventoryScope: 'all-documented-statuses-v1', complete: true, groupCount: 1, campaignCount: 0,
  groupPages: 1, campaignPages: 1, checkedAt: '2026-12-02T03:40:00.000Z', inventorySha256: 'd'.repeat(64) };
const decision = { actionId, decision: 'approve', expectedBindingHash: bindingHash, expectedScheduleHash: scheduleHash, note: 'Approve the displayed shorter schedule.' };
const dbError = (code, message) => Object.assign(new Error(message), { code });

function harness(options = {}) {
  const events = [], calls = [];
  const readContext = structuredClone(options.context ?? context);
  const session = vi.fn(async (sessionToken, work) => {
    if (options.denyOwner) throw dbError('42501', 'Owner command required.');
    return work({ query: async (sql, args) => {
      calls.push({ sql, args, sessionToken });
      if (sql.includes('review_context')) { events.push('context'); return { rows: [{ result: readContext }] }; }
      if (sql.includes('propose_intel_paid_later_start')) {
        events.push('proposal');
        if (options.sourceChanged) throw dbError('55000', 'The source changed. Refresh the release.');
        return { rows: [{ result: { id: actionId, status: 'proposed', providerSchedule } }] };
      }
      if (sql.includes('decide_intel_paid_video_schedule')) {
        events.push('decision');
        if (args[3] !== bindingHash || args[4] !== scheduleHash) throw dbError('55000', 'The displayed schedule changed. Refresh the release.');
        return { rows: [{ result: { id: actionId, kind: 'social.intel_paid_video', status: args[1] === 'approve' ? 'approved' : 'rejected', decided: true } }] };
      }
      return { rows: [{ result: { release: { providerSchedule } } }] };
    } });
  });
  const paidLinkedin = { inspectPaidStartAmendment: vi.fn(async () => { events.push('inventory'); return structuredClone(proof); }) };
  const paidActions = { executeOne: vi.fn(async () => { events.push('execute'); return { executed: true }; }) };
  const kick = vi.fn();
  const admin = creativeAdmin({ pool: null, session, paidLinkedin, paidActions, kick, paidVideoEnabled: true,
    paidStartAmendmentEnabled: true, ...options.adminOptions });
  return { admin, events, calls, session, paidLinkedin, paidActions, kick };
}

beforeEach(() => { vi.setSystemTime(new Date('2026-12-02T03:40:00Z')); });
afterEach(() => { vi.useRealTimers(); });

describe('owner later-start review boundary', () => {
  it('authorizes the source first, reads complete inventory, then freezes through the owner command without deciding or executing', async () => {
    const h = harness();
    const result = await h.admin.paidVideoLaterStartReview(token, { releaseId, actionId });
    expect(h.events).toEqual(['context', 'inventory', 'proposal']);
    expect(h.calls.every(call => call.sessionToken === token)).toBe(true);
    expect(h.paidLinkedin.inspectPaidStartAmendment).toHaveBeenCalledWith({ expectedPaidIdentity: binding.identity,
      states: [{ code: 'PA', name: 'Pennsylvania' }], originalStartAt: binding.startAt, endAt: binding.endAt, videoId: context.videoId });
    expect(h.calls[1].args).toEqual([releaseId, actionId, sourceSha256, reviewerId, JSON.stringify(proof)]);
    expect(result).toEqual({ id: actionId, status: 'proposed', providerSchedule });
    expect(result.providerSchedule.endAt).toBe(binding.endAt);
    expect(h.paidActions.executeOne).not.toHaveBeenCalled();
    expect(h.kick).not.toHaveBeenCalled();
    expect(creativeAdminActions.has('paidVideoLaterStartReview')).toBe(true);
  });
  it.each(['startAt', 'endAt', 'proof', 'sourceSha256', 'reviewerId', 'budgetCents', 'identity'])('rejects browser-supplied %s before any session or provider access', async key => {
    const h = harness();
    await expect(h.admin.paidVideoLaterStartReview(token, { releaseId, actionId, [key]: 'caller-controlled' })).rejects.toMatchObject({ status: 400 });
    expect(h.session).not.toHaveBeenCalled();
    expect(h.paidLinkedin.inspectPaidStartAmendment).not.toHaveBeenCalled();
  });
  it('fails closed before reads until the capability is installed', async () => {
    const h = harness({ adminOptions: { paidStartAmendmentEnabled: false } });
    await expect(h.admin.paidVideoLaterStartReview(token, { releaseId, actionId })).rejects.toMatchObject({ status: 503 });
    expect(h.events).toEqual([]);
  });
  it('does not call the provider when owner authorization fails', async () => {
    const h = harness({ denyOwner: true });
    await expect(h.admin.paidVideoLaterStartReview(token, { releaseId, actionId })).rejects.toMatchObject({ status: 403 });
    expect(h.paidLinkedin.inspectPaidStartAmendment).not.toHaveBeenCalled();
  });
  it('returns the already frozen schedule without another inventory or proposal', async () => {
    const already = { already: true, id: actionId, status: 'proposed', providerSchedule };
    const h = harness({ context: already });
    expect(await h.admin.paidVideoLaterStartReview(token, { releaseId, actionId })).toEqual(already);
    expect(h.events).toEqual(['context']);
    expect(h.paidActions.executeOne).not.toHaveBeenCalled();
  });
  it.each([
    { sourceExecution: 6 }, { sourceSha256: '' }, { reviewerId: '' }, { bindingHash: '' }, { videoId: 'https://foreign.example/video' },
    { binding: { ...binding, identity: 'wrong:identity' } }, { binding: { ...binding, endAt: '2026-12-13T01:38:00.000Z' } },
  ])('refuses a context outside the fixed source and original window (%j)', async changed => {
    const h = harness({ context: { ...context, ...changed } });
    await expect(h.admin.paidVideoLaterStartReview(token, { releaseId, actionId })).rejects.toMatchObject({ status: 409 });
    expect(h.events).toEqual(['context']);
  });
  it('hides provider response text and never proposes on denied or incomplete inventory', async () => {
    const h = harness();
    h.paidLinkedin.inspectPaidStartAmendment.mockRejectedValueOnce(new Error('secret raw provider response TOKEN=not-for-output'));
    await expect(h.admin.paidVideoLaterStartReview(token, { releaseId, actionId })).rejects.toMatchObject({ status: 409, message: expect.not.stringContaining('TOKEN') });
    expect(h.calls).toHaveLength(1);
    h.paidLinkedin.inspectPaidStartAmendment.mockResolvedValueOnce({ verified: false });
    await expect(h.admin.paidVideoLaterStartReview(token, { releaseId, actionId })).rejects.toMatchObject({ status: 409 });
    expect(h.calls.every(call => !call.sql.includes('propose_'))).toBe(true);
  });
  it('retains a concurrent source refusal after the read instead of retrying or approving', async () => {
    const h = harness({ sourceChanged: true });
    await expect(h.admin.paidVideoLaterStartReview(token, { releaseId, actionId })).rejects.toMatchObject({ status: 409 });
    expect(h.events).toEqual(['context', 'inventory', 'proposal']);
    expect(h.paidActions.executeOne).not.toHaveBeenCalled();
  });
  it('returns the capability and separate provider schedule with state', async () => {
    const h = harness();
    expect(await h.admin.paidVideoState(token)).toEqual({ laterStartReviewAvailable: true, campaignRetryReviewAvailable: false, closeAvailable: false,
      release: { providerSchedule, closure: null } });
  });
});

describe('displayed schedule owner decision', () => {
  it('passes both displayed hashes atomically, then uses the ordinary owner executor', async () => {
    const h = harness();
    expect(await h.admin.paidVideoScheduleDecision(token, decision)).toEqual({ id: actionId, kind: 'social.intel_paid_video', status: 'executed', decided: true });
    expect(h.calls[0].args).toEqual([actionId, 'approve', decision.note, bindingHash, scheduleHash]);
    expect(h.events).toEqual(['decision', 'execute']);
    expect(h.paidActions.executeOne).toHaveBeenCalledWith(actionId, { kind: 'social.intel_paid_video', sessionToken: token });
    expect(h.paidLinkedin.inspectPaidStartAmendment).not.toHaveBeenCalled();
  });
  it.each(['expectedBindingHash', 'expectedScheduleHash'])('refuses stale %s before the executor', async key => {
    const h = harness();
    await expect(h.admin.paidVideoScheduleDecision(token, { ...decision, [key]: 'e'.repeat(64) })).rejects.toMatchObject({ status: 409 });
    expect(h.paidActions.executeOne).not.toHaveBeenCalled();
    expect(h.calls).toHaveLength(1);
  });
  it('requires both displayed hashes, permits no schedule override, and waits for capability', async () => {
    const h = harness();
    await expect(h.admin.paidVideoScheduleDecision(token, { actionId, decision: 'approve' })).rejects.toMatchObject({ status: 400 });
    await expect(h.admin.paidVideoScheduleDecision(token, { ...decision, endAt: '2027-01-01T00:00:00Z' })).rejects.toMatchObject({ status: 400 });
    expect(h.calls).toHaveLength(0);
    const off = harness({ adminOptions: { paidStartAmendmentEnabled: false } });
    await expect(off.admin.paidVideoScheduleDecision(token, decision)).rejects.toMatchObject({ status: 503 });
    expect(off.calls).toHaveLength(0);
  });
  it('rejects an amended action through the same bound decision without execution', async () => {
    const h = harness();
    expect(await h.admin.paidVideoScheduleDecision(token, { ...decision, decision: 'reject' })).toMatchObject({ status: 'rejected', decided: true });
    expect(h.paidActions.executeOne).not.toHaveBeenCalled();
  });
  it.each([
    [{ failed: true, error: 'paid_video_start_elapsed' }, { status: 'failed', error: 'paid_video_start_elapsed' }],
    [{ skipped: true, needsSession: true }, { status: 'approved', needsSession: true }],
    [null, { status: 'approved' }],
  ])('preserves normal execution outcome %j', async (outcome, expected) => {
    const h = harness(); h.paidActions.executeOne.mockResolvedValueOnce(outcome);
    expect(await h.admin.paidVideoScheduleDecision(token, decision)).toMatchObject(expected);
  });
});
