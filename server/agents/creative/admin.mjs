/**
 * What the owner does on the Creative screen (/admin/creative): read the gallery, the briefs, the brand kits and the learnings; edit a
 * brand kit; add or remove the logo and product screenshots; start a brief; and preview or download a file. Every call runs inside the
 * owner's SMS session and the hub.* operations authorize it themselves (administrator for reads, command assurance for changes), so this
 * module adds no authority, only input checks and reviewed error messages. Decisions use the AI team's audited decision operation.
 * Amended paid schedules add an atomic displayed-hash check before that same operation and its normal executor.
 */
import { HttpError, withSession } from '../../sms-auth.mjs';
import { reviewed } from '../admin.mjs';
import { availableFonts } from './brand.mjs';
import { offerCodes } from './offers.mjs';
import { mp4Info } from './mp4.mjs';
import { placements as allPlacements, platforms, uploadPlacements, validateAsset } from './specs.mjs';
import { themeSummaries } from './themes.mjs';
import { validateReplacementImport } from './replacement-import.mjs';
import { paidVideoBinding, paidVideoTemplate } from '../ads/paid-video-release.mjs';
import { linkedinCheckDetails, linkedinFailureDetails } from '../social/linkedin.mjs';

export const creativeAdminActions = new Set(['studio', 'brandKit', 'brandFile', 'removeBrandFile', 'brief', 'replacementDrafts', 'paidVideoState', 'paidVideoRequest', 'paidVideoReview', 'paidVideoLaterStartReview', 'paidVideoCampaignRetryReview', 'paidVideoCloseOutside', 'paidVideoScheduleDecision']);
/** An uploaded video is stored in the database (private.creative_files), which keeps files of at most 60 MB. */
export const videoUploadLimit = 62_914_560;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const products = ['carebase', 'caremetric-intel'];
const statuses = ['draft', 'rendering', 'ready', 'proposed', 'approved', 'rejected', 'expired', 'live', 'retired', 'failed'];
const hex = /^#[0-9A-Fa-f]{6}$/;
const healthWords = /\b(diagnos[ei]s|conditions?|diseases?|medications?|patients?|symptoms?|disabilit(y|ies)|pregnanc(y|ies)|cancers?|diabetes|depression|hiv)\b/i;
const control = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const sha256 = /^[0-9a-f]{64}$/;
/**
 * Why a LinkedIn step of the reviewed campaign retry stopped, from fixed codes, check tags, enums and counts only (no provider text):
 * the code and check go on the owner's screen, and everything here goes to the server log (December 5, 2026: the retry was refused
 * twice with nothing saying which check stopped it).
 */
function retryRefusal(step, error) {
  const code = /^linkedin_[a-z_]{1,40}$/.test(error?.code ?? '') ? error.code : error?.message === 'unverified' ? 'unverified' : 'unexpected';
  const name = ['TypeError', 'RangeError', 'SyntaxError', 'AbortError'].includes(error?.name) ? { errorName: error.name } : {};
  return { event: 'hub_paid_campaign_retry_refused', step, code, ...(code === 'unexpected' ? name : {}),
    ...linkedinCheckDetails(error), ...linkedinFailureDetails(error) };
}
const refusalWords = detail => ` Reason: ${detail.code}${detail.check ? `, ${detail.check}` : ''}.`;

function exactly(input, required, optional = []) {
  const keys = Object.keys(input ?? {});
  if (keys.some(key => !required.includes(key) && !optional.includes(key)) || required.some(key => !keys.includes(key))) throw new HttpError(400, 'Invalid request.');
  return input;
}
const line = (value, max, label, { min = 1 } = {}) => {
  if (typeof value !== 'string' || value.trim().length < min || value.length > max || control.test(value)) throw new HttpError(400, `Enter ${label} of at most ${max} characters.`);
  return value.trim();
};
const list = (value, allowed, label, { min = 0, max = allowed.length } = {}) => {
  if (!Array.isArray(value) || value.length < min || value.length > max || value.some(item => !allowed.includes(item)) || new Set(value).size !== value.length) throw new HttpError(400, `Choose ${label}.`);
  return value;
};

/** Which kind of image the bytes are, by their signature; null for anything else. */
export function imageKind(bytes) {
  if (bytes.length > 8 && bytes.readUInt32BE(0) === 0x89504e47 && bytes.readUInt32BE(4) === 0x0d0a1a0a) return 'image/png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return null;
}

