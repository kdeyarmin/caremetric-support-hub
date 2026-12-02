import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { connectionFields, connectionValue, openConnection, sealConnection, socialConnections, socialConnectionsFeature } from './social-connections.mjs';
import { appServer } from './http.mjs';
import { HttpError } from './sms-auth.mjs';

const key = randomBytes(32).toString('hex');
const token = 'fake-social-token-for-testing-only';
const version = '2026-11-11T05:00:00.000001+00:00';
const rows = () => ['meta','linkedin'].map(provider => ({ provider, ciphertext: null, revision: randomUUID() }));
const fields = provider => Object.fromEntries(Object.keys(connectionFields[provider]).map(name => [name, { value: name === 'pageId' || name === 'organizationId' ? '123' : '', changedAt: version }]));

it('authenticates ciphertext, isolates providers and never uses deterministic encryption', () => {
  const value = { token };
  const sealed = sealConnection('meta', value, key);
  expect(sealed).not.toContain(token);
  expect(sealConnection('meta', value, key)).not.toBe(sealed);
  expect(openConnection('meta', sealed, key)).toEqual(value);
  const parts = sealed.split('.');
  const damaged = Buffer.from(parts[3], 'base64url'); damaged[0] ^= 1; parts[3] = damaged.toString('base64url');
  for (const [provider, ciphertext, secret] of [
    ['linkedin', sealed, key], ['meta', sealed, randomBytes(32).toString('hex')],
    ['meta', parts.join('.'), key], ['meta', 'not-ciphertext', key],
  ]) expect(() => openConnection(provider, ciphertext, secret)).toThrow('Social connection storage is unavailable');
  expect(() => sealConnection('meta', value, 'short')).toThrow('Social connection storage is unavailable');
});

it('accepts only useful Page links and normalizes them without a network lookup', () => {
  expect(connectionValue('meta', 'pageId', ' https://www.facebook.com/profile.php?id=123 ')).toBe('123');
  expect(connectionValue('linkedin', 'organizationId', 'https://www.linkedin.com/company/456/admin/dashboard/')).toBe('456');
  expect(connectionValue('linkedin', 'organizationId', 'urn:li:organization:456')).toBe('456');
  expect(connectionValue('meta', 'adAccountId', 'act_123')).toBe('act_123');
  expect(connectionValue('meta', 'instagramId', '')).toBeNull();
  for (const value of ['https://linkedin.com.evil.test/company/456/admin/', 'https://www.linkedin.com/company/a-name/', 'https://user@linkedin.com/company/456/', 'https://127.0.0.1/company/456/', 'hello']) {
    expect(() => connectionValue('linkedin', 'organizationId', value)).toThrow();
  }
});

function harness({ environment = {}, denied = false } = {}) {
  const state = { rows: rows(), fail: false, denied, queries: [] };
  const values = Object.values(connectionFields).flatMap(Object.entries).map(([name, key]) => ({ key, value: name === 'pageId' || name === 'organizationId' ? '123' : null, changedAt: version }));
  state.values = values;
  const read = vi.fn(async () => { if (state.fail) throw new Error(token); return { connections: state.rows, settings: Object.fromEntries(state.values.map(row => [row.key, row.value])) }; });
  const session = vi.fn(async (_session, work) => work({ query: async (sql, args) => {
    state.queries.push(sql);
    if (sql.includes('authorize_app_') && state.denied) throw new HttpError(403, 'Owner access required.');
    if (sql.includes('get_hub_settings')) return { rows: [{ result: values }] };
    if (sql.includes('social_connection_values')) return { rows: [{ result: state.rows }] };
    if (sql.includes('save_social_connection')) {
      const row = state.rows.find(row => row.provider === args[0]);
      if (row.revision !== args[1]) throw Object.assign(new Error('stale'), { code: '40001' });
      row.ciphertext = args[2]; row.revision = randomUUID();
    }
    return { rows: [] };
  } }));
  const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: [], elements: [] }), { status: 200 }));
  const env = { HUB_SOCIAL_CREDENTIALS_KEY: key, ...environment };
  const service = socialConnections({ features: new Set([socialConnectionsFeature]), settings: { get: () => 'older-general-cache', refresh: vi.fn(async () => {}) }, env, read, session, fetchImpl });
  return { state, service, read, fetchImpl };
}

