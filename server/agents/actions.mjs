/**
 * Carries out actions the owner approved (or that an agent is trusted to take on its own).
 * The database hands each action to exactly one caller (agent_action_execution), so an
 * approval is executed once; the executor for an action's kind does the actual work through
 * the existing reviewed path and the database records how it went.
 *
 * An executor is `async ({ id, kind, targetKind, targetId, input, requestKey, autoApproved }, { sessionToken }) => result`.
 * It throws to report failure, and a thrown `code` (lowercase letters and underscores) is what the
 * owner's screen shows. The action's request key is the idempotency key for whatever it calls, so
 * running it twice can never send or record twice.
 *
 * Some executors act through a staff path that authorizes the owner's live session (a reply is sent
 * as the owner). Those are marked with `sessionExecutor`. They run only when a session is at hand:
 * straight after the owner approves, or when the owner presses "Run what's waiting". The background
 * drain leaves them alone, and a session action that cannot run is skipped BEFORE it is started, so
 * it stays approved instead of being stranded half way. One whose session lapsed after it was started, before
 * anything was done, is handed back to its approved state (on a database that can: see store.releaseExecution)
 * rather than recorded as failed, so signing in again and pressing the button sends it. The owner's session
 * reaches only the executors marked with `sessionExecutor`.
 */
import { linkedinFailureDetails } from './social/linkedin.mjs';
import { metaFailureDetails } from './social/meta.mjs';
const databaseCode = /^[a-z][a-z_]{0,59}$/;
const codeOf = error => (databaseCode.test(error?.code ?? '') ? error.code : 'executor_error');

/** Incident records have no effect beyond the record itself: the on-call agent tells the owner separately. */
export const recordOnlyExecutors = Object.freeze({
  'incident.open': async () => ({ recorded: true }),
  'incident.resolve': async () => ({ recorded: true }),
});

/** Marks an executor that needs the owner's live session. */
export const sessionExecutor = executor => Object.assign(executor, { requiresSession: true });

/**
 * A social post that failed tells the owner (review of November 28, 2026, A1): nine posts failed in the fortnight before, Meta's
 * meta_invalid_request among them, and only the two LinkedIn token refusals said so (their own email brings the post to paste).
 */
const socialPostKinds = new Set(['social.post', 'social.founder_post']);
// Failures the owner hears about another way. A refused LinkedIn sign-in is one only when its paste notice actually went out
// (`error.ownerTold`, social/executor.mjs): a video, or a post while that notice is off, was told nowhere (Codex review of #331).
const toldElsewhere = new Set(['approval_required', 'action_deferred']);

