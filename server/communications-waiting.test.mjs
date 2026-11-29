import { describe, expect, it, vi } from 'vitest';
import { communicationsWaiting, unansweredFeature, waitingReminder } from './communications-waiting.mjs';

// Review of November 28, 2026, U1: 14 of 16 emails in Communications had no answer, and nothing reminded anyone after the first alert.

const at = iso => Date.parse(iso);
const answer = {
  count: 3,
  newest: '2026-11-24T18:00:00+00:00',
  oldest: [
    { reference: 1042, channel: 'email', receivedAt: '2026-11-15T14:10:00+00:00' },
    { reference: 1047, channel: 'web_form', receivedAt: '2026-11-20T16:00:00+00:00' },
  ],
};

describe('the unanswered conversations reminder', () => {
  it('lists the oldest by reference and channel only, and says how many more there are', () => {
    const reminder = waitingReminder(answer, { now: at('2026-11-28T15:00:00Z'), waitHours: 8 });
    expect(reminder).toMatchObject({ severity: 'warning', attention: 'now', subject: '3 customer messages are waiting for an answer',
      dedupeKey: 'communications-waiting:2026-11-28:2026-11-24T18:00:00.000Z' });
    expect(reminder.body).toContain('- #1042, email, waiting since');
    expect(reminder.body).toContain('- #1047, web form, waiting since');
    expect(reminder.body).toContain('…and 1 more, newer.');
    expect(reminder.body).toContain('8 hours or more');
  });

  it('says nothing when nothing waits, or outside 7:00 to 21:00 Eastern', () => {
    expect(waitingReminder({ count: 0, oldest: [] }, { now: at('2026-11-28T15:00:00Z') })).toBeNull();
    expect(waitingReminder(answer, { now: at('2026-11-28T11:30:00Z') })).toBeNull(); // 6:30 Eastern
    expect(waitingReminder(answer, { now: at('2026-11-29T02:30:00Z') })).toBeNull(); // 21:30 Eastern
  });

  it('is sent again the next day, and when a newer conversation joins the list', () => {
    const first = waitingReminder(answer, { now: at('2026-11-28T15:00:00Z') });
    const nextDay = waitingReminder(answer, { now: at('2026-11-29T15:00:00Z') });
    const joined = waitingReminder({ ...answer, count: 4, newest: '2026-11-28T09:00:00+00:00' }, { now: at('2026-11-28T18:00:00Z') });
    expect(new Set([first.dedupeKey, nextDay.dedupeKey, joined.dedupeKey]).size).toBe(3);
    expect(waitingReminder(answer, { now: at('2026-11-28T19:00:00Z') }).dedupeKey).toBe(first.dedupeKey);
  });

  it('reads the setting live, keeps it in range and tells the owner', async () => {
    const store = { waiting: vi.fn(async () => answer) };
    const notify = vi.fn(async () => {});
    let hours = 500;
    const watch = communicationsWaiting({ store, notify, features: new Set([unansweredFeature]), waitHours: () => hours, now: () => at('2026-11-28T15:00:00Z') });
    expect(await watch.tick()).toEqual({ waiting: 3, reminded: true });
    expect(store.waiting).toHaveBeenLastCalledWith(72, 10);
    hours = 4;
    await watch.tick();
    expect(store.waiting).toHaveBeenLastCalledWith(4, 10);
    // The same list later the same day is already told.
    expect(notify).toHaveBeenCalledTimes(1);
  });

  // Codex review of #331: answering the newest conversation made an older one the newest, a new key, and another reminder every
  // half hour while the owner worked through the list.
  it('reminds again only when a newer conversation joins or a new day starts, never because one was answered', async () => {
    let list = { ...answer, count: 3, newest: '2026-11-24T18:00:00+00:00' };
    let clock = at('2026-11-28T15:00:00Z');
    const store = { waiting: vi.fn(async () => list) };
    const notify = vi.fn(async () => {});
    const watch = communicationsWaiting({ store, notify, features: new Set([unansweredFeature]), now: () => clock });
    expect(await watch.tick()).toEqual({ waiting: 3, reminded: true });
    // The newest is answered: an older one is now the newest.
    list = { ...answer, count: 2, newest: '2026-11-20T16:00:00+00:00' };
    clock = at('2026-11-28T15:30:00Z');
    expect(await watch.tick()).toEqual({ waiting: 2, reminded: false });
    list = { ...answer, count: 1, newest: '2026-11-15T14:10:00+00:00' };
    clock = at('2026-11-28T16:00:00Z');
    expect(await watch.tick()).toEqual({ waiting: 1, reminded: false });
    // A newer one joins.
    list = { ...answer, count: 2, newest: '2026-11-28T06:00:00+00:00' };
    clock = at('2026-11-28T16:30:00Z');
    expect(await watch.tick()).toEqual({ waiting: 2, reminded: true });
    // The next morning, the list as it stands.
    clock = at('2026-11-29T13:00:00Z');
    expect(await watch.tick()).toEqual({ waiting: 2, reminded: true });
    expect(notify).toHaveBeenCalledTimes(3);
  });

  it('after a restart, counts the list as told when today\'s reminder already went out', async () => {
    const store = { waiting: vi.fn(async () => answer) };
    const notify = vi.fn(async () => []);
    const toldToday = vi.fn(async () => true);
    const restarted = communicationsWaiting({ store, notify, toldToday, features: new Set([unansweredFeature]), now: () => at('2026-11-28T18:00:00Z') });
    expect(await restarted.tick()).toEqual({ waiting: 3, reminded: false });
    expect(toldToday).toHaveBeenCalledWith('communications-waiting:2026-11-28:2026-11-24T18:00:00.000Z', 'communications-waiting:2026-11-28:');
    expect(notify).not.toHaveBeenCalled();
    // Not told today (its delivery failed, or nothing went out), or the log can't be read: the reminder goes out.
    for (const told of [async () => false, async () => { throw new Error('down'); }]) {
      const fresh = communicationsWaiting({ store, notify, toldToday: told, features: new Set([unansweredFeature]), now: () => at('2026-11-28T18:00:00Z') });
      expect(await fresh.tick()).toEqual({ waiting: 3, reminded: true });
    }
  });

  // Codex review of #332: the notifier answers a failed email with delivery: 'failed' rather than throwing, and the mark moved anyway,
  // so the reminder was not tried again that day.
  it('asks again next round when the notifier says a delivery failed', async () => {
    const store = { waiting: vi.fn(async () => answer) };
    const notify = vi.fn()
      .mockResolvedValueOnce([{ channel: 'email', delivery: 'failed' }])
      .mockResolvedValueOnce([{ channel: 'email', delivery: 'duplicate', original: 'failed' }])
      .mockResolvedValue([{ channel: 'email', delivery: 'sent' }, { channel: 'sms', delivery: 'held' }]);
    const watch = communicationsWaiting({ store, notify, features: new Set([unansweredFeature]), now: () => at('2026-11-28T15:00:00Z') });
    expect(await watch.tick()).toEqual({ waiting: 3, reminded: false, failed: true });
    expect(await watch.tick()).toEqual({ waiting: 3, reminded: false, failed: true });
    expect(await watch.tick()).toEqual({ waiting: 3, reminded: true });
    expect(await watch.tick()).toEqual({ waiting: 3, reminded: false });
    expect(notify).toHaveBeenCalledTimes(3);
  });

  it('tries again next round when the reminder could not be sent', async () => {
    const store = { waiting: vi.fn(async () => answer) };
    const notify = vi.fn().mockRejectedValueOnce(new Error('smtp')).mockResolvedValue(undefined);
    const watch = communicationsWaiting({ store, notify, features: new Set([unansweredFeature]), now: () => at('2026-11-28T15:00:00Z') });
    await expect(watch.tick()).rejects.toThrow('smtp');
    expect(await watch.tick()).toEqual({ waiting: 3, reminded: true });
  });

  it('waits for the database to declare it, and reads nothing at night', async () => {
    const store = { waiting: vi.fn(async () => answer) };
    expect(await communicationsWaiting({ store, features: new Set() }).tick()).toEqual({ skipped: 'not_declared' });
    expect(await communicationsWaiting({ store, features: new Set([unansweredFeature]), now: () => at('2026-11-28T08:00:00Z') }).tick())
      .toEqual({ skipped: 'quiet_hours' });
    expect(store.waiting).not.toHaveBeenCalled();
  });
});


