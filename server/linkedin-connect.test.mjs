import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { connectionFields, linkedinApps, linkedinCallbackApp, linkedinCallbackLocation, linkedinStateCookie, openConnection, readLinkedinStateCookie,
  sealConnection, socialConnections, socialConnectionsFeature } from './social-connections.mjs';
import { appServer } from './http.mjs';
import { issuesFor } from './marketing/worker.mjs';

// Connect LinkedIn (owner, 2026-12-18: "get it right finally"): every token made by hand lacked rw_organization_admin, so the five Pages'
// statistics were denied. The button asks for the full list, refuses a sign-in that leaves a required permission out, and dates the renewal.
const key = randomBytes(32).toString('hex');
const version = '2026-11-11T05:00:00.000001+00:00';
const owner = 'o'.repeat(43);
const origin = 'https://hub.example.test';
const now = Date.parse('2026-12-19T04:00:00Z');

function harness({ grantScope = linkedinApps.page.scopes.join(','), refresh = true, tokenStatus = 200, tokenBody = null } = {}) {
  const state = { rows: ['meta', 'linkedin'].map(provider => ({ provider, ciphertext: null, revision: randomUUID() })), saves: [] };
  const values = Object.values(connectionFields).flatMap(Object.entries).map(([name, setting]) => ({ key: setting, changedAt: version,
    value: { organizationId: '147049306', clientId: '86afnday0pmfh3', adsClientId: '86ln76q8pfrvlr', adAccountId: '561614589' }[name] ?? null }));
  const read = vi.fn(async () => ({ connections: state.rows, settings: Object.fromEntries(values.map(row => [row.key, row.value])) }));
  const session = vi.fn(async (_token, work) => work({ query: async (sql, args) => {
    if (sql.includes('get_hub_settings')) return { rows: [{ result: values }] };
    if (sql.includes('social_connection_values')) return { rows: [{ result: state.rows }] };
    if (sql.includes('save_social_connection')) {
      const row = state.rows.find(item => item.provider === args[0]);
      if (row.revision !== args[1]) throw Object.assign(new Error('stale'), { code: '40001' });
      row.ciphertext = args[2]; row.revision = randomUUID(); state.saves.push(JSON.parse(args[3]));
    }
    return { rows: [] };
  } }));
  const fetchImpl = vi.fn(async (url, init) => {
    if (String(url) === 'https://www.linkedin.com/oauth/v2/accessToken') {
      state.exchange = Object.fromEntries(new URLSearchParams(init.body));
      return Response.json(tokenBody ?? { access_token: 'NEW-ACCESS-TOKEN-'.padEnd(60, 'a'), expires_in: 5183999, scope: grantScope,
        ...(refresh ? { refresh_token: 'NEW-REFRESH-TOKEN-'.padEnd(60, 'r'), refresh_token_expires_in: 31535999 } : {}) }, { status: tokenStatus });
    }
    return Response.json({ elements: [], data: [] });
  });
  const env = { HUB_SOCIAL_CREDENTIALS_KEY: key, HUB_LINKEDIN_CLIENT_SECRET: 'page-app-secret', HUB_LINKEDIN_ADS_CLIENT_SECRET: 'ads-app-secret',
    HUB_LINKEDIN_ACCESS_TOKEN: 'OLD-ACCESS-TOKEN-'.padEnd(40, 'o'), HUB_LINKEDIN_REFRESH_TOKEN: 'OLD-REFRESH-TOKEN-'.padEnd(40, 'o') };
  const service = socialConnections({ features: new Set([socialConnectionsFeature]), settings: { get: () => null, refresh: vi.fn(async () => {}) },
    env, read, session, fetchImpl, publicOrigin: () => origin, now: () => now });
  const secrets = () => openConnection('linkedin', state.rows.find(row => row.provider === 'linkedin').ciphertext, key);
  return { state, service, fetchImpl, secrets };
}
const started = async (service, app = 'page') => {
  const result = await service.linkedinStart(owner, { action: 'start', app });
  return { ...result, state: new URL(result.url).searchParams.get('state') };
};

