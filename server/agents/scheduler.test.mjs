import { describe, expect, it, vi } from 'vitest';
import { agentScheduler, monthNotice } from './scheduler.mjs';
import { attemptFor } from './task-context.mjs';

const task = (overrides = {}) => ({ id: 't1', agentKey: 'platform_engineer', kind: 'probe.sweep', attempts: 1, ...overrides });
const fixture = ({ tasks = [], handlers = {}, waiting = [], claimable = {}, ...options } = {}) => {
  const logs = [];
  const store = {
    maintenance: vi.fn(async () => ({})),
    fireSchedules: vi.fn(async () => ['x']),
    claim: vi.fn(async () => tasks),
    heartbeat: vi.fn(async () => true),
    finish: vi.fn(async (id, status) => status),
    sessionTasks: vi.fn(async () => waiting),
    claimSessionTask: vi.fn(async id => claimable[id] ?? null),
  };
  const actions = { executeReady: vi.fn(async () => ({ executed: 2, failed: 0 })) };
  const clock = new Date('2026-11-02T12:00:00Z');
  const scheduler = agentScheduler({ store, handlers, actions, enabled: true, now: () => clock, log: line => logs.push(line), ...options });
  return { store, actions, scheduler, logs, clock };
};

describe('agent scheduler', () => {
  // AI workforce review, 2026-12-09: Settings → AI team → Most the AI team may spend a month.
  it('words the month\'s notices: news at 80%, at once when the ceiling is reached, nothing under 80% or when unread', () => {
    const month = { budgetCents: 30000, monthStart: '2026-12-01T05:00:00.000Z' };
    expect(monthNotice({ ...month, spentCents: 23999 })).toBeNull();
    expect(monthNotice(null)).toBeNull();
    expect(monthNotice({ ...month, spentCents: 'lots' })).toBeNull();
    expect(monthNotice({ ...month, spentCents: 24000 })).toMatchObject({ level: 'near', severity: 'info', attention: 'update',
      dedupeKey: 'agents:month-budget:2026-12:near:30000', subject: 'The AI team has used 80% of this month\'s AI budget' });
    const reached = monthNotice({ ...month, spentCents: 30012.5 });
    expect(reached).toMatchObject({ level: 'reached', severity: 'warning', attention: 'now', dedupeKey: 'agents:month-budget:2026-12:reached:30000' });
    expect(reached.body).toContain('$300.13 on AI in December 2026, its ceiling of $300.00');
    expect(reached.body).toContain('Settings → AI team → Most the AI team may spend a month');
    // A raised ceiling is a new ceiling: reaching it again is told again.
    expect(monthNotice({ ...month, budgetCents: 50000, spentCents: 50000 }).dedupeKey).toBe('agents:month-budget:2026-12:reached:50000');
  });

  it('reads the month at most every ten minutes, tells each notice once, and prunes old tasks at most hourly', async () => {
    const notifier = { send: vi.fn(async () => [{ delivery: 'held' }]) };
    let at = new Date('2026-12-20T15:00:00Z');
    const { scheduler, store } = fixture({ notifier, now: () => at });
    store.teamBudget = vi.fn(async () => ({ budgetCents: 30000, spentCents: 25000, monthStart: '2026-12-01T05:00:00.000Z' }));
    store.pruneTasks = vi.fn(async () => 0);
    await scheduler.tick();
    await scheduler.tick();
    expect(store.teamBudget).toHaveBeenCalledTimes(1);
    expect(store.pruneTasks).toHaveBeenCalledTimes(1);
    expect(store.pruneTasks).toHaveBeenCalledWith(500);
    expect(notifier.send).toHaveBeenCalledTimes(1);
    expect(notifier.send.mock.calls[0][0]).toMatchObject({ attention: 'update', dedupeKey: 'agents:month-budget:2026-12:near:30000' });
    at = new Date(at.getTime() + 11 * 60_000);
    await scheduler.tick();
    expect(store.teamBudget).toHaveBeenCalledTimes(2);
    expect(notifier.send).toHaveBeenCalledTimes(1);
    expect(store.pruneTasks).toHaveBeenCalledTimes(1);
    store.teamBudget.mockResolvedValue({ budgetCents: 30000, spentCents: 30000, monthStart: '2026-12-01T05:00:00.000Z' });
    at = new Date(at.getTime() + 60 * 60_000);
    await scheduler.tick();
    expect(notifier.send).toHaveBeenCalledTimes(2);
    expect(notifier.send.mock.calls[1][0]).toMatchObject({ severity: 'warning', attention: 'now' });
    expect(store.pruneTasks).toHaveBeenCalledTimes(2);
  });

  it('runs a handler as the attempt its task was claimed under', async () => {
    const seen = [];
    const { scheduler } = fixture({ tasks: [task({ id: 't7', attempts: 3 })], handlers: { 'probe.sweep': async () => {
      await Promise.resolve();
      seen.push([attemptFor('t7'), attemptFor('t8')]);
      return {};
    } } });
    await scheduler.tick();
    expect(seen).toEqual([[3, null]]);
    expect(attemptFor('t7')).toBeNull();
  });

  // Review of November 29, 2026 (AI team runtime 2): housekeeping settles a post cut off mid-flight as failed instead of running it again,
  // and the owner is told to look before approving it again.
  it('tells the owner about each social action housekeeping settled as unconfirmed', async () => {
    const notifier = { send: vi.fn(async () => [{ delivery: 'sent' }]) };
    const { scheduler, store } = fixture({ notifier });
    store.maintenance.mockResolvedValueOnce({ unconfirmedActions: [
      { id: 'a1', kind: 'social.post', agentKey: 'social_manager', taskId: 't9', platform: 'facebook' },
      { id: 'a2', kind: 'social.campaign_create', agentKey: 'social_manager', taskId: 't9', platform: 'linkedin' },
    ] });
    await scheduler.tick();
    expect(notifier.send).toHaveBeenCalledTimes(2);
    expect(notifier.send.mock.calls[0][0]).toMatchObject({ severity: 'warning', dedupeKey: 'social:unconfirmed:a1', subject: 'Check Meta before trying a social action again' });
    expect(notifier.send.mock.calls[1][0].body).toContain('a new campaign');
    // A housekeeping answer from a database without the change says nothing.
    await scheduler.tick();
    expect(notifier.send).toHaveBeenCalledTimes(2);
  });

  it('does nothing unless it is enabled with exactly true', async () => {
    for (const enabled of [false, undefined, 'true', 1]) {
      const { scheduler, store } = fixture({ enabled });
      expect(await scheduler.tick()).toMatchObject({ skipped: true });
      expect(store.maintenance).not.toHaveBeenCalled();
      expect(store.claim).not.toHaveBeenCalled();
    }
  });

  it('keeps house, fires only the kinds it can handle, claims, runs and drains approved actions', async () => {
    const probe = vi.fn(async () => ({ result: { checked: 4 } }));
    const { scheduler, store, actions } = fixture({ tasks: [task()], handlers: { 'probe.sweep': probe, 'brief.daily': async () => ({}), 'not.a.function': 'x' } });
    const summary = await scheduler.tick();
    expect(store.maintenance).toHaveBeenCalledTimes(1);
    expect(store.fireSchedules).toHaveBeenCalledWith(['brief.daily', 'probe.sweep']);
    expect(store.claim).toHaveBeenCalledWith(3, 600);
    expect(probe).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(store.finish).toHaveBeenCalledWith('t1', 'done', { result: { checked: 4 }, errorCode: null, retryAt: null, attempt: 1 });
    expect(actions.executeReady).toHaveBeenCalledTimes(1);
    expect(summary).toMatchObject({ skipped: false, fired: 1, claimed: 1, executedActions: 2 });
  });

  it('passes a handler outcome on to the database', async () => {
    const retryAt = new Date('2026-11-02T13:00:00Z');
    for (const outcome of [
      { status: 'awaiting_approval', result: { proposed: 1 } },
      { status: 'awaiting_session' },
      { status: 'queued', errorCode: 'bridge_unavailable', retryAt },
      { status: 'failed', errorCode: 'bad_input' },
    ]) {
      const { scheduler, store } = fixture({ tasks: [task()], handlers: { 'probe.sweep': async () => outcome } });
      await scheduler.tick();
      expect(store.finish).toHaveBeenCalledWith('t1', outcome.status, { result: outcome.result ?? null, errorCode: outcome.errorCode ?? null, retryAt: outcome.retryAt ?? null, attempt: 1 });
    }
  });

  it('quotes the attempt a task was claimed under whenever it extends or ends it, so a superseded worker cannot touch the newer attempt', async () => {
    vi.useFakeTimers();
    try {
      let release;
      const { scheduler, store } = fixture({ tasks: [task({ attempts: 3 })], handlers: { 'probe.sweep': () => new Promise(resolve => { release = resolve; }) }, heartbeatMs: 1000 });
      const tick = scheduler.tick();
      await vi.advanceTimersByTimeAsync(1100);
      release({ result: { late: true } });
      await tick;
      expect(store.heartbeat).toHaveBeenCalledWith('t1', 600, 3);
      expect(store.finish).toHaveBeenCalledWith('t1', 'done', expect.objectContaining({ attempt: 3 }));
    } finally { vi.useRealTimers(); }
    const failing = fixture({ tasks: [task({ attempts: 2 })], handlers: { 'probe.sweep': async () => { throw new Error('x'); } } });
    await failing.scheduler.tick();
    expect(failing.store.finish).toHaveBeenCalledWith('t1', 'queued', expect.objectContaining({ attempt: 2 }));
  });

  it('treats an unsupported outcome as a failure to retry, not as done', async () => {
    const { scheduler, store } = fixture({ tasks: [task()], handlers: { 'probe.sweep': async () => ({ status: 'sideways' }) } });
    await scheduler.tick();
    expect(store.finish).toHaveBeenCalledWith('t1', 'queued', expect.objectContaining({ errorCode: 'invalid_outcome' }));
  });

  it('retries a provider outage with a doubling backoff, capped', async () => {
    const outage = Object.assign(new Error('Overloaded'), { transient: true });
    for (const [attempts, minutes] of [[1, 5], [2, 10], [3, 20], [4, 30], [5, 30]]) {
      const { scheduler, store, clock } = fixture({ tasks: [task({ attempts })], handlers: { 'probe.sweep': async () => { throw outage; } } });
      await scheduler.tick();
      expect(store.finish).toHaveBeenCalledWith('t1', 'queued', { errorCode: 'provider_outage', retryAt: new Date(clock.getTime() + minutes * 60_000), attempt: attempts });
    }
  });

  it('retries another failure twice, then stops', async () => {
    const broken = async () => { throw new Error('boom'); };
    const early = fixture({ tasks: [task({ attempts: 2 })], handlers: { 'probe.sweep': broken } });
    await early.scheduler.tick();
    expect(early.store.finish).toHaveBeenCalledWith('t1', 'queued', expect.objectContaining({ errorCode: 'handler_error' }));
    const last = fixture({ tasks: [task({ attempts: 3 })], handlers: { 'probe.sweep': broken } });
    await last.scheduler.tick();
    expect(last.store.finish).toHaveBeenCalledWith('t1', 'failed', { errorCode: 'handler_error', retryAt: null, attempt: 3 });
  });

  it('keeps a handler\'s own error code and replaces database codes with a safe one', async () => {
    const named = fixture({ tasks: [task()], handlers: { 'probe.sweep': async () => { throw Object.assign(new Error('x'), { code: 'ai_not_configured' }); } } });
    await named.scheduler.tick();
    expect(named.store.finish).toHaveBeenCalledWith('t1', 'queued', expect.objectContaining({ errorCode: 'ai_not_configured' }));
    const database = fixture({ tasks: [task()], handlers: { 'probe.sweep': async () => { throw Object.assign(new Error('x'), { code: '40001' }); } } });
    await database.scheduler.tick();
    expect(database.store.finish).toHaveBeenCalledWith('t1', 'queued', expect.objectContaining({ errorCode: 'handler_error' }));
  });

  it('never logs an error message, only which task failed and why', async () => {
    const { scheduler, logs } = fixture({ tasks: [task()], handlers: { 'probe.sweep': async () => { throw new Error('Patient Jane Doe asked about her medication'); } } });
    await scheduler.tick();
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0])).toEqual({ event: 'hub_agent_task_error', task_id: 't1', agent: 'platform_engineer', kind: 'probe.sweep', code: 'handler_error', transient: false, attempts: 1 });
    expect(logs.join()).not.toMatch(/Jane|medication/);
  });

  it('stops a handler that never finishes so the clock cannot jam', async () => {
    let aborted = false;
    const hang = (_task, { signal }) => new Promise(() => { signal.addEventListener('abort', () => { aborted = true; }); });
    const { scheduler, store } = fixture({ tasks: [task()], handlers: { 'probe.sweep': hang }, taskTimeoutMs: 20 });
    await scheduler.tick();
    expect(aborted).toBe(true);
    expect(store.finish).toHaveBeenCalledWith('t1', 'queued', expect.objectContaining({ errorCode: 'task_timeout' }));
    expect(await scheduler.tick()).toMatchObject({ skipped: false });
  });

  it('fails a task whose kind has no handler', async () => {
    const { scheduler, store, logs } = fixture({ tasks: [task({ kind: 'mystery.kind' })] });
    await scheduler.tick();
    expect(store.finish).toHaveBeenCalledWith('t1', 'failed', { errorCode: 'no_handler', attempt: 1 });
    expect(JSON.parse(logs[0])).toMatchObject({ event: 'hub_agent_task_error', kind: 'mystery.kind', code: 'no_handler' });
  });

  it('extends the lease while a handler is still working', async () => {
    const slow = () => new Promise(resolve => setTimeout(() => resolve({}), 70));
    const { scheduler, store } = fixture({ tasks: [task()], handlers: { 'probe.sweep': slow }, heartbeatMs: 15 });
    await scheduler.tick();
    expect(store.heartbeat.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(store.heartbeat).toHaveBeenCalledWith('t1', 600, 1);
  });

  it('stops a task whose heartbeat says it is no longer running, and tells the handler', async () => {
    // The owner cancelled it, or another worker took it over: the database answers false to the heartbeat.
    let signalled = false;
    const work = (_task, { signal }) => new Promise(() => { signal.addEventListener('abort', () => { signalled = true; }); });
    const { scheduler, store, logs } = fixture({ tasks: [task()], handlers: { 'probe.sweep': work }, heartbeatMs: 10 });
    store.heartbeat.mockResolvedValue(false);
    const started = Date.now();
    const outcome = await scheduler.tick();
    expect(Date.now() - started).toBeLessThan(2000);
    expect(signalled).toBe(true);
    expect(JSON.parse(logs[0])).toMatchObject({ event: 'hub_agent_task_error', code: 'task_cancelled', transient: false });
    // Its own finish is quoted with its attempt, so the database ignores it for a task it no longer owns.
    expect(store.finish).toHaveBeenCalledWith('t1', 'queued', expect.objectContaining({ errorCode: 'task_cancelled', attempt: 1 }));
    expect(outcome.results).toHaveLength(1);
  });

  it('keeps going when a heartbeat fails or says the task is still running', async () => {
    const slow = () => new Promise(resolve => setTimeout(() => resolve({ result: { ok: true } }), 60));
    for (const answer of [true, undefined, new Error('database blip')]) {
      const { scheduler, store } = fixture({ tasks: [task()], handlers: { 'probe.sweep': slow }, heartbeatMs: 10 });
      if (answer instanceof Error) store.heartbeat.mockRejectedValue(answer); else store.heartbeat.mockResolvedValue(answer);
      await scheduler.tick();
      expect(store.finish, String(answer)).toHaveBeenCalledWith('t1', 'done', expect.objectContaining({ result: { ok: true } }));
    }
  });

  it('lets the next tick run beside a slow task, claiming only the room left under the tasks allowed at once', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let limit = 3;
    const { scheduler, store } = fixture({ tasks: [task()], handlers: { 'probe.sweep': () => gate }, claimLimit: () => limit });
    const first = scheduler.tick();
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(scheduler.running).toBe(1);
    store.claim.mockResolvedValueOnce([]);
    expect(await scheduler.tick()).toMatchObject({ skipped: false, claimed: 0 });
    expect(store.claim).toHaveBeenLastCalledWith(2, 600);
    // With one task allowed at once, a tick beside a running task claims nothing.
    limit = 1;
    const calls = store.claim.mock.calls.length;
    expect(await scheduler.tick()).toMatchObject({ skipped: false, claimed: 0 });
    expect(store.claim).toHaveBeenCalledTimes(calls);
    release({});
    await first;
    expect(scheduler.running).toBe(0);
  });

  it('never claims in two ticks at once', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const { scheduler, store } = fixture({ tasks: [task()] });
    store.fireSchedules.mockImplementationOnce(() => gate);
    const first = scheduler.tick();
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(await scheduler.tick()).toMatchObject({ skipped: true });
    release([]);
    await first;
    expect(store.claim).toHaveBeenCalledTimes(1);
  });

  it('lets one failing step fail alone', async () => {
    const { scheduler, store, logs } = fixture({ tasks: [task()], handlers: { 'probe.sweep': async () => ({}) } });
    store.maintenance.mockRejectedValue(Object.assign(new Error('db down'), { code: '57014' }));
    store.fireSchedules.mockRejectedValue(new Error('db down'));
    const summary = await scheduler.tick();
    expect(summary).toMatchObject({ fired: 0, claimed: 1 });
    expect(store.finish).toHaveBeenCalledWith('t1', 'done', expect.any(Object));
    expect(logs.map(line => JSON.parse(line).step)).toEqual(['maintenance', 'fire']);
    expect(logs.join()).not.toContain('db down');
  });

  // Review of November 28, C5: a step that kept failing was swallowed here, so its tick never failed and nobody was told.
  it('counts a failing step as a background failure and clears it when the step works again', async () => {
    const failures = { failed: vi.fn(async () => {}), cleared: vi.fn(async () => {}) };
    const { scheduler, store } = fixture({ failures });
    store.maintenance.mockRejectedValueOnce(Object.assign(new Error('db down'), { code: '57014' }));
    await scheduler.tick();
    expect(failures.failed).toHaveBeenCalledWith('agents.maintenance', "The AI team's housekeeping", expect.objectContaining({ code: '57014' }), { quiet: true });
    expect(failures.cleared).toHaveBeenCalledWith('agents.fire');
    await scheduler.tick();
    expect(failures.cleared).toHaveBeenCalledWith('agents.maintenance');
  });

  it('runs claimed tasks side by side', async () => {
    const order = [];
    const handler = async current => { order.push(`start ${current.id}`); await new Promise(resolve => setTimeout(resolve, 20)); order.push(`end ${current.id}`); return {}; };
    const { scheduler } = fixture({ tasks: [task({ id: 'a' }), task({ id: 'b' })], handlers: { 'probe.sweep': handler } });
    await scheduler.tick();
    expect(order.slice(0, 2)).toEqual(['start a', 'start b']);
  });

  it('never gives the tick a session: handlers see only the signal and the clock', async () => {
    const seen = [];
    const { scheduler } = fixture({ tasks: [task({ id: 'a' }), task({ id: 'b' })], handlers: { 'probe.sweep': async (_task, context) => { seen.push(Object.keys(context).sort()); return {}; } } });
    await scheduler.tick();
    expect(seen).toEqual([['now', 'signal'], ['now', 'signal']]);
  });
});

