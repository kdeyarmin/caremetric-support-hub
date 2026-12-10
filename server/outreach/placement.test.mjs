import { describe, expect, it, vi } from 'vitest';
import { instantlyClient } from './instantly.mjs';

// Inbox placement (AI workforce review, 2026-12-09): the Hub reads Instantly's tests and never creates or runs one.

const answer = (status, body) => ({ ok: status < 400, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) });
const id = n => `01a2588${n}-7011-714c-ab37-ff00ab96c5b8`;

describe('Instantly inbox placement', () => {
  it('reads the newest test with results, whatever its status, in two calls', async () => {
    const fetchImpl = vi.fn(async (url, init) => (init.method === 'GET'
      ? answer(200, { items: [
        { id: id(1), name: 'Outlook only', status: 1, timestamp_created: '2026-12-09T17:09:36.159Z' },
        { id: id(2), name: 'Plain text', status: 2, timestamp_created: '2026-12-09T02:01:06.332Z' },
        { id: id(3), name: 'HTML with link', status: 3, timestamp_created: '2026-12-09T00:20:15.010Z' },
        { id: 'not-an-id', name: 'Broken' }] })
      : answer(200, [{ test_id: id(3), count: 168, spam_count: 59, spam_percent: 0.35, inbox_count: 109, inbox_percent: 0.65, category_count: 0, category_percent: 0 },
        { test_id: id(1), count: 0, spam_count: 0, inbox_count: 0 }])));
    const client = instantlyClient({ apiKey: 'k', fetchImpl });
    expect(await client.placement()).toEqual({ id: id(3), name: 'HTML with link', createdAt: '2026-12-09T00:20:15.010Z', emails: 168, inbox: 109, spam: 59, other: 0, inboxPercent: 65, spamPercent: 35 });
    const [list, listInit] = fetchImpl.mock.calls[0];
    expect(new URL(list).pathname).toBe('/api/v2/inbox-placement-tests');
    expect(new URL(list).searchParams.get('sort_order')).toBe('desc');
    expect(listInit.method).toBe('GET');
    const [stats, statsInit] = fetchImpl.mock.calls[1];
    expect(String(stats)).toBe('https://api.instantly.ai/api/v2/inbox-placement-analytics/stats-by-test-id');
    expect(statsInit.method).toBe('POST');
    expect(JSON.parse(statsInit.body)).toEqual({ test_ids: [id(1), id(2), id(3)] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('answers null with no test or no results, and passes a refusal on', async () => {
    const none = vi.fn(async () => answer(200, { items: [] }));
    expect(await instantlyClient({ apiKey: 'k', fetchImpl: none }).placement()).toBeNull();
    expect(none).toHaveBeenCalledTimes(1);
    const empty = vi.fn(async (url, init) => (init.method === 'GET' ? answer(200, { items: [{ id: id(1), name: 'New' }] }) : answer(200, [])));
    expect(await instantlyClient({ apiKey: 'k', fetchImpl: empty }).placement()).toBeNull();
    const refused = vi.fn(async () => answer(403, { message: 'Missing scope' }));
    await expect(instantlyClient({ apiKey: 'k', fetchImpl: refused }).placement()).rejects.toMatchObject({ code: 'instantly_refused' });
  });
});
