import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAdmin, creativeAdminActions } from './admin.mjs';
import { paidVideoTemplate } from '../ads/paid-video-release.mjs';

// The December 2, 2026 release: LinkedIn created draft group 1262996744, then refused the campaign request (HTTP 422).
const token = 'owner-session';
const releaseId = '11111111-1111-4111-8111-111111111111';
const actionId = '22222222-2222-4222-8222-222222222222';
const reviewerId = '33333333-3333-4333-8333-333333333333';
const groupId = '1262996744';
const bindingHash = 'a'.repeat(64), sourceSha256 = 'b'.repeat(64), previousHash = 'c'.repeat(64), retryHash = 'e'.repeat(64);
const binding = { ...paidVideoTemplate, assetId: '44444444-4444-4444-8444-444444444444', startAt: '2026-12-02T01:38:00.000Z', endAt: '2026-12-12T01:38:00.000Z' };
const previousSchedule = { id: '55555555-5555-4555-8555-555555555555', hash: previousHash, startAt: '2026-12-02T04:26:00.000Z', endAt: binding.endAt, originalBindingHash: bindingHash };
const context = { binding, bindingHash, sourceSha256, reviewerId, videoId: 'urn:li:video:synthetic', sourceExecution: 8, groupId, previousSchedule, already: false };
const providerSchedule = { id: '66666666-6666-4666-8666-666666666666', hash: retryHash, startAt: '2026-12-05T03:51:00.000Z', endAt: binding.endAt, originalBindingHash: bindingHash };
const proof = { verified: true, identity: binding.identity, accountType: 'BUSINESS', videoId: context.videoId, videoAvailable: true,
  baselineGroupId: '1262446994', inventoryScope: 'all-documented-statuses-v1', complete: true, groupCount: 1, campaignCount: 0,
  groupPages: 1, campaignPages: 1, checkedAt: '2026-12-05T03:40:00.000Z', inventorySha256: 'd'.repeat(64) };
const closure = { releaseId, actionId, reason: 'linkedin_campaign_outside_hub', linkedinCampaignId: '915255634', closedBy: reviewerId,
  closedAt: '2026-12-05T04:30:00.000Z', ownerReport: { campaignName: 'CareMetric Intel 2026-12 video', campaignId: '915255634', status: 'PAUSED', spentCents: 4213, websiteVisits: 1 } };
const dbError = (code, message) => Object.assign(new Error(message), { code });

function harness(options = {}) {
  const events = [], calls = [];
  const readContext = structuredClone(options.context ?? context);
  const session = vi.fn(async (sessionToken, work) => {
    if (options.denyOwner) throw dbError('42501', 'Owner command required.');
    return work({ query: async (sql, args) => {
      calls.push({ sql, args, sessionToken });
      if (sql.includes('campaign_retry_review_context')) { events.push('context'); return { rows: [{ result: readContext }] }; }
      if (sql.includes('propose_intel_paid_campaign_retry')) {
        events.push('proposal');
        if (options.sourceChanged) throw dbError('55000', 'The source changed. Refresh the release.');
        return { rows: [{ result: { id: actionId, status: 'proposed', providerSchedule } }] };
      }
      if (sql.includes('close_intel_paid_video_release')) { events.push('close'); return { rows: [{ result: { ...closure, already: false } }] }; }
      if (sql.includes('get_intel_paid_release_closure')) { events.push('closure'); return { rows: [{ result: options.closure ?? null }] }; }
      return { rows: [{ result: { release: { providerSchedule: previousSchedule } } }] };
    } });
  });
  const paidLinkedin = {
    retireRefusedPaidGroup: vi.fn(async () => { events.push('retire'); return { retired: true, deleted: true, groupId }; }),
    inspectPaidStartAmendment: vi.fn(async () => { events.push('inventory'); return structuredClone(proof); }),
  };
  const paidActions = { executeOne: vi.fn(async () => { events.push('execute'); return { executed: true }; }) };
  const kick = vi.fn();
  const admin = creativeAdmin({ pool: null, session, paidLinkedin, paidActions, kick, paidVideoEnabled: true,
    paidStartAmendmentEnabled: true, paidCampaignRetryEnabled: true, ...options.adminOptions });
  return { admin, events, calls, session, paidLinkedin, paidActions, kick };
}

beforeEach(() => { vi.setSystemTime(new Date('2026-12-05T03:40:00Z')); });
afterEach(() => { vi.useRealTimers(); });

