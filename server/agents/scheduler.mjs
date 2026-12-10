import { live } from '../live.mjs';
import { runForTask } from './task-context.mjs';
/**
 * The AI team's clock. One tick, once a minute: housekeeping, turn due schedules into tasks,
 * claim a few tasks under a lease, run each through its handler, and carry out any approved
 * action. The database owns every rule (which agent is active, leases, retries, idempotency);
 * this module only decides what a handler's outcome means and when to try again.
 *
 * A handler is `async (task, { signal, now }) => outcome`, where an outcome is
 * `{ status?, result?, errorCode?, retryAt? }` and status is one of done (the default),
 * awaiting_approval, awaiting_session, queued (try again at retryAt) or failed. A handler
 * that throws is retried with a doubling backoff, except that an error that is not marked
 * `transient` stops after the third attempt. Only task kinds with a handler are scheduled,
 * so a schedule seeded ahead of its code waits instead of failing every interval.
 *
 * Work that reads another application needs the owner's live SMS session, so it never runs on
 * the tick. Its tasks wait (awaiting_session) until the owner asks for them from the Team
 * screen; runWaiting then claims them and runs the same handlers with `sessionToken` in the
 * context. The token reaches only the handlers of tasks marked requiresSession, and a result
 * that contains it is refused before it can be stored.
 */
const outcomes = new Set(['done', 'awaiting_approval', 'awaiting_session', 'queued', 'failed']);
const databaseCode = /^[a-z][a-z_]{0,59}$/;
const codeOf = error => (databaseCode.test(error?.code ?? '') ? error.code : error?.transient === true ? 'provider_outage' : 'handler_error');

/** The scheduler's steps as the owner reads them in an alert. */
const stepLabels = Object.freeze({
  finish: 'Recording the AI team\'s task results', actions: 'Carrying out approved AI team actions', maintenance: 'The AI team\'s housekeeping',
  fire: 'Starting the AI team\'s scheduled tasks', claim: 'Claiming the AI team\'s tasks', session_tasks: 'Reading the tasks you started',
  session_claim: 'Starting a task you started', month: 'Reading the AI team\'s spend this month', prune: 'Removing old AI team tasks',
});

const dollars = cents => `$${(Math.max(Number(cents) || 0, 0) / 100).toFixed(2)}`;
const easternMonth = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'long' });
const monthKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit' });

/**
 * The owner's notices about the team's month (Settings → AI team → Most the AI team may spend a month): one at 80%, held for the end-of-day
 * summary, and one when the ceiling is reached, at once. Null while under 80% or when the month cannot be read.
 */
export function monthNotice(month) {
  const budget = Number(month?.budgetCents), spent = Number(month?.spentCents), start = new Date(month?.monthStart ?? NaN);
  if (!Number.isFinite(budget) || budget <= 0 || !Number.isFinite(spent) || Number.isNaN(start.getTime())) return null;
  const level = spent >= budget ? 'reached' : spent >= budget * 0.8 ? 'near' : null;
  if (!level) return null;
  const name = easternMonth.format(start), setting = 'Settings → AI team → Most the AI team may spend a month';
  return level === 'reached'
    ? { level, severity: 'warning', attention: 'now', dedupeKey: `agents:month-budget:${monthKey.format(start)}:reached:${budget}`,
      subject: 'The AI team has reached this month\'s AI budget',
      body: `The AI team has spent ${dollars(spent)} on AI in ${name}, its ceiling of ${dollars(budget)}. No agent makes another AI call until the month ends, `
        + `unless you raise ${setting}. Work that needs no AI call goes on.` }
    : { level, severity: 'info', attention: 'update', dedupeKey: `agents:month-budget:${monthKey.format(start)}:near:${budget}`,
      subject: 'The AI team has used 80% of this month\'s AI budget',
      body: `The AI team has spent ${dollars(spent)} on AI in ${name}, of its ${dollars(budget)} ceiling. Once it reaches ${dollars(budget)}, no agent makes another AI call `
        + `until the month ends. Nothing is needed from you; to allow more, raise ${setting}.` };
}

