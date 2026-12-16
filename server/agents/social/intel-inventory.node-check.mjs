import { test } from 'node:test';
import assert from 'node:assert/strict';
import { intelInventoryUrl, validateIntelInventory, readIntelInventory, recentIntelInventory, pageHasIntelRevision, nativeArticleProof, validNativeArticleProof } from './intel-inventory.mjs';

const now = new Date('2026-11-29T19:00:00Z');
const revision = 'a'.repeat(64);
const url = 'https://www.caremetricintel.com/resources/native-one';
const article = { slug: 'native-one', title: 'County market guide', url, published: '2026-11-29', modified: '2026-11-29', revision };
const payload = { schemaVersion: 1, source: 'intel-native-insights', product: 'caremetric-intel', articles: [article] };
const parsed = validateIntelInventory(payload, now);

test('validates exact canonical metadata and strips unrelated fields', () => {
  assert.deepEqual(validateIntelInventory({ ...payload, articles: [{ ...article, body: 'Do not forward' }] }, now), [{ product: 'caremetric-intel', ...article }]);
});
test('fails closed for wrong source, schema, product, duplicates and oversize', () => {
  for (const value of [{ ...payload, schemaVersion: 2 }, { ...payload, source: 'hub' }, { ...payload, product: 'carebase' }, { ...payload, articles: [article, article] }, { ...payload, articles: Array(201).fill(article) }]) assert.equal(validateIntelInventory(value, now), null);
});
test('refuses foreign hosts, credentials, queries, fragments, future and impossible dates', () => {
  for (const change of [{ url: 'https://evil.example/resources/native-one' }, { url: 'https://x@www.caremetricintel.com/resources/native-one' }, { url: url + '?utm_source=x' }, { url: url + '#other' }, { slug: '../native-one' }, { published: '2026-02-30' }, { modified: '2026-11-30' }, { revision: 'x' }, { title: '<script>' }]) assert.equal(validateIntelInventory({ ...payload, articles: [{ ...article, ...change }] }, now), null);
});
test('uses a fixed anonymous, no-redirect, no-store GET', async () => {
  const result = await readIntelInventory({ now, fetchImpl: async (address, options) => {
    assert.equal(address, intelInventoryUrl);
    assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'manual'); assert.equal(options.credentials, 'omit'); assert.equal(options.cache, 'no-store');
    assert.deepEqual(options.headers, { Accept: 'application/json' });
    return Response.json(payload);
  } });
  assert.deepEqual(result, parsed);
});
test('fails closed on missing inventory, redirect, SPA HTML, malformed JSON, large body and outage', async () => {
  const replies = [() => new Response('Not found', { status: 404 }), () => new Response('', { status: 301, headers: { location: 'https://evil.example' } }), () => new Response('<html>SPA</html>', { headers: { 'content-type': 'text/html' } }), () => new Response('{', { headers: { 'content-type': 'application/json' } }), () => new Response(' '.repeat(131073), { headers: { 'content-type': 'application/json' } }), () => { throw new Error('unreachable'); }];
  for (const reply of replies) assert.equal(await readIntelInventory({ now, fetchImpl: async () => reply() }), null);
});
test('cancellation propagates rather than offering an unverified inventory', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(readIntelInventory({ now, signal: controller.signal, fetchImpl: async () => assert.fail('network called') }));
});
test('retains the 45-day publication window, omitting stale and future entries', () => {
  const rows = [{ ...article, slug: 'stale', published: '2026-10-15' }, { ...article, slug: 'edge', published: '2026-10-16' }, article, { ...article, slug: 'future', published: '2026-11-30' }];
  assert.deepEqual(recentIntelInventory(rows, now).map(item => item.slug), ['native-one', 'edge']);
});
test('all twenty launch articles fit; larger eligible inventories rotate within a bounded budget', () => {
  const rows = Array.from({ length: 40 }, (_, n) => ({ ...article, slug: `article-${n}` }));
  assert.equal(recentIntelInventory(rows.slice(0, 20), now).length, 20);
  const week1 = recentIntelInventory(rows, now), week2 = recentIntelInventory(rows, new Date('2026-12-06T19:00:00Z'));
  assert.equal(week1.length, 24); assert.equal(week2.length, 24);
  assert.equal(new Set([...week1, ...week2].map(item => item.slug)).size, 40);
});
test('requires one matching revision marker in the head, not the body', () => {
  const marker = `<meta name="caremetric-insights-revision" content="${revision}">`;
  assert.equal(pageHasIntelRevision(`<head>${marker}</head>`, revision), true);
  for (const html of [`<head></head><body>${marker}</body>`, `<head>${marker}${marker}</head>`, '<head></head>']) assert.equal(pageHasIntelRevision(html, revision), false);
  assert.equal(pageHasIntelRevision(`<head>${marker}</head>`, 'b'.repeat(64)), false);
});
test('records only actual destinations and refuses retired, changed or mismatched native approvals', () => {
  const proof = nativeArticleProof([url, 'https://www.caremetricintel.com/resources/hub'], parsed);
  assert.deepEqual(proof, [{ url, revision }]);
  assert.equal(validNativeArticleProof(proof, [url], parsed), true);
  for (const [p, dest, inv] of [[proof, [url], []], [proof, [url], [{ ...parsed[0], revision: 'b'.repeat(64) }]], [proof, [], parsed], [[...proof, ...proof], [url], parsed], [proof, [url], null]]) assert.equal(validNativeArticleProof(p, dest, inv), false);
});

test('accepts the expanded 108-article inventory without changing the bounded probe or approval rules', async () => {
  const rows = Array.from({ length: 108 }, (_, n) => ({ ...article, slug: `article-${n}`, url: `https://www.caremetricintel.com/resources/article-${n}` }));
  const expanded = { ...payload, articles: rows };
  const result = await readIntelInventory({ now, fetchImpl: async () => Response.json(expanded) });
  assert.equal(result.length, 108);
  assert.equal(recentIntelInventory(result, now).length, 24);
  const last = result.at(-1);
  assert.equal(validNativeArticleProof([{ url: last.url, revision }], [last.url], result), true);
  const tooMany = Array.from({ length: 201 }, (_, n) => ({ ...article, slug: `article-${n}`, url: `https://www.caremetricintel.com/resources/article-${n}` }));
  assert.equal(validateIntelInventory({ ...payload, articles: tooMany }, now), null);
});