describe('owner campaign retry review boundary', () => {
  it('authorizes the recorded refusal, deletes the empty draft group, reads complete inventory, then proposes without deciding or executing', async () => {
    const h = harness();
    const result = await h.admin.paidVideoCampaignRetryReview(token, { releaseId, actionId });
    expect(h.events).toEqual(['context', 'retire', 'inventory', 'proposal']);
    expect(h.calls.every(call => call.sessionToken === token)).toBe(true);
    expect(h.calls[0].args).toEqual([releaseId, actionId]);
    expect(h.paidLinkedin.retireRefusedPaidGroup).toHaveBeenCalledWith({ expectedPaidIdentity: binding.identity, groupId });
    expect(h.paidLinkedin.inspectPaidStartAmendment).toHaveBeenCalledWith({ expectedPaidIdentity: binding.identity,
      states: [{ code: 'PA', name: 'Pennsylvania' }], originalStartAt: binding.startAt, endAt: binding.endAt, videoId: context.videoId });
    expect(h.calls[1].args).toEqual([releaseId, actionId, sourceSha256, reviewerId, JSON.stringify(proof)]);
    expect(result).toEqual({ id: actionId, status: 'proposed', providerSchedule });
    expect(result.providerSchedule.endAt).toBe(binding.endAt);
    expect(h.paidActions.executeOne).not.toHaveBeenCalled();
    expect(h.kick).not.toHaveBeenCalled();
    expect(creativeAdminActions.has('paidVideoCampaignRetryReview')).toBe(true);
  });
  it.each(['startAt', 'endAt', 'groupId', 'proof', 'sourceSha256', 'reviewerId', 'budgetCents', 'identity'])('rejects browser-supplied %s before any session or provider access', async key => {
    const h = harness();
    await expect(h.admin.paidVideoCampaignRetryReview(token, { releaseId, actionId, [key]: 'caller-controlled' })).rejects.toMatchObject({ status: 400 });
    expect(h.session).not.toHaveBeenCalled();
    expect(h.paidLinkedin.retireRefusedPaidGroup).not.toHaveBeenCalled();
  });
  it.each([{ paidCampaignRetryEnabled: false }, { paidStartAmendmentEnabled: false }, { paidVideoEnabled: false },
    { paidLinkedin: { inspectPaidStartAmendment: async () => proof } }])('fails closed before reads until the capability is installed (%#)', async adminOptions => {
    const h = harness({ adminOptions });
    await expect(h.admin.paidVideoCampaignRetryReview(token, { releaseId, actionId })).rejects.toMatchObject({ status: 503 });
    expect(h.events).toEqual([]);
  });
  it('does not call the provider when owner authorization fails', async () => {
    const h = harness({ denyOwner: true });
    await expect(h.admin.paidVideoCampaignRetryReview(token, { releaseId, actionId })).rejects.toMatchObject({ status: 403 });
    expect(h.paidLinkedin.retireRefusedPaidGroup).not.toHaveBeenCalled();
    expect(h.paidLinkedin.inspectPaidStartAmendment).not.toHaveBeenCalled();
  });
  it('returns an already proposed retry without deleting, reading or proposing again', async () => {
    const already = { already: true, id: actionId, status: 'proposed', providerSchedule };
    const h = harness({ context: already });
    expect(await h.admin.paidVideoCampaignRetryReview(token, { releaseId, actionId })).toEqual(already);
    expect(h.events).toEqual(['context']);
  });
  it.each([
    { sourceExecution: 7 }, { groupId: '1262446994' }, { sourceSha256: '' }, { reviewerId: '' }, { bindingHash: '' },
    { videoId: 'https://foreign.example/video' }, { previousSchedule: null },
    { previousSchedule: { ...previousSchedule, endAt: '2026-12-13T01:38:00.000Z' } },
    { previousSchedule: { ...previousSchedule, originalBindingHash: 'f'.repeat(64) } },
    { binding: { ...binding, identity: 'wrong:identity' } }, { binding: { ...binding, endAt: '2026-12-13T01:38:00.000Z' } },
  ])('refuses a context outside the recorded refusal and original window before touching LinkedIn (%j)', async changed => {
    const h = harness({ context: { ...context, ...changed } });
    await expect(h.admin.paidVideoCampaignRetryReview(token, { releaseId, actionId })).rejects.toMatchObject({ status: 409 });
    expect(h.events).toEqual(['context']);
  });
  it('refuses once the original window has ended', async () => {
    vi.setSystemTime(new Date('2026-12-12T01:38:00Z'));
    const h = harness();
    await expect(h.admin.paidVideoCampaignRetryReview(token, { releaseId, actionId })).rejects.toMatchObject({ status: 409 });
    expect(h.events).toEqual(['context']);
  });
  it('never reads inventory or proposes when the group deletion is not confirmed, and hides provider text', async () => {
    const h = harness();
    h.paidLinkedin.retireRefusedPaidGroup.mockRejectedValueOnce(new Error('secret raw provider response TOKEN=not-for-output'));
    await expect(h.admin.paidVideoCampaignRetryReview(token, { releaseId, actionId })).rejects.toMatchObject({ status: 409, message: expect.not.stringContaining('TOKEN') });
    h.paidLinkedin.retireRefusedPaidGroup.mockResolvedValueOnce({ retired: false, groupId });
    await expect(h.admin.paidVideoCampaignRetryReview(token, { releaseId, actionId })).rejects.toMatchObject({ status: 409 });
    h.paidLinkedin.retireRefusedPaidGroup.mockResolvedValueOnce({ retired: true, groupId: '999' });
    await expect(h.admin.paidVideoCampaignRetryReview(token, { releaseId, actionId })).rejects.toMatchObject({ status: 409 });
    expect(h.paidLinkedin.inspectPaidStartAmendment).not.toHaveBeenCalled();
    expect(h.calls.every(call => !call.sql.includes('propose_'))).toBe(true);
  });
  it('never proposes on denied or incomplete inventory after the deletion', async () => {
    const h = harness();
    h.paidLinkedin.inspectPaidStartAmendment.mockRejectedValueOnce(new Error('secret raw provider response TOKEN=not-for-output'));
    await expect(h.admin.paidVideoCampaignRetryReview(token, { releaseId, actionId })).rejects.toMatchObject({ status: 409, message: expect.not.stringContaining('TOKEN') });
    h.paidLinkedin.inspectPaidStartAmendment.mockResolvedValueOnce({ verified: false });
    await expect(h.admin.paidVideoCampaignRetryReview(token, { releaseId, actionId })).rejects.toMatchObject({ status: 409 });
    expect(h.calls.every(call => !call.sql.includes('propose_'))).toBe(true);
  });
  it('names the LinkedIn check that stopped each step, on screen and in one bounded log line, never provider text', async () => {
    const lines = [];
    const h = harness({ adminOptions: { log: line => lines.push(JSON.parse(line)) } });
    const conflict = Object.assign(new Error('raw provider text TOKEN=not-for-output'), { code: 'linkedin_video_inventory_conflict', check: 'other_groups',
      facts: { groups: 3, campaigns: 0, baseline: 'ACTIVE', target: 'DRAFT', groupStatuses: ['DRAFT'], campaignStatuses: [], name: 'TOKEN' } });
    h.paidLinkedin.retireRefusedPaidGroup.mockRejectedValueOnce(conflict);
    const retire = await h.admin.paidVideoCampaignRetryReview(token, { releaseId, actionId }).catch(caught => caught);
    expect(retire).toMatchObject({ status: 409 });
    expect(retire.message).toMatch(/No retry was proposed\. Reason: linkedin_video_inventory_conflict, other_groups\.$/);
    const http = Object.assign(new Error('LinkedIn refused the request.'), { code: 'linkedin_permission',
      linkedin: { status: 403, method: 'GET', resource: 'adCampaigns', serviceErrorCode: 100, errorCode: 'ACCESS_DENIED' } });
    h.paidLinkedin.inspectPaidStartAmendment.mockRejectedValueOnce(http);
    const inventory = await h.admin.paidVideoCampaignRetryReview(token, { releaseId, actionId }).catch(caught => caught);
    expect(inventory.message).toMatch(/try again\. Reason: linkedin_permission\.$/);
    h.paidLinkedin.retireRefusedPaidGroup.mockRejectedValueOnce(new TypeError('Cannot read properties of undefined (reading TOKEN)'));
    const bug = await h.admin.paidVideoCampaignRetryReview(token, { releaseId, actionId }).catch(caught => caught);
    expect(bug.message).toMatch(/Reason: unexpected\.$/);
    expect(lines).toEqual([
      { event: 'hub_paid_campaign_retry_refused', step: 'retire', code: 'linkedin_video_inventory_conflict', check: 'other_groups',
        facts: { groups: 3, campaigns: 0, baseline: 'ACTIVE', target: 'DRAFT', groupStatuses: ['DRAFT'], campaignStatuses: [] } },
      { event: 'hub_paid_campaign_retry_refused', step: 'inventory', code: 'linkedin_permission',
        linkedin: { status: 403, method: 'GET', resource: 'adCampaigns', serviceErrorCode: 100, errorCode: 'ACCESS_DENIED' } },
      { event: 'hub_paid_campaign_retry_refused', step: 'retire', code: 'unexpected', errorName: 'TypeError' },
    ]);
    expect(JSON.stringify(lines) + retire.message + inventory.message + bug.message).not.toContain('TOKEN');
    expect(h.calls.every(call => !call.sql.includes('propose_'))).toBe(true);
  });
  it('retains a concurrent source refusal after the reads instead of retrying or approving', async () => {
    const h = harness({ sourceChanged: true });
    await expect(h.admin.paidVideoCampaignRetryReview(token, { releaseId, actionId })).rejects.toMatchObject({ status: 409 });
    expect(h.events).toEqual(['context', 'retire', 'inventory', 'proposal']);
    expect(h.paidActions.executeOne).not.toHaveBeenCalled();
  });
  it('reports the capability with state only when both reviewed features are installed', async () => {
    expect(await harness().admin.paidVideoState(token)).toMatchObject({ laterStartReviewAvailable: true, campaignRetryReviewAvailable: true });
    expect(await harness({ adminOptions: { paidCampaignRetryEnabled: false } }).admin.paidVideoState(token)).toMatchObject({ campaignRetryReviewAvailable: false });
    expect(await harness({ adminOptions: { paidStartAmendmentEnabled: false } }).admin.paidVideoState(token)).toMatchObject({ campaignRetryReviewAvailable: false });
  });
});

