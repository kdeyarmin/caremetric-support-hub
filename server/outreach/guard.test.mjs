import { describe, expect, it, vi } from 'vitest';
import { guardDays, instantlyBounceGuard, leastBounced, leastSent, overTheLine } from './guard.mjs';

// Instantly's bounce guard (owner decision of 2026-12-05: pause a cold email campaign whose bounces go over 5%).

const a = '01a22025-ddd5-70e2-97ec-decc9bca9484';
const b = '02b33036-eee6-71f3-a8fd-efdd0cdb0595';
const c = '03c44047-fff7-72a4-b9ae-f0ee1dec16a6';

describe('which campaigns are over the line', () => {
  it('judges only sending campaigns with enough emails and bounces, worst first', () => {
    const figures = {
      [a]: { status: 1, sent: 40, bounced: 3, name: 'PA chain' }, // 7.5%
      [b]: { status: 4, sent: 20, bounced: 4 }, // 20%, sending follow-ups
      [c]: { status: 2, sent: 40, bounced: 10 }, // paused already
      d: { status: 1, sent: leastSent - 1, bounced: 5 }, // too few sent
      e: { status: 1, sent: 100, bounced: leastBounced - 1 }, // one bounce never counts
      f: { status: 1, sent: 100, bounced: 5 }, // exactly 5% is not over 5%
      g: { status: 0, sent: 100, bounced: 50 }, // a draft
    };
    expect(overTheLine(figures, 5)).toEqual([{ id: b, sent: 20, bounced: 4, percent: 20 }, { id: a, sent: 40, bounced: 3, percent: 7.5 }]);
    expect(overTheLine(figures, null)).toEqual([]);
    expect(overTheLine(figures, 0)).toEqual([]);
  });
});

describe('the half-hourly round', () => {
  const now = () => new Date('2026-12-07T15:00:00Z');
  const fakeInstantly = figures => ({ configured: true, analytics: vi.fn(async () => figures), pause: vi.fn(async () => ({})) });

  it('pauses a campaign over the line, reading only the last seven days, and tells the owner once a day', async () => {
    const instantly = fakeInstantly({ [a]: { status: 1, sent: 40, bounced: 3, name: 'PA chain' }, [b]: { status: 1, sent: 40, bounced: 1 } });
    const notify = vi.fn(async () => ({}));
    const result = await instantlyBounceGuard({ instantly, percent: 5, notify, now }).tick();
    expect(result).toEqual({ checked: 2, paused: [a], failed: [] });
    expect(instantly.analytics).toHaveBeenCalledWith(expect.objectContaining({ since: '2026-12-01', until: '2026-12-07' }));
    expect(guardDays).toBe(7);
    expect(instantly.pause).toHaveBeenCalledTimes(1);
    expect(instantly.pause.mock.calls[0][0]).toBe(a);
    const message = notify.mock.calls[0][0];
    expect(message).toMatchObject({ severity: 'warning', attention: 'now', subject: 'Instantly campaign paused for bounces', dedupeKey: `instantly-bounce:${a}:2026-12-07` });
    expect(message.body).toContain('3 of the 40 emails "PA chain" sent in the last 7 days bounced (7.5%), over your limit of 5%');
    expect(message.body).toContain('resume it on State launches');
  });

  it('says so when Instantly will not pause it, and carries on with the rest', async () => {
    const instantly = fakeInstantly({ [a]: { status: 1, sent: 40, bounced: 10 }, [b]: { status: 1, sent: 40, bounced: 4 } });
    instantly.pause = vi.fn(async id => { if (id === a) throw Object.assign(new Error('no'), { code: 'instantly_rejected' }); return {}; });
    const notify = vi.fn(async () => ({}));
    const result = await instantlyBounceGuard({ instantly, percent: 5, notify, now }).tick();
    expect(result).toEqual({ checked: 2, paused: [b], failed: [{ id: a, code: 'instantly_rejected' }] });
    expect(notify.mock.calls.map(([message]) => message.subject)).toEqual(['Instantly campaign is bouncing', 'Instantly campaign paused for bounces']);
    expect(notify.mock.calls[0][0].body).toContain(`campaign ${a}`);
  });

  it('does nothing while the setting is empty or Instantly is not connected, and lets Instantly being down end the round', async () => {
    const instantly = fakeInstantly({ [a]: { status: 1, sent: 40, bounced: 10 } });
    expect(await instantlyBounceGuard({ instantly, percent: null, now }).tick()).toEqual({ skipped: 'off' });
    expect(await instantlyBounceGuard({ instantly, percent: () => null, now }).tick()).toEqual({ skipped: 'off' });
    expect(await instantlyBounceGuard({ instantly: { configured: false }, percent: 5, now }).tick()).toEqual({ skipped: 'instantly_not_configured' });
    expect(instantly.analytics).not.toHaveBeenCalled();
    const down = { configured: true, pause: vi.fn(), analytics: vi.fn(async () => { throw Object.assign(new Error('down'), { code: 'instantly_unavailable' }); }) };
    await expect(instantlyBounceGuard({ instantly: down, percent: 5, now }).tick()).rejects.toMatchObject({ code: 'instantly_unavailable' });
    expect(down.pause).not.toHaveBeenCalled();
  });
});
