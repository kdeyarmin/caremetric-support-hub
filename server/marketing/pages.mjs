const hosts = ['caremetricintel.com','caremetricadvisors.com','caremetricai.com','cmcarebase.com'];
const allowed = new Set(hosts.flatMap(host => [host, 'www.' + host]));
// Delivered URLs are provider data. Validate each hop before making a credential-free request.
export async function checkPage(input, signal, fetchImpl = fetch, expectedHost = null) {
  let url;
  let label = 'Unrecognized destination';
  try {
    url = new URL(input);
    for (let hop = 0; hop <= 5; hop++) {
      if (url.protocol !== 'https:' || url.port || url.username || url.password || !allowed.has(url.hostname)) return [label, 'Outside monitored sites', null];
      if (!hop) label = url.origin + url.pathname;
      const response = await fetchImpl(url, { redirect:'manual', signal, method:'GET' });
      await response.body?.cancel();
      if (![301,302,303,307,308].includes(response.status)) {
        const passed = response.status === 200 && (!expectedHost || url.hostname === expectedHost);
        return [label, passed ? 'Passed' : 'Failed', response.status];
      }
      const location = response.headers.get('location');
      if (!location) break;
      url = new URL(location, url);
    }
  } catch { /* Report the check without leaking URL parameters or provider errors. */ }
  return [label,'Failed',null];
}