describe('owner closure of the December release as handled outside the Hub', () => {
  const enabled = { adminOptions: { paidReleaseCloseEnabled: true } };
  it('closes the exact release step through the owner command and never calls LinkedIn', async () => {
    const h = harness(enabled);
    expect(await h.admin.paidVideoCloseOutside(token, { releaseId, actionId })).toEqual({ ...closure, already: false });
    expect(h.events).toEqual(['close']);
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0].sql).toContain('hub.close_intel_paid_video_release($1, $2)');
    expect(h.calls[0].args).toEqual([releaseId, actionId]);
    expect(h.calls[0].sessionToken).toBe(token);
    expect(h.paidLinkedin.retireRefusedPaidGroup).not.toHaveBeenCalled();
    expect(h.paidLinkedin.inspectPaidStartAmendment).not.toHaveBeenCalled();
    expect(h.paidActions.executeOne).not.toHaveBeenCalled();
    expect(h.kick).not.toHaveBeenCalled();
    expect(creativeAdminActions.has('paidVideoCloseOutside')).toBe(true);
  });
  it.each(['campaignId', 'spentCents', 'reason', 'note'])('rejects a browser-supplied %s before any session', async key => {
    const h = harness(enabled);
    await expect(h.admin.paidVideoCloseOutside(token, { releaseId, actionId, [key]: 'caller-controlled' })).rejects.toMatchObject({ status: 400 });
    await expect(h.admin.paidVideoCloseOutside(token, { releaseId: 'not-a-uuid', actionId })).rejects.toMatchObject({ status: 400 });
    expect(h.session).not.toHaveBeenCalled();
  });
  it.each([{}, { paidReleaseCloseEnabled: true, paidCampaignRetryEnabled: false }, { paidReleaseCloseEnabled: true, paidVideoEnabled: false }])(
    'fails closed until the closure is installed (%j)', async adminOptions => {
      const h = harness({ adminOptions });
      await expect(h.admin.paidVideoCloseOutside(token, { releaseId, actionId })).rejects.toMatchObject({ status: 503 });
      expect(h.session).not.toHaveBeenCalled();
    });
  it('keeps the owner refusal from the database', async () => {
    const h = harness({ ...enabled, denyOwner: true });
    await expect(h.admin.paidVideoCloseOutside(token, { releaseId, actionId })).rejects.toMatchObject({ status: 403 });
  });
  it('shows the closure with the release and stops offering the retry once closed', async () => {
    expect(await harness(enabled).admin.paidVideoState(token)).toMatchObject({ closeAvailable: true, campaignRetryReviewAvailable: true,
      release: { providerSchedule: previousSchedule, closure: null } });
    const closed = harness({ ...enabled, closure });
    expect(await closed.admin.paidVideoState(token)).toMatchObject({ closeAvailable: true, campaignRetryReviewAvailable: false, release: { closure } });
    const without = harness();
    expect(await without.admin.paidVideoState(token)).toMatchObject({ closeAvailable: false, campaignRetryReviewAvailable: true });
    expect(without.events).not.toContain('closure');
  });
});