describe('Connect LinkedIn', () => {
  it('signs in at LinkedIn with the full permission list and the address registered on the app', async () => {
    const { service } = harness();
    const { url, cookie, seconds } = await started(service);
    const address = new URL(url);
    expect(address.origin + address.pathname).toBe('https://www.linkedin.com/oauth/v2/authorization');
    expect(Object.fromEntries(address.searchParams)).toMatchObject({ response_type: 'code', client_id: '86afnday0pmfh3',
      redirect_uri: 'https://hub.example.test/api/integrations/linkedin-page/callback' });
    expect(address.searchParams.get('scope').split(' ')).toEqual(expect.arrayContaining(['rw_organization_admin', 'r_organization_social', 'w_organization_social']));
    expect(address.searchParams.get('scope').split(' ')).not.toContain('r_organization_followers');
    expect(cookie).toMatch(/^v1\./); expect(cookie).not.toContain(address.searchParams.get('state')); expect(seconds).toBe(600);
    const ads = new URL((await service.linkedinStart(owner, { action: 'start', app: 'ads' })).url);
    expect(ads.searchParams.get('client_id')).toBe('86ln76q8pfrvlr');
    expect(ads.searchParams.get('redirect_uri')).toBe('https://hub.example.test/api/integrations/linkedin/callback');
    expect(ads.searchParams.get('scope').split(' ')).toEqual(expect.arrayContaining(['r_ads', 'rw_ads', 'r_ads_reporting']));
  });

  it('saves the new access and refresh tokens with the date the renewal ends, keeping the account settings', async () => {
    const { service, state, secrets } = harness();
    const { cookie, state: nonce } = await started(service);
    const done = await service.linkedinFinish(owner, { action: 'finish', app: 'page', code: 'AQT-code_1', state: nonce }, cookie);
    expect(state.exchange).toMatchObject({ grant_type: 'authorization_code', code: 'AQT-code_1', client_id: '86afnday0pmfh3', client_secret: 'page-app-secret',
      redirect_uri: 'https://hub.example.test/api/integrations/linkedin-page/callback' });
    expect(done).toMatchObject({ connected: true, app: 'page', renewsUntil: new Date(now + 31535999000).toISOString() });
    expect(secrets()).toMatchObject({ token: expect.stringMatching(/^NEW-ACCESS/), refreshToken: expect.stringMatching(/^NEW-REFRESH/),
      clientSecret: 'page-app-secret', renewalExpiresAt: done.renewsUntil });
    expect(state.saves[0].map(change => change.key).sort()).toEqual(Object.values(connectionFields.linkedin).sort());
    expect(state.saves[0].find(change => change.key === 'social.linkedin_organization_id')).toMatchObject({ value: '147049306', changedAt: version });
    expect(service.resolvedEnv().HUB_LINKEDIN_ACCESS_TOKEN).toMatch(/^NEW-ACCESS/);
    expect(service.linkedinRenewal()).toEqual({ page: done.renewsUntil, ads: null });
    const view = await service.list(owner);
    const linkedin = view.connections.find(row => row.provider === 'linkedin');
    expect(linkedin.renewal).toEqual({ page: done.renewsUntil, ads: null });
    expect(Object.keys(linkedin.secrets)).not.toContain('renewalExpiresAt');
    expect(JSON.stringify(view)).not.toMatch(/NEW-ACCESS|NEW-REFRESH|page-app-secret/);
  });

  it('refuses a sign-in without rw_organization_admin and saves nothing', async () => {
    const { service, state } = harness({ grantScope: 'r_organization_social,w_organization_social' });
    const { cookie, state: nonce } = await started(service);
    await expect(service.linkedinFinish(owner, { action: 'finish', app: 'page', code: 'code', state: nonce }, cookie))
      .rejects.toMatchObject({ status: 409, message: expect.stringContaining('rw_organization_admin') });
    expect(state.saves).toEqual([]);
  });

  it('never renews an old authorization when LinkedIn issues no refresh token', async () => {
    const { service, secrets } = harness({ refresh: false });
    const { cookie, state: nonce } = await started(service);
    const done = await service.linkedinFinish(owner, { action: 'finish', app: 'page', code: 'code', state: nonce }, cookie);
    expect(done.renewsUntil).toBeNull();
    expect(secrets().refreshToken).toBe('');
    expect(secrets()).not.toHaveProperty('renewalExpiresAt');
  });

  it('refuses a state from another session, another app, a later time or another window', async () => {
    const { service, fetchImpl } = harness();
    const { cookie, state: nonce } = await started(service);
    const finish = (token, input, value = cookie) => service.linkedinFinish(token, { action: 'finish', app: 'page', code: 'code', state: nonce, ...input }, value);
    await expect(finish('s'.repeat(43), {})).rejects.toMatchObject({ status: 409 });
    await expect(finish(owner, { app: 'ads' })).rejects.toMatchObject({ status: 409 });
    await expect(finish(owner, { state: 'x'.repeat(32) })).rejects.toMatchObject({ status: 409 });
    await expect(finish(owner, {}, null)).rejects.toMatchObject({ status: 409 });
    const late = socialConnections({ features: new Set([socialConnectionsFeature]), settings: { get: () => null }, env: { HUB_SOCIAL_CREDENTIALS_KEY: key },
      publicOrigin: () => origin, now: () => now + 601000, session: vi.fn(), read: vi.fn() });
    await expect(late.linkedinFinish(owner, { action: 'finish', app: 'page', code: 'code', state: nonce }, cookie)).rejects.toMatchObject({ status: 409 });
    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes('accessToken'))).toBe(false);
  });

  it('saves nothing when the app’s client secret changed during the exchange', async () => {
    const { service, state, fetchImpl } = harness();
    const { cookie, state: nonce } = await started(service);
    const exchange = fetchImpl.getMockImplementation();
    fetchImpl.mockImplementation(async (url, init) => {
      if (String(url).includes('accessToken')) state.rows.find(row => row.provider === 'linkedin').ciphertext = sealConnection('linkedin',
        { ...Object.fromEntries(['token','refreshToken','clientSecret','adsToken','adsRefreshToken','adsClientSecret','memberToken'].map(field => [field, ''])), clientSecret: 'another-secret' }, key);
      return exchange(url, init);
    });
    await expect(service.linkedinFinish(owner, { action: 'finish', app: 'page', code: 'code', state: nonce }, cookie))
      .rejects.toMatchObject({ status: 409, message: expect.stringContaining('changed during the sign-in') });
    expect(state.saves).toEqual([]);
  });

  it('names a refused client secret and a spent code', async () => {
    for (const [body, words] of [[{ error: 'invalid_client' }, 'client secret'], [{ error: 'invalid_grant' }, 'used once']]) {
      const { service, state } = harness({ tokenStatus: 400, tokenBody: body });
      const { cookie, state: nonce } = await started(service);
      await expect(service.linkedinFinish(owner, { action: 'finish', app: 'page', code: 'code', state: nonce }, cookie))
        .rejects.toMatchObject({ status: 409, message: expect.stringContaining(words) });
      expect(state.saves).toEqual([]);
    }
  });

  it('forgets the renewal date when a refresh token is pasted by hand', async () => {
    const { service, state, secrets } = harness();
    const { cookie, state: nonce } = await started(service);
    await service.linkedinFinish(owner, { action: 'finish', app: 'page', code: 'code', state: nonce }, cookie);
    const fields = Object.fromEntries(Object.entries(connectionFields.linkedin).map(([name, setting]) => [name,
      { value: { organizationId: '147049306', clientId: '86afnday0pmfh3', adsClientId: '86ln76q8pfrvlr', adAccountId: '561614589' }[name] ?? '', changedAt: version }]));
    await service.admin(owner, { action: 'save', provider: 'linkedin', revision: state.rows.find(row => row.provider === 'linkedin').revision, fields,
      secrets: { refreshToken: 'HAND-PASTED-REFRESH-'.padEnd(40, 'h') } });
    expect(secrets()).not.toHaveProperty('renewalExpiresAt');
    expect(secrets().refreshToken).toMatch(/^HAND-PASTED/);
  });

  it('asks for the app’s client secret before opening LinkedIn', async () => {
    const service = socialConnections({ features: new Set([socialConnectionsFeature]), settings: { get: () => null },
      env: { HUB_SOCIAL_CREDENTIALS_KEY: key }, publicOrigin: () => origin, read: vi.fn(),
      session: async (_token, work) => work({ query: async sql => sql.includes('get_hub_settings')
        ? { rows: [{ result: [{ key: 'social.linkedin_client_id', value: '86afnday0pmfh3', changedAt: version }] }] }
        : sql.includes('social_connection_values') ? { rows: [{ result: ['meta', 'linkedin'].map(provider => ({ provider, ciphertext: null, revision: randomUUID() })) }] } : { rows: [] } }) });
    await expect(service.linkedinStart(owner, { action: 'start', app: 'page' })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('client secret') });
  });
});

