/**
 * Background jobs that fail where nobody looks (review of November 28, 2026, finding C5). The Hub's timers (Stripe reconciliation,
 * the Intel price catalog sync, bulk email, AI case automation, the AI team's ticks, the Instantly opt-outs) and the AI team
 * scheduler's own steps used to write one console line when they failed, and nothing else: a catalog sync or a billing reconcile
 * could fail every tick for a day and nobody would know.
 *
 * `guard(job, label, work)` runs a tick, counts the failures in a row of each job and clears them on a success. On the third
 * failure in a row the owner is told, through the AI team's notifier (Settings → AI team: the owner's email and phone), once a job
 * a day: the job, how long it has failed, and the last error's code, never its message (an error can carry an address or a body).
 * When an alerted job works again the owner is told that too. A failure is still logged as before, by its code. A job that answers
 * its failures instead of throwing them (Stripe recovery, the catalog sync) says so through `failedWhen`.
 */
import { delivered } from './agents/notify.mjs';

export const failuresBeforeAlert = 3;

const codeOf = error => {
  const code = error?.code ?? error?.name ?? 'failed';
  return /^[A-Za-z0-9_.:-]{1,60}$/.test(String(code)) ? String(code) : 'failed';
};

export function backgroundFailures({ notify = null, now = () => new Date(), threshold = failuresBeforeAlert, log = line => console.warn(line) } = {}) {
  const jobs = new Map();
  const day = () => now().toISOString().slice(0, 10);
  // True only when the owner has the message (the notifier's own `delivered`: sent, or held for the end-of-day summary). A job fails mostly
  // when the database does, and the notifier records every alert there first, so an alert that didn't arrive is tried again at the job's
  // next failure, under the day's key (the notifier retries a failed one), and is never counted as told (review of November 29, 2026,
  // AI team runtime 4: the day went quiet, then "works again" arrived for an alert that never had).
  const tell = async message => {
    if (typeof notify !== 'function') return false;
    try {
      const results = await notify(message);
      const told = !Array.isArray(results) || results.some(delivered);
      if (!told) log(JSON.stringify({ event: 'hub_background_alert_unsent', job: message.job }));
      return told;
    } catch {
      log(JSON.stringify({ event: 'hub_background_alert_unsent', job: message.job }));
      return false;
    }
  };

  async function failed(job, label, error, { quiet = false, hint = null } = {}) {
    const code = codeOf(error);
    const at = now();
    const entry = jobs.get(job) ?? { label, failures: 0, since: at.toISOString(), toldOn: null, told: false };
    entry.label = label;
    entry.failures += 1;
    entry.lastCode = code;
    entry.lastAt = at.toISOString();
    if (entry.failures === 1) entry.since = at.toISOString();
    jobs.set(job, entry);
    if (!quiet) log(`${label} could not complete (${code}); it will retry.`);
    if (entry.failures < threshold || entry.toldOn === day()) return entry;
    const told = await tell({ job, severity: 'warning', attention: 'now', subject: `${label} keeps failing`,
      body: `${label} has failed ${entry.failures} times in a row since ${entry.since} (last error: ${code}). It keeps retrying on its own; `
        + `${hint ?? 'if it doesn\'t recover, check the Hub\'s logs on Railway for that job.'} You are told once a day while it fails, and again when it works.`,
      dedupeKey: `background:${job}:${day()}` });
    if (told) {
      entry.toldOn = day();
      entry.told = true;
    }
    return entry;
  }

  async function cleared(job) {
    const entry = jobs.get(job);
    if (!entry || entry.failures === 0) return;
    const wasTold = entry.told;
    jobs.set(job, { ...entry, failures: 0, told: false, recoveredAt: now().toISOString() });
    if (wasTold) {
      await tell({ job, severity: 'info', attention: 'update', subject: `${entry.label} works again`,
        body: `${entry.label} completed again after ${entry.failures} failures in a row (since ${entry.since}).`,
        dedupeKey: `background:${job}:recovered:${now().toISOString()}` });
    }
  }

  /**
   * Runs one tick of a job; a failure is counted and answered with undefined, never thrown. `hint` says where to look.
   * `failedWhen(result)` is for a job that reports failures in what it returns instead of throwing them (Stripe recovery answers
   * how many operations failed, the catalog sync `ok: false`): it names the failure's code, or answers nothing for a tick that
   * worked. Such a tick is counted like a thrown failure and its result still returned (Codex review of #331).
   */
  async function guard(job, label, work, { hint = null, failedWhen = null } = {}) {
    let result;
    try { result = await work(); } catch (error) { await failed(job, label, error, { hint }); return undefined; }
    let code = null;
    if (typeof failedWhen === 'function') {
      try { code = failedWhen(result) || null; } catch { code = 'failed'; }
    }
    if (code) await failed(job, label, { code }, { hint });
    else await cleared(job);
    return result;
  }

  return {
    guard, failed, cleared,
    /** Each job that has failed since the process started: { job, label, failures, since, lastCode, lastAt }. */
    state: () => [...jobs].map(([job, entry]) => ({ job, label: entry.label, failures: entry.failures, since: entry.since,
      lastCode: entry.lastCode ?? null, lastAt: entry.lastAt ?? null, recoveredAt: entry.recoveredAt ?? null })),
  };
}
