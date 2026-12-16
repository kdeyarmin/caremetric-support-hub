/** Bounded private video-project transport and preflight.
 * The packet is a big-endian uint32 JSON length, JSON manifest, then raw clips.
 * No filenames, URLs, filter expressions or credential fields are accepted.
 */
import { HttpError } from '../../sms-auth.mjs';
import { screenFormats, screenSourceType, screenClipLimit } from './screen-editor.mjs';
import { narrationPlan } from './narration.mjs';

export const projectMediaLimit = 60 * 1024 * 1024;
export const projectManifestLimit = 16384;
export const projectPacketLimit = projectMediaLimit + projectManifestLimit + 4;
export const projectMaxScenes = 6;
export const projectMaxSeconds = 120;
const invalid = message => new HttpError(400, message);
const keys = (obj, expected) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).sort().join(',') === expected.split(',').sort().join(',');
const line = (value, max, required = true) => typeof value === 'string' && value.length <= max &&
  (!required || value.trim().length > 0) && !/[\u0000-\u001f\u007f]/.test(value);
const tick = n => typeof n === 'number' && Number.isFinite(n) && Number.isInteger(n * 4);
export const sceneSeconds = scene => scene.end - scene.start;

export function validateProject(input) {
  if (!keys(input, 'product,format,title,cta,attested,narrate,music,transition,scenes,files') ||
      input.attested !== true || !['caremetric-intel', 'carebase'].includes(input.product) ||
      typeof input.format !== 'string' || !Object.hasOwn(screenFormats, input.format) ||
      !line(input.title, 64) || !line(input.cta, 40) || typeof input.narrate !== 'boolean' ||
      !['none', 'quiet', 'standard'].includes(input.music) || !['cut', 'fade'].includes(input.transition) ||
      !Array.isArray(input.files) || !input.files.length || input.files.length > projectMaxScenes ||
      input.files.some(n => !Number.isSafeInteger(n) || n < 16 || n > screenClipLimit) ||
      input.files.reduce((sum, n) => sum + n, 0) > projectMediaLimit ||
      !Array.isArray(input.scenes) || !input.scenes.length || input.scenes.length > projectMaxScenes)
    throw invalid('Choose a private project with up to six scenes and 60 MB of source clips.');
  const used = new Set();
  const scenes = input.scenes.map(scene => {
    if (!keys(scene, 'source,start,end,zoom,focus,caption') || !Number.isInteger(scene.source) ||
        scene.source < 0 || scene.source >= input.files.length || !tick(scene.start) || !tick(scene.end) ||
        scene.start < 0 || scene.start > 150 || scene.end > 180 || sceneSeconds(scene) < 6 || sceneSeconds(scene) > 30 ||
        ![1, 1.15, 1.3].includes(scene.zoom) ||
        !['center','top-left','top-right','bottom-left','bottom-right'].includes(scene.focus) ||
        !line(scene.caption, 85, input.narrate))
      throw invalid('Each scene needs a valid source, 6–30 seconds of footage, zoom, focus, and a short caption if narrated.');
    used.add(scene.source);
    const caption = scene.caption.trim().replace(/\s+/g, ' ');
    return { ...scene, caption };
  });
  if (used.size !== input.files.length) throw invalid('Remove unused source clips.');
  const total = 5 + scenes.reduce((sum, scene) => sum + sceneSeconds(scene), 0);
  if (total > projectMaxSeconds) throw invalid('The completed project cannot exceed two minutes.');
  const project = { ...input, title: input.title.trim(), cta: input.cta.trim(), scenes, total };
  // Build every paid narration plan now. A bad later scene must not cause an
  // earlier provider call. The server never trusts a client quote.
  const narration = scenes.map(scene => {
    if (!project.narrate) return null;
    try { return narrationPlan({ duration: sceneSeconds(scene), scenes: [{kind:'beat', text:scene.caption,start:0,end:sceneSeconds(scene)}] }, {}); }
    catch { throw invalid('Shorten a scene caption or increase its duration before adding narration.'); }
  });
  return { project, narration, characters: narration.reduce((n, plan) => n + (plan ? Array.from(plan.script).length : 0), 0) };
}

export function unpackProject(packet) {
  if (!Buffer.isBuffer(packet) || packet.length < 5 || packet.length > projectPacketLimit)
    throw invalid('Invalid private project packet.');
  const length = packet.readUInt32BE(0);
  if (length < 2 || length > projectManifestLimit || 4 + length > packet.length)
    throw invalid('Invalid project manifest.');
  let manifest;
  try { manifest = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(packet.subarray(4, 4 + length))); }
  catch { throw invalid('Invalid project manifest.'); }
  const validated = validateProject(manifest);
  let offset = 4 + length;
  if (offset + manifest.files.reduce((n, bytes) => n + bytes, 0) !== packet.length)
    throw invalid('The source clip lengths do not match the project manifest.');
  const sources = manifest.files.map(size => {
    const bytes = packet.subarray(offset, offset + size); offset += size;
    return { bytes, format: screenSourceType(bytes) };
  });
  return { ...validated, sources };
}
