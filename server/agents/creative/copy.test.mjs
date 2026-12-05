import { describe, expect, it, vi } from 'vitest';
import { schemaDefects } from '../runtime/schema.mjs';
import { products as facts } from '../content/facts.mjs';
import { checkCopy, checkText, verdictOf } from './compliance.mjs';
import { audienceFor, briefUserMessage, chooseVariants, conceptSchema, conceptSystem, craftExamples, landingFor, normalizeVariant, planPlacements, segmentFor, segments, variantsSchema, variantsSystem } from './copy.mjs';
import { heygenClient, heygenFrame, heygenScript } from './heygen.mjs';
import { placements } from './specs.mjs';

const variant = (hook, layout = 'headline', over = {}) => ({ hook, layout, headline: `A ${hook} headline`, primaryText: 'Primary text.', description: 'Desc', cta: 'Start free trial', altText: 'Alt',
  overlay: { kicker: '', stat: '', statLabel: '', statSource: '', quote: '', quoteSource: '', offerLine: '', checklist: [], screenshotId: '', beats: [] }, ...over });

describe('creative copy', () => {
  it('asks for closed JSON with the fact sheet and the rules in cached system prompts', () => {
    expect(schemaDefects(conceptSchema)).toEqual([]);
    expect(schemaDefects(variantsSchema)).toEqual([]);
    for (const system of [conceptSystem, variantsSystem]) {
      expect(system).toContain('CareMetric fact sheet');
      expect(system).toContain('Never tell anyone to enter or use a code');
      expect(system).toContain('CMS, Medicare, Medicaid');
      expect(system).toContain('brandTheme');
      // The product's catalog follows as its own block (features.test.mjs); the prompt says how to use it and what not to imply.
      expect(system).toContain('The product\'s own catalog follows these instructions');
      expect(system).toContain('Quote none of its percentages');
      expect(system).toContain('a readiness score as a prediction of survey results');
    }
  });

  it('asks for copy that stops the scroll and sells, and shows better lines that pass every copy rule a draft must', () => {
    expect(new Set(craftExamples.map(item => item.product))).toEqual(new Set(['carebase', 'caremetric-intel']));
    for (const example of craftExamples) {
      // The examples follow the prompt's own hook rules: short headlines, and nothing opens on the brand, the product or a feature.
      expect(example.headline.length).toBeLessThanOrEqual(40);
      expect(example.headline.split(/\s+/).length).toBeLessThanOrEqual(7);
      for (const line of [example.headline, example.primaryText]) expect(line).not.toMatch(/^(CareMetric|CareBase|Intel|Survey Day Mode)\b/);
    }
    for (const system of [conceptSystem, variantsSystem]) {
      expect(system).toContain('Stop the scroll first');
      // Owner direction 2026-11-14: Intel is a marketing workspace, not a compliance product.
      expect(system).toContain('Intel is a marketing workspace, not a compliance product');
      expect(system).toContain('Never open the headline or the primary text with CareMetric');
      expect(system).toContain('Benefit first, feature second');
      expect(system).toContain('reads like a product manual, a feature list or a slogan');
      for (const example of craftExamples) {
        expect(system).toContain(`"${example.headline}"`);
        expect(system).toContain(`"${example.primaryText}"`);
      }
    }
    // The bar the model is shown must clear the same checks as its drafts: no warning or block on the feed placements.
    for (const example of craftExamples) {
      const copy = variant('problem', 'headline', { headline: example.headline, primaryText: example.primaryText, description: '', cta: 'Start free trial', altText: '',
        overlay: { ...variant().overlay, kicker: example.product === 'carebase' ? 'For personal care home administrators' : 'For home health and hospice marketers' } });
      for (const platform of ['meta', 'linkedin']) {
        expect(verdictOf([...checkCopy({ product: example.product, platform, copy }), ...checkText(platform, copy)])).toMatchObject({ verdict: 'pass' });
      }
    }
  });

  it('writes for everyone the fact sheet says Intel is for, not only home health and hospice', () => {
    // Every segment is the fact sheet's own wording, and the prompt names them all.
    for (const segment of segments['caremetric-intel']) expect(facts.intel.forWhom.toLowerCase()).toContain(segment);
    for (const segment of ['hospitals', 'nursing homes', 'personal care homes', 'home health agencies', 'hospice agencies']) expect(conceptSystem).toContain(segment);
    expect(conceptSystem).toContain('not only home health and hospice');
    expect(conceptSystem).toContain('existing targeted creative segments, not the product\'s eligibility');
    expect(conceptSystem).toContain('physician practices, behavioral health, rehabilitation, therapy');
    expect(audienceFor('caremetric-intel')).toMatch(/home health agencies, hospice agencies, nursing homes, personal care homes and assisted living facilities$/);
    expect(audienceFor('caremetric-intel', 'nursing homes')).toMatch(/ at nursing homes$/);
    expect(audienceFor('caremetric-intel', 'not a segment')).toBe(audienceFor('caremetric-intel'));
    expect(audienceFor('carebase')).toMatch(/Pennsylvania personal care homes and Assisted Living Facilities$/);
    // Briefs take turns across the segments; a plan item that names one keeps it; CareBase has one audience.
    expect([0, 1, 2, 3, 4].map(turn => segmentFor('caremetric-intel', 'Plan your week', turn))).toEqual(['home health agencies', 'hospice agencies', 'nursing homes', 'personal care homes', 'assisted living facilities']);
    expect(segmentFor('caremetric-intel', 'ALF leaders', 0)).toBe('assisted living facilities');
    expect(segmentFor('caremetric-intel', 'Hospital liaisons', 0)).toBe('hospitals');
    expect(conceptSystem).toContain('five primary marketing markets');
    expect(segmentFor('caremetric-intel', 'Skilled nursing teams', 0)).toBe('nursing homes');
    expect(segmentFor('caremetric-intel', 'Plan your week', 0, new Set(['home health agencies']))).toBe('hospice agencies');
    expect(segmentFor('carebase', 'anything', 3)).toBeNull();
  });

  it('keeps a layout only when its content exists, and the offer card only with a live offer', () => {
    expect(normalizeVariant(variant('proof', 'stat')).layout).toBe('headline');
    expect(normalizeVariant(variant('demo', 'screenshot', { overlay: { ...variant().overlay, screenshotId: 'nope' } }), { screenshots: [{ id: 's1' }] }).layout).toBe('headline');
    expect(normalizeVariant(variant('demo', 'screenshot', { overlay: { ...variant().overlay, screenshotId: 's1' } }), { screenshots: [{ id: 's1' }] }).layout).toBe('screenshot');
    expect(normalizeVariant(variant('offer', 'offer', { overlay: { ...variant().overlay, offerLine: '75% off your first 12 months' } })).layout).toBe('headline');
    expect(normalizeVariant(variant('offer', 'offer', { overlay: { ...variant().overlay, offerLine: '75% off your first 12 months' } }), { offer: { code: 'FOUNDERS75' } }).layout).toBe('offer');
  });

  // Owner direction, December 5, 2026: every image says who it is for; a missing or wrong line is the brief's own.
  it('fills the line above the headline with the brief\'s audience when the model left it out or named another', () => {
    const hospice = { product: 'caremetric-intel', kinds: ['hospice agencies'] };
    expect(normalizeVariant(variant('problem'), { target: hospice }).overlay.kicker).toBe('For hospice marketing teams');
    expect(normalizeVariant(variant('problem', 'headline', { overlay: { ...variant().overlay, kicker: 'For nursing home teams' } }), { target: hospice }).overlay.kicker).toBe('For hospice marketing teams');
    expect(normalizeVariant(variant('problem', 'headline', { overlay: { ...variant().overlay, kicker: 'Hospice liaisons' } }), { target: hospice }).overlay.kicker).toBe('Hospice liaisons');
    // No target, nothing filled in.
    expect(normalizeVariant(variant('problem')).overlay.kicker).toBe('');
    const several = { product: 'caremetric-intel', kinds: ['home health agencies', 'hospice agencies'] };
    expect(normalizeVariant(variant('problem'), { target: several }).overlay.kicker).toBe('For healthcare marketing teams');
  });

  it('asks the model to say who every ad is for, and tells it the line in the brief\'s words', () => {
    for (const system of [conceptSystem, variantsSystem]) expect(system).toContain('Say who the ad is for, every time');
    const message = JSON.parse(briefUserMessage({ brief: { product: 'caremetric-intel', goal: 'g', audience: audienceFor('caremetric-intel', 'nursing homes'), angle: '', platforms: ['meta'], formats: ['static'], videoLengths: [], offerCode: null }, brandKit: {}, learnings: [] }));
    expect(message.audienceLine).toBe('For nursing home marketing teams');
    const open = JSON.parse(briefUserMessage({ brief: { product: 'caremetric-intel', goal: 'g', audience: 'Busy owners', angle: '', platforms: ['meta'], formats: ['static'], videoLengths: [], offerCode: null }, brandKit: {}, learnings: [] }));
    expect(open.audienceLine).toBeNull();
  });

  it('chooses three to five variants on different hooks, the hero first', () => {
    const chosen = chooseVariants(variant('problem'), [variant('problem'), variant('proof'), variant('offer'), variant('curiosity'), variant('demo'), variant('demo')]);
    expect(chosen.map(item => `${item.label}:${item.hook}`)).toEqual(['A:problem', 'B:proof', 'C:offer', 'D:curiosity', 'E:demo']);
  });

  it('places each variant once per platform, and videos for the first two in each length', () => {
    const brief = { platforms: ['meta', 'linkedin', 'google'], formats: ['static', 'video'], videoLengths: ['15s', '30s'] };
    const rows = planPlacements({ brief, variants: chooseVariants(variant('problem'), [variant('proof'), variant('offer')]), landingBase: 'https://cmcarebase.com/' });
    expect(rows.filter(row => row.kind === 'static').map(row => `${row.variantLabel}:${row.placement}`)).toEqual([
      'A:meta.feed_square', 'B:meta.feed_portrait', 'C:meta.story', 'A:linkedin.single_image', 'B:linkedin.square', 'C:linkedin.single_image',
      'A:google.landscape', 'B:google.square', 'C:google.rectangle']);
    const videos = rows.filter(row => row.kind === 'video');
    expect(videos.map(row => row.variantLabel)).toEqual(['A-15s', 'A-30s', 'B-15s', 'B-30s', 'A-15s', 'A-30s', 'B-15s', 'B-30s']);
    expect(videos.every(row => !row.placement.startsWith('google'))).toBe(true);
    expect(new Set(rows.map(row => `${row.variantLabel}|${row.placement}`)).size).toBe(rows.length);
  });

  it('sends people only to the product\'s own pages', () => {
    expect(landingFor('carebase', 'carebase-signup')).toBe('https://cmcarebase.com/signup');
    expect(landingFor('carebase', 'intel-home')).toBe('https://cmcarebase.com/signup');
    const message = JSON.parse(briefUserMessage({ brief: { product: 'carebase', goal: 'g', audience: 'a', angle: '', platforms: ['meta'], formats: ['static'], videoLengths: [], offerCode: 'FOUNDERS75' }, brandKit: { voiceNotes: 'Warm' }, learnings: [] }));
    expect(message.offer.name).toBe('Founders Sale');
    expect(message.pages.every(page => page.id.startsWith('carebase-'))).toBe(true);
    expect(message.brandTheme).toEqual({ name: 'CareBase', mode: 'light', tagline: null });
    const intel = JSON.parse(briefUserMessage({ brief: { product: 'caremetric-intel', goal: 'g', audience: 'a', angle: '', platforms: ['meta'], formats: ['static'], videoLengths: [], offerCode: null }, brandKit: {}, learnings: [] }));
    expect(intel.brandTheme).toEqual({ name: 'Emberline', mode: 'dark', tagline: 'Set your marketing on FIRE!' });
    // A brief aimed at one kind of organization gets the site's own paragraph for it; one aimed at all of them, none.
    expect(intel.careSetting).toBeNull();
    const hospitals = JSON.parse(briefUserMessage({ brief: { product: 'caremetric-intel', goal: 'g', audience: audienceFor('caremetric-intel', 'hospitals'), angle: '', platforms: ['meta'], formats: ['static'], videoLengths: [], offerCode: null }, brandKit: {}, learnings: [] }));
    expect(hospitals.careSetting).toContain('post-discharge Medicare spending');
  });
});

