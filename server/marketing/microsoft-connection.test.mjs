import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { microsoftConnection, microsoftConnectionFeature, openMicrosoft, sealMicrosoft } from './microsoft-connection.mjs';
import { microsoftAccessFromEnv, microsoftDelivery } from './microsoft.mjs';

const key = 'a'.repeat(64);
const clientId = '11111111-2222-4333-8444-555555555555';
const env = { HUB_SOCIAL_CREDENTIALS_KEY: key };
const token = 'owner-session-token';
const settingsOf = values => ({ get: name => values[name] ?? null });
const settings = settingsOf({ 'ads.microsoft_client_id': clientId, 'ads.microsoft_customer_id': '255204751' });

// A store that behaves like private.ad_connections: an owner session saves, the reader rotates over the revision it read.
function store() {
  const row = { ciphertext: null, revision: 'r0', connectedAt: null, rotatedAt: null };
  const statements = [];
  let n = 0;
  const db = { query: vi.fn(async (sql, params = []) => {
    statements.push(sql);
    if (sql.includes('save_ad_connection')) { Object.assign(row, { ciphertext: sql.includes('null') ? null : params[0], revision: `r${++n}`, connectedAt: '2026-12-18T22:00:00Z', rotatedAt: null }); return { rows: [] }; }
    if (sql.includes('ad_connection_value')) return { rows: [{ result: { ...row } }] };
    return { rows: [] };
  }) };
  const owner = { session: vi.fn(async (sessionToken, work) => { if (sessionToken !== token) throw Object.assign(new Error('Sign in to continue.'), { status: 401 }); return work(db); }) };
  return { row, statements, db, owner };
}
const make = (s, extra = {}) => microsoftConnection({ pool: null, settings, features: new Set([microsoftConnectionFeature]), env, publicOrigin: 'https://hub.example.test',
  session: s.owner.session, read: async () => ({ ...s.row }), now: () => Date.parse('2026-12-18T22:00:00Z'), ...extra });

describe('the sealed Microsoft values', () => {
  it('opens only what was sealed for the same purpose with the same key', () => {
    const sealed = sealMicrosoft('connection', { refreshToken: 'x'.repeat(30) }, key);
    expect(openMicrosoft('connection', sealed, key)).toEqual({ refreshToken: 'x'.repeat(30) });
    expect(openMicrosoft('state', sealed, key)).toBeNull();
    expect(openMicrosoft('connection', sealed, 'b'.repeat(64))).toBeNull();
    // One character of the sealed data changed. Not its last characters: their spare bits can leave the bytes as they were (one run in
    // about a thousand, as main's CI on December 19, 2026), and the value then opens.
    const parts = sealed.split('.');
    parts[3] = (parts[3][0] === 'A' ? 'B' : 'A') + parts[3].slice(1);
    expect(openMicrosoft('connection', parts.join('.'), key)).toBeNull();
    expect(JSON.stringify(sealed)).not.toContain('xxxx');
  });
});

