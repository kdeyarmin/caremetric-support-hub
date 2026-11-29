import { describe, expect, it, vi } from 'vitest';
import { backgroundFailures, failuresBeforeAlert } from './background-failures.mjs';

// Review of November 28, 2026, C5: a background job that failed wrote one console line and told nobody.

function harness(start = '2026-11-28T15:00:00Z') {
  let clock = Date.parse(start);
  const notify = vi.fn(async () => {});
  const log = vi.fn();
  const failures = backgroundFailures({ notify, log, now: () => new Date(clock) });
  return { failures, notify, log, advance: ms => { clock += ms; } };
}
const boom = (code = 'stripe_unavailable') => Object.assign(new Error('Stripe said no to jane@agency.org'), { code });

describe('a background job that keeps failing', () => {
  it('tells the owner on the third failure in a row, by the error code and never its message', async () => {
    const { failures, notify, log } = harness();
    for (let i = 1; i < failuresBeforeAlert; i += 1) await failures.guard('billing.catalog_sync', 'The Intel price catalog sync', async () => { throw boom(); });
    expect(notify).not.toHaveBeenCalled();
    await failures.guard('billing.catalog_sync', 'The Intel price catalog sync', async () => { throw boom(); });
    expect(notify).toHaveBeenCalledTimes(1);
    const message = notify.mock.calls[0][0];
    expect(message).toMatchObject({ severity: 'warning', attention: 'now', subject: 'The Intel price catalog sync keeps failing',
      dedupeKey: 'background:billing.catalog_sync:2026-11-28' });
    expect(message.body).toContain('3 times in a row');
    expect(message.body).toContain('stripe_unavailable');
    expect(JSON.stringify(message)).not.toContain('jane@agency.org');
    expect(log).toHaveBeenCalledWith('The Intel price catalog sync could not complete (stripe_unavailable); it will retry.');
  });

  it('tells once a day while it fails, and says so when it works again', async () => {
    const { failures, notify, advance } = harness();
    const fail = () => failures.guard('email.bulk_delivery', 'Bulk email delivery', async () => { throw boom('sendgrid_unavailable'); });
    for (let i = 0; i < 6; i += 1) await fail();
    expect(notify).toHaveBeenCalledTimes(1);
    advance(24 * 3_600_000);
    await fail();
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify.mock.calls[1][0].dedupeKey).toBe('background:email.bulk_delivery:2026-11-29');
    expect(await failures.guard('email.bulk_delivery', 'Bulk email delivery', async () => 'sent')).toBe('sent');
    expect(notify).toHaveBeenCalledTimes(3);
    expect(notify.mock.calls[2][0]).toMatchObject({ severity: 'info', subject: 'Bulk email delivery works again' });
    expect(failures.state()).toEqual([expect.objectContaining({ job: 'email.bulk_delivery', failures: 0 })]);
  });

  it('starts counting again after a success, and says nothing of a recovery nobody was told about', async () => {
    const { failures, notify } = harness();
    const fail = () => failures.guard('media.cleanup', 'Private media cleanup', async () => { throw boom(); });
    await fail(); await fail();
    await failures.guard('media.cleanup', 'Private media cleanup', async () => {});
    await fail(); await fail();
    expect(notify).not.toHaveBeenCalled();
  });

  // Review of November 29, 2026 (AI team runtime 4): the alert was marked sent before it was sent, so one that failed (the database the
  // notifier records it in was failing too) silenced the job for the day, and "works again" followed an alert that never arrived.
  it('tries an alert that did not arrive again at the next failure, and says "works again" only after one did', async () => {
    let clock = Date.parse('2026-11-28T15:00:00Z');
    const answers = [Promise.reject(new Error('database unavailable')), [{ channel: 'email', delivery: 'failed' }], [{ channel: 'email', delivery: 'sent' }]];
    const notify = vi.fn(() => answers.shift());
    const failures = backgroundFailures({ notify, log: () => {}, now: () => new Date(clock) });
    const fail = () => failures.guard('agents.tick', 'The AI team', async () => { throw boom('db_unavailable'); });
    for (let i = 0; i < 3; i += 1) await fail();
    expect(notify).toHaveBeenCalledTimes(1);
    await fail();
    expect(notify).toHaveBeenCalledTimes(2);
    await fail();
    expect(notify).toHaveBeenCalledTimes(3);
    // Told now: once a day.
    await fail();
    expect(notify).toHaveBeenCalledTimes(3);
    expect(notify.mock.calls.map((call) => call[0].dedupeKey)).toEqual(Array(3).fill('background:agents.tick:2026-11-28'));
    await failures.guard('agents.tick', 'The AI team', async () => 'ok');
    expect(notify).toHaveBeenCalledTimes(4);
    expect(notify.mock.calls[3][0].subject).toBe('The AI team works again');

    // An alert that never arrived is followed by no "works again".
    const quiet = vi.fn(async () => [{ channel: 'email', delivery: 'suppressed' }]);
    const unseen = backgroundFailures({ notify: quiet, log: () => {}, now: () => new Date(clock) });
    for (let i = 0; i < 3; i += 1) await unseen.guard('x', 'X', async () => { throw boom(); });
    await unseen.guard('x', 'X', async () => 'ok');
    expect(quiet).toHaveBeenCalledTimes(1);
  });

  it('never throws, even when the owner cannot be told', async () => {
    const log = vi.fn();
    const failures = backgroundFailures({ notify: async () => { throw new Error('no owner email'); }, log });
    for (let i = 0; i < 3; i += 1) await expect(failures.guard('x', 'X', async () => { throw boom(); })).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith(JSON.stringify({ event: 'hub_background_alert_unsent', job: 'x' }));
  });

  // Codex review of #331: Stripe recovery answers how many operations failed and the catalog sync ok: false; neither throws, so
  // every round counted as a success and nobody was told.
  it('counts a round that answers its own failures, keeps its result, and clears on a round that worked', async () => {
    const { failures, notify } = harness();
    const failedWhen = result => (result.failed > 0 ? 'operations_failed' : null);
    for (let i = 0; i < failuresBeforeAlert; i += 1) {
      expect(await failures.guard('billing.reconcile_usage', 'Stripe usage reconciliation', async () => ({ attempted: 4, failed: 4 }), { failedWhen }))
        .toEqual({ attempted: 4, failed: 4 });
    }
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0].body).toContain('operations_failed');
    await failures.guard('billing.reconcile_usage', 'Stripe usage reconciliation', async () => ({ attempted: 4, failed: 0 }), { failedWhen });
    expect(failures.state()[0].failures).toBe(0);
    expect(notify.mock.calls[1][0].subject).toBe('Stripe usage reconciliation works again');
  });

  it('reads the catalog sync\'s ok: false and its reason, and a failedWhen that throws as a failure', async () => {
    const { failures } = harness();
    const failedWhen = result => (result && result.ok === false ? (result.reason ?? 'catalog_incomplete') : null);
    await failures.guard('billing.catalog_sync', 'The Intel price catalog sync', async () => ({ ok: false, reason: 'catalog_unreadable' }), { failedWhen });
    await failures.guard('billing.catalog_sync', 'The Intel price catalog sync', async () => ({ ok: false, failed: 2 }), { failedWhen });
    expect(failures.state()[0]).toMatchObject({ failures: 2, lastCode: 'catalog_incomplete' });
    // The sync turned off answers null: a round that worked.
    await failures.guard('billing.catalog_sync', 'The Intel price catalog sync', async () => null, { failedWhen });
    expect(failures.state()[0].failures).toBe(0);
    await failures.guard('y', 'Y', async () => ({}), { failedWhen: () => { throw new Error('bad reader'); } });
    expect(failures.state().find(entry => entry.job === 'y')).toMatchObject({ failures: 1, lastCode: 'failed' });
  });

  it('keeps a code it can name and calls anything else failed', async () => {
    const { failures } = harness();
    await failures.failed('a', 'A', Object.assign(new Error('x'), { code: 'has spaces and an@address.org' }));
    await failures.failed('b', 'B', new TypeError('boom'));
    expect(failures.state().map(entry => entry.lastCode)).toEqual(['failed', 'TypeError']);
  });
});
