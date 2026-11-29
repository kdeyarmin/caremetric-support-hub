import { describe, expect, it, vi } from 'vitest';
import { intelArticleDestinations, intelArticleReady, readyRecentArticles } from './article-ready.mjs';

const article = 'https://www.caremetricintel.com/resources/county-market-basics';
export const articleResponse = (url, { canonical = url, status = 200, robots = '', header = '', body = true, schema = 'BlogPosting' } = {}) =>
  new Response('<!doctype html><html lang="en"><head><title>County market basics</title><link rel="canonical" href="' + canonical +
    '"><meta name="robots" content="' + robots + '"><script type="application/ld+json">' +
    JSON.stringify({ '@type': schema }) + '</script></head><body><div id="root">' +
    (body ? '<article><h1>County market basics</h1><p>' + 'Verified market research is useful planning context. '.repeat(20) + '</p></article>' : '') +
    '</div></body></html>', { status, headers: { 'content-type': 'text/html', 'x-robots-tag': header } });

describe('Intel article deployment gate', () => {
  it('requires a crawler-readable article at the exact canonical address', async () => {
    const fetchImpl = vi.fn(async url => articleResponse(url));
    expect(await intelArticleReady(article, { fetchImpl })).toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith(article, expect.objectContaining({ method: 'GET', redirect: 'manual' }));
    for (const options of [{ status: 404 }, { status: 301 }, { canonical: 'https://www.caremetricintel.com/' }, { body: false },
      { robots: 'noindex' }, { header: 'noindex' }, { schema: 'WebSite' }]) {
      expect(await intelArticleReady(article, { fetchImpl: async url => articleResponse(url, options) }), JSON.stringify(options)).toBe(false);
    }
    expect(await intelArticleReady(article, { fetchImpl: async () => { throw new Error('unavailable'); } })).toBe(false);
  });
  it('never fetches arbitrary hosts, queries or non-article URLs', async () => {
    const fetchImpl = vi.fn();
    for (const url of ['https://example.com/resources/county-market-basics', article + '?next=other', 'https://www.caremetricintel.com/county-report']) {
      expect(await intelArticleReady(url, { fetchImpl })).toBe(false);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('deduplicates the card and caption, limits probes and leaves other products unchanged', async () => {
    expect(intelArticleDestinations({ product: 'caremetric-intel', link: article, message: 'Read ' + article + '.' })).toEqual([article]);
    expect(intelArticleDestinations({ product: 'caremetric-intel', link: 'https://www.caremetricintel.com/county-report' })).toEqual([]);
    const candidates = Array.from({ length: 20 }, (_, i) => ({ product: 'caremetric-intel', url: article + '-' + i }));
    const fetchImpl = vi.fn(async url => articleResponse(url, { status: url.endsWith('-2') ? 404 : 200 }));
    const other = { product: 'carebase', url: 'https://help.caremetric.ai/help/articles/guide' };
    const result = await readyRecentArticles([...candidates, other], { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(12);
    expect(result).toHaveLength(12);
    expect(result).not.toContainEqual(candidates[2]);
    expect(result).toContainEqual(other);
  });
});
