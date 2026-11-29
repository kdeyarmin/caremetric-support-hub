import { describe, expect, it, vi } from 'vitest';
import { platformBilling } from './billing.mjs';
import { STRIPE_ACCOUNT_ID } from './stripe.mjs';

describe('the full refresh from Stripe', () => {
  it('runs once, as soon as Stripe can be reached: at the start, or on a later sweep when Stripe was down at the start', async () => {
    let up = false;
    const listed = [];
    const fetchImpl = vi.fn(async (url, init) => {
      const { pathname } = new URL(url);
      const json = body => ({ ok: true, status: 200, json: async () => structuredClone(body) });
      if (pathname === '/v1/account') return up ? json({ id: STRIPE_ACCOUNT_ID }) : { ok: false, status: 503, json: async () => ({ error: { type: 'api_error', message: 'Down.' } }) };
      if (init.method === 'GET') { listed.push(pathname); return json({ object: 'list', data: [], has_more: false }); }
      throw new Error(`Unexpected Stripe request ${init.method} ${pathname}`);
    });
    const query = vi.fn(async sql => (/reconcile|claim|usage|checkout/i.test(sql) ? { rows: [{ result: [], items: [], value: [] }] } : { rows: [] }));
    const billing = platformBilling({ pool: { connect: async () => ({ query, release() {} }) }, secretKey: 'sk_test_synthetic', publicOrigin: 'https://hub.test', fetchImpl,
      log: { warn: vi.fn(), info: vi.fn() } });

    // Stripe is down at the start: nothing is refreshed, and the next sweep tries again.
    expect(await billing.reconcileOnce()).toBeNull();
    expect(listed).toEqual([]);
    up = true;
    expect(await billing.reconcileOnce()).toMatchObject({ synced: 0 });
    expect(listed).toContain('/v1/products');
    // Once done, later sweeps leave it to the webhooks.
    const after = listed.length;
    await billing.reconcileOnce();
    expect(listed).toHaveLength(after);
  });

  // Phase 1 review, November 28, 2026 (H4 and its tidy items).
  it('asks again after a refresh that stopped part way, and stamps each record with when its list was asked for', async () => {
    let clock = Date.parse('2026-11-28T12:00:00Z');
    let failCustomers = true;
    const stamps = [];
    const fetchImpl = vi.fn(async (url, init) => {
      const { pathname } = new URL(url);
      const json = body => ({ ok: true, status: 200, json: async () => structuredClone(body) });
      if (pathname === '/v1/account') return json({ id: STRIPE_ACCOUNT_ID });
      if (pathname === '/v1/customers' && failCustomers) return { ok: false, status: 500, json: async () => ({ error: { type: 'api_error', message: 'Down.' } }) };
      if (pathname === '/v1/products') {
        // The list is read, then time passes before its rows are written.
        const body = { object: 'list', has_more: false, data: [{ id: 'prod_1', object: 'product', active: true, name: 'Team', metadata: {}, livemode: false }] };
        clock += 60_000;
        return json(body);
      }
      if (init.method === 'GET') return json({ object: 'list', data: [], has_more: false });
      throw new Error(`Unexpected Stripe request ${init.method} ${pathname}`);
    });
    const query = vi.fn(async (sql, params = []) => {
      if (/billing_sync/.test(sql)) { stamps.push([params[0], new Date(params[2]).toISOString()]); return { rows: [{ outcome: 'applied' }] }; }
      return /reconcile|claim|usage|checkout/i.test(sql) ? { rows: [{ result: [], items: [], value: [] }] } : { rows: [] };
    });
    const log = { warn: vi.fn(), info: vi.fn() };
    const billing = platformBilling({ pool: { connect: async () => ({ query, release() {} }) }, secretKey: 'sk_test_synthetic', publicOrigin: 'https://hub.test', fetchImpl,
      now: () => clock, log });
    expect(await billing.reconcileOnce()).toBeNull();
    expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/tries again on the next sweep/));
    expect(stamps).toEqual([['product', '2026-11-28T12:00:00.000Z']]);
    failCustomers = false;
    expect(await billing.reconcileOnce()).toMatchObject({ synced: 1, failed: 0 });
  });
});