describe('the HeyGen adapter', () => {
  it('is off without a key and sends nothing', async () => {
    const fetchImpl = vi.fn();
    const client = heygenClient({ apiKey: '', fetchImpl });
    expect(client.configured).toBe(false);
    await expect(client.submit({ script: 'x', avatarId: 'a', voiceId: 'v', width: 1080, height: 1080, background: '#FFFFFF' })).rejects.toMatchObject({ code: 'heygen_not_configured' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('submits a captioned render, reads its status, records usage, and downloads only from HeyGen\'s hosts', async () => {
    const record = vi.fn(async () => undefined);
    const fetchImpl = vi.fn(async (url, init) => {
      if (String(url) === 'https://api.heygen.com/v3/videos' && init.method === 'POST') {
        const body = JSON.parse(init.body);
        // HeyGen's v3 avatar request (POST /v3/videos): a flat avatar, the script and voice, the frame as a ratio and resolution, captions burned in.
        expect(body).toEqual({ type: 'avatar', avatar_id: 'a', script: 'Hello.', voice_id: 'v', title: 'CareMetric creative', aspect_ratio: '9:16', resolution: '1080p',
          background: { type: 'color', value: '#FFFFFF' }, caption: { file_format: 'srt', style: 'default' } });
        expect(init.headers['X-Api-Key']).toBe('k'.repeat(20));
        return new Response(JSON.stringify({ data: { video_id: 'vid_1', status: 'waiting', output_format: 'mp4', resolution: '1080p' } }), { status: 200 });
      }
      if (String(url) === 'https://api.heygen.com/v3/videos/vid_1') {
        return new Response(JSON.stringify({ data: { id: 'vid_1', status: 'completed', video_url: 'https://files2.heygen.ai/v.mp4', captioned_video_url: 'https://files2.heygen.ai/vc.mp4',
          subtitle_url: 'https://files2.heygen.ai/v.srt', duration: 15.2 } }), { status: 200 });
      }
      return new Response(Buffer.from('0000ftypisom0000'), { status: 200 });
    });
    const client = heygenClient({ apiKey: 'k'.repeat(20), fetchImpl, record });
    expect(await client.submit({ script: 'Hello.', avatarId: 'a', voiceId: 'v', width: 1080, height: 1920, background: '#FFFFFF' })).toEqual({ videoId: 'vid_1' });
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ feature: 'agent_creative_director', model: 'heygen', outcome: 'completed' }));
    expect(await client.status('vid_1')).toEqual({ state: 'done', url: 'https://files2.heygen.ai/vc.mp4', captioned: true, durationSeconds: 15.2 });
    expect((await client.download('https://files2.heygen.ai/vc.mp4')).length).toBeGreaterThan(8);
    await expect(client.download('https://evil.example.com/v.mp4')).rejects.toMatchObject({ code: 'heygen_download_refused' });
    expect(fetchImpl.mock.calls.map(([url]) => String(url)).some(url => /\/v1\/|\/v2\//.test(url))).toBe(false);
  });

  it('reads v3 statuses: working until completed, failed as failed, and a render without burned-in captions as uncaptioned', async () => {
    const answers = { pending: { status: 'pending' }, processing: { status: 'processing' }, failed: { status: 'failed', failure_code: 'rendering_failed' },
      plain: { status: 'completed', video_url: 'https://files2.heygen.ai/v.mp4', captioned_video_url: null, duration: null } };
    const fetchImpl = vi.fn(async url => new Response(JSON.stringify({ data: answers[String(url).split('/').at(-1)] }), { status: 200 }));
    const client = heygenClient({ apiKey: 'k'.repeat(20), fetchImpl });
    expect(await client.status('pending')).toEqual({ state: 'working' });
    expect(await client.status('processing')).toEqual({ state: 'working' });
    expect(await client.status('failed')).toEqual({ state: 'failed' });
    expect(await client.status('plain')).toEqual({ state: 'done', url: 'https://files2.heygen.ai/v.mp4', captioned: false, durationSeconds: null });
    await expect(client.status('../v1')).rejects.toMatchObject({ code: 'heygen_refused' });
  });

  it('asks v3 for each video placement\'s frame and refuses a size it cannot render', async () => {
    expect(heygenFrame(1080, 1080)).toEqual({ aspect_ratio: '1:1', resolution: '1080p' });
    expect(heygenFrame(1080, 1350)).toEqual({ aspect_ratio: '4:5', resolution: '1080p' });
    expect(heygenFrame(1080, 1920)).toEqual({ aspect_ratio: '9:16', resolution: '1080p' });
    expect(heygenFrame(1920, 1080)).toEqual({ aspect_ratio: '16:9', resolution: '1080p' });
    expect(heygenFrame(720, 1280)).toEqual({ aspect_ratio: '9:16', resolution: '720p' });
    for (const spec of Object.values(placements).filter(item => item.kind === 'video')) expect(() => heygenFrame(spec.width, spec.height)).not.toThrow();
    expect(() => heygenFrame(1200, 627)).toThrow(expect.objectContaining({ code: 'heygen_unsupported_size' }));
    const fetchImpl = vi.fn();
    const record = vi.fn(async () => undefined);
    await expect(heygenClient({ apiKey: 'k'.repeat(20), fetchImpl, record }).submit({ script: 'x', avatarId: 'a', voiceId: 'v', width: 1200, height: 627, background: '#FFFFFF' }))
      .rejects.toMatchObject({ code: 'heygen_unsupported_size' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('opens the script by saying who the video is for', () => {
    const script = heygenScript({ headline: 'See your county.', overlay: { kicker: 'For hospice marketing teams', beats: ['Ranked from Medicare data'] }, cta: 'Start free trial' }, 15);
    expect(script).toBe('For hospice marketing teams. See your county. Ranked from Medicare data Start free trial.');
    expect(heygenScript({ headline: 'See your county.', overlay: { kicker: 'For hospice marketing teams:' }, cta: '' }, 15)).toBe('For hospice marketing teams. See your county.');
  });

  it('writes a script that fits the length', () => {
    const script = heygenScript({ headline: 'One two three', overlay: { beats: Array.from({ length: 20 }, () => 'four five six seven') }, cta: 'Start free trial' }, 6);
    expect(script.split(/\s+/).length).toBeLessThanOrEqual(15);
    expect(script.endsWith('.')).toBe(true);
  });
});
