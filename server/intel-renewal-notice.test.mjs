import { describe, expect, it, vi } from 'vitest';
import { fixedCouponId, fixedOfferMetadata, paidYear } from './intel-fixed-intro.mjs';
import { billingUrl, dollars, intelRenewalNotices, renewalDecision, renewalNoticeEmail, renewalNoticeFeature } from './intel-renewal-notice.mjs';

// Intel's Terms: "We will tell you about a price increase at least 30 days before it applies." The introductory rate ends after
// 12 paid months, and nothing told a paying customer (owner request, 2026-11-30).

const DAY = 86_400;
const team = { version: '855640ca5b0b77dc', price: 'price_1Uh5CWB06O2UFlNz5RR3N3ZB', product: 'prod_VSrjq4fOEjD0Rf', plan: 'growth',
  interval: 'month', regular_cents: 24900, introductory_cents: 19900 };
team.coupon = fixedCouponId(team);
const multiStateAnnual = { version: '855640ca5b0b77dc', price: 'price_1Uh5CbB06O2UFlNzIKt3dSOV', product: 'prod_VSrjbU8azeV2EF', plan: 'pro',
  interval: 'year', regular_cents: 599000, introductory_cents: 499000 };
multiStateAnnual.coupon = fixedCouponId(multiStateAnnual);
const seconds = iso => Math.floor(Date.parse(iso) / 1000);
// A trial that ended on December 14, 2026 at 10:56 Eastern: the regular rate applies from December 14, 2027.
const start = seconds('2026-12-14T15:56:16Z');
const { end } = paidYear(start);

function subscription(rate = team, overrides = {}) {
  return {
    id: 'sub_renewalTest1', object: 'subscription', livemode: true, status: 'active', cancel_at_period_end: false, cancel_at: null,
    schedule: null, trial_end: start, start_date: start - 30 * DAY,
    metadata: { app: 'caremetric-intel', hub_tenant_id: '97150000-0000-4000-8000-000000000001', ...fixedOfferMetadata(rate, 'trial', start) },
    discounts: [{ id: 'di_renewal1', object: 'discount', source: { type: 'coupon', coupon: rate.coupon } }],
    items: { object: 'list', has_more: false, data: [{ id: 'si_renewal1', quantity: 1,
      price: { id: rate.price, unit_amount: rate.regular_cents, recurring: { interval: rate.interval, interval_count: 1 } } }] },
    ...overrides,
  };
}

