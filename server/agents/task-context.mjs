import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Which task attempt the code now running works for (review of November 29, 2026, R5). The scheduler runs each handler inside
 * `runForTask`, so everything the handler awaits, model calls and store calls included, sees the task's id and the attempt it was
 * claimed under. The store quotes that attempt when it proposes an action for the same task (platform.agents.pause-and-ceiling.v1),
 * and the database refuses a proposal from an attempt the task has moved past: a handler that timed out and kept running can no
 * longer add work under its retry. Code outside a handler (the action executor, routes) has no attempt and proposes as before.
 */
const storage = new AsyncLocalStorage();

/** Runs `work` as the given attempt of the task. */
export function runForTask(task, work) {
  const attempt = Number.isInteger(task?.attempts) && task.attempts > 0 ? task.attempts : null;
  return storage.run(Object.freeze({ taskId: task?.id ?? null, attempt }), work);
}

/** The attempt of `taskId` the current code runs for, or null outside that task's handler. */
export function attemptFor(taskId) {
  const current = storage.getStore();
  return current && taskId && current.taskId === taskId ? current.attempt : null;
}