describe('work that waits for the owner\'s session', () => {
  const sessionToken = 'S'.repeat(43);
  const imported = id => task({ id, agentKey: 'support_concierge', kind: 'import.advisors', requiresSession: true });
  const waitingItem = (id, kind = 'import.advisors') => ({ id, agentKey: 'support_concierge', kind, priority: 5, createdAt: '2026-11-02T12:00:00Z' });

  it('claims what is waiting and runs it with the session, answering before the work finishes', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const handler = vi.fn(async () => { await gate; return { result: { created: 3 } }; });
    const { scheduler, store } = fixture({ handlers: { 'import.advisors': handler }, waiting: [waitingItem('s1')], claimable: { s1: imported('s1') } });
    const run = await scheduler.runWaiting({ sessionToken });
    expect(run).toMatchObject({ skipped: false, started: 1 });
    expect(store.claimSessionTask).toHaveBeenCalledWith('s1', 600);
    expect(store.finish).not.toHaveBeenCalled();
    release();
    await run.done;
    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ id: 's1' }), expect.objectContaining({ sessionToken, signal: expect.any(AbortSignal) }));
    expect(store.finish).toHaveBeenCalledWith('s1', 'done', { result: { created: 3 }, errorCode: null, retryAt: null, attempt: 1 });
  });

  it('gives the session only to a task that is marked as needing it', async () => {
    const seen = [];
    const handler = async (_task, context) => { seen.push(Object.keys(context).sort()); return {}; };
    const plain = task({ id: 's2', agentKey: 'support_concierge', kind: 'import.advisors', requiresSession: false });
    const { scheduler } = fixture({ handlers: { 'import.advisors': handler }, waiting: [waitingItem('s1'), waitingItem('s2')], claimable: { s1: imported('s1'), s2: plain } });
    await (await scheduler.runWaiting({ sessionToken })).done;
    expect(seen.sort()).toEqual([['now', 'sessionToken', 'signal'], ['now', 'signal']]);
  });

  it('claims only kinds it can handle, only the ids asked for, and no more than the limit', async () => {
    const handler = vi.fn(async () => ({}));
    const waiting = [waitingItem('a', 'mystery.kind'), waitingItem('b'), waitingItem('c'), waitingItem('d'), waitingItem('e')];
    const claimable = Object.fromEntries(['b', 'c', 'd', 'e'].map(id => [id, imported(id)]));
    const { scheduler, store } = fixture({ handlers: { 'import.advisors': handler }, waiting, claimable });
    expect((await scheduler.runWaiting({ sessionToken, limit: 2 })).started).toBe(2);
    expect(store.claimSessionTask.mock.calls.map(call => call[0])).toEqual(['b', 'c']);
    store.claimSessionTask.mockClear();
    expect((await scheduler.runWaiting({ sessionToken, only: ['d'] })).started).toBe(1);
    expect(store.claimSessionTask.mock.calls.map(call => call[0])).toEqual(['d']);
    store.claimSessionTask.mockClear();
    // Even an absurd limit stops at five, and the unhandled kind is never claimed.
    await scheduler.runWaiting({ sessionToken, limit: 99 });
    expect(store.claimSessionTask.mock.calls.map(call => call[0])).toEqual(['b', 'c', 'd', 'e']);
  });

  it('claims a task the owner just asked for even when twenty older ones are waiting ahead of it', async () => {
    const handler = vi.fn(async () => ({}));
    const crowd = Array.from({ length: 20 }, (_, index) => waitingItem(`old-${index}`));
    const { scheduler, store } = fixture({ handlers: { 'import.advisors': handler }, waiting: crowd, claimable: { fresh: imported('fresh') } });
    const run = await scheduler.runWaiting({ sessionToken, only: ['fresh'] });
    expect(run.started).toBe(1);
    expect(store.claimSessionTask.mock.calls.map(call => call[0])).toEqual(['fresh']);
    expect(store.sessionTasks).not.toHaveBeenCalled();
    await run.done;
    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ id: 'fresh' }), expect.anything());
  });

  it('fails visibly, as no_handler, a named task whose kind this server cannot run', async () => {
    const { scheduler, store } = fixture({ handlers: { 'import.advisors': async () => ({}) }, claimable: { odd: task({ id: 'odd', kind: 'mystery.kind', requiresSession: true }) } });
    const run = await scheduler.runWaiting({ sessionToken, only: ['odd'] });
    await run.done;
    // The attempt number the control plane hardening adds to every finish is not what this test is about, so it is not pinned here.
    expect(store.finish).toHaveBeenCalledWith('odd', 'failed', expect.objectContaining({ errorCode: 'no_handler' }));
  });

  it('skips a task another caller claimed first, so a double click runs nothing twice', async () => {
    const handler = vi.fn(async () => ({}));
    const { scheduler, store } = fixture({ handlers: { 'import.advisors': handler }, waiting: [waitingItem('s1')], claimable: {} });
    const run = await scheduler.runWaiting({ sessionToken });
    expect(run.started).toBe(0);
    await run.done;
    expect(handler).not.toHaveBeenCalled();
    expect(store.finish).not.toHaveBeenCalled();
  });

  it('does nothing when switched off, and insists on a session token', async () => {
    const off = fixture({ enabled: false, handlers: { 'import.advisors': async () => ({}) }, waiting: [waitingItem('s1')] });
    expect(await off.scheduler.runWaiting({ sessionToken })).toMatchObject({ skipped: true, started: 0 });
    expect(off.store.sessionTasks).not.toHaveBeenCalled();
    const { scheduler } = fixture({ handlers: { 'import.advisors': async () => ({}) } });
    for (const bad of [undefined, '', 42]) await expect(scheduler.runWaiting({ sessionToken: bad })).rejects.toThrow(TypeError);
  });

  it('refuses to store a result that carries the session token', async () => {
    const { scheduler, store, logs } = fixture({ handlers: { 'import.advisors': async () => ({ result: { echoed: sessionToken } }) }, waiting: [waitingItem('s1')], claimable: { s1: imported('s1') } });
    await (await scheduler.runWaiting({ sessionToken })).done;
    expect(store.finish).toHaveBeenCalledTimes(1);
    expect(store.finish).toHaveBeenCalledWith('s1', 'queued', expect.objectContaining({ errorCode: 'secret_in_result' }));
    expect(JSON.stringify(store.finish.mock.calls)).not.toContain(sessionToken);
    expect(logs.join()).not.toContain(sessionToken);
  });

  it('lets a failing task fail alone, never logging the token or the message, and never rejects', async () => {
    const boom = async () => { throw new Error(`Bearer ${sessionToken} was refused`); };
    const { scheduler, store, logs } = fixture({ handlers: { 'import.advisors': boom }, waiting: [waitingItem('s1'), waitingItem('s2')], claimable: { s1: imported('s1'), s2: imported('s2') } });
    const results = await (await scheduler.runWaiting({ sessionToken })).done;
    expect(results).toHaveLength(2);
    expect(store.finish).toHaveBeenCalledWith('s1', 'queued', expect.objectContaining({ errorCode: 'handler_error' }));
    expect(store.finish).toHaveBeenCalledWith('s2', 'queued', expect.objectContaining({ errorCode: 'handler_error' }));
    expect(logs.join()).not.toContain(sessionToken);
    expect(JSON.stringify(store.finish.mock.calls)).not.toContain(sessionToken);
  });

  it('survives a database blip while looking for waiting work', async () => {
    const { scheduler, store } = fixture({ handlers: { 'import.advisors': async () => ({}) } });
    store.sessionTasks.mockRejectedValue(new Error('db down'));
    expect(await scheduler.runWaiting({ sessionToken })).toMatchObject({ skipped: false, started: 0 });
  });
});