describe('the Intel introductory rate notice', () => {
  it('writes dollar amounts as the plans do', () => {
    expect(dollars(24900)).toBe('$249');
    expect(dollars(129000)).toBe('$1,290');
    expect(dollars(24950)).toBe('$249.50');
  });

  it('is sent from 40 days before the regular rate applies, and still sent (counted late) under 30', () => {
    expect(renewalDecision(subscription(), end - 41 * DAY)).toEqual({ result: 'wait', reason: 'not_yet' });
    expect(renewalDecision(subscription(), end - 35 * DAY)).toMatchObject({ result: 'send', daysBefore: 35, offer: { plan: 'growth', end } });
    expect(renewalDecision(subscription(), end - 20 * DAY)).toMatchObject({ result: 'send', daysBefore: 20 });
  });

  it('tells no one when nothing will renew at the regular rate', () => {
    const at = end - 35 * DAY;
    expect(renewalDecision(subscription(team, { cancel_at_period_end: true }), at)).toEqual({ result: 'skip', reason: 'ending' });
    expect(renewalDecision(subscription(team, { cancel_at: end - DAY }), at)).toEqual({ result: 'skip', reason: 'ending' });
    expect(renewalDecision(subscription(team, { status: 'canceled' }), at)).toEqual({ result: 'skip', reason: 'not_active' });
    expect(renewalDecision(subscription(team, { livemode: false }), at)).toEqual({ result: 'skip', reason: 'test_mode' });
    expect(renewalDecision(subscription(team, { metadata: { app: 'caremetric-intel' }, discounts: [] }), at)).toEqual({ result: 'skip', reason: 'not_introductory' });
  });

  it('promises no amount when the subscription no longer matches its agreement', () => {
    const at = end - 35 * DAY;
    const reason = overrides => renewalDecision(subscription(team, overrides), at).reason;
    expect(reason({ metadata: { app: 'caremetric-intel' } })).toBe('agreement_missing');
    expect(reason({ metadata: { ...subscription().metadata, hub_intel_intro_regular: '19900' } })).toBe('agreement_unreadable');
    expect(reason({ discounts: [] })).toBe('discount_changed');
    // Another discount beside the agreed one changes what the customer pays (Codex review of #358).
    expect(reason({ discounts: [...subscription().discounts, { id: 'di_other', object: 'discount', source: { type: 'coupon', coupon: 'cpn_extra' } }] })).toBe('discount_changed');
    expect(reason({ schedule: 'sub_sched_1' })).toBe('schedule');
    expect(reason({ items: { data: [{ id: 'si_2', quantity: 1, price: { id: 'price_other', unit_amount: 59900 } }] } })).toBe('plan_changed');
    expect(reason({ items: { data: [{ id: 'si_2', quantity: 1, price: { id: team.price, unit_amount: 25900, recurring: { interval: 'month' } } }] } })).toBe('price_changed');
    expect(renewalDecision(subscription(), end + DAY)).toEqual({ result: 'review', reason: 'anniversary_passed' });
  });

  it('says what the plan costs now, what it costs from the day the regular rate applies, and where to change it', () => {
    const email = renewalNoticeEmail({ ...team, end });
    expect(email.subject).toBe('Your CareMetric Intel rate changes on December 14, 2027');
    expect(email.text).toContain('Your Team plan has been at the introductory rate of $199 a month for its first 12 paid months.');
    expect(email.text).toContain('Starting December 14, 2027, Team renews at the regular rate of $249 a month.');
    expect(email.text).toContain('Additional marketers and add-ons keep the prices you pay now.');
    expect(email.text).toContain('To change it or cancel before December 14, 2027, open Billing in Intel.');
    expect(email.text).toContain(billingUrl);
    expect(email.html).toContain('href="https://www.caremetricintel.com/Billing"');
    expect(email.text).toContain('at least 30 days before it applies');
    expect(`${email.subject} ${email.text}`).not.toMatch(/\bcard\b|%|discount|coupon/i);
  });

  it('words an annual plan as a year paid upfront', () => {
    const email = renewalNoticeEmail({ ...multiStateAnnual, end });
    expect(email.text).toContain('Your Multi-state plan\'s first year was at the introductory rate of $4,990.');
    expect(email.text).toContain('On December 14, 2027, Multi-state renews for another year at the regular rate of $5,990, paid upfront.');
  });

  it('dates the change in Eastern time', () => {
    // A trial that ended at 22:42 Eastern on December 11 (03:42 UTC on the 12th).
    const late = paidYear(seconds('2026-12-12T03:42:02Z')).end;
    expect(renewalNoticeEmail({ ...team, end: late }).subject).toBe('Your CareMetric Intel rate changes on December 11, 2027');
  });
});

