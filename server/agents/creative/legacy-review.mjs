import { createHash } from 'node:crypto';
import { checkPlatform, verdictOf } from './compliance.mjs';
import { pngSize, renderStatic } from './render.mjs';
import { reviewImage } from './vision.mjs';

export const legacyCreativeReviewFeature = 'platform.agents.creative-legacy-recheck.v2';
export const legacyCreativeContextVersion = 'legacy-drawn.1';
const softRules = new Set(['platform', 'text_heavy', 'brand_deviation', 'vision_note']);
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');

/** Recheck the original bytes and today's rules. This function never approves, publishes, or changes a record. */
export async function reviewLegacyCreative({ asset, findings = [], files = {}, run, minScore = 3 }) {
  // The database alone supplies this recovery flag after checking the first system recheck's immutable audit/action provenance.
  // Never reinterpret an arbitrary blocked asset as an old proposal, or discard a weak score or any other hard visual defect.
  const recovery = asset.legacyRecovery === true && asset.status === 'blocked'
    && asset.compliance?.version === 'creative-compliance.5' && asset.compliance.verdict === 'block'
    && !asset.compliance.review?.contextVersion && asset.compliance.review?.score >= minScore
    && Array.isArray(asset.compliance.reasons) && asset.compliance.reasons.some(reason => reason.level === 'block')
    && asset.compliance.reasons.every(reason => reason.level === 'note' || (reason.level === 'block' && reason.rule === 'vision_defect'))
    && Array.isArray(asset.compliance.review?.defects) && asset.compliance.review.defects.length > 0
    && asset.compliance.review.defects.every(defect => defect.kind === 'figure_mismatch');
  const previous = recovery ? asset.previousCompliance : asset.compliance;
  if (asset.provider !== 'internal' || asset.kind !== 'static' || (!recovery && asset.status !== 'proposed')
    || previous?.version !== 'creative-compliance.4' || previous.verdict !== 'warn'
    || !Array.isArray(previous.reasons) || !previous.reasons.length
    || previous.reasons.some(reason => !['warn', 'note'].includes(reason.level) || !softRules.has(reason.rule))) return { deferred: 'not_legacy_review' };
  // PostgreSQL's base64 encoder inserts newlines; a 5 MiB PNG remains within this bound including them.
  if (typeof asset.fileBase64 !== 'string' || asset.fileBase64.length > 7_100_000 || !/^[a-f0-9]{64}$/.test(asset.fileSha256 ?? '')) {
    return { deferred: 'file_unavailable' };
  }
  const png = Buffer.from(asset.fileBase64, 'base64');
  if (createHash('sha256').update(png).digest('hex') !== asset.fileSha256) return { deferred: 'file_changed' };
  const size = pngSize(png);
  const checked = [...findings];
  if (!size || !png.subarray(0, 8).equals(pngSignature) || size.width !== asset.width || size.height !== asset.height) {
    checked.push({ rule: 'platform', level: 'block', message: 'The stored image does not match its recorded PNG dimensions.' });
  } else {
    checked.push(...checkPlatform({ placement: asset.placement, ...size, bytes: png.length, contentType: 'image/png', copy: asset }));
  }
  // These measured layout notes describe these same bytes. Copy/platform and the image review are evaluated afresh below.
  checked.push(...previous.reasons.filter(reason => ['text_heavy', 'brand_deviation'].includes(reason.rule)).map(reason => ({ ...reason, level: 'note' })));
  const coded = verdictOf(checked);
  if (coded.verdict === 'block') return { compliance: coded };
  // The old render did not persist its text report. Reconstruct it, then prove it describes these exact original pixels before telling
  // vision what was drawn. This includes supporting copy and layout defaults, which the asset-field fallback cannot account for.
  // The reconstructed PNG is discarded; only the original, hash-checked file is reviewed or retained.
  let reconstructed;
  try {
    reconstructed = await renderStatic({ layout: asset.layout, width: asset.width, height: asset.height,
      product: asset.product, content: asset, kit: asset.brandKit ?? {}, files });
  } catch { return { deferred: 'layout_context_unavailable' }; }
  if (createHash('sha256').update(reconstructed.png).digest('hex') !== asset.fileSha256) return { deferred: 'layout_context_changed' };
  const reviewed = await reviewImage({ run, asset, png, report: reconstructed.report, minScore });
  // A spent budget or temporarily unavailable reviewer is not a new decision about this older image. Keep it for a later sweep.
  if (reviewed.review.skipped) return { deferred: reviewed.review.skipped };
  return { compliance: { ...verdictOf([...checked, ...reviewed.findings]),
    review: { ...reviewed.review, contextVersion: legacyCreativeContextVersion, fileSha256: asset.fileSha256 } } };
}