describe('the LinkedIn return address and state cookie', () => {
  it('hands only LinkedIn-shaped values to the Settings callback page', () => {
    expect(linkedinCallbackApp('/api/integrations/linkedin-page/callback')).toBe('page');
    expect(linkedinCallbackApp('/api/integrations/linkedin/callback')).toBe('ads');
    expect(linkedinCallbackApp('/api/integrations/linkedin/other')).toBeNull();
    const params = query => new URLSearchParams(query);
    expect(linkedinCallbackLocation('page', params('code=AQT_1-x&state=' + 'a'.repeat(32))))
      .toBe('/admin/linkedin/callback?app=page&code=AQT_1-x&state=' + 'a'.repeat(32));
    expect(linkedinCallbackLocation('ads', params('error=user_cancelled_authorize&error_description=x'))).toBe('/admin/linkedin/callback?app=ads&error=user_cancelled_authorize');
    expect(linkedinCallbackLocation('page', params('code=<script>&state=' + 'a'.repeat(32)))).toBe('/admin/linkedin/callback?app=page&error=invalid_request');
    expect(linkedinCallbackLocation('page', params(''))).toBe('/admin/linkedin/callback?app=page&error=invalid_request');
  });

  it('reads the sealed cookie once among others and refuses duplicates or other formats', () => {
    const sealed = sealConnection('linkedin', { token: 'x' }, key);
    expect(readLinkedinStateCookie(`a=1; ${linkedinStateCookie}=${sealed}`)).toBe(sealed);
    expect(readLinkedinStateCookie(`${linkedinStateCookie}=${sealed}; ${linkedinStateCookie}=${sealed}`)).toBeNull();
    expect(readLinkedinStateCookie(`${linkedinStateCookie}=plain`)).toBeNull();
    expect(readLinkedinStateCookie(undefined)).toBeNull();
  });
});

