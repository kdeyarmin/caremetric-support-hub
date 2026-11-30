/**
 * A Hub publication can precede the Intel site deployment. Verify only fixed,
 * canonical Intel article addresses, with no redirects, credentials or query.
 * Reuse the bounded, read-only SEO crawler; no customer data is fetched.
 */
import { fetchPage } from '../seo/audit.mjs';
import { analyzeHtml } from '../seo/html.mjs';
import { ownArticleUrl, socialLinks } from './content.mjs';
import { untaggedUrl } from '../links.mjs';
import { pageHasIntelRevision } from './intel-inventory.mjs';

const product = 'caremetric-intel';
const known = new Set(socialLinks(product).map(link => link.url));

/** The independently published article destinations in a proposed post.
 * Existing reviewed product-page links retain their ordinary validation unless explicitly included to bind native revisions.
 */
export function intelArticleDestinations(input, { includeKnown = false } = {}) {
  if (input?.product !== product) return [];
  const values = [input.link, ...(String(input.message ?? '').match(/\bhttps:\/\/[^\s<>"']+/g) ?? [])];
  return [...new Set(values.filter(value => typeof value === 'string').map(value => {
    const url = value.replace(/[.,;:!?)\]]+$/, '');
    const base = url.split('?')[0];
    return untaggedUrl(url, ownArticleUrl(product, base) ? [base] : []) ?? url;
  }).filter(url => ownArticleUrl(product, url) && (includeKnown || !known.has(url))))];
}

/** A 200 alone can be an SPA fallback. Require the canonical URL, visible
 * article content and article structured data; no noindex or redirect.
 */
export async function intelArticleReady(url, { fetchImpl = fetch, signal, revision = null } = {}) {
  if (!ownArticleUrl(product, url)) return false;
  const reply = await fetchPage(url, { fetchImpl, signal, timeoutMs: 6000, maxBytes: 600_000 });
  if (reply.status !== 200 || reply.type !== 'text/html' || /\b(?:noindex|none)\b/i.test(reply.robotsHeader)) return false;
  if (revision !== null && !pageHasIntelRevision(reply.text, revision)) return false;
  const page = analyzeHtml(reply.text, url);
  return page.canonical === url && !/\b(?:noindex|none)\b/i.test(page.robotsMeta) &&
    page.h1Count === 1 && page.wordCount >= 50 && Boolean(page.title) &&
    page.jsonLd.invalid === 0 && page.jsonLd.types.some(type => ['Article', 'BlogPosting', 'NewsArticle'].includes(type));
}

/** Keep the original 12-probe Hub budget; native inventory gets a separate
 * bounded budget of up to 24. At most four simultaneous requests in either pass.
 */
export async function readyRecentArticles(items, { fetchImpl = fetch, signal, maxProbes = 12 } = {}) {
  const available = [];
  const seen = new Set();
  let budget = Math.min(24, Math.max(0, maxProbes));
  const needsProbe = item => item.product === product && (Boolean(item.revision) || !known.has(item.url));
  for (let i = 0; i < items.length; i += 4) {
    signal?.throwIfAborted();
    const batch = items.slice(i, i + 4).filter(item => {
      if (seen.has(item.url)) return false;
      seen.add(item.url);
      if (!needsProbe(item)) return true;
      if (budget <= 0) return false;
      budget -= 1;
      return true;
    });
    const checked = await Promise.all(batch.map(async item => !needsProbe(item) ||
      await intelArticleReady(item.url, { fetchImpl, signal, revision: item.revision ?? null })));
    available.push(...batch.filter((_, index) => checked[index]));
  }
  signal?.throwIfAborted();
  return available;
}