describe('connecting Microsoft Advertising by signing in', () => {
  it('starts Microsoft\'s sign-in with PKCE and a sealed state bound to the owner\'s session, and never answers a secret', async () => {
    const s = store();
    const started = await make(s).start(token, { action: 'start', developerToken: 'DEVTOKEN-1234567890' });
    const url = new URL(started.url);
    expect(url.origin + url.pathname).toBe('https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: clientId, response_type: 'code', redirect_uri: 'https://hub.example.test/admin/microsoft-ads/callback',
      scope: 'https://ads.microsoft.com/msads.manage offline_access', code_challenge_method: 'S256' });
    const pending = openMicrosoft('state', started.cookie, key);
    expect(pending.state).toBe(url.searchParams.get('state'));
    expect(createHash('sha256').update(pending.verifier).digest('base64url')).toBe(url.searchParams.get('code_challenge'));
    expect(started.url).not.toContain('DEVTOKEN');
    expect(s.statements).toContain('select hub.authorize_app_command()');
  });

  it('refuses to start without the client ID, a developer token, or an owner session', async () => {
    const s = store();
    await expect(make(s, { settings: settingsOf({ 'ads.microsoft_customer_id': '255204751' }) }).start(token, { action: 'start', developerToken: 'DEVTOKEN-1234567890' }))
      .rejects.toMatchObject({ status: 409 });
    await expect(make(s).start(token, { action: 'start', developerToken: '' })).rejects.toMatchObject({ status: 400 });
    await expect(make(s).start('someone-else', { action: 'start', developerToken: 'DEVTOKEN-1234567890' })).rejects.toMatchObject({ status: 401 });
    await expect(make(s, { features: new Set() }).start(token, { action: 'start', developerToken: 'DEVTOKEN-1234567890' })).rejects.toMatchObject({ status: 503 });
  });

  it('redeems the code with the verifier, saves both tokens sealed, and reads with them afterwards', async () => {
    const s = store();
    const fetchImpl = vi.fn(async () => Response.json({ access_token: 'a', refresh_token: 'REFRESH-'.padEnd(40, 'z') }));
    const connection = make(s, { fetchImpl });
    const started = await connection.start(token, { action: 'start', developerToken: 'DEVTOKEN-1234567890' });
    const state = new URL(started.url).searchParams.get('state');
    expect(await connection.finish(token, { code: 'the-code', state }, started.cookie)).toEqual({ connected: true });
    const body = fetchImpl.mock.calls[0][1].body;
    expect(Object.fromEntries(body)).toMatchObject({ grant_type: 'authorization_code', code: 'the-code', client_id: clientId,
      code_verifier: openMicrosoft('state', started.cookie, key).verifier, redirect_uri: 'https://hub.example.test/admin/microsoft-ads/callback' });
    expect(body.has('client_secret')).toBe(false);
    expect(s.row.ciphertext).toMatch(/^v1\./);
    expect(s.row.ciphertext).not.toContain('REFRESH');
    const access = await connection.access();
    expect(access).toMatchObject({ clientId, customerId: '255204751', developerToken: 'DEVTOKEN-1234567890', refreshToken: 'REFRESH-'.padEnd(40, 'z') });
    expect(await connection.status(token)).toMatchObject({ connected: true, clientId, customerId: '255204751', redirectUri: 'https://hub.example.test/admin/microsoft-ads/callback' });
  });

  it('sends the client secret only when one is set, for a Web redirect', async () => {
    const s = store();
    const fetchImpl = vi.fn(async () => Response.json({ refresh_token: 'R'.repeat(40) }));
    const connection = make(s, { fetchImpl, env: { ...env, HUB_MSADS_CLIENT_SECRET: 'web-secret-value' } });
    const started = await connection.start(token, { action: 'start', developerToken: 'DEVTOKEN-1234567890' });
    await connection.finish(token, { code: 'c', state: new URL(started.url).searchParams.get('state') }, started.cookie);
    expect(fetchImpl.mock.calls[0][1].body.get('client_secret')).toBe('web-secret-value');
  });

  it('refuses a sign-in whose state, session or time doesn\'t match, and words Microsoft\'s refusal by its code only', async () => {
    const s = store();
    const fetchImpl = vi.fn(async () => Response.json({ error: 'invalid_grant', error_description: 'AADSTS70008: The code has expired. Echo: the-code' }, { status: 400 }));
    const connection = make(s, { fetchImpl });
    const started = await connection.start(token, { action: 'start', developerToken: 'DEVTOKEN-1234567890' });
    const state = new URL(started.url).searchParams.get('state');
    await expect(connection.finish(token, { code: 'c', state: 'not-the-state' }, started.cookie)).rejects.toMatchObject({ status: 409 });
    await expect(connection.finish(token, { code: 'c', state }, sealMicrosoft('state', { ...openMicrosoft('state', started.cookie, key), session: 'other' }, key))).rejects.toMatchObject({ status: 409 });
    await expect(make(s, { fetchImpl, now: () => Date.parse('2026-12-18T22:11:00Z') }).finish(token, { code: 'c', state }, started.cookie)).rejects.toMatchObject({ status: 409 });
    await expect(connection.finish(token, { code: 'c', state }, undefined)).rejects.toMatchObject({ status: 409 });
    const refused = await connection.finish(token, { code: 'c', state }, started.cookie).catch(error => error);
    expect(refused.status).toBe(502);
    expect(refused.message).toContain('AADSTS70008');
    expect(refused.message).not.toContain('Echo');
    expect(s.row.ciphertext).toBeNull();
  });

  it('keeps the saved developer token on a reconnect left blank, and disconnects', async () => {
    const s = store();
    const fetchImpl = vi.fn(async () => Response.json({ refresh_token: 'R'.repeat(40) }));
    const connection = make(s, { fetchImpl });
    let started = await connection.start(token, { action: 'start', developerToken: 'DEVTOKEN-1234567890' });
    await connection.finish(token, { code: 'c', state: new URL(started.url).searchParams.get('state') }, started.cookie);
    started = await connection.start(token, { action: 'start', developerToken: '' });
    await connection.finish(token, { code: 'c2', state: new URL(started.url).searchParams.get('state') }, started.cookie);
    expect((await connection.access()).developerToken).toBe('DEVTOKEN-1234567890');
    expect(await connection.admin(token, { action: 'disconnect' })).toEqual({ connected: false });
    expect(s.row.ciphertext).toBeNull();
    expect(await connection.access()).toBeNull();
  });

  it('falls back to the Railway variables while nothing is connected', async () => {
    const legacy = { HUB_MSADS_CLIENT_ID: 'legacy-client', HUB_MSADS_REFRESH_TOKEN: 'legacy-refresh', HUB_MSADS_DEVELOPER_TOKEN: 'legacy-dev', HUB_MSADS_CUSTOMER_ID: '42' };
    const s = store();
    expect(await make(s, { env: { ...env, ...legacy }, settings: settingsOf({}) }).access()).toMatchObject({ clientId: 'legacy-client', customerId: '42', rotate: null });
    expect(microsoftAccessFromEnv(legacy)).toMatchObject({ refreshToken: 'legacy-refresh' });
    expect(microsoftAccessFromEnv({ HUB_MSADS_CLIENT_ID: 'x' })).toBeNull();
  });
});

