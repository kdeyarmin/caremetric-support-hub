/**
 * Opt-outs reach Instantly (docs/STATE_LAUNCHES.md, "Opt-outs"; 20261128230000_instantly_optouts.sql; review of 2026-11-28, C1).
 *
 * The Hub checks every person against its do-not-contact and suppression lists before a state launch uploads them, but someone who
 * opts out afterwards through any other Hub email (a growth email's unsubscribe link, an owner sequence, a complaint) was never told to
 * Instantly, and kept getting the campaign's remaining steps; the Pennsylvania campaigns built by hand were never checked at all.
 * Every five minutes, while Settings → Customer growth → "Tell Instantly about opt-outs" is on, the Hub adds to Instantly's blocklist
 * each address it holds that is suppressed or on the do-not-contact list, each business domain on that list, and each address
 * Instantly itself reported as opted out. Instantly checks its blocklist across ongoing campaigns, so the person stops getting email in
 * every campaign of the workspace, the hand-built ones included. It runs whether or not the AI team runs: honouring an opt-out is not
 * a marketing decision. Nothing is ever sent by it, only stopped.
 *
 * An entry Instantly refuses waits an hour for each failure (at most a day) and the owner is told after the third; Instantly down,
 * limiting or refusing the key ends the round. The database keeps an address as its hash once Instantly has it.
 */
import { createHash } from 'node:crypto';
import { live } from '../live.mjs';
import { transaction } from '../sms-auth.mjs';

export const instantlyOptOutsFeature = 'platform.agents.instantly-optouts.v1';
/** Entries sent to Instantly in one round (every five minutes). */
export const blocksPerRound = 50;
/** Failures of one entry before the owner is told. */
export const failuresBeforeAlert = 3;
export const optOutEveryMs = 5 * 60_000;

const stopsTheRound = new Set(['instantly_unavailable', 'instantly_limited', 'instantly_refused', 'instantly_not_configured']);

/** The Hub server's functions for it (hub_app_server only). */
export function optOutStore(pool) {
  const run = (fn, args) => transaction(pool, db => db.query(`select ${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as result`, args).then(r => r.rows[0].result));
  return {
    next: limit => run('private.outreach_block_next', [limit]),
    done: (kind, value, ok, error) => run('private.outreach_block_done', [kind, value, ok, error]),
    counts: () => run('private.outreach_block_counts', []),
  };
}

export function instantlyOptOuts({ store, instantly = null, features = null, enabled = true, notify = null,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), paceMs = 600 }) {
  const has = feature => (features instanceof Set ? features.has(feature) : Array.isArray(features) && features.includes(feature));
  const declared = () => has(instantlyOptOutsFeature) && typeof store?.next === 'function';
  const on = () => live(enabled) !== false;
  let running = false;
  // Rounds stopped in a row by Instantly itself (down, slowing the Hub, the key refused): not any one opt-out's failure.
  let stoppedRounds = 0;

  async function alert(entry, code) {
    if (typeof notify !== 'function') return;
    const what = entry.kind === 'domain' ? `the domain ${entry.value}` : entry.value;
    const key = createHash('sha256').update(`${entry.kind}:${entry.value}`).digest('hex').slice(0, 24);
    await notify({ severity: 'warning', attention: 'now', subject: 'Instantly has not taken an opt-out',
      body: `Instantly refused to add ${what} to its blocklist three times (${code}). Until it is there, that ${entry.kind === 'domain' ? 'business' : 'person'} may still get campaign emails from Instantly. The Hub keeps trying, waiting a little longer each time (at most a day); you can also add it yourself in Instantly (Settings → Blocklist).`,
      dedupeKey: `instantly-optout:${key}` }).catch(() => {});
  }

  async function tick({ signal } = {}) {
    if (!declared()) return { skipped: 'not_declared' };
    if (!on()) return { skipped: 'off' };
    if (!instantly?.configured || typeof instantly.block !== 'function') return { skipped: 'instantly_not_configured' };
    if (running) return { skipped: 'running' };
    running = true;
    const result = { blocked: 0, already: 0, failed: 0 };
    try {
      const entries = await store.next(blocksPerRound);
      for (const [index, entry] of (Array.isArray(entries) ? entries : []).entries()) {
        signal?.throwIfAborted();
        if (index) await sleep(paceMs);
        try {
          const answer = await instantly.block(entry.value, { signal });
          await store.done(entry.kind, entry.value, true, null);
          result[answer?.already ? 'already' : 'blocked'] += 1;
        } catch (error) {
          if (signal?.aborted) throw error;
          const code = /^[a-z_]{1,60}$/.test(String(error?.code ?? '')) ? error.code : 'failed';
          // Instantly down, slowing the Hub or refusing the key says nothing about this opt-out: it is not counted against it (it
          // waited longer each time and was reported as refused; Phase 1 review, November 28, 2026). The round stops and the next
          // one asks again; the owner is told when Instantly stops three rounds in a row.
          if (stopsTheRound.has(code)) { result.stopped = code; break; }
          const attempts = await store.done(entry.kind, entry.value, false, code);
          result.failed += 1;
          if (attempts === failuresBeforeAlert) await alert(entry, code);
        }
      }
      if (result.stopped) {
        stoppedRounds += 1;
        if (stoppedRounds === failuresBeforeAlert && typeof notify === 'function') {
          await notify({ severity: 'warning', attention: 'now', subject: 'Instantly is not taking opt-outs right now',
            body: `Instantly stopped the Hub's opt-outs three rounds in a row (${result.stopped}). Until it takes them, people who opted out may still get campaign emails from Instantly. The Hub keeps trying every five minutes. Check INSTANTLY_API_KEY on the Hub service in Railway, and that Instantly is up.`,
            dedupeKey: `instantly-optout:stopped:${new Date().toISOString().slice(0, 10)}` }).catch(() => {});
        }
      } else stoppedRounds = 0;
      return result;
    } finally { running = false; }
  }

  return {
    declared, on, tick,
    /** For State launches: { on, blocked, waiting, failing }, or null before the migration. */
    async summary() {
      if (!declared()) return null;
      return { on: on(), ...(await store.counts()) };
    },
  };
}