describe('a round of notices', () => {
  const at = (end - 35 * DAY) * 1000; // November 9, 2027, 10:56 Eastern
  function setup({ due = [{ subscription: 'sub_renewalTest1', tenant: 't1' }], sub = subscription(), begin = { state: 'ready', to: 'billing@example.test', tenant: 't1' },
    send = async () => ({ delivery: 'sent', id: 'msg-1' }), now = at, features = new Set([renewalNoticeFeature]) } = {}) {
    const store = { due: vi.fn(async () => due), begin: vi.fn(async () => begin), finish: vi.fn(async () => true) };
    const live = { get: vi.fn(async () => (typeof sub === 'function' ? sub() : sub)), list: vi.fn() };
    const stripe = vi.fn(async () => live);
    const mail = { send: vi.fn(send) };
    const log = { warn: vi.fn() };
    return { store, live, stripe, mail, log, job: intelRenewalNotices({ store, stripe, mail, log, features, now: () => now }) };
  }

  it('does nothing until the database declares it, or outside 9:00 to 17:00 Eastern, and says so before the guard runs', async () => {
    const undeclared = setup({ features: new Set() });
    expect(undeclared.job.ready()).toBe(false);
    expect(await undeclared.job.tick()).toEqual({ skipped: 'not_declared' });
    const night = setup({ now: Date.parse('2027-11-09T06:00:00Z') });
    expect(night.job.ready()).toBe(false);
    expect(await night.job.tick()).toEqual({ skipped: 'quiet_hours' });
    expect(night.store.due).not.toHaveBeenCalled();
    expect(setup().job.ready()).toBe(true);
  });

  it('reads every page of the shortlist, so subscriptions held for review never hide later ones', async () => {
    const rows = n => Array.from({ length: n }, (_, i) => ({ subscription: `sub_page${i}`, began: `2026-12-0${i + 1}T00:00:00+00:00` }));
    const pages = [rows(2), [{ subscription: 'sub_renewalTest1', began: '2026-12-14T15:56:16+00:00' }]];
    const { store, live, stripe, mail, log } = setup();
    store.due = vi.fn(async () => pages.shift() ?? []);
    live.get = vi.fn(async path => path.endsWith('sub_renewalTest1') ? subscription()
      : subscription(team, { id: path.split('/').at(-1), schedule: 'sub_sched_1' }));
    const job = intelRenewalNotices({ store, stripe, mail, log, features: new Set([renewalNoticeFeature]), now: () => at, limit: 2 });
    expect(await job.tick()).toMatchObject({ due: 3, review: 2, sent: 1 });
    expect(store.due).toHaveBeenNthCalledWith(1, 40, 2, null);
    expect(store.due).toHaveBeenNthCalledWith(2, 40, 2, { began: '2026-12-02T00:00:00+00:00', subscription: 'sub_page1' });
  });

  it('asks Stripe nothing when no subscription is due', async () => {
    const { job, stripe, store } = setup({ due: [] });
    expect(await job.tick()).toMatchObject({ due: 0, sent: 0 });
    expect(store.due).toHaveBeenCalledWith(40, 100, null);
    expect(stripe).not.toHaveBeenCalled();
  });

  it('records the send, emails the billing contact once and settles it with the days of notice', async () => {
    const { job, store, mail, live } = setup();
    expect(await job.tick()).toMatchObject({ due: 1, sent: 1, late: 0, review: 0 });
    expect(live.get).toHaveBeenCalledWith('/v1/subscriptions/sub_renewalTest1', { expand: ['discounts'] });
    expect(store.begin).toHaveBeenCalledWith('sub_renewalTest1', end);
    expect(mail.send).toHaveBeenCalledTimes(1);
    expect(mail.send.mock.calls[0][0]).toMatchObject({ to: 'billing@example.test', subject: 'Your CareMetric Intel rate changes on December 14, 2027', fromName: 'CareMetric Intel' });
    expect(store.finish).toHaveBeenCalledWith('sub_renewalTest1', 'sent', 'msg-1', 35);
  });

  it('sends nothing when the ledger already holds a send for the subscription', async () => {
    const { job, mail, store } = setup({ begin: { state: 'recorded', status: 'unknown' } });
    expect(await job.tick()).toMatchObject({ recorded: 1, sent: 0 });
    expect(mail.send).not.toHaveBeenCalled();
    expect(store.finish).not.toHaveBeenCalled();
  });

  it('records a refused send as failed (tried again later) and one that threw as unknown (never again)', async () => {
    const refused = setup({ send: async () => ({ delivery: 'failed', id: null }) });
    expect(await refused.job.tick()).toMatchObject({ failed: 1, sent: 0 });
    expect(refused.store.finish).toHaveBeenCalledWith('sub_renewalTest1', 'failed', null, 35);
    const threw = setup({ send: async () => { throw new Error('socket hang up'); } });
    expect(await threw.job.tick()).toMatchObject({ unknown: 1 });
    expect(threw.store.finish).toHaveBeenCalledWith('sub_renewalTest1', 'unknown', null, 35);
    expect(threw.log.warn).toHaveBeenCalledWith(expect.stringContaining('could not confirm delivery'));
  });

  it('spends no customer attempt while no email service is configured, and fails the round instead', async () => {
    const { job, store, mail } = setup();
    Object.defineProperty(mail, 'configured', { value: false });
    expect(await job.tick()).toMatchObject({ unconfigured: 1, sent: 0, failed: 0 });
    expect(store.begin).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('counts a notice sent with under 30 days left as late, and logs it', async () => {
    const { job, log } = setup({ now: (end - 20 * DAY) * 1000 });
    expect(await job.tick()).toMatchObject({ sent: 1, late: 1 });
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('20 days before the regular rate'));
  });

  it('holds a subscription that does not match its agreement for review, and names it in the log', async () => {
    const { job, mail, store, log } = setup({ sub: subscription(team, { schedule: 'sub_sched_1' }) });
    expect(await job.tick()).toMatchObject({ review: 1, sent: 0 });
    expect(store.begin).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('sub_renewalTest1: schedule'));
    const noAddress = setup({ begin: { state: 'no_address' } });
    expect(await noAddress.job.tick()).toMatchObject({ review: 1, sent: 0 });
    // Five refusals to one address: reported every round, never cleared by an empty one (Codex review of #358).
    const gaveUp = setup({ begin: { state: 'gave_up' } });
    expect(await gaveUp.job.tick()).toMatchObject({ review: 1, sent: 0 });
    expect(gaveUp.log.warn).toHaveBeenCalledWith(expect.stringContaining('sub_renewalTest1: gave_up'));
  });

  it('carries on past a subscription Stripe could not read', async () => {
    const { job } = setup({ due: [{ subscription: 'sub_renewalTest1' }, { subscription: 'sub_renewalTest1' }], sub: (() => {
      let calls = 0;
      return () => { if (calls++ === 0) throw new Error('Stripe unavailable'); return subscription(); };
    })() });
    expect(await job.tick()).toMatchObject({ errors: 1, sent: 1 });
  });
});
