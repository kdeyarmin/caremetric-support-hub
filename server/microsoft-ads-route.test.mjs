import { once } from 'node:events';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { appServer } from './http.mjs';
import { microsoftConnection, microsoftConnectionFeature, microsoftStateCookie, readMicrosoftStateCookie, sealMicrosoft } from './marketing/microsoft-connection.mjs';

// The Connect button's whole round trip through the Hub's HTTP server: start sets the sealed state cookie, the browser comes back from
// Microsoft and posts the code, and the route reads that cookie back. The shared session reader takes only 43-character tokens, so it
// read the sealed state as missing and every sign-in failed as expired (Codex review of #514); this test drives the real route.
const origin = 'https://hub.example.test';
const key = 'a'.repeat(64);
const sessionToken = 'b'.repeat(43);
const clientId = '11111111-2222-4333-8444-555555555555';
const row = { ciphertext: null, revision: 'r0', connectedAt: null, rotatedAt: null };
const db = { query: vi.fn(async (sql, params = []) => {
  if (sql.includes('save_ad_connection')) Object.assign(row, { ciphertext: params[0], revision: 'r1', connectedAt: '2026-12-18T22:00:00Z' });
  return { rows: [] };
}) };
const fetchImpl = vi.fn(async () => Response.json({ access_token: 'a', refresh_token: 'REFRESH-'.padEnd(40, 'z') }));
const microsoftAds = microsoftConnection({ pool: null, features: new Set([microsoftConnectionFeature]), env: { HUB_SOCIAL_CREDENTIALS_KEY: key },
  settings: { get: name => ({ 'ads.microsoft_client_id': clientId, 'ads.microsoft_customer_id': '255204751' })[name] ?? null },
  publicOrigin: origin, fetchImpl, read: async () => ({ ...row }),
  session: async (token, work) => { if (token !== sessionToken) throw Object.assign(new Error('Sign in to continue.'), { status: 401 }); return work(db); } });

let server, base;
beforeAll(async () => {
  server = appServer({ microsoftAds, origins: [origin], gateway: {}, delegations: {}, auth: {} });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise(resolve => server.close(resolve)));
const post = (body, cookies) => fetch(`${base}/api/admin/microsoft-ads`, { method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookies.join('; ') }, body: JSON.stringify(body) });
const session = `__Host-caremetric_session=${sessionToken}`;

describe('the Microsoft Advertising route', () => {
  it('connects from start to finish with the state cookie it set, then clears it', async () => {
    const started = await post({ action: 'start', developerToken: 'DEVTOKEN-1234567890' }, [session]);
    expect(started.status).toBe(200);
    const { url } = await started.json();
    const setCookie = started.headers.get('set-cookie');
    expect(setCookie).toMatch(new RegExp(`^${microsoftStateCookie}=v1\\.`));
    expect(setCookie).toContain('SameSite=Strict');
    const stateCookie = setCookie.split(';')[0];
    expect(stateCookie.length).toBeGreaterThan(43 + microsoftStateCookie.length + 1);

    const finished = await post({ action: 'finish', code: 'the-code', state: new URL(url).searchParams.get('state') }, [session, stateCookie]);
    expect(finished.status).toBe(200);
    expect(await finished.json()).toEqual({ connected: true });
    expect(finished.headers.get('set-cookie')).toMatch(new RegExp(`^${microsoftStateCookie}=; .*Max-Age=0`));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(row.ciphertext).toMatch(/^v1\./);
  });

  it('refuses a finish with no state cookie or with two of them, before Microsoft is asked', async () => {
    const started = await post({ action: 'start', developerToken: 'DEVTOKEN-1234567890' }, [session]);
    const { url } = await started.json();
    const stateCookie = started.headers.get('set-cookie').split(';')[0];
    const finish = { action: 'finish', code: 'the-code', state: new URL(url).searchParams.get('state') };
    const calls = fetchImpl.mock.calls.length;
    expect((await post(finish, [session])).status).toBe(409);
    expect((await post(finish, [session, stateCookie, stateCookie])).status).toBe(409);
    expect(fetchImpl.mock.calls.length).toBe(calls);
  });
});

describe('reading the sealed state cookie', () => {
  const sealed = sealMicrosoft('state', { state: 's' }, key);
  it('reads the sealed value once among other cookies', () => {
    expect(readMicrosoftStateCookie(`${session}; ${microsoftStateCookie}=${sealed}; other=1`)).toBe(sealed);
  });
  it('refuses a missing, repeated, malformed or oversized value', () => {
    expect(readMicrosoftStateCookie(undefined)).toBeNull();
    expect(readMicrosoftStateCookie(session)).toBeNull();
    expect(readMicrosoftStateCookie(`${microsoftStateCookie}=${sealed}; ${microsoftStateCookie}=${sealed}`)).toBeNull();
    expect(readMicrosoftStateCookie(`${microsoftStateCookie}=not-sealed`)).toBeNull();
    expect(readMicrosoftStateCookie(`${microsoftStateCookie}=v1.a.b.c"x`)).toBeNull();
    expect(readMicrosoftStateCookie(`${microsoftStateCookie}=v1.${'a'.repeat(4100)}.b.c`)).toBeNull();
  });
});
