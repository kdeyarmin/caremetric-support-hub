import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { syntheticPng } from './fixtures.mjs';
import { reviewLegacyCreative } from './legacy-review.mjs';

const png = syntheticPng(1080, 1080);
const image = {
  provider: 'internal', kind: 'static', status: 'proposed', placement: 'meta.feed_square', width: 1080, height: 1080,
  headline: 'See your territory', primaryText: 'CareMetric Intel brings your marketing work together.', description: '', cta: 'Start free trial',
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
    expect(result.compliance).toMatchObject({ verdict: 'pass', version: 'creative-compliance.5', review: { score: 3 },
      reasons: [{ rule: 'text_heavy', level: 'note', message: 'Text covers 21%.' }] });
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
