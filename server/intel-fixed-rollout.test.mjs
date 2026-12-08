import { describe, expect, it, vi } from 'vitest';
import { activateFixedRollout, planFixedRollout } from './intel-fixed-rollout.mjs';

const app = 'caremetric-intel';
const version = '0123456789abcdef';
const rates = [['starter', 9900, 12900], ['growth', 19900, 24900], ['pro', 49900, 59900]].flatMap(([plan, introductory, regular]) => ['month', 'year'].map(interval => ({
  plan, interval, introductory_cents: introductory * (interval === 'year' ? 10 : 1), regular_cents: regular * (interval === 'year' ? 10 : 1),
})));
const catalog = { app, version, founding_offer: { kind: 'fixed_introductory_rate', rates } };
const products = ['starter', 'growth', 'pro'].map(plan => ({ id: `prod_${plan}`, active: true, metadata: { app, kind: 'plan', entitlement: plan } }));

describe('retired Intel introductory rollout', () => {
  it('still recognizes the six staged rates and refuses to activate coupons or prices', async () => {
    const prices = rates.flatMap(rate => {
      const id = `price_${rate.plan}_${rate.interval}`;
      const common = { product: `prod_${rate.plan}`, type: 'recurring', currency: 'usd', recurring: { interval: rate.interval, interval_count: 1 } };
      return [
        { ...common, id: `${id}_old`, active: true, unit_amount: rate.introductory_cents, lookup_key: `${rate.plan}_${rate.interval}` },
        { ...common, id: `${id}_regular`, active: false, unit_amount: rate.regular_cents, metadata: { app, hub_replaces: `${id}_old`, pricing_model: 'flat', hub_intel_intro: 'v1', release_stage: 'pending_billing_verification' } },
      ];
    });
    const plan = planFixedRollout(catalog, products, prices);
    expect(plan.map(({ rate }) => rate.regular_cents)).toEqual([12900, 129000, 24900, 249000, 59900, 599000]);
    const live = { get: vi.fn(), post: vi.fn() };
    await expect(activateFixedRollout(live, plan)).rejects.toThrow(/retired/);
    expect(live.post).not.toHaveBeenCalled();
    expect(live.get).not.toHaveBeenCalled();
  });
});