export function actionExecutor({ store, executors = {}, log = line => console.warn(line), notifier = null }) {
  const needsSession = kind => executors[kind]?.requiresSession === true;
  const sessionKinds = () => Object.keys(executors).filter(needsSession);

  /**
   * Carries out one approved action. Pass its `kind` (the callers always know it) so a session action
   * with no session is skipped without being started; with a `sessionToken` it runs as the owner.
   * Returns { executed, failed, skipped, needsSession?, error? }; `error` is the failure's code.
   */
  async function executeOne(actionId, { kind = null, sessionToken = null } = {}) {
    if (kind !== null && needsSession(kind) && !sessionToken) return { executed: false, failed: false, skipped: true, needsSession: true };
    const execution = await store.beginExecution(actionId);
    if (!execution) return { executed: false, failed: false, skipped: true };
    const executor = executors[execution.kind];
    let ok = false;
    let result = null;
    if (typeof executor !== 'function') {
      result = { error: 'no_executor' };
    } else {
      try {
        // The owner's session goes only to an executor that acts as the owner; every other executor runs without one.
        result = (await executor(execution, { sessionToken: executor.requiresSession === true ? sessionToken : null })) ?? {};
        ok = true;
      } catch (error) {
        const code = codeOf(error);
        // Growth deferrals get a durable retry time, and a post held for its time slot waits until then (the store routes by kind);
        // immediately releasing them would starve later ready actions.
        // A growth email says why it waits (the send claim's status), so one over the day's cap or outside the send hours waits
        // for the next day or the next opening (20261117190000_growth_priority.sql).
        if (code === 'action_deferred'
          && await Promise.resolve(store.deferExecution?.(execution.id, execution.execution ?? null, execution.kind, typeof error?.reason === 'string' ? error.reason : null)).catch(() => false) === true) {
          return { executed: false, failed: false, skipped: true, needsSession: false };
        }
        // A session that lapsed before anything was sent waits for the owner's next press.
        if (code === 'session_required' && executor.requiresSession === true
          && await Promise.resolve(store.releaseExecution?.(execution.id, execution.execution ?? null)).catch(() => false) === true) {
          return { executed: false, failed: false, skipped: true, needsSession: true };
        }
        const details = { ...linkedinFailureDetails(error), ...metaFailureDetails(error) };
        result = { error: code, ...details };
        log(JSON.stringify({ event: 'hub_agent_action_error', action_id: execution.id, agent: execution.agentKey, kind: execution.kind, code: result.error, ...details }));
        if (socialPostKinds.has(execution.kind) && !toldElsewhere.has(code) && error?.ownerTold !== true && typeof notifier?.send === 'function') {
          const where = execution.input?.platform ? String(execution.input.platform).replace(/[^a-z]/g, '') : 'social';
          const instagram = where === 'instagram';
          const needsConnection = ['meta_token_invalid', 'meta_permission', 'meta_not_configured'].includes(code);
          const unconfirmed = code === 'social_unconfirmed' || code === 'meta_unconfirmed';
          // A provider/processing refusal is not evidence that the owner's token needs replacing.
          // Surface routine failure in the workforce's update stream; genuinely blocked access and uncertain publication need attention.
          const routineInstagram = instagram && !needsConnection && !unconfirmed;
          const instruction = instagram
            ? (needsConnection ? 'The team cannot access the account with its current connection. Review Settings → Social media; reconnect only if the access check fails.'
              : unconfirmed ? 'Publication was not confirmed. The action and diagnostic receipt are on the AI team page. Do not repost until the account has been reconciled.'
              : 'The action and diagnostic receipt are on the AI team page for investigation. No connection change or manual publication is requested.')
            : 'It is marked failed on the AI team page, with the post, so you can fix the connection (Settings → Social media) or publish it yourself.';
          await notifier.send({ severity: 'warning', attention: routineInstagram ? 'update' : 'now', agentKey: execution.agentKey ?? null, taskId: execution.taskId ?? null,
            subject: `An approved ${where === 'social' ? 'social' : where} post failed`,
            body: `An approved ${execution.kind === 'social.founder_post' ? 'post for your LinkedIn profile' : `${where} post`} could not be published (${code.replaceAll('_', ' ')}). ` + instruction,
            dedupeKey: `social:failed:${execution.id}` }).catch(() => log(JSON.stringify({ event: 'hub_social_failure_unsent', action_id: execution.id })));
        }
      }
    }
    await store.completeExecution(execution.id, ok, result, execution.execution ?? null);
    return ok ? { executed: true, failed: false, skipped: false } : { executed: false, failed: true, skipped: false, error: result.error };
  }

  /** The tick's drain: everything approved that needs no session. Session actions are counted as waiting and left alone. */
  async function executeReady(limit = 50) {
    let executed = 0;
    let failed = 0;
    let waiting = 0;
    // The database leaves the session kinds out before it limits the list, so enough waiting replies cannot hide the rest behind them.
    for (const { id, kind } of await store.readyActions(limit, { excludeKinds: sessionKinds() })) {
      if (needsSession(kind)) { waiting += 1; continue; }
      try {
        const outcome = await executeOne(id, { kind });
        if (outcome.executed) executed += 1;
        if (outcome.failed) failed += 1;
      } catch (error) {
        log(JSON.stringify({ event: 'hub_agent_action_step_error', action_id: id, code: codeOf(error) }));
      }
    }
    return { executed, failed, waiting };
  }

  /** Approved actions that are waiting for the owner's session: { id, kind } for each. */
  async function sessionActions(limit = 50) {
    const kinds = sessionKinds();
    if (kinds.length === 0) return [];
    return (await store.readyActions(limit, { kinds })).filter(item => needsSession(item.kind)).map(({ id, kind }) => ({ id, kind }));
  }

  /** Carries those out one at a time with the owner's session. Never rejects. */
  async function executeSessionActions(list, { sessionToken }) {
    let executed = 0;
    let failed = 0;
    for (const { id, kind } of list) {
      try {
        const outcome = await executeOne(id, { kind, sessionToken });
        if (outcome.executed) executed += 1;
        if (outcome.failed) failed += 1;
      } catch (error) {
        log(JSON.stringify({ event: 'hub_agent_action_step_error', action_id: id, code: codeOf(error) }));
      }
    }
    return { executed, failed };
  }

  return { executeOne, executeReady, sessionActions, executeSessionActions };
}