export function agentScheduler({
  store, handlers = {}, actions = null, enabled = false, leaseSeconds = 600, claimLimit = 3, maxConcurrent = 10, heartbeatMs = 60_000,
  // Ten minutes (four until December 2, 2026): one model call may now take three minutes, or five when it asks to (the top model at
  // high effort thinks before it writes), and a handler makes up to three in a row. The lease is renewed every minute while it works.
  taskTimeoutMs = 10 * 60_000, retryDelayMs = 5 * 60_000, maxRetryDelayMs = 30 * 60_000, maxPermanentAttempts = 3,
  now = () => new Date(), log = line => console.warn(line), failures = null, notifier = null,
  // How often the month's spend is read for its notices, and how often old tasks are pruned (platform.agents.pause-and-ceiling.v1).
  monthCheckMs = 10 * 60_000, pruneEveryMs = 60 * 60_000,
}) {
  // Claiming is one at a time; running is not. Tasks a tick started keep running while the next ticks claim more, up to the number of
  // tasks allowed at once (Settings → AI team → Tasks at once, `claimLimit`), so one slow task no longer holds up the whole team.
  let claiming = false, draining = false;
  const inFlight = new Set();
  const capacity = () => { const value = Number(live(claimLimit)); return Number.isInteger(value) ? Math.min(Math.max(value, 1), maxConcurrent) : 3; };
  // "Run the AI team" (Settings → AI team); `enabled` may be a function, read on every tick.
  const active = () => live(enabled) === true;
  const kinds = () => Object.keys(handlers).filter(kind => typeof handlers[kind] === 'function').sort();
  const backoff = attempts => Math.min(retryDelayMs * 2 ** Math.max(attempts - 1, 0), maxRetryDelayMs);

  // One failing step must not stop the others: a database blip during housekeeping still lets claimed work run.
  // A step that keeps failing tells the owner (server/background-failures.mjs; review of November 28, C5): the scheduler swallows a
  // step's error so the others still run, so its tick never failed and nobody was told.
  async function guarded(step, work) {
    let result;
    try { result = await work(); } catch (error) {
      log(JSON.stringify({ event: 'hub_agent_step_error', step, code: codeOf(error) }));
      await Promise.resolve(failures?.failed?.(`agents.${step}`, stepLabels[step] ?? `The AI team's ${step} step`, error, { quiet: true })).catch(() => {});
      return undefined;
    }
    await Promise.resolve(failures?.cleared?.(`agents.${step}`)).catch(() => {});
    return result;
  }

  async function execute(task, context = {}) {
    const handler = handlers[task.kind];
    if (typeof handler !== 'function') {
      log(JSON.stringify({ event: 'hub_agent_task_error', task_id: task.id, agent: task.agentKey, kind: task.kind, code: 'no_handler', transient: false, attempts: task.attempts }));
      await guarded('finish', () => store.finish(task.id, 'failed', { errorCode: 'no_handler', attempt: task.attempts }));
      return { id: task.id, status: 'failed' };
    }
    const controller = new AbortController();
    // The heartbeat is also how a worker learns that the task is no longer its own: the owner cancelled it, or another worker took it over
    // after the lease lapsed. It stops waiting at once and tells the handler (its signal), so one that honors the signal stops sending
    // alerts or making model calls for work nobody wants any more. The database leaves a cancelled or taken-over task as it is.
    let release;
    const gone = new Promise((_, reject) => { release = reject; });
    gone.catch(() => {});
    const beat = setInterval(() => {
      store.heartbeat(task.id, leaseSeconds, task.attempts).then(alive => {
        if (alive !== false) return;
        controller.abort();
        release(Object.assign(new Error('The agent task is no longer running.'), { code: 'task_cancelled' }));
      }, () => {});
    }, heartbeatMs);
    beat.unref?.();
    let timer;
    try {
      const outcome = await Promise.race([
        // The handler runs as this attempt of the task, so a proposal it makes after the task was handed out again is refused.
        Promise.resolve().then(() => runForTask(task, () => handler(task, { signal: controller.signal, now, ...context }))),
        gone,
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(Object.assign(new Error('The agent task timed out.'), { code: 'task_timeout', transient: true }));
          }, taskTimeoutMs);
          timer.unref?.();
        }),
      ]);
      const status = outcome?.status ?? 'done';
      if (!outcomes.has(status)) throw Object.assign(new Error('The handler returned an unsupported outcome.'), { code: 'invalid_outcome' });
      // The owner's session token is borrowed for the run, never kept: a result carrying it is not stored.
      if (context.sessionToken && JSON.stringify(outcome ?? null).includes(context.sessionToken)) throw Object.assign(new Error('The handler returned a session secret.'), { code: 'secret_in_result' });
      const final = await store.finish(task.id, status, {
        result: outcome?.result ?? null, errorCode: outcome?.errorCode ?? null, retryAt: outcome?.retryAt ?? null, attempt: task.attempts,
      });
      return { id: task.id, status: final };
    } catch (error) {
      const transient = error?.transient === true;
      const code = codeOf(error);
      // Provenance only: which task failed and why, never a message that could carry content.
      log(JSON.stringify({ event: 'hub_agent_task_error', task_id: task.id, agent: task.agentKey, kind: task.kind, code, transient, attempts: task.attempts }));
      const giveUp = !transient && task.attempts >= maxPermanentAttempts;
      const final = await guarded('finish', () => store.finish(task.id, giveUp ? 'failed' : 'queued', {
        errorCode: code, retryAt: giveUp ? null : new Date(now().getTime() + backoff(task.attempts)), attempt: task.attempts,
      }));
      return { id: task.id, status: final ?? 'unknown' };
    } finally {
      clearInterval(beat);
      clearTimeout(timer);
    }
  }

  /**
   * A post, reply, new ad or campaign that was cut off mid-flight is settled by housekeeping as failed, never carried out again
   * (20261129130000_agent_unconfirmed_actions.sql; review of November 29, 2026, AI team runtime 2). It may or may not have happened, so the
   * owner is told to look before approving it again, under the key the executor's own "not confirmed" notice uses.
   */
  async function tellUnconfirmed(settled) {
    if (!Array.isArray(settled) || typeof notifier?.send !== 'function') return;
    for (const action of settled) {
      const where = action?.platform === 'linkedin' ? 'LinkedIn' : action?.platform ? 'Meta' : 'Meta or LinkedIn';
      const what = { 'social.reply': 'a reply', 'social.ad_create': 'a new ad', 'social.campaign_create': 'a new campaign', 'social.google_campaign': 'a new Google campaign',
        'social.founder_post': 'a post on your LinkedIn profile' }[action?.kind] ?? 'a post';
      try {
        await notifier.send({ severity: 'warning', attention: 'now', agentKey: action?.agentKey ?? null, taskId: action?.taskId ?? null,
          subject: `Check ${action?.kind === 'social.google_campaign' ? 'Google Ads' : where} before trying a social action again`,
          body: `The Hub stopped while ${what} was being carried out, so it is not known whether it happened. It is marked failed on the AI team page and won't be tried again on its own. `
            + `Look at your ${action?.kind === 'social.google_campaign' ? 'Google Ads account' : 'Page, Instagram, LinkedIn or the ads manager'} before approving it again.`,
          dedupeKey: `social:unconfirmed:${action?.id}` });
      } catch { log(JSON.stringify({ event: 'hub_agent_unconfirmed_unsent', action_id: action?.id ?? null })); }
    }
  }

  // The month's notices already given by this process (the notifier's key also keeps a restart from repeating one), and when the
  // month was last read and old tasks last pruned.
  const told = new Set();
  let monthReadAt = -Infinity, prunedAt = -Infinity;
  async function watchMonth() {
    if (typeof store.teamBudget !== 'function' || typeof notifier?.send !== 'function') return;
    const at = now().getTime();
    if (at - monthReadAt < monthCheckMs) return;
    monthReadAt = at;
    const notice = monthNotice(await guarded('month', () => store.teamBudget()));
    if (!notice || told.has(notice.dedupeKey)) return;
    try {
      await notifier.send({ severity: notice.severity, attention: notice.attention, subject: notice.subject, body: notice.body, dedupeKey: notice.dedupeKey });
      told.add(notice.dedupeKey);
    } catch { log(JSON.stringify({ event: 'hub_agent_month_notice_unsent', level: notice.level })); }
  }
  async function prune() {
    if (typeof store.pruneTasks !== 'function') return;
    const at = now().getTime();
    if (at - prunedAt < pruneEveryMs) return;
    prunedAt = at;
    await guarded('prune', () => store.pruneTasks(500));
  }

  /** Approved actions, carried out by one caller at a time. */
  async function drain() {
    if (!actions || draining) return undefined;
    draining = true;
    try { return await guarded('actions', () => actions.executeReady()); } finally { draining = false; }
  }

  /**
   * One tick: housekeeping, due schedules, and as many claimed tasks as there is room for beside those still running from earlier
   * ticks. It settles when its own tasks have finished; a tick that starts meanwhile only claims what room is left.
   */
  async function tick() {
    if (claiming || !active()) return { skipped: true, fired: 0, claimed: 0, executedActions: 0 };
    claiming = true;
    let fired, tasks = [];
    try {
      const housekeeping = await guarded('maintenance', () => store.maintenance());
      await tellUnconfirmed(housekeeping?.unconfirmedActions);
      await watchMonth();
      await prune();
      fired = await guarded('fire', () => store.fireSchedules(kinds()));
      const room = capacity() - inFlight.size;
      if (room > 0) tasks = (await guarded('claim', () => store.claim(room, leaseSeconds))) ?? [];
    } finally {
      claiming = false;
    }
    // An explicit arrow: map would pass the index as the context, and the tick never carries a session.
    const runs = tasks.map(task => {
      const run = execute(task).catch(() => ({ id: task.id, status: 'unknown' })).finally(() => inFlight.delete(run));
      inFlight.add(run);
      return run;
    });
    const results = await Promise.all(runs);
    const drained = await drain();
    return { skipped: false, fired: fired?.length ?? 0, claimed: tasks.length, executedActions: drained?.executed ?? 0, results };
  }

  /**
   * Starts the work that is waiting for the owner's session (only the task ids in `only`, when
   * given). It claims up to `limit` tasks (quick database calls, only kinds this server has a
   * handler for), then runs them side by side in the background. `started` is how many were
   * claimed; `done` settles when they have all finished
   * and never rejects, so a route can answer at once and let the work continue. The database
   * hands each task to one caller, so pressing the button twice cannot run anything twice.
   */
  async function runWaiting({ sessionToken, limit = 3, only = null } = {}) {
    if (!active()) return { skipped: true, started: 0, done: Promise.resolve([]) };
    if (typeof sessionToken !== 'string' || sessionToken.length === 0) throw new TypeError('A session token is required.');
    const handled = new Set(kinds());
    const wanted = Array.isArray(only) ? new Set(only) : null;
    // Tasks the owner named are claimed directly: they must not depend on being among the first 20 in the queue, which is
    // ordered by priority and age and can hold older waiting tasks. A named task for a kind with no handler is claimed too
    // and fails visibly as `no_handler`, which is better than sitting there unexplained.
    const waiting = wanted ? [...wanted].map(id => ({ id, kind: null })) : (await guarded('session_tasks', () => store.sessionTasks(20))) ?? [];
    const claimed = [];
    for (const item of waiting) {
      if (claimed.length >= Math.min(Math.max(limit, 1), 5)) break;
      if (!wanted && !handled.has(item.kind)) continue;
      const task = await guarded('session_claim', () => store.claimSessionTask(item.id, leaseSeconds));
      if (task) claimed.push(task);
    }
    const done = Promise.all(claimed.map(task =>
      execute(task, task.requiresSession ? { sessionToken } : {}).catch(() => ({ id: task.id, status: 'unknown' }))));
    return { skipped: false, started: claimed.length, done };
  }

  return { tick, active, kinds, runWaiting, get running() { return inFlight.size; } };
}
