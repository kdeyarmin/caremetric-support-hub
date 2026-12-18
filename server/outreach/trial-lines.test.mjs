import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { trialLineCopy, withTrialLines } from './copy.mjs';
import { handBuiltCampaigns } from './report-links.mjs';
import { trialLineBackfill } from './trial-lines.mjs';

const fixture = async name => JSON.parse(await readFile(new URL(`./fixtures/pa-${name}.json`, import.meta.url), 'utf8'));
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function fakes({ campaigns, listed = () => ({ launchId: 'launch-1' }) }) {
  const byId = new Map(campaigns.map(campaign => [campaign.id, campaign]));
  const instantly = {
    configured: true,
    campaigns: vi.fn(async () => [...byId.values()]),
    campaign: vi.fn(async campaignId => byId.get(campaignId)),
    campaignLeads: vi.fn(async () => ({ items: [{ id: id(900), email: 'Owner@Example.com' }], next: null })),
    updateSequences: vi.fn(async (campaignId, sequences) => { byId.set(campaignId, { ...byId.get(campaignId), sequences }); }),
  };
  const store = { replyContext: vi.fn(async (campaignId, email) => listed(campaignId, email)) };
  return { instantly, store, byId };
}

describe('the trial line backfill', () => {
  it('writes the line into a launch\'s running campaigns once, and asks no more until the server restarts', async () => {
    const sequences = await fixture('regional');
    const { instantly, store, byId } = fakes({ campaigns: [{ id: id(1), name: 'Ohio – Regional groups', status: 1, sequences }] });
    const backfill = trialLineBackfill({ instantly, store });
    expect(await backfill.run()).toEqual({ updated: ['Ohio – Regional groups'], waiting: 0 });
    expect(store.replyContext).toHaveBeenCalledWith(id(1), 'owner@example.com');
    expect(instantly.updateSequences).toHaveBeenCalledWith(id(1), withTrialLines(sequences), { signal: undefined });
    expect(trialLineCopy(byId.get(id(1)).sequences)).toBe('with');
    expect(await backfill.run()).toBeNull();
    expect(instantly.updateSequences).toHaveBeenCalledTimes(1);
  });

  it('leaves the owner\'s hand-built campaigns, finished ones, ones no launch lists and copy that is not the launch\'s', async () => {
    const sequences = await fixture('snf');
    const [handBuilt] = handBuiltCampaigns;
    const own = [{ steps: [1, 2, 3].map(n => ({ type: 'email', delay: 3, variants: [{ subject: '', body: `<div>Email ${n}</div>` }] })) }];
    const { instantly, store } = fakes({
      campaigns: [{ id: handBuilt, status: 1, sequences }, { id: id(2), status: 3, sequences }, { id: id(3), status: 1, sequences },
        { id: id(4), status: 1, sequences: own }],
      listed: campaignId => (campaignId === id(3) ? null : { launchId: 'launch-1' }),
    });
    expect(await trialLineBackfill({ instantly, store }).run()).toBeNull();
    expect(instantly.updateSequences).not.toHaveBeenCalled();
    expect(store.replyContext).toHaveBeenCalledTimes(1);
  });

  it('reads the campaign again before writing, and changes a few campaigns a run', async () => {
    const sequences = await fixture('chain');
    const campaigns = [1, 2, 3].map(n => ({ id: id(n), name: `C${n}`, status: 1, sequences }));
    const { instantly, store, byId } = fakes({ campaigns });
    // Someone gave campaign 1 the line in Instantly meanwhile: it is not written again.
    instantly.campaign.mockImplementationOnce(async campaignId => ({ ...byId.get(campaignId), sequences: withTrialLines(sequences) }));
    const backfill = trialLineBackfill({ instantly, store, maxCampaigns: 2 });
    expect(await backfill.run()).toEqual({ updated: ['C2'], waiting: 1 });
    expect(await backfill.run()).toEqual({ updated: ['C3'], waiting: 0 });
    expect(instantly.updateSequences.mock.calls.map(([campaignId]) => campaignId)).toEqual([id(2), id(3)]);
  });

  it('does nothing without Instantly or the launch store', async () => {
    expect(await trialLineBackfill({}).run()).toBeNull();
    expect(await trialLineBackfill({ instantly: { configured: false } }).run()).toBeNull();
  });
});
