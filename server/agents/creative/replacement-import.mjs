/** Validate finished Intel replacement artwork without a model, regeneration, or provider write. */
import { createHash } from 'node:crypto';
import { HttpError } from '../../sms-auth.mjs';
import { mp4Info } from './mp4.mjs';
import { placements, validateAsset } from './specs.mjs';
import { checkCopy, checkText, verdictOf } from './compliance.mjs';

export const replacementImportLimit = 8_000_000;
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hashPattern = /^[a-f0-9]{64}$/;
const base64Pattern = /^[A-Za-z0-9+/]*={0,2}$/;
const allowed = new Set(['meta.feed_portrait','meta.feed_square','meta.story','meta.video_portrait']);
const required = ['originalAssetId','placement','headline','primaryText','description','cta','destination','altText','captions','sha256','data'];
const fail = message => { throw new HttpError(400, message); };
function line(value, limit, optional = false) {
  if (typeof value !== 'string' || value.length > limit || (!optional && !value.trim()) || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) fail('Invalid replacement copy.');
  return value.trim();
}
function pngDimensions(bytes) {
  if (bytes.length < 45 || bytes.subarray(0,8).toString('hex') !== '89504e470d0a1a0a' ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii',12,16) !== 'IHDR' ||
      bytes.subarray(-12).toString('hex') !== '0000000049454e44ae426082') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}
export function validateReplacementImport(input, brandKit = {}) {
  if (!input || Object.keys(input).sort().join(',') !== 'assets,attested' || input.attested !== true ||
      !Array.isArray(input.assets) || input.assets.length < 1 || input.assets.length > 7) fail('Choose up to seven finished replacements and confirm the privacy attestation.');
  const seen = new Set();
  let total = 0;
  return input.assets.map(row => {
    if (!row || Object.keys(row).sort().join(',') !== [...required].sort().join(',') ||
        typeof row.originalAssetId !== 'string' || !idPattern.test(row.originalAssetId) || seen.has(row.originalAssetId) ||
        !allowed.has(row.placement) || typeof row.sha256 !== 'string' || !hashPattern.test(row.sha256)) fail('Invalid or duplicate original asset in the package.');
    seen.add(row.originalAssetId);
    if (typeof row.data !== 'string' || row.data.length > replacementImportLimit || row.data.length % 4 !== 0 || !base64Pattern.test(row.data)) fail('Invalid replacement file.');
    const bytes = Buffer.from(row.data,'base64');
    total += bytes.length;
    if (bytes.toString('base64') !== row.data || !bytes.length || total > 5_000_000 || createHash('sha256').update(bytes).digest('hex') !== row.sha256) fail('Replacement checksum or package size does not match.');
    const spec = placements[row.placement];
    const video = spec.kind === 'video';
    const info = video ? mp4Info(bytes) : pngDimensions(bytes);
    if (!info) fail('Unreadable replacement artwork.');
    const copy = { headline: line(row.headline,255), primaryText: line(row.primaryText,2200), description: line(row.description,255,true),
      cta: line(row.cta,40), altText: line(row.altText,500), layout: 'screenshot' };
    const captions = line(row.captions,20000,true);
    if (video ? !/^WEBVTT\s/.test(captions) : Boolean(captions)) fail('Provide WebVTT captions for the video only.');
    if (video) copy.overlay = { beats: captions.split('\n').map(s=>s.trim()).filter(s=>s && s !== 'WEBVTT' && !/^\d+$/.test(s) && !s.includes('-->')) };
    const destination = row.destination;
    if (!['https://www.caremetricintel.com/','https://www.caremetricintel.com/county-report'].includes(destination) ||
        (copy.cta === 'Get county report' ? destination !== 'https://www.caremetricintel.com/county-report' :
         copy.cta !== 'Start free trial' || destination !== 'https://www.caremetricintel.com/')) fail('Use the reviewed trial or county-report destination.');
    const contentType = video ? 'video/mp4' : 'image/png';
    const checked = validateAsset({ placement: row.placement, ...info, bytes: bytes.length, contentType, copy, captions: video ? Boolean(captions) : null, lengthKey: video ? '15s' : null });
    if (!checked.ok) fail(checked.errors[0].message);
    const verdict = verdictOf([...checkCopy({product:'caremetric-intel',platform:'meta',copy,brandKit,offerCode:null}), ...checkText('meta',copy)]);
    if (verdict.verdict === 'block') fail('Replacement copy needs correction: ' + verdict.reasons[0].message);
    // An externally rendered asset always requires manual visual and release review; it is not an internally verified render.
    return { originalAssetId: row.originalAssetId, placement:row.placement, ...copy, captions, destination, data:row.data, sha256:row.sha256,
      width:info.width,height:info.height,durationSeconds:video?info.durationSeconds:null,contentType,compliance:verdict };
  });
}
