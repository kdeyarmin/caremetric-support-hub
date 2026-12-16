/** The Hub talks only to a separately provisioned private worker, never to a URL supplied by a user. */
import { HttpError } from '../../sms-auth.mjs';
import { privateOrigin, captureLimit } from './capture-worker.mjs';
const idPattern = /^[a-z0-9][a-z0-9-]{0,59}$/;
const tokenPattern = /^[A-Za-z0-9_-]{32,200}$/;
async function readBounded(response, cap) {
  if (!response.body || Number(response.headers.get('content-length') || 0) > cap) throw new HttpError(502, 'The capture worker returned an invalid response.');
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > cap) throw new HttpError(502, 'The capture worker returned too much data.');
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
export function captureClient({ origin, token, fetchImpl = fetch } = {}) {
  let base;
  try { base = privateOrigin(origin); } catch { /* disabled */ }
  const configured = Boolean(base && typeof token === 'string' && tokenPattern.test(token));
  const request = async (path, init, signal, cap) => {
    if (!configured) throw new HttpError(503, 'The isolated demo recording worker has not been configured.');
    try {
      const response = await fetchImpl(base + path, { ...init, redirect: 'error',
        headers: { ...init.headers, Authorization: 'Bearer ' + token },
        signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(path === '/recipes' ? 8000 : 95000)]) });
      if (!response.ok) throw new HttpError(response.status === 409 ? 409 : 502, 'The isolated demo recording is unavailable or busy.');
      return { bytes: await readBounded(response, cap), type: response.headers.get('content-type') };
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, 'The isolated demo recording worker did not respond.');
    }
  };
  return {
    configured,
    async recipes(signal) {
      if (!configured) return [];
      const { bytes } = await request('/recipes', { method: 'GET' }, signal, 16384);
      let value;
      try { value = JSON.parse(bytes.toString('utf8')); } catch { throw new HttpError(502, 'Invalid capture recipes.'); }
      if (!Array.isArray(value?.recipes) || value.recipes.length > 20 || value.recipes.some(r =>
        !r || typeof r.id !== 'string' || !idPattern.test(r.id) || typeof r.label !== 'string' || r.label.length > 100 || !['caremetric-intel', 'carebase'].includes(r.product))) throw new HttpError(502, 'Invalid capture recipes.');
      return value.recipes.map(({ id, label, product }) => ({ id, label, product }));
    },
    async capture(recipeId, signal) {
      if (typeof recipeId !== 'string' || !idPattern.test(recipeId)) throw new HttpError(400, 'Choose a reviewed recipe.');
      const { bytes, type } = await request('/capture', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recipeId }) }, signal, captureLimit);
      if (type !== 'video/webm' || bytes.length < 16 || bytes.subarray(0, 4).toString('hex') !== '1a45dfa3')
        throw new HttpError(502, 'Invalid capture footage.');
      return { bytes, contentType: 'video/webm', fileName: 'demo-capture.webm' };
    }
  };
}
