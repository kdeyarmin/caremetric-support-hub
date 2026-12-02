/**
 * Published, revision-aware, product-scoped retrieval. Failure never extends the maximum cache age. A public article also carries its
 * address in the help center (`url`), so an agent can send a prospect or a customer to the guide itself.
 */
import { articleUrl } from '../content/facts.mjs';
const contentKey = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const clip = (text, limit) => {
  const value = String(text ?? '').trim();
  if (value.length <= limit) return value;
  const cut = value.slice(0, limit).search(/\s\S*$/);
  return `${value.slice(0, cut > limit / 2 ? cut : limit).trimEnd()}…`;
};
// Words that say nothing about the subject of a question.
const stopTerms = new Set(['what', 'when', 'where', 'with', 'this', 'that', 'have', 'does', 'your', 'please',
  'the', 'and', 'for', 'you', 'are', 'can', 'how', 'not', 'but', 'was', 'has', 'had', 'our', 'out', 'get', 'got', 'any', 'all', 'its', 'use', 'who', 'why',
  'may', 'did', 'new', 'now', 'one', 'two', 'too', 'yes', 'see', 'set', 'let', 'way', 'his', 'her', 'him', 'she', 'off', 'per', 'via', 'yet', 'own', 'say',
  'try', 'ask', 'add', 'put', 'make', 'need', 'want', 'from', 'into', 'them', 'they', 'then', 'than', 'will', 'would', 'could', 'should', 'there', 'here', 'just']);
/**
 * The words of a question worth matching. Three letters count (workforce review, December 2, 2026): until then only words of four letters
 * or more did, so a question about a PDF, a CSV, a fax, the MAR, a PIN, SMS or pay matched on nothing but its long words, and "How do I
 * fax the MAR?" matched no guide at all, which left the question for a person. A three-letter word matches as a whole word only, so
 * "log" does not find every "login" and "catalog"; a longer word still matches inside a word ("export" finds "exported").
 */
const termsOf = text => [...new Set(String(text ?? '').toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])].filter(term => !stopTerms.has(term))
  .map(term => (term.length > 3 ? lower => lower.includes(term) : (whole => lower => whole.test(lower))(new RegExp(String.raw`(?<![a-z0-9])${term}(?![a-z0-9])`))));
const score = (text, terms) => { const lower = text.toLowerCase(); return terms.filter(matches => matches(lower)).length; };
export function guideLibrary({ load, loadProducts = async () => [], ttlMs = 600_000, retryMs = 60_000, maxStaleMs = 3_600_000, now = () => Date.now(), log = line => console.warn(line) }) {
  let items = [], expiresAt = -Infinity, loadedAt = -Infinity, loading = null;
  async function refresh() {
    try {
      const [rows, products] = await Promise.all([load(), loadProducts()]);
      const slugs = new Map(products.map(product => [product.id, product.slug]));
      const seen = new Set();
      items = (Array.isArray(rows) ? rows : []).filter(row => row?.kind === 'article' && row.title?.trim())
        .map(row => ({ title: row.title.trim(), summary: String(row.summary ?? ''), body: String(row.body_markdown ?? ''),
          id: row.id, revision: row.revision_no, audience: row.audience ?? [],
          url: row.access_level === 'public' && (row.status ?? 'published') === 'published' && typeof row.content_key === 'string' && contentKey.test(row.content_key) ? articleUrl(row.content_key) : null,
          products: row.product_slugs ?? (row.product_ids ?? []).map(id => slugs.get(id) ?? id),
        })).filter(item => { const key = item.id ?? `${item.title}\n${item.summary}\n${item.products.join(',')}`; if (seen.has(key)) return false; seen.add(key); return true; });
      loadedAt = now(); expiresAt = loadedAt + ttlMs;
    } catch {
      log(JSON.stringify({ event: 'hub_agent_guides_unavailable', kept: items.length }));
      expiresAt = now() + retryMs;
    } finally { loading = null; }
  }
  return {
    /**
     * The three guides that best match `text`. A guide tagged to products matches only a conversation of one of them; with `anyProduct`
     * (platform.agents.support-truth.v1, team review 2026-11-17), a conversation with no product reads every product's guides, since
     * every published guide is tagged to a product and no conversation without one could otherwise be drafted for.
     */
    async top(text, { productSlug = null, audience = null, anyProduct = false } = {}) {
      if (now() >= expiresAt) { loading ??= refresh(); await loading; }
      if (now() - loadedAt > maxStaleMs) return [];
      const terms = termsOf(text);
      return items.filter(item => (!item.products.length || item.products.includes(productSlug) || (anyProduct && productSlug === null))
        && (!audience || !item.audience.length || item.audience.includes(audience)))
        .map(item => {
          // Score bounded overlapping sections, so an answer near the end of a long guide is retrievable.
          const sections = [];
          for (let i = 0; i < Math.min(item.body.length, 200_000); i += 1500) sections.push(item.body.slice(i, i + 2000));
          const best = sections.sort((a, b) => score(b, terms) - score(a, terms))[0] ?? '';
          return { item, best, rank: 3 * score(item.title, terms) + 2 * score(item.summary, terms) + score(best, terms) };
        }).filter(row => row.rank > 0).sort((a,b) => b.rank - a.rank).slice(0,3)
        .map(({ item, best }) => ({ title: clip(item.title,150), summary: clip(item.summary,400), body: clip(best,2000),
          ...(item.id ? { sourceId: item.id, revision: item.revision, products: item.products } : {}), ...(item.url ? { url: item.url } : {}),
        }));
    },
  };
}
