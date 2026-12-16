/** Read-only contract for the deployed Intel editorial inventory. Never accept
 * a caller-supplied host, follow redirects, send credentials or read drafts. */
export const intelInventoryUrl = 'https://www.caremetricintel.com/insights-inventory.json';
export const intelProduct = 'caremetric-intel';
const origin = 'https://www.caremetricintel.com';
const day = /^\d{4}-\d{2}-\d{2}$/;
const slug = /^[a-z0-9-]{1,120}$/;
const revision = /^[a-f0-9]{64}$/;
// Shared v1 inventory bound; keep the independent byte cap and probe budget.
const maxArticles = 200;
const maxBytes = 128 * 1024;
const dayMs = 86_400_000;
const validDay = value => typeof value === 'string' && day.test(value) && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;

export function validateIntelInventory(value, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  if (value?.schemaVersion !== 1 || value.source !== 'intel-native-insights' || value.product !== intelProduct ||
      !Array.isArray(value.articles) || value.articles.length > maxArticles) return null;
  const seen = new Set();
  const result = [];
  for (const item of value.articles) {
    if (!item || typeof item.slug !== 'string' || !slug.test(item.slug) || seen.has(item.slug) ||
        typeof item.title !== 'string' || !item.title.trim() || item.title.length > 200 || [...item.title].some(ch => ch.charCodeAt(0) < 32 || ch === '<' || ch === '>') ||
        item.url !== `${origin}/resources/${item.slug}` || !validDay(item.published) || !validDay(item.modified) ||
        item.published > item.modified || item.modified > today || typeof item.revision !== 'string' || !revision.test(item.revision)) return null;
    seen.add(item.slug);
    result.push({ product: intelProduct, slug: item.slug, title: item.title, url: item.url,
      published: item.published, modified: item.modified, revision: item.revision });
  }
  return result;
}

export async function readIntelInventory({ fetchImpl = fetch, signal, now = new Date() } = {}) {
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(6000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let reader;
  let abort;
  try {
    const response = await fetchImpl(intelInventoryUrl, { method: 'GET', redirect: 'manual', credentials: 'omit',
      cache: 'no-store', headers: { Accept: 'application/json' }, signal: combined });
    if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json' || !response.body) {
      void response.body?.cancel().catch(() => {});
      return null;
    }
    reader = response.body.getReader();
    const aborted = new Promise((_, reject) => {
      abort = () => reject(combined.reason);
      combined.addEventListener('abort', abort, { once: true });
      if (combined.aborted) abort();
    });
    let size = 0;
    const chunks = [];
    while (true) {
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) return null;
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return validateIntelInventory(JSON.parse(text), now);
  } catch {
    signal?.throwIfAborted();
    return null;
  } finally {
    if (abort) combined.removeEventListener('abort', abort);
    if (reader) void reader.cancel().catch(() => {});
  }
}

// Keep the existing 45-day editorial window. Date ties retain editorial
// order; rotate later weeks if the collection ever exceeds the probe budget.
export function recentIntelInventory(items, now, days = 45, limit = 24) {
  const today = now.toISOString().slice(0, 10);
  const cutoff = new Date(Date.parse(today) - (days - 1) * dayMs).toISOString().slice(0, 10);
  const ordered = items.filter(item => item.published >= cutoff && item.published <= today)
    .sort((a, b) => b.published.localeCompare(a.published));
  if (ordered.length <= limit) return ordered;
  const week = Math.floor((Date.parse(today) + 3 * dayMs) / (7 * dayMs));
  const start = (week * limit) % ordered.length;
  return [...ordered.slice(start), ...ordered.slice(0, start)].slice(0, limit);
}

export function pageHasIntelRevision(html, expected) {
  if (typeof expected !== 'string' || !revision.test(expected)) return false;
  const head = /<head(?:\s[^>]*)?>([\s\S]*?)<\/head\s*>/i.exec(html)?.[1] ?? '';
  const markers = [...head.matchAll(/<meta\s+name="caremetric-insights-revision"\s+content="([a-f0-9]{64})"\s*\/?>/g)];
  return markers.length === 1 && markers[0][1] === expected;
}

// Approval payloads record only the revisions of native articles actually
// used, never the full feed, draft content, or credentials.
export function nativeArticleProof(destinations, candidates) {
  return destinations.flatMap(url => {
    const found = candidates.find(item => item.url === url && item.revision);
    return found ? [{ url, revision: found.revision }] : [];
  });
}

export function validNativeArticleProof(proof, destinations, inventory) {
  if (!Array.isArray(proof) || proof.length < 1 || proof.length > 2 || !Array.isArray(inventory)) return false;
  const seen = new Set();
  return proof.every(item => {
    if (!item || seen.has(item.url) || !destinations.includes(item.url) || typeof item.revision !== 'string' || !revision.test(item.revision)) return false;
    seen.add(item.url);
    return inventory.some(current => current.url === item.url && current.revision === item.revision);
  });
}