it('writes encrypted bundles, preserves blank secrets, clears explicitly and never echoes secrets', async () => {
  const { service, state } = harness({ environment: { HUB_META_ACCESS_TOKEN: token } });
  await service.refresh();
  let view = await service.list('owner');
  expect(JSON.stringify(view)).not.toContain(token);
  const save = async secrets => {
    const revision = state.rows.find(row => row.provider === 'meta').revision;
    await service.admin('owner', { action: 'save', provider: 'meta', revision, fields: fields('meta'), secrets });
  };
  await save({ token: ' ' });
  expect(service.resolvedEnv().HUB_META_ACCESS_TOKEN).toBe(token);
  expect(JSON.stringify(state.rows)).not.toContain(token);
  expect(openConnection('meta', state.rows.find(row => row.provider === 'meta').ciphertext, key)).toEqual({ token });
  await save({ token: null });
  expect(service.resolvedEnv().HUB_META_ACCESS_TOKEN).toBe('');
  view = await service.list('owner');
  expect(view.connections.find(row => row.provider === 'meta').secrets.token).toBe(false);
  await save({ token: 'replacement-token-testing-only' });
  expect(service.resolvedEnv().HUB_META_ACCESS_TOKEN).toBe('replacement-token-testing-only');
});

it('fails closed while storage is unavailable, including after a previously successful read', async () => {
  const { service, state } = harness({ environment: { HUB_META_ACCESS_TOKEN: token } });
  expect(service.resolvedEnv().HUB_META_ACCESS_TOKEN).toBe('');
  await service.refresh();
  expect(service.resolvedEnv().HUB_META_ACCESS_TOKEN).toBe(token);
  state.fail = true;
  await expect(service.refresh()).rejects.toThrow('Social connection storage is unavailable');
  expect(service.resolvedEnv().HUB_META_ACCESS_TOKEN).toBe('');
  state.fail = false;
  state.rows[0].ciphertext = sealConnection('meta', { token }, randomBytes(32).toString('hex'));
  await expect(service.refresh()).rejects.toThrow('Social connection storage is unavailable');
  expect(service.resolvedEnv().HUB_META_ACCESS_TOKEN).toBe('');
});

it('keeps tokens and account IDs paired when the general settings cache is older or a refresh fails', async () => {
  const { service, state } = harness({ environment: { HUB_META_ACCESS_TOKEN: token } });
  await service.refresh();
  expect(service.getSetting('social.meta_page_id')).toBe('123');
  state.values.find(row => row.key === 'social.meta_page_id').value = '456';
  state.rows[0].ciphertext = sealConnection('meta', { token: 'replacement-token-for-page-456' }, key);
  expect([service.resolvedEnv().HUB_META_ACCESS_TOKEN, service.getSetting('social.meta_page_id')]).toEqual([token, '123']);
  await service.refresh();
  expect([service.resolvedEnv().HUB_META_ACCESS_TOKEN, service.getSetting('social.meta_page_id')]).toEqual(['replacement-token-for-page-456', '456']);
  expect(service.getSetting('social.max_daily_budget_cents')).toBe('older-general-cache');
  state.fail = true; await expect(service.refresh()).rejects.toThrow();
  expect([service.resolvedEnv().HUB_META_ACCESS_TOKEN, service.getSetting('social.meta_page_id')]).toEqual(['', null]);
});

