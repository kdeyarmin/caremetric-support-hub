import { describe, expect, it, vi } from 'vitest';
import { alignNarration, narrationClient, narrationPlan, narrationSampleRate, videoRoute } from './narration.mjs';

const timeline = { duration: 15, scenes: [
  { kind: 'hook', text: 'Find new markets', start: 0, end: 5 },
  { kind: 'beat', text: 'Compare counties', start: 5, end: 12 },
  { kind: 'end', text: 'Learn more', start: 12, end: 15 }
] };
const plan = () => narrationPlan(timeline, { overlay: { kicker: 'For hospice teams' } });
function audioFor(p, seconds = 10) {
  const characters = Array.from(p.script);
  const step = (seconds - 0.25) / characters.length;
  return { pcm: Buffer.alloc(Math.round(seconds * narrationSampleRate) * 2), alignment: {
    characters, character_start_times_seconds: characters.map((_, i) => i * step),
    character_end_times_seconds: characters.map((_, i) => (i + 1) * step)
  } };
}
function responseFor(p, seconds = 10) {
  const { pcm, alignment } = audioFor(p, seconds);
  return Response.json({ audio_base64: pcm.toString('base64'), alignment });
}

describe('video studio routing', () => {
  it('never selects a paid provider in the internal mode and keeps legacy HeyGen fallback', () => {
    const asset = { lengthKey: '30s', hookType: 'proof' };
    expect(videoRoute('internal', asset, true)).toBe('internal');
    expect(videoRoute('heygen', asset, false)).toBe('internal');
    expect(videoRoute('heygen', asset, true)).toBe('heygen');
    expect(videoRoute('narrated', asset, true)).toBe('narrated');
  });
  it('reserves hybrid presenters for longer proof pieces, and keeps bumpers internal', () => {
    expect(videoRoute('hybrid', { lengthKey: '30s', hookType: 'proof' }, true)).toBe('heygen');
    expect(videoRoute('hybrid', { lengthKey: '30s', hookType: 'demo' }, true)).toBe('narrated');
    expect(videoRoute('hybrid', { lengthKey: '15s', hookType: 'proof' }, true)).toBe('narrated');
    expect(videoRoute('hybrid', { lengthKey: '45-60s', hookType: 'proof' }, false)).toBe('narrated');
    expect(videoRoute('hybrid', { lengthKey: '6s', hookType: 'proof' }, true)).toBe('internal');
  });
});

describe('narration plan and provider', () => {
  it('keeps the original audience, words, and CTA, and synchronizes the scenes', () => {
    const p = plan();
    expect(p.script).toBe('For hospice teams. Find new markets. Compare counties. Learn more.');
    const result = alignNarration(p, audioFor(p));
    expect(result.timeline.duration).toBe(15);
    expect(result.timeline.scenes[0].start).toBe(0);
    expect(result.timeline.scenes[1].start).toBeCloseTo(audioFor(p).alignment.character_start_times_seconds[p.offsets[1]]);
    expect(result.timeline.scenes.at(-1).spokenText).toBe('Learn more.');
    expect(result.timeline.scenes.at(-1).end).toBe(15);
  });
  it('refuses overlong copy before making a request', () => {
    expect(() => narrationPlan({ ...timeline, scenes: [{ kind: 'hook', text: 'word '.repeat(400) }] }, {})).toThrow();
  });
  it('refuses missing, changed or impossible provider timing and long speech', () => {
    const p = plan();
    const changed = audioFor(p); changed.alignment.characters[0] = 'X';
    expect(() => alignNarration(p, changed)).toThrow();
    const bad = audioFor(p); bad.alignment.character_start_times_seconds[2] = -1;
    expect(() => alignNarration(p, bad)).toThrow();
    expect(() => alignNarration(p, { ...audioFor(p), alignment: null })).toThrow();
    expect(() => alignNarration(p, audioFor(p, 30))).toThrow();
    expect(alignNarration(p, audioFor(p, 16)).speed).toBeGreaterThan(1);
  });
  it('does not contact the provider without credentials', async () => {
    const fetchImpl = vi.fn();
    const client = narrationClient({ fetchImpl });
    expect(client.configured).toBe(false);
    await expect(client.synthesize(plan())).rejects.toMatchObject({ code: 'narration_not_configured' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('sends only the approved script to the fixed API with bounded output and records a call', async () => {
    const p = plan();
    const fetchImpl = vi.fn(async () => responseFor(p));
    const record = vi.fn();
    const client = narrationClient({ apiKey: 'test-secret-not-real', voiceId: 'voice1', fetchImpl, record });
    const out = await client.synthesize(p);
    expect(out.pcm.length).toBe(narrationSampleRate * 2 * 10);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.elevenlabs.io/v1/text-to-speech/voice1/with-timestamps?output_format=pcm_24000');
    expect(opts.redirect).toBe('error');
    expect(JSON.parse(opts.body)).toEqual({ text: p.script, model_id: 'eleven_flash_v2_5' });
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ model: 'elevenlabs', outcome: 'completed', inputTokens: null }));
    expect(JSON.stringify(record.mock.calls)).not.toContain('test-secret-not-real');
    expect(JSON.stringify(record.mock.calls)).not.toContain(p.script);
  });
  it('fails closed on a provider rejection with no automatic paid retries', async () => {
    const fetchImpl = vi.fn(async () => new Response('provider failure', { status: 429 }));
    const record = vi.fn();
    const client = narrationClient({ apiKey: 'test-secret-not-real', voiceId: 'voice1', fetchImpl, record });
    await expect(client.synthesize(plan())).rejects.toMatchObject({ code: 'narration_refused' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'failed' }));
  });
});
