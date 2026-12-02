import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { once } from 'node:events';
import { appServer } from './http.mjs';
const origin = 'https://help.caremetric.ai';
const organicRelease = { overview: vi.fn(async () => ({ ok: true })), prepare: vi.fn(async () => ({ created: 0, actions: [] })) };
let server, base;
beforeAll(async () => { server = appServer({ organicRelease, origins: [origin], gateway: {}, delegations: {}, auth: {} }); server.listen(0, '127.0.0.1'); await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}`; });
afterAll(() => new Promise(resolve => server.close(resolve)));
const post = (path, body = {}, extra = {}) => fetch(base + path, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: `__Host-caremetric_session=${'a'.repeat(43)}`, ...extra }, body: JSON.stringify(body) });
it('exposes only same-origin bounded owner routes and carries the existing session', async () => {
  expect((await post('/api/admin/intel-organic-release/overview')).status).toBe(200);
  expect(organicRelease.overview).toHaveBeenCalledWith('a'.repeat(43), {});
  expect((await post('/api/admin/intel-organic-release/prepare', { assets: [] })).status).toBe(200);
  expect((await post('/api/admin/intel-organic-release/prepare', {}, { Origin: 'https://other.test' })).status).toBe(403);
  expect((await post('/api/admin/intel-organic-release/approve')).status).toBe(404);
  expect((await post('/api/admin/intel-organic-release/prepare?approve=true')).status).toBe(400);
  expect((await post('/api/admin/intel-organic-release/prepare', { extra: 'x'.repeat(9000) })).status).toBe(413);
});
