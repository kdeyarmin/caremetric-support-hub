/**
 * Is CareMetric Intel up (review of November 28, 2026, Phase 2 items 2 and 3)? Intel can't tell anyone it is down, and
 * nothing outside it was watching: its deploys and its database's two restarts that week showed up only in Railway's logs.
 * Every five minutes the Hub asks Intel's readiness check (which answers only once its database does) and its home page,
 * each within ten seconds. A failure is counted by the background failure tracker (server/background-failures.mjs), so the
 * owner hears after three in a row, about fifteen minutes, once a day while it lasts and again when Intel answers: a deploy's
 * few seconds of restart never reach anyone. Only public addresses are read, with no credential, and nothing is sent.
 */
export const intelWatchEveryMs = 5 * 60_000;
export const intelOrigin = 'https://www.caremetricintel.com';
/** Slower than this counts as down: a page a customer waits ten seconds for is not working. */
export const intelSlowMs = 10_000;

const checks = [
  { path: '/api/ready', ok: body => body?.status === 'ok' && body?.database === 'up', json: true },
  { path: '/', ok: () => true, json: false },
];

const failure = code => Object.assign(new Error(code), { code });

export function intelWatch({ fetchImpl = fetch, origin = intelOrigin, clock = () => performance.now() } = {}) {
  return {
    /** Throws, by code, the first check that fails: intel_unreachable, intel_http_<status>, intel_slow or intel_not_ready. */
    async tick() {
      const timings = {};
      for (const check of checks) {
        const started = clock();
        let response;
        try {
          response = await fetchImpl(origin + check.path, {
            redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(intelSlowMs + 5_000),
            headers: { 'User-Agent': 'CareMetric-Support-Hub/1.0 (Intel uptime check)', Accept: check.json ? 'application/json' : 'text/html' },
          });
        } catch (error) {
          throw failure(error?.name === 'TimeoutError' ? 'intel_slow' : 'intel_unreachable');
        }
        if (response.status !== 200) throw failure(`intel_http_${response.status}`);
        const body = check.json ? await response.json().catch(() => null) : await response.text().catch(() => '');
        const ms = Math.round(clock() - started);
        if (ms > intelSlowMs) throw failure('intel_slow');
        if (!check.ok(body)) throw failure('intel_not_ready');
        timings[check.path] = ms;
      }
      return timings;
    },
  };
}
