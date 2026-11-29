import { describe, expect, it, vi } from 'vitest';
import { analyticsDashboard, analyticsWindow, billingSummary } from './analytics.mjs';
import { agentAdmin } from './admin.mjs';
import { websiteVisitors } from './scorecard/google-analytics.mjs';
import { easternMidnight } from './accounts/week.mjs';

const keys = ['caremetric-intel', 'carebase'];
const fields = ['countyReports', 'trialStarts', 'verifiedTrialStarts', 'activated', 'verifiedPaid', 'delivered', 'replies', 'bounces', 'complaints'];
const emptyBilling = { mode: 'live', accounts: [], total: 0, truncated: false, coupons: [] };
const clock = () => new Date('2026-11-29T12:00:00Z');
const facts = value => ({ lifecycleStartedAt: '2026-01-01T00:00:00Z', products: keys.map(product => ({ product, ...Object.fromEntries(fields.map(field => [field, value])) })), aiSpendCents: 125, marketingSpendCents: 50 });
describe('owner analytics reporting', () => {
  it('uses complete Eastern calendar days, including a month with a daylight-saving transition', () => {
    expect(analyticsWindow('month', clock())).toEqual({ start: '2026-11-01', end: '2026-11-29', previousStart: '2026-10-04', days: 28, fallback: false });
    expect(analyticsWindow('month', new Date('2026-12-01T05:00:00Z'))).toMatchObject({ start: '2026-11-01', end: '2026-12-01', fallback: true });
    expect(analyticsWindow('lastMonth', clock())).toMatchObject({ start: '2026-10-01', end: '2026-11-01', days: 31 });
    expect(() => analyticsWindow('all', clock())).toThrow();
  });
  it('aggregates nonoverlapping weekly data, preserves independent ad-provider failures, and caches one minute', async () => {
    const store = { scorecardFacts: vi.fn(async () => facts(2)), accountsSnapshot: async () => emptyBilling };
    const meta = { analyticsReport: vi.fn(async () => ({ currency: 'USD', spendCents: 1234, clicks: 8, impressions: 100 })) };
    const linkedin = { analyticsReport: vi.fn(async () => { throw Error('token unavailable'); }) };
    const read = analyticsDashboard({ store, now: clock, budget: () => 10000, ads: { sources: () => [{ name: 'Meta', client: meta }, { name: 'LinkedIn', client: linkedin }] } });
    const result = await read('month');
    expect(result.trend).toHaveLength(4);
    expect(result.current.products.carebase.trialStarts).toBe(8);
    expect(result.current.aiSpendCents).toBe(500);
    expect(result.previous.products.carebase.trialStarts).toBe(4);
    expect(result.advertising.map(row => row.state)).toEqual(['read', 'unavailable', 'not_configured']);
    expect(meta.analyticsReport).toHaveBeenCalledWith({ since: '2026-11-01', until: '2026-11-28' }, expect.anything());
    expect(result.monthlyNewCampaignBudgetCents).toBe(10000);
    expect(result.billing).toHaveLength(2);
    await read('month');
    expect(store.scorecardFacts).toHaveBeenCalledTimes(6);
  });
  it('does not treat incomplete reads or pre-lifecycle coverage as measured zeros', async () => {
    const read = analyticsDashboard({ store: { scorecardFacts: async ({ since }) => since.toISOString().startsWith('2026-11-08') ? null : { ...facts(0), lifecycleStartedAt: '2026-11-20T00:00:00Z' }, accountsSnapshot: async () => ({ ...emptyBilling, mode: 'test' }) }, now: clock });
    const result = await read('month');
    expect(result.current.products.carebase.verifiedPaid).toBeNull();
    expect(result.current.products.carebase.trialStarts).toBeNull();
    expect(result.previous.products.carebase.trialStarts).toBe(0);
    expect(result.billing).toBeNull();
    expect(result.advertising[0].current.spendCents).toBeNull();
  });
  it('excludes incomplete billing and refuses mixed-currency recurring totals', () => {
    expect(billingSummary({ ...emptyBilling, truncated: true })).toBeNull();
    expect(billingSummary({ ...emptyBilling, total: 1 })).toBeNull();
    const row = billingSummary({ ...emptyBilling, total: 1, accounts: [{ subscriptions: [{ app: 'caremetric-intel', status: 'active', items: [{ currency: 'eur' }] }] }] }).find(item => item.product === 'caremetric-intel');
    expect(row.active).toBe(1);
    expect(row.mrrCents).toBeNull();
  });
  it('adds native first-seen session buckets but queries GA4 unique active users across the whole period', async () => {
    const native = { configured: true, read: vi.fn(async () => ({ products: { 'caremetric-intel': { visitors: 10 } } })) };
    const analytics = { configured: true, read: vi.fn(async () => ({ products: { carebase: { visitors: 17, previous: 11, state: 'read' } } })) };
    const input = { before: easternMidnight('2026-10-04'), since: easternMidnight('2026-11-01'), until: easternMidnight('2026-11-29') };
    const result = await websiteVisitors({ native, analytics }).dashboardRead(input);
    expect(result.products['caremetric-intel']).toMatchObject({ metric: 'anonymous_sessions', visitors: 20, previous: 20 });
    expect(native.read).toHaveBeenCalledTimes(4);
    expect(analytics.read).toHaveBeenCalledTimes(1);
    expect(analytics.read).toHaveBeenCalledWith(expect.objectContaining({ ...input, products: ['carebase'] }));
    expect(result.products.carebase).toMatchObject({ metric: 'active_users', visitors: 17 });
  });
  it('authorizes each request before accessing cached or live aggregates and rejects invalid periods', async () => {
    const analytics = vi.fn(async () => ({ version: 1 }));
    const query = vi.fn(async () => ({ rows: [{ result: {} }] }));
    const api = agentAdmin({ actions: {}, analytics, session: async (_token, work) => work({ query }) });
    await expect(api.analytics('token', { period: 'all' })).rejects.toBeTruthy();
    expect(analytics).not.toHaveBeenCalled();
    await api.analytics('token', { period: '7' });
    await api.analytics('token', { period: '7' });
    expect(query).toHaveBeenCalledTimes(2);
    expect(analytics).toHaveBeenCalledTimes(2);
    query.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { code: '42501' }));
    await expect(api.analytics('token', { period: '7' })).rejects.toBeTruthy();
    expect(analytics).toHaveBeenCalledTimes(2);
  });
});
