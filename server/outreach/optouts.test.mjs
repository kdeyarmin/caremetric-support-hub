import { describe, expect, it, vi } from 'vitest';
import { instantlyClient } from './instantly.mjs';
import { blocksPerRound, failuresBeforeAlert, instantlyOptOuts, instantlyOptOutsFeature } from './optouts.mjs';

// Opt-outs reach Instantly (docs/STATE_LAUNCHES.md, "Opt-outs reach Instantly"; review of 2026-11-28, C1): an opt-out through any Hub
// email used to stay in the Hub, and Instantly kept sending the campaign's remaining steps.

const answer = (status, body) => ({ ok: status < 400, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) });

describe('Instantly\'s blocklist', () => {
  it('adds an address or a domain, the key in a header and never in the address', async () => {
    const fetchImpl = vi.fn(async () => answer(200, { id: '0193a1b2-0000-7000-8000-000000000001', bl_value: 'jane@valley.org', is_domain: false }));
    const client = instantlyClient({ apiKey: 'inst-key', fetchImpl });
    expect(await client.block(' Jane@Valley.org ')).toEqual({ id: '0193a1b2-0000-7000-8000-000000000001' });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe('https://api.instantly.ai/api/v2/block-lists-entries');
    expect(init).toMatchObject({ method: 'POST', headers: { authorization: 'Bearer inst-key' } });
    expect(JSON.parse(init.body)).toEqual({ bl_value: 'jane@valley.org' });
    await client.block('valley.org');
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({ bl_value: 'valley.org' });
  });

  it('counts an entry Instantly already has as blocked, and any other refusal as a refusal', async () => {
    const already = vi.fn(async (url, init) => (init.method === 'POST' ? answer(400, { message: 'Entry already exists' })
      : answer(200, { items: [{ bl_value: 'jane@valley.org', is_domain: false }] })));
    expect(await instantlyClient({ apiKey: 'k', fetchImpl: already }).block('jane@valley.org')).toEqual({ already: true });
    const search = new URL(already.mock.calls[1][0]);
    expect(search.pathname).toBe('/api/v2/block-lists-entries');
    expect(search.searchParams.get('search')).toBe('jane@valley.org');
    const refused = vi.fn(async (url, init) => (init.method === 'POST' ? answer(400, { message: 'Invalid value' }) : answer(200, { items: [{ bl_value: 'janet@valley.org' }] })));
    await expect(instantlyClient({ apiKey: 'k', fetchImpl: refused }).block('jane@valley.org')).rejects.toMatchObject({ code: 'instantly_rejected' });
    const down = vi.fn(async () => answer(503));
    await expect(instantlyClient({ apiKey: 'k', fetchImpl: down }).block('jane@valley.org')).rejects.toMatchObject({ code: 'instantly_unavailable', retryable: true });
    expect(down).toHaveBeenCalledTimes(1);
    await expect(instantlyClient({ apiKey: 'k', fetchImpl: down }).block('not an address')).rejects.toMatchObject({ code: 'instantly_invalid' });
  });
});

function harness({ entries = [], block = async () => ({ id: 'x' }), features = [instantlyOptOutsFeature], enabled = true, attempts = () => 1 } = {}) {
  const done = [];
  const store = {
    next: vi.fn(async () => entries),
    done: vi.fn(async (kind, value, ok, error) => { done.push({ kind, value, ok, error }); return ok ? 0 : attempts(value); }),
    counts: vi.fn(async () => ({ blocked: 4, waiting: 1, failing: 0 })),
  };
  const instantly = { configured: true, block: vi.fn(block) };
  const notify = vi.fn(async () => {});
  const optOuts = instantlyOptOuts({ store, instantly, features, enabled, notify, sleep: async () => {}, paceMs: 0 });
  return { optOuts, store, instantly, notify, done };
}

