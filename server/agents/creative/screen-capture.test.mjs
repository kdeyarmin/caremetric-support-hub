import { describe, it, expect, vi } from 'vitest';
import { once } from 'node:events';
import { validateCaptureConfig, allowedCaptureRequest, captureWorker } from './capture-worker.mjs';
import { captureClient } from './capture-client.mjs';
import { screenStudioAdmin } from './screen-studio.mjs';

const token = 'test_only_' + 'a'.repeat(40);
const fixture = () => ({ origin: 'http://127.0.0.1:3000', syntheticOnly: true, marker: 'Synthetic demo',
  recipes: [{ id: 'intel-tour', label: 'Intel tour', product: 'caremetric-intel', steps: [{ path: '/Dashboard', heading: 'Dashboard', holdMs: 6000 }] }],
  readPostPaths: ['/api/demo/search'] });
describe('isolated screen recording', () => {
  it('accepts only reviewed private synthetic recipes and read paths', () => {
    const config = validateCaptureConfig(fixture());
    expect(allowedCaptureRequest(config, config.origin + '/Dashboard', 'GET')).toBe(true);
    expect(allowedCaptureRequest(config, config.origin + '/api/demo/search', 'POST')).toBe(true);
    expect(allowedCaptureRequest(config, config.origin + '/api/demo/search?x=1', 'POST')).toBe(false);
    expect(allowedCaptureRequest(config, config.origin + '/api/demo/delete', 'POST')).toBe(false);
    expect(allowedCaptureRequest(config, 'https://example.com/Dashboard', 'GET')).toBe(false);
    for (const origin of ['https://example.com', 'http://127.0.0.1:3000/admin', 'http://user@localhost:3000']) {
      expect(() => validateCaptureConfig({ ...fixture(), origin })).toThrow();
    }
    expect(() => validateCaptureConfig({ ...fixture(), syntheticOnly: false })).toThrow();
    const unsafe = fixture(); unsafe.recipes[0].steps[0].action = { kind: 'click', name: 'Delete' };
    unsafe.recipes[0].steps[0].afterText = 'Done';
    expect(() => validateCaptureConfig(unsafe)).toThrow();
    const login = fixture(); login.recipes[0].steps[0].path = '/login';
    expect(() => validateCaptureConfig(login)).toThrow();
  });
  it('allows only exact operator-reviewed Intel market selectors', () => {
    const config = fixture();
    const step = config.recipes[0].steps[0];
    step.path = '/MarketIntelligence';
    step.query = { state: 'OH', county: '39095' };
    expect(validateCaptureConfig(config).recipes[0].steps[0].query).toEqual({ state: 'OH', county: '39095' });
    for (const query of [{ redirect: 'https://example.com' }, { state: 'https://example.com' }, { token: 'abc' }, { state: ['OH'] }, { county: '123' }, {}, null, 'state=OH', { report: '../login' }, { constructor: 'x' }]) {
      step.query = query;
      expect(() => validateCaptureConfig(config)).toThrow();
    }
    step.query = { state: 'OH' };
    step.path = '/Dashboard';
    expect(() => validateCaptureConfig(config)).toThrow();
    step.path = '/MarketIntelligence';
    config.recipes[0].product = 'carebase';
    expect(() => validateCaptureConfig(config)).toThrow();
    config.recipes[0].product = 'caremetric-intel';
    step.path = '/MarketIntelligence?state=OH';
    delete step.query;
    expect(() => validateCaptureConfig(config)).toThrow();
  });
  it('permits only the explicitly reviewed CareBase read RPCs', () => {
    const config = fixture();
    config.recipes[0].product = 'carebase';
    config.readPostPaths = [
      '/rest/v1/rpc/get_product_module_access',
      '/rest/v1/rpc/get_resident_list_summary',
      '/rest/v1/rpc/get_my_mfa_policy',
      '/rest/v1/rpc/get_my_mfa_status',
      '/rest/v1/rpc/identity_assurance_is_current',
      '/rest/v1/rpc/get_current_idle_session_lock',
    ];
    const checked = validateCaptureConfig(config);
    for (const path of config.readPostPaths) {
      expect(allowedCaptureRequest(checked, checked.origin + path, 'POST')).toBe(true);
      expect(allowedCaptureRequest(checked, checked.origin + path + '?x=1', 'POST')).toBe(false);
      expect(allowedCaptureRequest(checked, checked.origin + path, 'PATCH')).toBe(false);
      expect(allowedCaptureRequest(checked, 'https://example.com' + path, 'POST')).toBe(false);
    }
    for (const path of [
      '/rest/v1/residents', '/rest/v1/rpc/set_profile_facility_assignments',
      '/rest/v1/rpc/record_idle_session_unlock', '/rest/v1/rpc/record_idle_session_lock',
      '/rest/v1/rpc/prepare_sms_mfa_challenge', '/rest/v1/rpc/complete_sms_mfa_check',
      '/auth/v1/token', '/functions/v1/send-email', '/storage/v1/object',
    ]) {
      expect(allowedCaptureRequest(checked, checked.origin + path, 'POST')).toBe(false);
      expect(() => validateCaptureConfig({ ...config, readPostPaths: [path] })).toThrow();
    }
    config.recipes[0].product = 'caremetric-intel';
    expect(() => validateCaptureConfig(config)).toThrow();
  });
  it('requires worker authentication and refuses user-supplied destinations', async () => {
    const chromium = { launch: vi.fn() };
    const server = captureWorker({ config: fixture(), token, chromium });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    try {
      expect((await fetch(origin + '/recipes')).status).toBe(401);
      const client = captureClient({ origin, token });
      expect(await client.recipes()).toEqual([{ id: 'intel-tour', label: 'Intel tour', product: 'caremetric-intel' }]);
      expect((await fetch(origin + '/capture', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ recipeId: 'intel-tour', url: 'https://example.com' }) })).status).toBe(400);
      expect((await fetch(origin + '/capture', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ recipeId: 'missing' }) })).status).toBe(400);
      expect(chromium.launch).not.toHaveBeenCalled();
    } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  });
  it('validates worker outputs and does not follow redirects', async () => {
    const footage = Buffer.alloc(32); Buffer.from('1a45dfa3', 'hex').copy(footage);
    const fetchImpl = vi.fn().mockResolvedValueOnce(Response.json(null)).mockResolvedValueOnce(new Response(footage, { headers: { 'Content-Type': 'video/webm' } }));
    const client = captureClient({ origin: fixture().origin, token, fetchImpl });
    await expect(client.recipes()).rejects.toMatchObject({ status: 502 });
    await expect(client.capture('https://example.com')).rejects.toMatchObject({ status: 400 });
    expect((await client.capture('intel-tour')).bytes).toEqual(footage);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1][1]).toMatchObject({ redirect: 'error', headers: { Authorization: 'Bearer ' + token } });
  });
  it('authorizes commands before capture and rechecks before returning footage', async () => {
    let allowed = true; const queries = [];
    const session = async (_, work) => work({ query: async sql => { queries.push(sql); if (!allowed) throw new Error('denied'); return { rows: [] }; } });
    const capture = { configured: true, capture: vi.fn(async () => { allowed = false; return { bytes: Buffer.alloc(16) }; }) };
    const studio = screenStudioAdmin({ enabled: true, capture, session });
    await expect(studio.auto('session', { recipeId: 'intel-tour', attested: false })).rejects.toMatchObject({ status: 400 });
    expect(capture.capture).not.toHaveBeenCalled();
    await expect(studio.auto('session', { recipeId: 'intel-tour', attested: true })).rejects.toMatchObject({ status: 409 });
    expect(capture.capture).toHaveBeenCalledTimes(1);
    expect(queries).toEqual(Array(3).fill('select hub.authorize_app_command() as actor'));
  });
  it('keeps capture disabled by default', async () => {
    const capture = { configured: true, capture: vi.fn(), recipes: vi.fn() };
    const session = async (_, work) => work({ query: async () => ({ rows: [] }) });
    const studio = screenStudioAdmin({ capture, session });
    expect(await studio.info('session')).toMatchObject({ enabled: false, workerAvailable: false, recipes: [] });
    await expect(studio.auto('session', { recipeId: 'intel-tour', attested: true })).rejects.toMatchObject({ status: 503 });
    expect(capture.capture).not.toHaveBeenCalled();
    expect(capture.recipes).not.toHaveBeenCalled();
  });
});
