/**
 * Owner-only screen clip editor. The footage is never sent to an AI provider,
 * kept in the gallery, or published by this operation. All encoding happens
 * locally in a temporary directory; only an explicitly requested TTS script
 * reaches ElevenLabs. Input audio is discarded (it may contain private speech).
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpError } from '../../sms-auth.mjs';
import { checkCopy, checkVisual } from './compliance.mjs';
import { drawingContext, h, reportOf, text } from './layouts.mjs';
import { withThemeFiles } from './themes.mjs';
import { drawFrame, ffmpegPath } from './video.mjs';
import { renderElement } from './render.mjs';
import { mp4Info } from './mp4.mjs';
import { narrationPlan, narrationSampleRate } from './narration.mjs';

export const screenClipLimit = 30 * 1024 * 1024;
export const screenFormats = Object.freeze({
  landscape: [1920, 1080], square: [1080, 1080], portrait: [1080, 1350], vertical: [1080, 1920],
});
const bad = message => new HttpError(400, message);
const validText = (s, max) => typeof s === 'string' && s.trim().length > 0 && s.length <= max && !/[\u0000-\u001f\u007f]/.test(s);
const number = (value, lo, hi) => typeof value === 'number' && Number.isFinite(value) && value >= lo && value <= hi;

export function screenSourceType(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16 || bytes.length > screenClipLimit) throw bad('Choose a WebM or MP4 clip under 30 MB.');
  if (bytes.subarray(0, 4).toString('hex') === '1a45dfa3') return 'matroska';
  if (bytes.toString('ascii', 4, 8) === 'ftyp') return 'mov';
  throw bad('Choose a genuine WebM or MP4 screen recording.');
}

/** No arbitrary filters, paths, URLs, scripts, or filenames are accepted. */
export function screenEditOptions(input) {
  if (!input || Object.keys(input).sort().join(',') !== 'attested,captionLines,cta,format,focus,narrate,product,start,end,title,zoom'.split(',').sort().join(',') ||
      input.attested !== true || !['caremetric-intel', 'carebase'].includes(input.product) || !Object.hasOwn(screenFormats, input.format) ||
      !number(input.start, 0, 120) || !number(input.end, 0, 180) || !number(input.end - input.start, 6, 54) ||
      ![1, 1.15, 1.3].includes(input.zoom) || !['center', 'top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(input.focus) || typeof input.narrate !== 'boolean' || !validText(input.title, 64) ||
      !validText(input.cta, 40) || !Array.isArray(input.captionLines) || input.captionLines.length > 6 ||
      input.captionLines.some(line => !validText(line, 85)) || (input.narrate && !input.captionLines.length))
    throw bad('Choose a 6–54 second demo-only clip, title, call to action, format, and up to six short caption lines.');
  return { ...input, start: Math.round(input.start * 100) / 100, end: Math.round(input.end * 100) / 100,
    title: input.title.trim(), cta: input.cta.trim(), captionLines: input.captionLines.map(line => line.trim()) };
}

export function screenCopyFindings(options, kit) {
  return checkCopy({ product: options.product, platform: 'linkedin', brandKit: kit, copy: {
    layout: 'headline', headline: options.title, primaryText: options.captionLines.join(' '), cta: options.cta,
    description: '', altText: '', overlay: { beats: options.captionLines }
  } });
}

async function run(binary, args, folder, signal) {
  signal?.throwIfAborted();
  await new Promise((resolve, reject) => {
    const child = spawn(binary, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-threads', '2', '-filter_threads', '2', '-filter_complex_threads', '2', ...args], {
      cwd: folder, stdio: ['ignore', 'ignore', 'ignore']
    });
    const stop = () => child.kill('SIGKILL');
    const timer = setTimeout(stop, 85000);
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
    child.once('error', () => reject(new HttpError(503, 'Screen video encoding is unavailable.')));
    child.once('close', code => {
      clearTimeout(timer); signal?.removeEventListener('abort', stop);
      if (code === 0 && !signal?.aborted) resolve();
      else reject(new HttpError(422, 'The recording could not be encoded within the limits. Use a shorter supported clip.'));
    });
  });
}
const fixed = n => n.toFixed(3);
const even = n => Math.floor(n / 2) * 2;
const inputFormat = ['-protocol_whitelist', 'file,pipe'];

