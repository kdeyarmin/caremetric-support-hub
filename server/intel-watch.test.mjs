import { describe, expect, it, vi } from 'vitest';
import { intelWatch, intelSlowMs } from './intel-watch.mjs';
import { backgroundFailures } from './background-failures.mjs';

// Review of November 28, 2026, Phase 2: nothing outside Intel watched whether it answered.
const ready = () => new Response(JSON.stringify({ status: 'ok', database: 'up' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
const home = () => new Response('<!doctype html><title>CareMetric Intel</title>', { status: 200, headers: { 'Content-Type': 'text/html' } });

describe("watching whether Intel answers", () => {
  it('reads the readiness check and the home page, with no credential', async () => {
    const fetchImpl = vi.fn(async url => (String(url).endsWith('/api/ready') ? ready() : home()));
    let t = 0;
    expect(await intelWatch({ fetchImpl, clock: () => (t += 100) }).tick()).toEqual({ '/api/ready': 100, '/': 100 });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual(['https://www.caremetricintel.com/api/ready', 'https://www.caremetricintel.com/']);
    for (const [, init] of fetchImpl.mock.calls) expect(Object.keys(init.headers)).toEqual(['User-Agent', 'Accept']);
  });

  it('names what failed: down, an error page, a database that is not up, or too slow', async () => {
    const watch = fetchImpl => intelWatch({ fetchImpl, clock: () => 0 }).tick();
    await expect(watch(async () => { throw new TypeError('fetch failed'); })).rejects.toMatchObject({ code: 'intel_unreachable' });
    await expect(watch(async () => new Response('Bad gateway', { status: 502 }))).rejects.toMatchObject({ code: 'intel_http_502' });
    await expect(watch(async () => new Response(JSON.stringify({ status: 'ok', database: 'down' }), { status: 200 }))).rejects.toMatchObject({ code: 'intel_not_ready' });
    let t = 0;
    await expect(intelWatch({ fetchImpl: async () => ready(), clock: () => (t += intelSlowMs + 1) }).tick()).rejects.toMatchObject({ code: 'intel_slow' });
  });

  it('tells the owner only after three failed checks in a row, so a deploy restart never does', async () => {
    const notify = vi.fn(async () => {});
    const failures = backgroundFailures({ notify, log: () => {}, now: () => new Date('2026-11-28T22:00:00Z') });
    const down = intelWatch({ fetchImpl: async () => new Response('', { status: 503 }), clock: () => 0 });
    const up = intelWatch({ fetchImpl: async url => (String(url).endsWith('/api/ready') ? ready() : home()), clock: () => 0 });
    await failures.guard('intel.uptime', "Intel's website", () => down.tick());
    await failures.guard('intel.uptime', "Intel's website", () => up.tick());
    for (let i = 0; i < 2; i += 1) await failures.guard('intel.uptime', "Intel's website", () => down.tick());
    expect(notify).not.toHaveBeenCalled();
    await failures.guard('intel.uptime', "Intel's website", () => down.tick());
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ subject: "Intel's website keeps failing", body: expect.stringContaining('intel_http_503') }));
  });
});

it('says where to look when Intel is the one failing', async () => {
  const notify = vi.fn(async () => {});
  const failures = backgroundFailures({ notify, log: () => {} });
  for (let i = 0; i < 3; i += 1) await failures.guard('intel.uptime', 'Intel', async () => { throw Object.assign(new Error('x'), { code: 'intel_http_502' }); }, { hint: 'check the Intel service on Railway.' });
  expect(notify.mock.calls[0][0].body).toContain('It keeps retrying on its own; check the Intel service on Railway. You are told once a day');
});