describe('the LinkedIn routes', () => {
  const linked = harness();
  let server, base;
  beforeAll(async () => {
    server = appServer({ socialConnections: linked.service, origins: [origin], gateway: {}, delegations: {}, auth: {} });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(() => new Promise(resolve => server.close(resolve)));

  it('sends LinkedIn’s return on to the Settings callback page without a session', async () => {
    const answer = await fetch(`${base}/api/integrations/linkedin-page/callback?code=abc&state=${'b'.repeat(32)}`, { redirect: 'manual' });
    expect(answer.status).toBe(303);
    expect(answer.headers.get('location')).toBe(`/admin/linkedin/callback?app=page&code=abc&state=${'b'.repeat(32)}`);
    expect(answer.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('connects from start to finish with the cookie it set, then clears it', async () => {
    const post = (body, cookies) => fetch(`${base}/api/admin/linkedin-connect`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookies.join('; ') }, body: JSON.stringify(body) });
    const session = `__Host-caremetric_session=${owner}`;
    const start = await post({ action: 'start', app: 'page' }, [session]);
    expect(start.status).toBe(200);
    const stateCookie = start.headers.get('set-cookie').split(';')[0];
    expect(stateCookie.startsWith(`${linkedinStateCookie}=v1.`)).toBe(true);
    const nonce = new URL((await start.json()).url).searchParams.get('state');
    const finish = await post({ action: 'finish', app: 'page', code: 'the-code', state: nonce }, [session, stateCookie]);
    expect(finish.status).toBe(200);
    expect(await finish.json()).toMatchObject({ connected: true, app: 'page' });
    expect(finish.headers.get('set-cookie')).toMatch(new RegExp(`^${linkedinStateCookie}=; .*Max-Age=0`));
  });
});

describe('the yearly LinkedIn sign-in warning', () => {
  it('opens an issue a month before the renewal runs out', () => {
    const columns = ['Connection', 'Renews until', 'Days left'];
    const report = days => ({ name: 'LinkedIn renewal', account: 'linkedin', columns, state: 'Reported', rows: [['Company Page', '2027-12-18', days]] });
    expect(issuesFor([report(31)], '2026-12-18')).toEqual([]);
    expect(issuesFor([report(30)], '2026-12-18')).toEqual(['LinkedIn renewal (linkedin): Company Page renewal ends 2027-12-18; choose Connect LinkedIn in Settings → Social media']);
    expect(issuesFor([{ name: 'LinkedIn renewal', account: 'linkedin', columns, state: 'No rows', rows: [] }], '2026-12-18')).toEqual([]);
  });
});