it('keeps legacy configuration working before the deployment gate', async () => {
  const service = socialConnections({ features: new Set(), env: { HUB_META_ACCESS_TOKEN: token }, session: async (_token, work) => work({ query: async () => ({}) }) });
  await service.start();
  expect(service.resolvedEnv().HUB_META_ACCESS_TOKEN).toBe(token);
  expect(await service.list('owner')).toMatchObject({ editable: false, connections: [] });
});

it('authorizes before reading credentials, saving or contacting providers', async () => {
  const { service, state, fetchImpl } = harness({ denied: true });
  await expect(service.list('other')).rejects.toMatchObject({ status: 403 });
  await expect(service.save('other', { action: 'save', provider: 'meta', revision: state.rows[0].revision, fields: fields('meta'), secrets: { token } })).rejects.toMatchObject({ status: 403 });
  await expect(service.check('other', 'meta')).rejects.toMatchObject({ status: 403 });
  expect(state.queries.every(sql => sql.includes('authorize_app_'))).toBe(true);
  expect(fetchImpl).not.toHaveBeenCalled();
});

it('rejects unknown fields and malformed credentials before saving', async () => {
  const { service, state } = harness();
  const input = { action: 'save', provider: 'meta', revision: state.rows[0].revision, fields: fields('meta'), secrets: { token } };
  for (const changes of [{ secrets: { unknown: token } }, { secrets: { token: 'short' } }, { secrets: { token: `${token}\nextra` } }, { fields: { ...input.fields, budget: { value: '999', changedAt: version } } }, { provider: '__proto__' }, { revision: null }, { extra: token }]) {
    await expect(service.admin('owner', { ...input, ...changes })).rejects.toMatchObject({ status: 400 });
  }
  expect(state.rows.every(row => row.ciphertext === null)).toBe(true);
});

it.each([['meta','pageId'], ['linkedin','organizationId']])('rejects %s sign-in email before storing a supplied secret', async (provider, field) => {
  const { service, state, fetchImpl } = harness();
  const values = fields(provider); values[field].value = 'owner@example.test';
  await expect(service.save('owner', { action: 'save', provider, revision: state.rows.find(row => row.provider === provider).revision,
    fields: values, secrets: { token: 'synthetic-login-password-not-a-token' },
  })).rejects.toMatchObject({ status: 400, message: expect.stringContaining('That looks like an email address') });
  expect(state.rows.every(row => row.ciphertext === null)).toBe(true);
  expect(fetchImpl).not.toHaveBeenCalled();
});

it('describes a rejected LinkedIn credential without claiming it was necessarily expired', async () => {
  const { service, fetchImpl } = harness({ environment: { HUB_LINKEDIN_ACCESS_TOKEN: token } });
  fetchImpl.mockResolvedValue(new Response(JSON.stringify({ message: 'Invalid access token', status: 401 }), { status: 401 }));
  const result = await service.check('owner', 'linkedin');
  expect(result).toEqual({ ok: false, message: expect.stringContaining('LinkedIn rejected the access token') });
  expect(result.message).toContain('invalid, expired or revoked');
  expect(result.message).toContain('Your sign-in password cannot be used');
  expect(result.message).not.toContain(token);
});