export async function renderScreenClip({ bytes, options: raw, kit = {}, narrator = null, ffmpeg = null, signal = null }) {
  const format = screenSourceType(bytes);
  const options = screenEditOptions(raw);
  const findings = screenCopyFindings(options, kit);
  if (findings.some(f => f.level === 'block')) throw bad('The title, captions or call to action did not pass the current marketing checks.');
  if (options.narrate && narrator?.configured !== true) throw new HttpError(503, 'ElevenLabs narration is not configured.');
  const binary = ffmpeg ?? await ffmpegPath();
  if (!binary) throw new HttpError(503, 'Screen video encoding is unavailable.');
  const [width, height] = screenFormats[options.format];
  const bodySeconds = options.end - options.start;
  const intro = 2, outro = 3, total = bodySeconds + intro + outro;
  const folder = await mkdtemp(join(tmpdir(), 'hub-screen-'));
  try {
    await writeFile(join(folder, 'source.clip'), bytes, { mode: 0o600 });
    // Force the expected demuxer; no playlists, arbitrary protocols, subtitles, input audio or attached data.
    // Crop only when the owner selected a zoom. The complete unzoomed UI is letterboxed, never stretched.
    const canvas = '0x101116';
    const captionSpace = options.captionLines.length ? even(height * 0.17) : 0;
    const screenHeight = height - captionSpace;
    const focus = { center: [0.5, 0.5], 'top-left': [0, 0], 'top-right': [1, 0], 'bottom-left': [0, 1], 'bottom-right': [1, 1] }[options.focus];
    const vf = 'scale=' + width + ':' + screenHeight + ':force_original_aspect_ratio=decrease:force_divisible_by=2,' +
      'pad=' + width + ':' + screenHeight + ':(ow-iw)/2:(oh-ih)/2:' + canvas +
      ',scale=' + even(width * options.zoom) + ':' + even(screenHeight * options.zoom) + ',crop=' + width + ':' + screenHeight + ':(iw-ow)*' + focus[0] + ':(ih-oh)*' + focus[1] +
      ',pad=' + width + ':' + height + ':0:0:' + canvas + ',setsar=1,fps=24,format=yuv420p';
    await run(binary, [...inputFormat, '-f', format, '-ss', fixed(options.start), '-i', 'source.clip', '-map', '0:v:0', '-an', '-sn', '-dn',
      '-t', fixed(bodySeconds), '-vf', vf, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22', '-fs', String(60 * 1024 * 1024), '-movflags', '+faststart', 'body.mp4'], folder, signal);
    if ((await stat(join(folder, 'body.mp4'))).size >= 60 * 1024 * 1024) throw bad('The normalized recording exceeds the processing limit.');
    const body = mp4Info(await readFile(join(folder, 'body.mp4')));
    if (!body || Math.abs(body.durationSeconds - bodySeconds) > 0.18) throw bad('The selected trim ends after the recorded footage.');
    const files = await withThemeFiles(options.product);
    const context = () => drawingContext({ width, height, product: options.product, kit, files });
    const card = async (name, kind, words, seconds) => {
      const ctx = context();
      const timeline = { duration: seconds, scenes: [{ kind, text: words, start: 0, end: seconds }] };
      const picture = drawFrame({ ctx, timeline, t: seconds - 0.05, content: { headline: options.title, cta: options.cta }, captions: false });
      if (checkVisual(reportOf(ctx, 'video', picture)).some(f => f.level === 'block')) throw bad('A branded card did not pass the visual checks.');
      await writeFile(join(folder, name), await renderElement(picture, { width, height }));
    };
    await card('intro.png', 'hook', options.title, intro);
    await card('outro.png', 'end', options.cta, outro);
    let cues = options.captionLines.map((line, i, lines) => ({ kind: 'beat', text: line, start: bodySeconds * i / lines.length, end: bodySeconds * (i + 1) / lines.length }));
    let narration = null;
    if (options.narrate) {
      narration = await narrator.synthesize(narrationPlan({ duration: bodySeconds, scenes: cues }, {}), { signal });
      cues = narration.timeline.scenes;
      await writeFile(join(folder, 'speech.pcm'), narration.pcm, { mode: 0o600 });
    }
    for (const [i, cue] of cues.entries()) {
      const ctx = context();
      const value = cue.spokenText ?? cue.text;
      const captionWidth = even(width * 0.9);
      const captionHeight = captionSpace;
      const picture = h('div', { width: captionWidth, height: captionHeight, padding: 18, alignItems: 'center', justifyContent: 'center',
        backgroundColor: ctx.brand.ink, fontFamily: ctx.body },
        text(ctx, { role: 'caption', value, size: Math.round(width * 0.032), color: ctx.brand.paper, background: ctx.brand.ink,
          bold: true, width: captionWidth - 36, maxLines: 3, style: { textAlign: 'center' } }));
      await writeFile(join(folder, 'caption-' + i + '.png'), await renderElement(picture, { width: captionWidth, height: captionHeight }));
    }
    const args = [
      '-loop', '1', '-framerate', '24', '-t', fixed(intro), '-i', 'intro.png', '-i', 'body.mp4',
      '-loop', '1', '-framerate', '24', '-t', fixed(outro), '-i', 'outro.png',
      ...cues.flatMap((_, i) => ['-i', 'caption-' + i + '.png']),
      ...(narration ? ['-f', 's16le', '-ar', String(narrationSampleRate), '-ac', '1', '-i', 'speech.pcm'] : [])
    ];
    const filters = ['[0:v]setsar=1,format=yuv420p,setpts=PTS-STARTPTS[i]', '[1:v]setsar=1,format=yuv420p,setpts=PTS-STARTPTS[b]',
      '[2:v]setsar=1,format=yuv420p,setpts=PTS-STARTPTS[o]', '[i][b][o]concat=n=3:v=1:a=0[base]'];
    let previous = 'base';
    for (const [i, cue] of cues.entries()) {
      const next = 'cap' + i;
      filters.push('[' + previous + '][' + (i + 3) + ':v]overlay=x=(W-w)/2:y=H-h:enable=\'gte(t,' + fixed(intro + cue.start) +
        ')*lt(t,' + fixed(intro + cue.end) + ')\'[' + next + ']');
      previous = next;
    }
    await run(binary, [...args, '-filter_complex', filters.join(';'), '-map', '[' + previous + ']',
      ...(narration ? ['-map', (3 + cues.length) + ':a:0', '-af', 'atempo=' + narration.speed.toFixed(5) + ',adelay=2000:all=1,apad', '-c:a', 'aac', '-b:a', '128k'] : ['-an']),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', '24', '-t', fixed(total), '-fs', String(60 * 1024 * 1024), '-movflags', '+faststart', 'review.mp4'], folder, signal);
    if ((await stat(join(folder, 'review.mp4'))).size > 60 * 1024 * 1024) throw bad('The finished video exceeds the library limit.');
    const output = await readFile(join(folder, 'review.mp4'));
    const info = mp4Info(output);
    if (!info || info.width !== width || info.height !== height || Math.abs(info.durationSeconds - total) > 0.25)
      throw new HttpError(422, 'The finished video failed its format or duration check.');
    return { bytes: output, contentType: 'video/mp4', fileName: 'screen-demo-review.mp4' };
  } finally { await rm(folder, { recursive: true, force: true }); }
}