describe('the reports\' Microsoft reader', () => {
  it('signs in with the connection and keeps the refresh token Microsoft hands back', async () => {
    const rotate = vi.fn(async () => true);
    const calls = [];
    const fetchImpl = vi.fn(async (url, init) => {
      calls.push(String(url));
      if (String(url).includes('oauth2')) return Response.json({ access_token: 'access', refresh_token: 'rotated-refresh-token-value' });
      if (String(url).endsWith('/Submit')) return Response.json({ ReportRequestId: 'r1' });
      return Response.json({ ReportRequestStatus: { Status: 'Success', ReportDownloadUrl: null } });
    });
    const access = async () => ({ clientId, clientSecret: '', refreshToken: 'first-refresh-token-value', developerToken: 'dev', customerId: '255204751', rotate });
    expect(await microsoftDelivery(access, '2026-12-01', '2026-12-07', AbortSignal.timeout(5000), fetchImpl)).toEqual([]);
    expect(rotate).toHaveBeenCalledWith('rotated-refresh-token-value');
    expect(Object.fromEntries(fetchImpl.mock.calls[0][1].body)).toMatchObject({ client_id: clientId, refresh_token: 'first-refresh-token-value', grant_type: 'refresh_token' });
    expect(fetchImpl.mock.calls[0][1].body.has('client_secret')).toBe(false);
    expect(fetchImpl.mock.calls[1][1].headers).toMatchObject({ DeveloperToken: 'dev', CustomerId: '255204751', CustomerAccountId: '189422935' });
    await expect(microsoftDelivery(null, '2026-12-01', '2026-12-07', AbortSignal.timeout(5000), fetchImpl)).rejects.toMatchObject({ code: 'not_configured' });
    await expect(microsoftDelivery(async () => null, '2026-12-01', '2026-12-07', AbortSignal.timeout(5000), fetchImpl)).rejects.toMatchObject({ code: 'not_configured' });
  });
});