describe('the five-minute sweep', () => {
  it('sends each waiting opt-out to Instantly and records it', async () => {
    const { optOuts, store, instantly, done } = harness({ entries: [{ kind: 'domain', value: 'valley.org', reason: 'do_not_contact' },
      { kind: 'email', value: 'jane@hill.org', reason: 'suppressed' }],
      block: async value => (value === 'jane@hill.org' ? { already: true } : { id: 'b1' }) });
    expect(await optOuts.tick()).toEqual({ blocked: 1, already: 1, failed: 0 });
    expect(store.next).toHaveBeenCalledWith(blocksPerRound);
    expect(instantly.block.mock.calls.map(call => call[0])).toEqual(['valley.org', 'jane@hill.org']);
    expect(done).toEqual([{ kind: 'domain', value: 'valley.org', ok: true, error: null }, { kind: 'email', value: 'jane@hill.org', ok: true, error: null }]);
  });

  it('records a refusal, tells the owner on the third, and goes on to the next entry', async () => {
    const entries = [{ kind: 'email', value: 'jane@hill.org' }, { kind: 'email', value: 'lee@vale.org' }];
    const { optOuts, notify, done } = harness({ entries, attempts: value => (value === 'jane@hill.org' ? failuresBeforeAlert : 1),
      block: async value => { if (value === 'jane@hill.org') throw Object.assign(new Error('no'), { code: 'instantly_rejected' }); return { id: 'b2' }; } });
    expect(await optOuts.tick()).toEqual({ blocked: 1, already: 0, failed: 1 });
    expect(done[0]).toEqual({ kind: 'email', value: 'jane@hill.org', ok: false, error: 'instantly_rejected' });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatchObject({ severity: 'warning', attention: 'now', subject: 'Instantly has not taken an opt-out' });
    expect(notify.mock.calls[0][0].body).toContain('jane@hill.org');
    // The dedupe key never carries the address.
    expect(notify.mock.calls[0][0].dedupeKey).toMatch(/^instantly-optout:[0-9a-f]{24}$/);
  });

  // Phase 1 review, November 28, 2026: an outage was counted as a refusal of the first opt-out in the round.
  it('ends the round when Instantly is down, limiting or refusing the key, without counting it against the opt-out', async () => {
    for (const code of ['instantly_unavailable', 'instantly_limited', 'instantly_refused']) {
      const { optOuts, instantly, notify, done } = harness({ entries: [{ kind: 'email', value: 'a@b.org' }, { kind: 'email', value: 'c@d.org' }],
        block: async () => { throw Object.assign(new Error(code), { code }); } });
      expect(await optOuts.tick()).toMatchObject({ failed: 0, stopped: code });
      expect(instantly.block).toHaveBeenCalledTimes(1);
      expect(done).toEqual([]);
      expect(notify).not.toHaveBeenCalled();
    }
  });

  it('tells the owner once when Instantly stops three rounds in a row, and starts counting again after one goes through', async () => {
    let down = true;
    const { optOuts, notify } = harness({ entries: [{ kind: 'email', value: 'a@b.org' }],
      block: async () => { if (down) throw Object.assign(new Error('down'), { code: 'instantly_unavailable' }); return { id: 'b' }; } });
    for (let i = 0; i < 4; i++) await optOuts.tick();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatchObject({ subject: 'Instantly is not taking opt-outs right now' });
    expect(notify.mock.calls[0][0].body).not.toContain('a@b.org');
    down = false;
    await optOuts.tick();
    down = true;
    for (let i = 0; i < 3; i++) await optOuts.tick();
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('does nothing before the migration, while the setting is off, or without Instantly', async () => {
    expect(await harness({ features: [] }).optOuts.tick()).toEqual({ skipped: 'not_declared' });
    const off = harness({ enabled: false });
    expect(await off.optOuts.tick()).toEqual({ skipped: 'off' });
    expect(off.store.next).not.toHaveBeenCalled();
    const missing = instantlyOptOuts({ store: { next: vi.fn() }, instantly: { configured: false, block: vi.fn() }, features: [instantlyOptOutsFeature] });
    expect(await missing.tick()).toEqual({ skipped: 'instantly_not_configured' });
  });

  it('runs one round at a time', async () => {
    let release;
    const { optOuts } = harness({ entries: [{ kind: 'email', value: 'a@b.org' }], block: () => new Promise(resolve => { release = resolve; }) });
    const first = optOuts.tick();
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    expect(await optOuts.tick()).toEqual({ skipped: 'running' });
    release({ id: 'x' });
    expect(await first).toEqual({ blocked: 1, already: 0, failed: 0 });
  });

  it('says on State launches whether it is on and how many wait', async () => {
    expect(await harness().optOuts.summary()).toEqual({ on: true, blocked: 4, waiting: 1, failing: 0 });
    expect(await harness({ features: [] }).optOuts.summary()).toBeNull();
  });
});
