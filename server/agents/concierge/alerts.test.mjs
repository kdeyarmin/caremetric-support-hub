import { describe, expect, it, vi } from 'vitest';
import { boundedExceptionAlert, requireAlertDelivery, serializeCommunicationAlert } from './alerts.mjs';

describe('shared communication alert gate', () => {
  it('serializes count and send across handlers sharing the store', async () => {
    const sent = [];
    const store = { notificationCount: vi.fn(async ({ prefix }) => prefix === 'concierge:warn:' ? 19 + sent.filter(x => x.dedupeKey.startsWith('concierge:warn:')).length : 0) };
    const notifier = { send: vi.fn(async input => { sent.push(input); return [{ channel: 'email', delivery: 'sent' }]; }) };
    const input = { store, notifier, task: { id: 'task', agentKey: 'sales_executive' }, snapshot: { reference: 1 }, subject: 'Exception', body: 'Review required.', now: () => new Date('2026-11-29T15:00:00Z') };
    await Promise.all([boundedExceptionAlert({ ...input, key: 'sales:1' }), boundedExceptionAlert({ ...input, key: 'review:2' })]);
    expect(sent.map(x => x.dedupeKey)).toEqual(['concierge:warn:sales:1', 'concierge:rollup:warning:2026-11-29']);
  });
  it('resumes an already tried key despite the quota and never retries unknown delivery', async () => {
    const store = { notificationCount: vi.fn(async ({ prefix }) => prefix === 'concierge:warn:' ? 20 : 1) };
    const notifier = { send: vi.fn(async () => [{ channel: 'email', delivery: 'duplicate', original: 'unknown' }]) };
    await boundedExceptionAlert({ store, notifier, task: { id: 'task', agentKey: 'sales_executive' }, snapshot: { reference: 1 }, key: 'sales:1', subject: 'Exception', body: 'Review required.' });
    expect(notifier.send).toHaveBeenCalledWith(expect.objectContaining({ dedupeKey: 'concierge:warn:sales:1' }));
    expect(() => requireAlertDelivery([{ delivery: 'duplicate', original: 'failed' }])).toThrow('could not be delivered');
  });
  it('lets the queue recover after a rejected alert', async () => {
    const store = {};
    await expect(serializeCommunicationAlert(store, async () => { throw new Error('unavailable'); })).rejects.toThrow();
    await expect(serializeCommunicationAlert(store, async () => 'next')).resolves.toBe('next');
  });
});
