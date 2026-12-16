import { describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderScreenClip, screenEditOptions, screenSourceType, screenCopyFindings } from './screen-editor.mjs';
import { ffmpegPath } from './video.mjs';
import { alignNarration, narrationSampleRate } from './narration.mjs';
import { mp4Info } from './mp4.mjs';

const options = { product: 'caremetric-intel', format: 'square', start: 0, end: 6, zoom: 1.15, focus: 'top-left',
  title: 'Compare healthcare markets', cta: 'Learn more', captionLines: ['Compare healthcare markets.'], narrate: true, attested: true };
describe('private screen editor', () => {
  it('requires an attestation, bounded clip and exact safe editing fields', () => {
    expect(screenEditOptions(options)).toEqual(options);
    for (const patch of [{ attested: false }, { end: 61 }, { start: -1 }, { end: 3 }, { focus: 'arbitrary' },
      { zoom: 9 }, { captionLines: [] }, { title: 'x'.repeat(65) }, { inputUrl: 'https://example.com' }, { format: 'custom' }]) {
      expect(() => screenEditOptions({ ...options, ...patch })).toThrow();
    }
    expect(() => screenSourceType(Buffer.from('https://example.com/video'))).toThrow();
    expect(() => screenSourceType(Buffer.alloc(31 * 1024 * 1024))).toThrow();
    expect(screenCopyFindings({ ...options, title: 'Guaranteed results' }, {}).some(f => f.level === 'block')).toBe(true);
  });
  it('trims and encodes real synthetic moving footage with branded cards, caption overlays, and an audio track', async () => {
    const ffmpeg = await ffmpegPath();
    expect(ffmpeg).toBeTruthy();
    const folder = await mkdtemp(join(tmpdir(), 'screen-editor-test-'));
    try {
      const source = join(folder, 'test.mp4');
      const made = spawnSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-t', '7',
        '-c:v', 'libx264', '-threads', '2', '-pix_fmt', 'yuv420p', source], { timeout: 15000 });
      expect(made.status, made.stderr?.toString()).toBe(0);
      const synthesize = vi.fn(async plan => {
        const characters = Array.from(plan.script);
        const pcm = Buffer.alloc(narrationSampleRate * 3 * 2);
        for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(3000 * Math.sin(i * 2 * Math.PI * 440 / narrationSampleRate)), i * 2);
        return alignNarration(plan, { pcm, alignment: { characters, character_start_times_seconds: characters.map((_, i) => i * 2.7 / characters.length),
          character_end_times_seconds: characters.map((_, i) => (i + 1) * 2.7 / characters.length) } });
      });
      const result = await renderScreenClip({ bytes: await readFile(source), options, narrator: { configured: true, synthesize }, ffmpeg });
      expect(synthesize).toHaveBeenCalledTimes(1);
      expect(mp4Info(result.bytes)).toMatchObject({ width: 1080, height: 1080 });
      expect(mp4Info(result.bytes).durationSeconds).toBeCloseTo(11, 1);
      const output = join(folder, 'review.mp4');
      await writeFile(output, result.bytes);
      const audio = spawnSync(ffmpeg, ['-v', 'error', '-i', output, '-map', '0:a:0', '-f', 'null', '-'], { timeout: 15000 });
      expect(audio.status, audio.stderr?.toString()).toBe(0);
    } finally { await rm(folder, { recursive: true, force: true }); }
  }, 120000);
});
