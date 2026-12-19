// Only fixed classifications and numeric provider codes can enter a durable reporting receipt.
const reasons = new Map([
  ['not_configured', 'Connection missing'], ['credentials_missing', 'Connection missing'], ['credentials_invalid', 'Invalid connection'],
  ['token_refused', 'Credential refused'], ['token_invalid', 'Credential refused'], ['permission', 'Access denied'],
  ['not_permitted', 'Access denied'], ['property_not_found', 'Property unavailable'], ['rate_limited', 'Rate limited'],
  ['invalid_request', 'Request rejected'], ['request_rejected', 'Request rejected'], ['response_invalid', 'Invalid report'],
  ['response_too_large', 'Report exceeds limit'], ['unavailable', 'Provider unavailable'], ['api_unreachable', 'Provider unreachable'],
  ['api_unavailable', 'Provider unavailable'], ['token_unavailable', 'Authorization unavailable'], ['token_unreachable', 'Authorization unreachable'],
  ['aborted', 'Read interrupted'], ['timeout','Read interrupted'], ['unreachable','Provider unreachable'],
]);
export function reportFailure(error) {
  const code = typeof error?.code === 'string' ? error.code.replace(/^(?:linkedin|meta|analytics|google|msads|bing)_/, '') : '';
  const reason = reasons.get(code) ?? (['TimeoutError','AbortError'].includes(error?.name) ? 'Read interrupted' : 'Read failed');
  const http = error?.metaHttpStatus ?? error?.linkedin?.status ?? error?.status;
  const numbers = [error?.metaCode ?? error?.linkedin?.serviceErrorCode ?? error?.providerCode, error?.metaSubcode]
    .filter(n => Number.isSafeInteger(n) && n >= 0);
  const evidence = [Number.isInteger(http) && http >= 400 && http <= 599 ? 'HTTP ' + http : null,
    numbers.length ? 'provider ' + numbers.join('/') : null].filter(Boolean);
  return { state:reason === 'Connection missing' ? 'Not configured' : 'Read failed',
    detail:[reason,...evidence].join(' · ') };
}