it('checks with read-only API calls and returns reviewed, credential-free failures', async () => {
  const { service, fetchImpl } = harness({ environment: { HUB_META_ACCESS_TOKEN: token, HUB_LINKEDIN_ACCESS_TOKEN: token } });
  expect(await service.check('owner', 'meta')).toMatchObject({ ok: true });
  expect(await service.check('owner', 'linkedin')).toMatchObject({ ok: true });
  expect(fetchImpl.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
  expect(fetchImpl.mock.calls.every(([url]) => ['graph.facebook.com','api.linkedin.com'].includes(new URL(url).hostname))).toBe(true);
  fetchImpl.mockImplementation(async () => new Response(JSON.stringify({ error: { code: 190, message: token } }), { status: 400 }));
  const failure = await service.check('owner', 'meta');
  expect(failure).toMatchObject({ ok: false, message: expect.stringContaining('expired') });
  expect(JSON.stringify(failure)).not.toContain(token);
});

it('does a read-only personal profile check independently of Company Page and advertising access', async () => {
  const personal = 'synthetic-personal-token-for-tests';
  const { service, fetchImpl } = harness({ environment: { HUB_LINKEDIN_ACCESS_TOKEN: token, HUB_LINKEDIN_MEMBER_ACCESS_TOKEN: personal } });
  fetchImpl.mockImplementation(async (url, options) => {
    if (new URL(url).pathname === '/v2/userinfo') {
      expect(options.headers.Authorization).toBe(`Bearer ${personal}`);
      return new Response(null, { status: 401 });
    }
    return Response.json({ elements: [] });
  });
  const result = await service.check('owner', 'linkedin');
  expect(result.ok).toBe(false);
  expect(result.message).toContain('Page read access verified');
  expect(result.message).toContain('LinkedIn refused the personal profile credential');
  expect(result.message).not.toContain(personal);
  expect(fetchImpl.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);

  const memberOnly = harness({ environment: { HUB_LINKEDIN_MEMBER_ACCESS_TOKEN: personal } });
  memberOnly.fetchImpl.mockImplementation(async () => Response.json({ sub: 'synthetic-member' }));
  const verified = await memberOnly.service.check('owner', 'linkedin');
  expect(verified.ok).toBe(true);
  expect(verified.message).toContain('Personal profile read access verified');
  expect(verified.message).not.toContain('synthetic-member');
  expect(memberOnly.fetchImpl.mock.calls.map(([url]) => url)).toEqual(['https://api.linkedin.com/v2/userinfo']);
});

describe('the social connection HTTP boundary', () => {
  const origin = 'https://help.caremetric.ai';
  const cookie = 's'.repeat(43);
  const admin = vi.fn(async () => ({ editable: true, message: null, connections: [] }));
  let server, base;
  beforeAll(async () => {
    server = appServer({ auth: {}, gateway: {}, delegations: {}, socialConnections: { admin }, origins: [origin] });
    server.listen(0, '127.0.0.1'); await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}/api/admin/social-connections`;
  });
  afterAll(() => new Promise(resolve => server.close(resolve)));
  it('requires same-origin JSON, refuses queries and bounds request size', async () => {
    const post = (body, headers = {}, suffix = '') => fetch(base + suffix, { method: 'POST', headers: { Origin: origin, Cookie: `__Host-caremetric_session=${cookie}`, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const response = await post({ action: 'list' });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(admin).toHaveBeenLastCalledWith(cookie, { action: 'list' });
    expect((await post({ action: 'list' }, { Origin: 'https://evil.test' })).status).toBe(403);
    expect((await post({ action: 'list' }, {}, '?token=x')).status).toBe(400);
    expect((await post({ token: 'x'.repeat(66000) })).status).toBe(413);
    expect((await fetch(base)).status).toBe(400);
  });
});

it('opens a LinkedIn connection saved before the personal token existed, reading that token as empty', () => {
  const key = 'a'.repeat(64);
  const older = { token: 't'.repeat(20), refreshToken: '', clientSecret: '', adsToken: '', adsRefreshToken: '', adsClientSecret: '' };
  expect(openConnection('linkedin', sealConnection('linkedin', older, key), key)).toEqual({ ...older, memberToken: '' });
  // Anything else missing, or a field no provider has, still refuses to open.
  const { token: _token, ...noToken } = older;
  expect(() => openConnection('linkedin', sealConnection('linkedin', noToken, key), key)).toThrow('Social connection storage is unavailable');
  expect(() => openConnection('linkedin', sealConnection('linkedin', { ...older, extra: 'x' }, key), key)).toThrow('Social connection storage is unavailable');
});


it('checks ad reads even when the Page token fails and reports advertising permissions separately', async () => {
  const { service, state, fetchImpl } = harness({ environment: { HUB_LINKEDIN_ACCESS_TOKEN: token, HUB_LINKEDIN_ADS_ACCESS_TOKEN: 'separate-ad-test-token' } });
  state.values.find(row => row.key === 'social.linkedin_ad_account_id').value = '559389115';
  fetchImpl.mockImplementation(async url => new URL(url).pathname === '/rest/posts'
    ? new Response(JSON.stringify({ status: 401 }), { status: 401 })
    : new Response(JSON.stringify({ elements: [] }), { status: 200 }));
  const result = await service.check('owner', 'linkedin');
  expect(result.ok).toBe(false);
  expect(result.message).toContain('Page: LinkedIn rejected the access token');
  expect(result.message).toContain('Advertising data read access verified');
  expect(result.message).toContain('campaign-write permission');
  expect(fetchImpl.mock.calls.some(([url]) => new URL(url).pathname === '/rest/adAnalytics')).toBe(true);
  expect(fetchImpl.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
  fetchImpl.mockImplementation(async url => new URL(url).pathname.startsWith('/rest/adAccounts/')
    ? new Response(JSON.stringify({ status: 403 }), { status: 403 })
    : new Response(JSON.stringify({ elements: [] }), { status: 200 }));
  const denied = await service.check('owner', 'linkedin');
  expect(denied.message).toContain('Page read access verified');
  expect(denied.message).toContain('Advertising API approval');
  expect(denied.message).toContain('rw_conversions');
  expect(JSON.stringify(denied)).not.toContain(token);
});

// Read-only advertising diagnostics: provider GETs and OAuth token introspection, never campaign mutations.
it('reports the role on the LinkedIn ad account and whether it can create campaigns', async () => {
  const { service, state, fetchImpl } = harness({ environment: { HUB_LINKEDIN_ACCESS_TOKEN: token, HUB_LINKEDIN_ADS_ACCESS_TOKEN: 'separate-ad-test-token', HUB_LINKEDIN_ADS_CLIENT_SECRET: 'ads-secret' } });
  state.values.find(row => row.key === 'social.linkedin_ad_account_id').value = '559389115';
  state.values.find(row => row.key === 'social.linkedin_ads_client_id').value = 'ads-app';
  state.values.push({ key: 'ads.monthly_budget_cents', value: 10000, changedAt: version });
  const roleIs = (role, scope = 'rw_ads,r_ads_reporting') => fetchImpl.mockImplementation(async url => new Response(JSON.stringify(new URL(url).pathname === '/rest/adAccountUsers'
    ? { elements: role ? [{ account: 'urn:li:sponsoredAccount:559389115', role, user: 'urn:li:person:x' }] : [] }
    : new URL(url).pathname === '/rest/adAccounts/559389115' ? { id: 559389115, type: 'BUSINESS' }
    : new URL(url).pathname === '/oauth/v2/introspectToken' ? { active: true, client_id: 'ads-app', scope } : { elements: [] }), { status: 200 }));
  roleIs('CAMPAIGN_MANAGER');
  const able = await service.check('owner', 'linkedin');
  expect(able.ok).toBe(true);
  expect(able.message).toContain('Ad account role: Campaign manager on ad account 559389115, which can create campaigns.');
  expect(able.message).toContain('Advertising token is active and includes rw_ads and r_ads_reporting');
  expect(fetchImpl.mock.calls.every(([url, options]) => options.method === 'GET' || url === 'https://www.linkedin.com/oauth/v2/introspectToken')).toBe(true);
  roleIs('CAMPAIGN_MANAGER', 'r_ads,r_ads_reporting');
  const missingScope = await service.check('owner', 'linkedin');
  expect(missingScope.ok).toBe(false);
  expect(missingScope.message).toContain('lacks rw_ads');
  roleIs('CAMPAIGN_MANAGER');
  state.values.find(row => row.key === 'ads.monthly_budget_cents').value = 5000;
  const underfunded = await service.check('owner', 'linkedin');
  expect(underfunded.ok).toBe(false);
  expect(underfunded.message).toContain('below LinkedIn’s $100');
  state.values.find(row => row.key === 'ads.monthly_budget_cents').value = 10000;
  roleIs('VIEWER');
  const viewer = await service.check('owner', 'linkedin');
  expect(viewer.ok).toBe(false);
  expect(viewer.message).toContain('Ad account role: Viewer on ad account 559389115, which cannot create campaigns.');
  expect(viewer.message).toContain('Manage access');
  roleIs(null);
  const none = await service.check('owner', 'linkedin');
  expect(none.ok).toBe(false);
  expect(none.message).toContain('has no role on ad account 559389115');
  // Meta has no such check.
  expect((await service.check('owner', 'meta')).message).not.toContain('Ad account role');
});

it.each(['BUSINESS', 'ENTERPRISE', null, 'private-unrecognized-type'])('reports strict account type %s through the ordinary owner connection check', async type => {
  const adsToken = 'synthetic-distinct-advertising-token';
  const { service, state, fetchImpl } = harness({ environment: { HUB_LINKEDIN_ACCESS_TOKEN: token,
    HUB_LINKEDIN_ADS_ACCESS_TOKEN: adsToken, HUB_LINKEDIN_ADS_CLIENT_SECRET: 'synthetic-ads-secret' } });
  state.values.find(row => row.key === 'social.linkedin_ads_client_id').value = 'ads-app';
  state.values.push({ key: 'ads.linkedin_intel_identity', value: '561614589:147049306', changedAt: version },
    { key: 'ads.monthly_budget_cents', value: 10000, changedAt: version });
  fetchImpl.mockImplementation(async (url, options) => {
    const path = new URL(url).pathname;
    if (path === '/rest/adAccounts/561614589') {
      expect(options.headers.Authorization).toBe(`Bearer ${adsToken}`);
      return Response.json({ id: 561614589, reference: 'urn:li:organization:147049306', type });
    }
    if (path === '/rest/adAccountUsers') return Response.json({ elements: [{ account: 'urn:li:sponsoredAccount:561614589', role: 'ACCOUNT_BILLING_ADMIN' }] });
    if (path === '/oauth/v2/introspectToken') return Response.json({ active: true, client_id: 'ads-app', scope: 'rw_ads,r_ads_reporting' });
    return Response.json({ elements: [] });
  });
  const result = await service.admin('owner', { action: 'check', provider: 'linkedin' });
  expect(result.ok).toBe(['BUSINESS', 'ENTERPRISE'].includes(type));
  expect(result.message).toContain(['BUSINESS', 'ENTERPRISE'].includes(type)
    ? `Ad account type: ${type} for account 561614589.` : 'Ad account type is unknown');
  expect(result.message).toContain('actual campaign-write permission');
  for (const secret of [token, adsToken, 'private-unrecognized-type']) expect(result.message).not.toContain(secret);
  expect(state.queries).toContain('select hub.authorize_app_command()');
  expect(state.queries.some(query => query.includes('save_social_connection'))).toBe(false);
  expect(fetchImpl.mock.calls.every(([url, options]) => options.method === 'GET' || new URL(url).pathname === '/oauth/v2/introspectToken')).toBe(true);
});

it('does not label a different provider account as the configured account type', async () => {
  const { service, state, fetchImpl } = harness({ environment: { HUB_LINKEDIN_ADS_ACCESS_TOKEN: token } });
  state.values.find(row => row.key === 'social.linkedin_ad_account_id').value = '559389115';
  fetchImpl.mockImplementation(async url => Response.json(new URL(url).pathname === '/rest/adAccounts/559389115'
    ? { id: 999, type: 'ENTERPRISE' } : { elements: [] }));
  const result = await service.check('owner', 'linkedin');
  expect(result.ok).toBe(false);
  expect(result.message).toContain('Ad account type is unknown: LinkedIn did not confirm the configured identity');
  expect(result.message).not.toContain('Ad account type: ENTERPRISE');
});