export function creativeAdmin({ pool, kick = null, paidVideoEnabled = false, paidStartAmendmentEnabled = false, paidCampaignRetryEnabled = false, paidReleaseCloseEnabled = false, paidLinkedin = null,
  paidActions = null, session = (token, work) => withSession(pool, token, work), log = line => console.log(line) }) {
  const query = (token, operation, args = []) => session(token, async db =>
    (await db.query(`select ${operation}(${args.map((_, index) => `$${index + 1}`).join(', ')}) as result`, args)).rows[0].result).catch(error => { throw reviewed(error); });
  const soon = () => { if (kick) setImmediate(() => { Promise.resolve(kick()).catch(() => {}); }); };

  return {
    async paidVideoState(token, input = {}) {
      exactly(input, []);
      if (!paidVideoEnabled) throw new HttpError(503, 'The reviewed paid video release is not installed yet.');
      const closeAvailable = paidReleaseCloseEnabled && paidCampaignRetryEnabled;
      const state = await query(token, 'hub.get_intel_paid_video_release');
      const closure = closeAvailable && state?.release ? await query(token, 'hub.get_intel_paid_release_closure') : null;
      return { ...state, laterStartReviewAvailable: paidStartAmendmentEnabled,
        campaignRetryReviewAvailable: paidStartAmendmentEnabled && paidCampaignRetryEnabled && !closure, closeAvailable,
        ...(state?.release ? { release: { ...state.release, closure: closure ?? null } } : {}) };
    },

    async paidVideoRequest(token, input) {
      exactly(input, ['assetId', 'startAt', 'requestKey']);
      if (!paidVideoEnabled) throw new HttpError(503, 'The reviewed paid video release is not installed yet.');
      if (!uuid.test(input.requestKey ?? '')) throw new HttpError(400, 'Invalid request key.');
      let binding;
      try { binding = paidVideoBinding(input); } catch { throw new HttpError(400, 'Choose the approved flagship and a future UTC start time with ten days remaining in December.'); }
      return query(token, 'hub.request_intel_paid_video_release', [JSON.stringify(binding), input.requestKey]);
    },
    async paidVideoReview(token, input) {
      exactly(input, ['releaseId', 'actionId']);
      if (!paidVideoEnabled) throw new HttpError(503, 'The reviewed paid video release is not installed yet.');
      if (!uuid.test(input.releaseId ?? '') || !uuid.test(input.actionId ?? '')) throw new HttpError(400, 'Invalid release step.');
      return query(token, 'hub.review_intel_paid_video_step', [input.releaseId, input.actionId]);
    },
    async paidVideoLaterStartReview(token, input) {
      exactly(input, ['releaseId', 'actionId']);
      if (!paidVideoEnabled || !paidStartAmendmentEnabled || typeof paidLinkedin?.inspectPaidStartAmendment !== 'function') {
        throw new HttpError(503, 'The reviewed later-start operation is not installed yet.');
      }
      if (!uuid.test(input.releaseId ?? '') || !uuid.test(input.actionId ?? '')) throw new HttpError(400, 'Invalid release step.');
      // Authorize and snapshot the exact recorded refusal before any provider read. The final command rechecks this same
      // reviewer and source under locks, then freezes the later start; no date or provider proof comes from the browser.
      const context = await query(token, 'hub.intel_paid_later_start_review_context', [input.releaseId, input.actionId]);
      if (context?.already === true) return context;
      const binding = context?.binding;
      const start = Date.parse(binding?.startAt), end = Date.parse(binding?.endAt);
      if (!binding || Object.entries(paidVideoTemplate).some(([key, value]) => binding[key] !== value) ||
          !uuid.test(binding.assetId ?? '') || !sha256.test(context?.bindingHash ?? '') || !sha256.test(context?.sourceSha256 ?? '') ||
          !uuid.test(context?.reviewerId ?? '') || context?.sourceExecution !== 7 ||
          !/^urn:li:video:[A-Za-z0-9_-]{1,200}$/.test(context?.videoId ?? '') ||
          !Number.isFinite(start) || !Number.isFinite(end) || end - start !== 10 * 86400000 ||
          start < Date.parse('2026-12-01T05:00:00Z') || end > Date.parse('2027-01-01T05:00:00Z') || end <= Date.now()) {
        throw new HttpError(409, 'The recorded release no longer matches this later-start review. Refresh the release.');
      }
      let proof;
      try {
        proof = await paidLinkedin.inspectPaidStartAmendment({ expectedPaidIdentity: binding.identity,
          states: [{ code: 'PA', name: 'Pennsylvania' }], originalStartAt: binding.startAt, endAt: binding.endAt, videoId: context.videoId });
        if (proof?.verified !== true) throw new Error('unverified');
      } catch {
        throw new HttpError(409, 'The current account, finalized video and complete provider inventory could not be verified. No later start was proposed.');
      }
      return query(token, 'hub.propose_intel_paid_later_start', [input.releaseId, input.actionId, context.sourceSha256, context.reviewerId, JSON.stringify(proof)]);
    },
    /**
     * The owner's reviewed retry after LinkedIn refused the December campaign request (HTTP 422, December 2, 2026). The database names the
     * exact refused step and records the request first; the server then deletes that step's empty draft group only while LinkedIn shows
     * it is still that empty draft, reads the whole account again and proposes one new start. No date, group or proof comes from the browser.
     */
    async paidVideoCampaignRetryReview(token, input) {
      exactly(input, ['releaseId', 'actionId']);
      if (!paidVideoEnabled || !paidStartAmendmentEnabled || !paidCampaignRetryEnabled ||
          typeof paidLinkedin?.retireRefusedPaidGroup !== 'function' || typeof paidLinkedin?.inspectPaidStartAmendment !== 'function') {
        throw new HttpError(503, 'The reviewed campaign retry is not installed yet.');
      }
      if (!uuid.test(input.releaseId ?? '') || !uuid.test(input.actionId ?? '')) throw new HttpError(400, 'Invalid release step.');
      const context = await query(token, 'hub.intel_paid_campaign_retry_review_context', [input.releaseId, input.actionId]);
      if (context?.already === true) return context;
      const binding = context?.binding, previous = context?.previousSchedule;
      const start = Date.parse(binding?.startAt), end = Date.parse(binding?.endAt);
      if (!binding || Object.entries(paidVideoTemplate).some(([key, value]) => binding[key] !== value) ||
          !uuid.test(binding.assetId ?? '') || !sha256.test(context?.bindingHash ?? '') || !sha256.test(context?.sourceSha256 ?? '') ||
          !uuid.test(context?.reviewerId ?? '') || context?.sourceExecution !== 8 || context?.groupId !== '1262996744' ||
          !/^urn:li:video:[A-Za-z0-9_-]{1,200}$/.test(context?.videoId ?? '') ||
          !previous || previous.endAt !== binding.endAt || previous.originalBindingHash !== context.bindingHash ||
          !Number.isFinite(start) || !Number.isFinite(end) || end - start !== 10 * 86400000 ||
          start < Date.parse('2026-12-01T05:00:00Z') || end > Date.parse('2027-01-01T05:00:00Z') || end <= Date.now()) {
        throw new HttpError(409, 'The recorded release no longer matches this campaign retry. Refresh the release.');
      }
      const parameters = { expectedPaidIdentity: binding.identity, states: [{ code: 'PA', name: 'Pennsylvania' }] };
      try {
        const retired = await paidLinkedin.retireRefusedPaidGroup({ expectedPaidIdentity: binding.identity, groupId: context.groupId });
        if (retired?.retired !== true || retired.groupId !== context.groupId) throw new Error('unverified');
      } catch (error) {
        const detail = retryRefusal('retire', error);
        log(JSON.stringify(detail));
        throw new HttpError(409, `LinkedIn did not confirm that the refused request’s draft group is still empty and now deleted. No retry was proposed.${refusalWords(detail)}`);
      }
      let proof;
      try {
        proof = await paidLinkedin.inspectPaidStartAmendment({ ...parameters, originalStartAt: binding.startAt, endAt: binding.endAt, videoId: context.videoId });
        if (proof?.verified !== true) throw new Error('unverified');
      } catch (error) {
        const detail = retryRefusal('inventory', error);
        log(JSON.stringify(detail));
        throw new HttpError(409, `The draft group was removed, but the current account, finalized video and complete provider inventory could not be verified. No retry was proposed; try again.${refusalWords(detail)}`);
      }
      return query(token, 'hub.propose_intel_paid_campaign_retry', [input.releaseId, input.actionId, context.sourceSha256, context.reviewerId, JSON.stringify(proof)]);
    },
    /**
     * The owner's closure of the December release after its flight ran as a LinkedIn campaign made outside the Hub (December 5, 2026).
     * The database accepts only the exact refused campaign request, records the closure once and stops every later step; nothing is
     * sent to LinkedIn and the December allocation stays reserved. No fact comes from the browser.
     */
    async paidVideoCloseOutside(token, input) {
      exactly(input, ['releaseId', 'actionId']);
      if (!paidVideoEnabled || !paidCampaignRetryEnabled || !paidReleaseCloseEnabled) throw new HttpError(503, 'Closing the December release is not installed yet.');
      if (!uuid.test(input.releaseId ?? '') || !uuid.test(input.actionId ?? '')) throw new HttpError(400, 'Invalid release step.');
      return query(token, 'hub.close_intel_paid_video_release', [input.releaseId, input.actionId]);
    },
    async paidVideoScheduleDecision(token, input) {
      exactly(input, ['actionId', 'decision', 'expectedBindingHash', 'expectedScheduleHash'], ['note']);
      if (!paidVideoEnabled || !paidStartAmendmentEnabled || typeof paidActions?.executeOne !== 'function') {
        throw new HttpError(503, 'The reviewed schedule decision is not installed yet.');
      }
      if (!uuid.test(input.actionId ?? '') || !['approve', 'reject'].includes(input.decision) ||
          !sha256.test(input.expectedBindingHash ?? '') || !sha256.test(input.expectedScheduleHash ?? '')) throw new HttpError(400, 'Invalid displayed release schedule.');
      const note = input.note ?? null;
      if (note !== null && (typeof note !== 'string' || note.length > 1000)) throw new HttpError(400, 'Invalid note.');
      const decided = await query(token, 'hub.decide_intel_paid_video_schedule',
        [input.actionId, input.decision, note, input.expectedBindingHash, input.expectedScheduleHash]);
      let status = decided.status, error = null, needsSession = false;
      if (decided.decided && decided.status === 'approved') {
        // Match the ordinary team decision executor. The SQL wrapper atomically checks the two displayed hashes and
        // delegates to that same audited decision; a stale screen never records approval or reaches this executor.
        const outcome = await paidActions.executeOne(decided.id, { kind: decided.kind, sessionToken: token }).catch(() => null);
        if (outcome?.executed) status = 'executed';
        else if (outcome?.failed) { status = 'failed'; error = outcome.error ?? null; }
        else if (outcome?.skipped === true && outcome.needsSession === true) needsSession = true;
      }
      return { id: decided.id, kind: decided.kind, status, decided: decided.decided, ...(error ? { error } : {}), ...(needsSession ? { needsSession } : {}) };
    },
    /** The gallery, filtered by product, platform and status, with the briefs, the brand kits and the learnings. */
    async studio(token, input = {}) {
      exactly(input, [], ['product', 'platform', 'status', 'offset', 'limit']);
      const filter = {};
      if (input.product !== undefined && input.product !== null) filter.product = list([input.product], products, 'a product')[0];
      if (input.platform !== undefined && input.platform !== null) filter.platform = list([input.platform], platforms, 'a platform')[0];
      if (input.status !== undefined && input.status !== null) filter.status = list([input.status], statuses, 'a status')[0];
      for (const key of ['offset', 'limit']) {
        if (input[key] === undefined) continue;
        if (!Number.isInteger(input[key]) || input[key] < 0 || input[key] > (key === 'limit' ? 60 : 10000)) throw new HttpError(400, 'Invalid page.');
        filter[key] = input[key];
      }
      // Each product's brand theme comes with the gallery, so the brand kit editor shows what a blank field uses.
      return { ...(await query(token, 'hub.get_creative_studio', [JSON.stringify(filter)])), themes: themeSummaries() };
    },

    /** Edit one brand kit. Only the fields given change; a stale screen is refused. */
    async brandKit(token, input) {
      exactly(input, ['product', 'kit', 'expectedVersion']);
      const product = list([input.product], products, 'a product')[0];
      if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) throw new HttpError(400, 'Invalid version.');
      const kit = input.kit;
      if (!kit || typeof kit !== 'object' || Array.isArray(kit)) throw new HttpError(400, 'Invalid brand kit.');
      const clean = {};
      for (const [key, value] of Object.entries(kit)) {
        if (['primaryColor', 'secondaryColor', 'accentColor', 'textColor', 'backgroundColor'].includes(key)) {
          if (value !== '' && !(typeof value === 'string' && hex.test(value))) throw new HttpError(400, 'Colors are written #RRGGBB.');
          clean[key] = value;
        } else if (['headingFont', 'bodyFont'].includes(key)) {
          if (value !== '' && !availableFonts.includes(value)) throw new HttpError(400, `Choose a font the Hub has: ${availableFonts.join(', ')}.`);
          clean[key] = value;
        } else if (key === 'voiceNotes') clean[key] = typeof value === 'string' && value.length <= 2000 && !control.test(value) ? value : (() => { throw new HttpError(400, 'Voice notes are at most 2,000 characters.'); })();
        else if (key === 'requiredDisclaimers' || key === 'bannedPhrases') {
          if (!Array.isArray(value) || value.length > (key === 'bannedPhrases' ? 100 : 10) || value.some(item => typeof item !== 'string' || item.length > 200 || /[\r\n]/.test(item) || control.test(item))) {
            throw new HttpError(400, 'Each phrase or disclaimer is one line of at most 200 characters.');
          }
          clean[key] = value.map(item => item.trim()).filter(Boolean);
        } else if (key === 'videoAvatarId' || key === 'videoVoiceId') {
          if (value !== '' && !(typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value))) throw new HttpError(400, 'A HeyGen id is letters, digits, - and _.');
          clean[key] = value;
        } else if (key === 'captionsDefault') {
          if (typeof value !== 'boolean') throw new HttpError(400, 'Invalid captions setting.');
          clean[key] = value;
        } else throw new HttpError(400, 'Invalid brand kit field.');
      }
      return query(token, 'hub.set_brand_kit', [product, JSON.stringify(clean), input.expectedVersion]);
    },

    /** Add the logo (replacing the last one) or a screenshot, sent as base64. A screenshot needs the owner's attestation. */
    async brandFile(token, input) {
      exactly(input, ['product', 'kind', 'data', 'attested'], ['label']);
      const product = list([input.product], products, 'a product')[0];
      if (!['logo', 'screenshot'].includes(input.kind) || typeof input.data !== 'string' || typeof input.attested !== 'boolean') throw new HttpError(400, 'Invalid file.');
      if (input.kind === 'screenshot' && input.attested !== true) throw new HttpError(400, 'Confirm that the screenshot shows no patient, resident or personal information.');
      const bytes = Buffer.from(input.data, 'base64');
      const contentType = imageKind(bytes);
      if (!contentType || bytes.length > (input.kind === 'logo' ? 1048576 : 5242880)) throw new HttpError(400, 'A logo must be a PNG or JPEG of at most 1 MB, and a screenshot at most 5 MB.');
      const label = input.label === undefined ? '' : line(input.label, 120, 'a label', { min: 0 });
      return query(token, 'hub.add_brand_file', [product, input.kind, contentType, bytes, label, input.attested]);
    },

    /**
     * The owner's own finished video (Creative → Add a finished video), sent as the raw MP4. Its length and size are read from the file; it
     * becomes approved creative for each chosen placement it fits, one per platform, for the Social Media Manager to use in posts that still
     * wait for the owner's approval. The owner attests that it shows no patient, resident or personal information.
     */
    async video(token, input) {
      exactly(input, ['product', 'placements', 'label', 'attested', 'requestKey', 'bytes'], ['videoScope']);
      const product = list([input.product], products, 'a product')[0];
      const chosen = list(input.placements, uploadPlacements.map(spec => spec.key), 'where the video may be used', { min: 1, max: 4 });
      if (new Set(chosen.map(key => allPlacements[key].platform)).size !== chosen.length) throw new HttpError(400, 'Choose one placement per platform.');
      const label = line(input.label, 120, 'a name for the video');
      if (input.attested !== true) throw new HttpError(400, 'Confirm that the video shows no patient, resident or personal information.');
      if (typeof input.requestKey !== 'string' || !uuid.test(input.requestKey)) throw new HttpError(400, 'Invalid request key.');
      const bytes = input.bytes;
      if (!Buffer.isBuffer(bytes) || bytes.length > videoUploadLimit) throw new HttpError(400, 'The video must be an MP4 file of at most 60 MB.');
      const info = mp4Info(bytes);
      if (!info) throw new HttpError(400, 'The file is not an MP4 video with a picture this screen can read.');
      const landscapeLinkedInOnly = chosen.length === 1 && chosen[0] === 'linkedin.video_landscape';
      if (info.durationSeconds > (landscapeLinkedInOnly ? 180 : 120)) {
        throw new HttpError(400, landscapeLinkedInOnly ? 'A LinkedIn landscape video must be at most three minutes long.' : 'The video must be at most two minutes long.');
      }
      for (const key of chosen) {
        const checked = validateAsset({ placement: key, width: info.width, height: info.height, bytes: bytes.length, contentType: 'video/mp4', durationSeconds: info.durationSeconds });
        if (!checked.ok) throw new HttpError(400, checked.errors[0].message);
      }
      if (product === 'caremetric-intel') {
        const scope = list([input.videoScope], ['all_markets', 'home_health', 'hospice', 'skilled_nursing', 'personal_care', 'assisted_living'], 'the intended Intel video market')[0];
        return query(token, 'hub.add_scoped_creative_video', [chosen, label, bytes, info.durationSeconds, info.width, info.height, true, input.requestKey, scope]);
      }
      if (input.videoScope !== undefined) throw new HttpError(400, 'Video market classification applies only to Intel.');
      return query(token, 'hub.add_creative_video', [product, chosen, label, bytes, info.durationSeconds, info.width, info.height, true, input.requestKey]);
    },

    /** Import rendered replacements into the normal manual-review queue; never approve or regenerate. */
    async replacementDrafts(token, input) {
      // Authorize the gallery read first, then check copy against the current product kit.
      const studio = await query(token, 'hub.get_creative_studio', [JSON.stringify({product:'caremetric-intel',limit:1})]);
      const kit = studio.brandKits?.find(item => item.product === 'caremetric-intel') ?? {};
      const rows = validateReplacementImport(input,kit);
      return query(token,'hub.stage_creative_replacements',[JSON.stringify(rows),true]);
    },

    async removeBrandFile(token, input) {
      exactly(input, ['id']);
      if (typeof input.id !== 'string' || !uuid.test(input.id)) throw new HttpError(400, 'Invalid file.');
      return query(token, 'hub.remove_brand_file', [input.id]);
    },

    /** The owner's own brief. The drafting task starts straight away; the same request key never makes a second brief. */
    async brief(token, input) {
      exactly(input, ['product', 'goal', 'audience', 'platforms', 'formats', 'requestKey'], ['offerCode', 'videoLengths', 'angle']);
      const brief = {
        product: list([input.product], products, 'a product')[0],
        goal: line(input.goal, 500, 'a goal'),
        audience: line(input.audience, 500, 'an audience'),
        platforms: list(input.platforms, platforms, 'at least one platform', { min: 1 }),
        formats: list(input.formats, ['static', 'video'], 'images, videos or both', { min: 1 }),
        videoLengths: input.videoLengths === undefined ? [] : list(input.videoLengths, ['6s', '15s', '30s', '45-60s'], 'video lengths'),
        angle: input.angle === undefined ? '' : line(input.angle, 500, 'an angle', { min: 0 }),
        offerCode: input.offerCode === undefined || input.offerCode === null || input.offerCode === '' ? null : list([input.offerCode], offerCodes, 'a live offer')[0],
      };
      if (healthWords.test(brief.audience)) throw new HttpError(400, 'Describe the audience as organizations and roles, never by a health condition.');
      if (brief.formats.includes('video') && !brief.videoLengths.length) brief.videoLengths = ['15s'];
      if (!brief.formats.includes('video')) brief.videoLengths = [];
      if (typeof input.requestKey !== 'string' || !uuid.test(input.requestKey)) throw new HttpError(400, 'Invalid request key.');
      const created = await query(token, 'hub.create_creative_brief', [JSON.stringify(brief), input.requestKey]);
      soon();
      return created;
    },

    /** One file to preview or download: `{ contentType, bytes, fileName }`. */
    async file(token, id) {
      if (typeof id !== 'string' || !uuid.test(id)) throw new HttpError(400, 'Invalid file.');
      const row = await session(token, async db => (await db.query('select content_type, bytes, file_name from hub.get_creative_file($1)', [id])).rows[0]).catch(error => { throw reviewed(error); });
      if (!row) throw new HttpError(404, 'File unavailable.');
      return { contentType: row.content_type, bytes: row.bytes, fileName: row.file_name };
    },
  };
}
