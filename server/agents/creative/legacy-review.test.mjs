import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { renderStatic } from './render.mjs';
import { legacyCreativeContextVersion, reviewLegacyCreative } from './legacy-review.mjs';

const source = {
  product: 'caremetric-intel', layout: 'headline', overlay: {}, brandKit: {},
  provider: 'internal', kind: 'static', status: 'proposed', placement: 'meta.feed_square', width: 1080, height: 1080,
  headline: 'See your territory', primaryText: 'CareMetric Intel brings your marketing work together.', description: 'Try it free for 30 days', cta: 'Start free trial',
};
const { png } = await renderStatic({ ...source, content: source, kit: source.brandKit });
const image = {
  ...source,
  fileBase64: png.toString('base64'), fileSha256: createHash('sha256').update(png).digest('hex'),
  compliance: { version: 'creative-compliance.4', verdict: 'warn', reasons: [{ level: 'warn', rule: 'text_heavy', message: 'Text covers 21%.' }],
    review: { score: 5, defects: [] } },
};
const review = (score = 3, defects = []) => vi.fn(async () => ({ outcome: 'completed', output: { textSeen: '', score, defects, reader: 'A useful tool.', fix: 'Name the benefit.' } }));

describe('rechecking legacy creative against its original file', () => {
  it('looks at the original bytes afresh and keeps soft layout notes, instead of trusting the stored score', async () => {
    const run = review();
    const result = await reviewLegacyCreative({ asset: image, run });
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0][0].images).toEqual([{ mediaType: 'image/png', data: image.fileBase64 }]);
    expect(result.compliance).toMatchObject({ verdict: 'pass', version: 'creative-compliance.5',
      review: { score: 3, contextVersion: legacyCreativeContextVersion, fileSha256: image.fileSha256 },
      reasons: [{ rule: 'text_heavy', level: 'note', message: 'Text covers 21%.' }] });
    expect(JSON.parse(run.mock.calls[0][0].user).drawn).toContainEqual({ element: 'body', text: 'Try it free for 30 days' });
    expect(JSON.parse(run.mock.calls[0][0].user)).not.toHaveProperty('meantToShow');
  });

  it('blocks a weak or visibly defective image using the new review', async () => {
    const weak = await reviewLegacyCreative({ asset: image, run: review(2) });
    expect(weak.compliance.verdict).toBe('block');
    expect(weak.compliance.reasons).toContainEqual(expect.objectContaining({ rule: 'vision_weak', level: 'block' }));
    const cut = await reviewLegacyCreative({ asset: image, run: review(4, [{ kind: 'text_cut_off', element: 'headline', where: 'right edge' }]) });
    expect(cut.compliance.reasons).toContainEqual(expect.objectContaining({ rule: 'vision_defect', level: 'block' }));
    expect((await reviewLegacyCreative({ asset: image, run: review(3), minScore: 4 })).compliance.verdict).toBe('block');
  });

  it('waits after a budget or reviewer failure without treating the stored passing review as current', async () => {
    expect(await reviewLegacyCreative({ asset: image, run: async () => ({ outcome: 'budget_exhausted' }) })).toEqual({ deferred: 'budget_exhausted' });
  });

  it('defers when current copy or layout cannot reproduce the original pixels, before asking vision to judge them', async () => {
    const run = review();
    expect(await reviewLegacyCreative({ asset: { ...image, description: 'A different trial offer' }, run })).toEqual({ deferred: 'layout_context_changed' });
    expect(await reviewLegacyCreative({ asset: { ...image, product: 'unknown' }, run })).toEqual({ deferred: 'layout_context_unavailable' });
    expect(run).not.toHaveBeenCalled();
  });

  it('reviews an audited missing-context block once with full drawn text, without reusing its passing score', async () => {
    const asset = { ...image, status: 'blocked', legacyRecovery: true, previousCompliance: image.compliance,
      compliance: { version: 'creative-compliance.5', verdict: 'block', reasons: [{ level: 'block', rule: 'vision_defect' }],
        review: { score: 3, defects: [{ kind: 'figure_mismatch', element: 'body', where: 'The trial number was not listed.' }] } } };
    const run = review(2);
    const result = await reviewLegacyCreative({ asset, run });
    expect(run).toHaveBeenCalledOnce();
    expect(JSON.parse(run.mock.calls[0][0].user).drawn).toContainEqual({ element: 'body', text: source.description });
    expect(result.compliance).toMatchObject({ verdict: 'block', review: { score: 2, contextVersion: legacyCreativeContextVersion } });
    for (const over of [{ legacyRecovery: false }, { previousCompliance: null },
      { compliance: { ...asset.compliance, review: { ...asset.compliance.review, score: 2 } } },
      { compliance: { ...asset.compliance, review: { ...asset.compliance.review, contextVersion: legacyCreativeContextVersion } } },
      { compliance: { ...asset.compliance, review: { ...asset.compliance.review, defects: [{ kind: 'text_cut_off', element: 'headline' }] } } }]) {
      expect(await reviewLegacyCreative({ asset: { ...asset, ...over }, run })).toEqual({ deferred: 'not_legacy_review' });
    }
    expect(run).toHaveBeenCalledOnce();
  });

  it('accepts mixed legacy warnings and notes from the same soft rules', async () => {
    const asset = { ...image, compliance: { ...image.compliance, reasons: [...image.compliance.reasons,
      { level: 'note', rule: 'vision_note', message: 'A small note on the footer.' }] } };
    expect((await reviewLegacyCreative({ asset, run: review() })).compliance.verdict).toBe('pass');
  });

  it('will not reconsider blocked, already used, owner-uploaded or unfamiliar warnings', async () => {
    const run = review();
    for (const over of [{ status: 'blocked' }, { status: 'live' }, { provider: 'owner' }, { kind: 'video' },
      { compliance: { ...image.compliance, reasons: [{ rule: 'external_artwork_review', level: 'warn' }] } }]) {
      expect(await reviewLegacyCreative({ asset: { ...image, ...over }, run })).toEqual({ deferred: 'not_legacy_review' });
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses changed bytes and blocks a file with inconsistent dimensions', async () => {
    const run = review();
    expect(await reviewLegacyCreative({ asset: { ...image, fileSha256: '0'.repeat(64) }, run })).toEqual({ deferred: 'file_changed' });
    expect((await reviewLegacyCreative({ asset: { ...image, width: 100 }, run })).compliance.verdict).toBe('block');
    expect(run).not.toHaveBeenCalled();
  });

  it('honors current copy failures before paying for a new vision call', async () => {
    const run = review();
    const result = await reviewLegacyCreative({ asset: image, run, findings: [{ rule: 'offer_mismatch', level: 'block', message: 'The offer is retired.' }] });
    expect(result.compliance.verdict).toBe('block');
    expect(run).not.toHaveBeenCalled();
  });
});