describe('resolution-first reporting', () => {
  it('uses an update instead of demanding owner action on work the agents own', () => {
    const report = waitingReminder({ ...answer, ownerCount: 0, workforceCount: 3,
      oldest: [{ ...answer.oldest[0], reason: 'workforce_recovery' }] }, { now: at('2026-11-28T15:00:00Z') });
    expect(report).toMatchObject({ attention: 'update', severity: 'info' });
    expect(report.body).not.toContain('Answer each');
  });
  it('identifies why an exception needs review without implying an acknowledgment answered the customer', () => {
    const report = waitingReminder({ ...answer, ownerCount: 1, workforceCount: 2,
      oldest: [{ ...answer.oldest[0], reason: 'delivery_uncertain' }] }, { now: at('2026-11-28T15:00:00Z') });
    expect(report).toMatchObject({ attention: 'decision', severity: 'warning' });
    expect(report.body).toContain('delivery uncertain; reconcile before sending');
    expect(report.body).toContain('An acknowledgment or generic note is not a completed answer');
  });
});

describe('resolution digest tracks newly discovered owner decisions', () => {
  const k1='1'.repeat(32), k2='2'.repeat(32);
  const features=new Set([unansweredFeature, 'platform.agents.communications-resolution.v1']);
  const snapshot=(keys)=>({...answer, ownerCount:keys.length, workforceCount:3-keys.length, ownerKeys:keys});
  it('does not suppress a new exception just because the newest inbound is unchanged',async()=>{
    let state=snapshot([]);
    const store={resolutionWaiting:vi.fn(async()=>state)};
    const notify=vi.fn(async()=>[]);
    const watcher=communicationsWaiting({store,features,notify,now:()=>at('2026-11-28T15:00:00Z')});
    expect((await watcher.tick()).reminded).toBe(true);
    state=snapshot([k1]);
    expect((await watcher.tick()).reminded).toBe(true);
    expect((await watcher.tick()).reminded).toBe(false);
    state=snapshot([k1,k2]);
    expect((await watcher.tick()).reminded).toBe(true);
    state=snapshot([k2]);
    expect((await watcher.tick()).reminded).toBe(false);
    expect(notify).toHaveBeenCalledTimes(3);
    expect(notify.mock.calls[1][0].attention).toBe('decision');
  });
  it('uses the exact exception digest for durable duplicate checks',async()=>{
    const store={resolutionWaiting:vi.fn(async()=>snapshot([k1]))};
    const notify=vi.fn(async()=>[]);
    const toldToday=vi.fn(async()=>true);
    const watcher=communicationsWaiting({store,features,notify,toldToday,now:()=>at('2026-11-28T15:00:00Z')});
    expect((await watcher.tick()).reminded).toBe(false);
    const [key,prefix]=toldToday.mock.calls[0];
    expect(key).toBe(prefix);
    expect(key).toContain(':exceptions:');
    expect(notify).not.toHaveBeenCalled();
  });
});
