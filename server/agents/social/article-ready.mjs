/**
 * A Hub publication can precede the Intel site deployment. Verify only fixed,
 * canonical Intel article addresses, with no redirects, credentials or query.
 * Reuse the bounded, read-only SEO crawler; no customer data is fetched.
 */
import { fetchPage } from '../seo/audit.mjs';
import { analyzeHtml } from '../seo/html.mjs';
import { ownArticleUrl, socialLinks } from './content.mjs';
import { untaggedUrl } from '../links.mjs';

const product = 'caremetric-intel';
const known = new Set(socialLinks(product).map(link => link.url));

/** The independently published article destinations in a proposed post.
 * Existing reviewed product-page links retain their ordinary validation.
 */
export function intelArticleDestinations(input) {
  if (input?.product !== product) return [];
  const values = [input.link, ...(String(input.message ?? '').match(/\bhttps:\/\/[^\s<>"']+/g) ?? [])];
  return [...new Set(values.filter(value => typeof value === 'string').map(value => {
    const url = value.replace(/[.,;:!?)\]]+$/, '');
    return untaggedUrl(url) ?? url;
  }).filter(url => ownArticleUrl(product, url) && !known.has(url)))];
}

/** A 200 alone can be an SPA fallback. Require the canonical URL, visible
 * article content and article structured data; no noindex or redirect.
 */
export async function intelArticleReady(url, { fetchImpl = fetch, signal } = {}) {
  if (!ownArticleUrl(product, url)) return false;
  const reply = await fetchPage(url, { fetchImpl, signal, timeoutMs: 6000, maxBytes: 600_000 });
  if (reply.status !== 200 || reply.type !== 'text/html' || /\b(?:noindex|none)\b/i.test(reply.robotsHeader)) return false;
  const page = analyzeHtml(reply.text, url);
  return page.canonical === url && !/\b(?:noindex|none)\b/i.test(page.robotsMeta) &&
    page.h1Count === 1 && page.wordCount >= 50 && Boolean(page.title) &&
    page.jsonLd.invalid === 0 && page.jsonLd.types.some(type => ['Article', 'BlogPosting', 'NewsArticle'].includes(type));
}

/** Bound weekly planning probes to twelve unique new Intel articles and at most
 * four simultaneous requests. An unreachable article is omitted, not replaced.
 */
export async function readyRecentArticles(items, { fetchImpl = fetch, signal } = {}) {
  const available = [];
  const seen = new Set();
  let budget = 12;
  for (let i = 0; i < items.length; i += 4) {
    signal?.throwIfAborted();
    const batch = items.slice(i, i + 4).filter(item => {
      if (seen.has(item.url)) return false;
      seen.add(item.url);
      if (item.product !== product || known.has(item.url)) return true;
      if (budget <= 0) return false;
      budget -= 1;
      return true;
    });
    const checked = await Promise.all(batch.map(async item => item.product !== product || known.has(item.url) ||
      await intelArticleReady(item.url, { fetchImpl, signal })));
    available.push(...batch.filter((_, index) => checked[index]));
  }
  signal?.throwIfAborted();
  return available;
}
