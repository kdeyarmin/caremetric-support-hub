const hosts = ['caremetricintel.com','caremetricadvisors.com','caremetricai.com','cmcarebase.com'];
const allowed = new Set(hosts.flatMap(host => [host, 'www.' + host]));
const redirects = new Set([301, 302, 303, 307, 308]);
const site = hostname => hostname.replace(/^www\./, '');
const route = pathname => pathname.replace(/\/+$/, '') || '/';

// Public probes follow only approved hosts. Store paths, leaving tracking parameters out of receipts.
export async function checkPage(input, signal, fetchImpl = fetch, expectedHost = null) {
  let label = 'Unrecognized destination';
  try {
    let url = new URL(input);
    const requestedSite = site(url.hostname);
    const expectedPath = route(url.pathname);
    const expectedSite = requestedSite === 'caremetricai.com' && expectedPath === '/' ? 'caremetricadvisors.com' : requestedSite;
    for (let hop = 0; hop <= 5; hop++) {
      if (url.protocol !== 'https:' || url.port || url.username || url.password || !allowed.has(url.hostname)) {
        return [label, 'Outside monitored sites', null, null];
      }
      const observed = url.origin + url.pathname;
      if (hop === 0) label = observed;
      const response = await fetchImpl(url, { method: 'GET', redirect: 'manual', credentials: 'omit', signal });
      await response.body?.cancel();
      if (!redirects.has(response.status)) {
        if (response.status !== 200) return [label, 'Failed', response.status, observed];
        const hostMatches = expectedHost ? url.hostname === expectedHost : site(url.hostname) === expectedSite;
        const matches = hostMatches && route(url.pathname) === expectedPath;
        return [label, matches ? 'Passed' : 'Unexpected destination', response.status, observed];
      }
      const location = response.headers.get('location');
      if (!location) return [label, 'Failed', response.status, observed];
      if (hop === 5) return [label, 'Redirect limit', response.status, observed];
      url = new URL(location, url);
    }
  } catch {
    if (signal?.aborted && signal.reason?.name === 'TimeoutError') return [label, 'Timed out', null, null];
  }
  return [label, 'Failed', null, null];
}
