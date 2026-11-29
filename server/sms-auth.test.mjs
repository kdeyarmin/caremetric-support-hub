import { describe, expect, it, vi } from 'vitest';
import { clientBucket, smsAuth, withSession } from './sms-auth.mjs';

const owner = '+12025550101', stranger = '+12025550199';
// A database that holds one registered number and records what is written to it.
function fakePool({ counts = {}, devices = [] } = {}) {
  const writes = [];
  const query = vi.fn(async (sql, values = []) => {
    if (/^(begin|commit|rollback)/.test(sql)) return { rows: [] };
    if (sql.includes('count(*) filter')) return { rows: [{ total: 0, phone_count: 0, requester_count: 0, client_count: 0, recent: 0, ...counts }] };
    if (sql.includes('from private.signin_devices')) return { rows: devices.some(([hash, user]) => hash === values[0] && user === values[1]) ? [{}] : [] };
    if (sql.includes('usable_sms_identity')) return { rows: values[0] === owner ? [{ user_id: 'u1', identity_version: 1 }] : [] };
    if (sql.includes('from private.sms_challenges c')) return { rows: [] };
    writes.push(sql);
    return { rows: [] };
  });
  return { writes, query, connect: async () => ({ query, release() {} }) };
}

describe('SMS sign-in code requests', () => {
  // Sign-in review of November 29, 2026: a stranger could keep the owner from signing in by asking for codes for the owner's number.
  it('leaves the number\'s other codes valid, and holds a known device only to its own limits', async () => {
    const pool = fakePool();
    await smsAuth({ pool, provider: { send: vi.fn(async () => 'p1'), verify: vi.fn() }, log: { warn() {} } }).start(owner, '203.0.113.9');
    expect(pool.writes.some(sql => /set consumed_at=now\(\) where phone_hash/.test(sql))).toBe(false);

    const device = 'd'.repeat(43);
    const { createHash } = await import('node:crypto');
    const hash = createHash('sha256').update(device).digest('hex');
    const shared = { phone_count: 10, total: 100 };
    const auth = devices => smsAuth({ pool: fakePool({ counts: shared, devices }), provider: { send: vi.fn(async () => 'p1'), verify: vi.fn() }, log: { warn() {} } });
    await expect(auth([]).start(owner, '203.0.113.9')).rejects.toMatchObject({ status: 429 });
    await expect(auth([[hash, 'u1']]).start(owner, '203.0.113.9', device)).resolves.toMatchObject({ id: expect.any(String) });
    // A device of another account, or the requester's own limits, still refuse.
    await expect(auth([[hash, 'u2']]).start(owner, '203.0.113.9', device)).rejects.toMatchObject({ status: 429 });
    const own = smsAuth({ pool: fakePool({ counts: { requester_count: 5 }, devices: [[hash, 'u1']] }), provider: { send: vi.fn(), verify: vi.fn() } });
    await expect(own.start(owner, '203.0.113.9', device)).rejects.toMatchObject({ status: 429 });
  });

  it('counts an IPv6 requester by its /64', () => {
    expect(clientBucket('2001:db8:abcd:12:1:2:3:4')).toBe(clientBucket('2001:db8:abcd:12::99'));
    expect(clientBucket('2001:db8:abcd:13::1')).not.toBe(clientBucket('2001:db8:abcd:12::1'));
    expect(clientBucket('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(clientBucket('203.0.113.7')).toBe('203.0.113.7');
    expect(clientBucket(undefined)).toBe('unknown');
  });

  it('answers a registered and an unregistered number the same way, without waiting for the provider', async () => {
    let release;
    const provider = { send: vi.fn(() => new Promise(resolve => { release = resolve; })), verify: vi.fn(async () => false) };
    const auth = smsAuth({ pool: fakePool(), provider, log: { warn() {} } });
    // The provider has not answered, yet both requests are already answered, with the same fields.
    const [known, unknown] = await Promise.all([auth.start(owner, '203.0.113.9'), auth.start(stranger, '203.0.113.9')]);
    expect(Object.keys(known).sort()).toEqual(['browserToken', 'id']);
    expect(Object.keys(unknown).sort()).toEqual(Object.keys(known).sort());
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect(provider.send).toHaveBeenCalledWith(owner);
    release('provider-id');
  });

  it('does not tell the requester when the provider fails', async () => {
    const warn = vi.fn();
    const auth = smsAuth({ pool: fakePool(), provider: { send: vi.fn(async () => { throw new Error('upstream'); }), verify: vi.fn() }, log: { warn } });
    const answer = await auth.start(owner, '203.0.113.9');
    expect(Object.keys(answer).sort()).toEqual(['browserToken', 'id']);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
  });

  // Review of November 29, 2026 (sign-in 3): a registered number's refusal waited for the provider, an unregistered one's answered at
  // once, so the timing said which numbers are registered.
  it('takes as long to refuse an unregistered number\'s code as a registered one\'s', async () => {
    const waits = [];
    const auth = smsAuth({ pool: fakePool(), provider: { send: vi.fn(async () => 'provider-id'), verify: vi.fn(async () => false) }, log: { warn() {} },
      wait: async ms => { waits.push(ms); } });
    const { id, browserToken } = await auth.start(stranger, '203.0.113.9');
    await expect(auth.verify(id, browserToken, '123456', null)).rejects.toMatchObject({ status: 401 });
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeGreaterThan(1400);
    expect(waits[0]).toBeLessThanOrEqual(1500);
  });

  it('checks a code only once its text has been recorded', async () => {
    const pool = fakePool();
    let release;
    const provider = { send: vi.fn(() => new Promise(resolve => { release = resolve; })), verify: vi.fn(async () => false) };
    const auth = smsAuth({ pool, provider, log: { warn() {} }, refusedFloorMs: 0 });
    const { id, browserToken } = await auth.start(owner, '203.0.113.9');
    let checked = false;
    const verifying = auth.verify(id, browserToken, '123456', null).catch(() => { checked = true; });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(checked).toBe(false);
    release('provider-id');
    await verifying;
    expect(checked).toBe(true);
    expect(pool.writes.some(sql => sql.includes('set provider_id'))).toBe(true);
  });
});

// Owner decision, November 29, 2026: a password session confirms a text code once before its first owner command.
describe('the command step-up', () => {
  it('answers a command refused for want of a text code as 403 step_up_required, whichever module ran it', async () => {
    const query = vi.fn(async sql => {
      if (/^(begin|rollback|commit)/.test(sql)) return { rows: [] };
      if (sql.includes('from private.sms_sessions s')) return { rows: [{ id: 's1', user_id: 'u1', auth_method: 'password' }] };
      if (sql.startsWith('select hub.')) throw Object.assign(new Error("Confirm it's you with a text code to make this change."), { code: 'P4031' });
      return { rows: [] };
    });
    const pool = { connect: async () => ({ query, release() {} }) };
    await expect(withSession(pool, 'token', db => db.query('select hub.set_hub_setting()'))).rejects.toMatchObject({
      status: 403, code: 'step_up_required', publicMessage: "Confirm it's you with a text code to make this change." });
  });

  it('refuses a wrong confirmation code with 422, never 401, so the page keeps the person signed in', async () => {
    const query = vi.fn(async (sql, values = []) => {
      if (/^(begin|rollback|commit)/.test(sql)) return { rows: [] };
      if (sql.includes('from private.sms_sessions s')) return { rows: [{ id: 's1', user_id: 'u1', identity_version: 'v1', phone_e164: '+12025550101' }] };
      if (sql.includes('from private.sms_challenges c')) return { rows: [{ id: values[0], provider_id: 'p1' }] };
      return { rows: [] };
    });
    const auth = smsAuth({ pool: { query, connect: async () => ({ query, release() {} }) }, provider: { send: vi.fn(), verify: vi.fn(async () => false) }, refusedFloorMs: 0 });
    await expect(auth.stepUpVerify('token', '0b9f1b3e-8c1d-4a55-9a43-2f6f1a6f5e01', 'browser', '111111')).rejects.toMatchObject({ status: 422 });
    expect(query.mock.calls.some(([sql]) => sql.includes('set stepped_up_at'))).toBe(false);
  });
});
