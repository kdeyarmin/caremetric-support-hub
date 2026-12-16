/**
 * Optional, bounded text-to-speech for the Hub's existing branded renderer.
 * The provider receives only the already checked creative copy, never app
 * screenshots, customer text or healthcare records. No provider URL is stored.
 */
export const narrationSampleRate = 24000;
export const narrationModel = 'eleven_flash_v2_5';
export const narrationMaxCharacters = 650;
const maxResponseBytes = 6 * 1024 * 1024;
const failure = code => Object.assign(new Error('The video narration could not be made.'), { code });
const voicePattern = /^[A-Za-z0-9_-]{1,100}$/;
const normalize = value => String(value ?? '').trim().replace(/\s+/g, ' ');
const sentence = value => /[.!?]$/.test(value) ? value : value + '.';

/** Preserve the existing modes. Hybrid spends on presenters only for longer
 * proof pieces with a configured avatar; six-second bumpers stay internal. */
export function videoRoute(mode, asset, presenterReady) {
  if (mode === 'heygen') return presenterReady ? 'heygen' : 'internal';
  if (mode === 'narrated') return 'narrated';
  if (mode === 'hybrid') {
    if (asset.lengthKey === '6s') return 'internal';
    return presenterReady && asset.hookType === 'proof' && ['30s', '45-60s'].includes(asset.lengthKey) ? 'heygen' : 'narrated';
  }
  return 'internal';
}

/** Construct one script from the approved visual scene sequence. No invented
 * words and no silent truncation of facts or the CTA. */
export function narrationPlan(timeline, content) {
  if (!Number.isFinite(timeline.duration) || timeline.duration < 6 || timeline.duration > 60 ||
      !Array.isArray(timeline.scenes) || !timeline.scenes.length) throw failure('narration_script_invalid');
  const scenes = timeline.scenes.map(scene => {
    const kicker = scene.kind === 'hook' ? normalize(content.overlay?.kicker) : '';
    const line = normalize(scene.text);
    const spokenText = [kicker, line].filter(Boolean).map(sentence).join(' ');
    if (!spokenText) throw failure('narration_script_invalid');
    return { ...scene, spokenText };
  });
  let script = '';
  const offsets = scenes.map(scene => {
    if (script) script += ' ';
    const start = Array.from(script).length;
    script += scene.spokenText;
    return start;
  });
  const chars = Array.from(script).length;
  // Guard both cost and readability before an external request. A script
  // exceeding this needs an editorial revision, not a paid retry.
  if (chars > narrationMaxCharacters || script.split(/\s+/).length > Math.floor(timeline.duration * 3.1))
    throw failure('narration_script_too_long');
  return { scenes, offsets, script, duration: timeline.duration };
}

/** Check provider alignment against the exact original text. Reject malformed,
 * missing or implausible timing instead of guessing where captions belong. */
export function alignNarration(plan, { pcm, alignment } = {}) {
  const duration = Buffer.isBuffer(pcm) && pcm.length % 2 === 0 ? pcm.length / (2 * narrationSampleRate) : 0;
  const chars = Array.from(plan.script);
  const starts = alignment?.character_start_times_seconds;
  const ends = alignment?.character_end_times_seconds;
  if (!(duration >= 0.3 && duration <= 90) || !Array.isArray(alignment?.characters) ||
      alignment.characters.length !== chars.length || alignment.characters.some((c, i) => c !== chars[i]) ||
      !Array.isArray(starts) || !Array.isArray(ends) || starts.length !== chars.length || ends.length !== chars.length ||
      starts.some((start, i) => !Number.isFinite(start) || !Number.isFinite(ends[i]) || start < 0 ||
        ends[i] < start || ends[i] > duration + 0.1 || (i > 0 && start < starts[i - 1] - 0.001)))
    throw failure('narration_alignment_invalid');
  // A small speed-up can fit the chosen ad slot. Never cut spoken words.
  const speed = Math.max(1, duration / (plan.duration - 0.25));
  if (speed > 1.2) throw failure('narration_too_long');
  const boundaries = plan.offsets.map((offset, i) => i === 0 ? 0 : starts[offset] / speed);
  boundaries.push(plan.duration);
  const scenes = plan.scenes.map((scene, i) => ({ ...scene, start: boundaries[i], end: boundaries[i + 1] }));
  if (scenes.some(scene => scene.end - scene.start < 0.7) || scenes.at(-1).end - scenes.at(-1).start < 1.2)
    throw failure('narration_alignment_invalid');
  return { pcm, speed, timeline: { duration: plan.duration, scenes } };
}

async function boundedJson(response) {
  const length = Number(response.headers.get('content-length') ?? 0);
  if (length > maxResponseBytes || !response.body) throw failure('narration_response_invalid');
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxResponseBytes) throw failure('narration_response_invalid');
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { throw failure('narration_response_invalid'); }
  finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

/** One synchronous, non-retried request per claimed asset. The call is accounted
 * for in the existing usage ledger; provider charges are not guessed. */
export function narrationClient({ apiKey = '', voiceId = '', fetchImpl = fetch, record = null } = {}) {
  const configured = typeof apiKey === 'string' && apiKey.trim().length >= 10 && voicePattern.test(voiceId);
  return {
    configured,
    async synthesize(plan, { signal } = {}) {
      if (!configured) throw failure('narration_not_configured');
      if (!plan?.script || Array.from(plan.script).length > narrationMaxCharacters) throw failure('narration_script_invalid');
      signal?.throwIfAborted();
      const began = Date.now();
      let outcome = 'failed';
      try {
        let response;
        try {
          response = await fetchImpl('https://api.elevenlabs.io/v1/text-to-speech/' + encodeURIComponent(voiceId) + '/with-timestamps?output_format=pcm_24000', {
            method: 'POST', redirect: 'error',
            signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(35000)]) : AbortSignal.timeout(35000),
            headers: { 'xi-api-key': apiKey.trim(), 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ text: plan.script, model_id: narrationModel })
          });
        } catch { throw failure('narration_unavailable'); }
        if (!response.ok) { await response.body?.cancel().catch(() => {}); throw failure('narration_refused'); }
        const data = await boundedJson(response);
        if (typeof data.audio_base64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(data.audio_base64))
          throw failure('narration_response_invalid');
        const out = alignNarration(plan, { pcm: Buffer.from(data.audio_base64, 'base64'), alignment: data.alignment });
        outcome = 'completed';
        return out;
      } finally {
        // No transcript, secret or provider response is recorded.
        try { await record?.({ caseId: null, actor: 'automation', feature: 'agent_creative_director', model: 'elevenlabs', outcome,
          inputTokens: null, outputTokens: null, latencyMs: Date.now() - began }); } catch { /* usage recorder is best effort */ }
      }
    }
  };
}
