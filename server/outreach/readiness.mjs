/**
 * What State launches checks before anything is sent (docs/STATE_LAUNCHES.md, "The State launches page"): each sending mailbox's warm-up,
 * each campaign's figures in Instantly, and for every state whether it is ready to release and what to do next. The owner asked on
 * 2026-11-28 for "a checker that tells me what states are completely ready to be released". Pure: launch.mjs feeds it what Instantly, Intel
 * and the database answered.
 */

export const defaultWarmupDays = 14;
/** Instantly's warm-up health score a mailbox needs once its days are done. */
export const warmHealth = 90;
const day = 86_400_000;

/** Instantly's campaign status numbers, in the owner's words. */
export const campaignStatusWords = Object.freeze({ 0: 'Draft', 1: 'Sending', 2: 'Paused', 3: 'Finished', 4: 'Sending follow-ups', [-1]: 'Mailboxes unhealthy',
  [-2]: 'Stopped by bounce protection', [-99]: 'Account suspended' });

/**
 * One mailbox: { ready, reason, days, readyOn, health }. reason: not_in_instantly, not_active (Instantly reports an error or a pause),
 * warmup_off, warming (fewer than `warmupDays` days), low_health (under 90), or null when ready.
 */
export function mailboxState(box, { now = Date.now(), warmupDays = defaultWarmupDays } = {}) {
  const base = { email: box?.email ?? '', health: box?.health ?? null, dailyLimit: box?.dailyLimit ?? null, days: null, readyOn: null };
  if (!box?.found) return { ...base, ready: false, reason: 'not_in_instantly' };
  if (box.status !== 1) return { ...base, ready: false, reason: 'not_active' };
  if (!box.warmup) return { ...base, ready: false, reason: 'warmup_off' };
  const started = Date.parse(box.warmupStartedAt ?? '');
  const days = Number.isFinite(started) ? Math.max(0, Math.floor((now - started) / day)) : 0;
  const readyOn = Number.isFinite(started) ? new Date(started + warmupDays * day).toISOString().slice(0, 10) : null;
  if (days < warmupDays) return { ...base, days, readyOn, ready: false, reason: 'warming' };
  if (base.health !== null && base.health < warmHealth) return { ...base, days, readyOn, ready: false, reason: 'low_health' };
  return { ...base, days, readyOn, ready: true, reason: null };
}

/** All the sending mailboxes: { ready, mailboxes, readyOn } (readyOn: the day the last one finishes warming, when that is the only gap). */
export function mailboxesState(boxes, options = {}) {
  const mailboxes = (Array.isArray(boxes) ? boxes : []).map(box => mailboxState(box, options));
  const ready = mailboxes.length > 0 && mailboxes.every(box => box.ready);
  const warmingOnly = mailboxes.length > 0 && mailboxes.every(box => box.ready || box.reason === 'warming');
  const readyOn = warmingOnly && !ready ? mailboxes.map(box => box.readyOn).filter(Boolean).sort().at(-1) ?? null : null;
  return { ready, readyOn, mailboxes };
}

const open = new Set(['queued', 'building', 'ready', 'launching']);

/**
 * Intel's answer for one state (Intel's Data Center, 50-state rollout): verified, needs_review (the data is in, reviews are left to
 * record), blocked (data missing or wrong), unknown (Intel could not read a check), not_listed (Intel did not name the state), or
 * unreachable (the Hub could not ask). Only `verified` lets a state be built; `unknown` and `unreachable` do too, with a warning, so a
 * failed read never stops the owner.
 */
export function intelFor(code, intel) {
  if (!intel) return { status: 'unreachable', gaps: [] };
  const known = intel.states?.[code];
  if (!known) return { status: intel.unreadable ? 'unknown' : 'not_listed', gaps: [] };
  return { status: known.status, gaps: Array.isArray(known.gaps) ? known.gaps : [], partial: known.partial ?? null, reviewDue: known.reviewDue ?? null,
    counties: known.counties ?? null, homes: known.homes ?? null, reviews: known.reviews ?? null };
}
/** Whether Intel's answer lets a state be built or launched: verified, or a read that failed (said as a warning, never a stop). */
export const intelAllows = status => ['verified', 'unknown', 'unreachable'].includes(status);

/**
 * Why a later batch in a state the owner already launched waits instead of starting on its own (launch.mjs autoStart), as what has to
 * happen for it to start, in the owner's words: "It starts on its own once …". The first five are the Launch button's checks.
 */
export const autoStartClears = Object.freeze({
  instantly: 'the Hub can reach Instantly again',
  webhook: 'Instantly\'s webhook is set up, so replies and opt-outs reach the Hub',
  senders: 'sending mailboxes are listed in Settings → Customer growth',
  mailboxes: 'every sending mailbox has finished its warm-up with good health',
  intel: 'Intel shows the state as ready again',
  paused: 'none of the state\'s campaigns is paused in Instantly (resume it on State launches)',
  unreadable: 'Instantly\'s figures can be read again',
});
/** The reasons that clear without the owner (a mailbox finishing its warm-up, Intel's next check, Instantly answering again): the owner
 * is told, never asked (owner, 2026-12-10: "I want them to be autonomous with little input from me"). */
export const autoStartClearsItself = Object.freeze(new Set(['mailboxes', 'intel', 'unreadable']));

/**
 * Every state, for the checker: { code, name, intel, launch, release, next }.
 * - intel: intelFor's answer.
 * - launch: the state's newest launch (status, people, campaigns), or null.
 * - release: 'released' (sending), 'ready' (everything checks out: Launch can be clicked), 'built' (campaigns built or being built,
 *   waiting on something), 'can_build' (Intel is ready and nothing else is open), 'waiting' (another state is open), 'not_ready' (Intel
 *   has not verified it).
 * - next: the one step that moves the state on ({ step: build | building | launch | starting | watch }), `blocked` (why it cannot be taken
 *   yet: switch_off, instantly, hunter, feed, senders, webhook, intel, mailboxes, one_at_a_time) and `warnings` (intel_unchecked).
 */
export function stateBoard({ states, launches, intel = null, services = {}, mailboxes = { ready: false } }) {
  const newest = new Map();
  for (const launch of Array.isArray(launches) ? launches : []) {
    const kept = newest.get(launch.state);
    if (!kept || String(launch.createdAt ?? '') > String(kept.createdAt ?? '')) newest.set(launch.state, launch);
  }
  const openLaunch = [...newest.values()].find(launch => open.has(launch.status)) ?? null;
  const tools = [];
  if (services.enabled === false) tools.push('switch_off');
  if (!services.instantly) tools.push('instantly');
  if (!services.hunter) tools.push('hunter');
  if (!services.feed) tools.push('feed');
  if (!services.senders) tools.push('senders');
  if (!services.webhook) tools.push('webhook');
  return (Array.isArray(states) ? states : []).map(({ code, name }) => {
    const intelState = intelFor(code, intel);
    const warnings = ['unknown', 'unreachable'].includes(intelState.status) ? ['intel_unchecked'] : [];
    const launch = newest.get(code) ?? null;
    const summary = launch ? { id: launch.id, status: launch.status, stage: launch.stage, leads: Number(launch.summary?.leads ?? 0) || 0,
      campaigns: Object.keys(launch.campaigns ?? {}).length } : null;
    const row = (release, next) => ({ code, name, intel: intelState, launch: summary, release, next: { blocked: [], warnings, ...next } });
    if (launch?.status === 'launched') return row('released', { step: 'watch' });
    if (launch?.status === 'ready' || launch?.status === 'launching') {
      const blocked = [...(intelAllows(intelState.status) ? [] : ['intel']), ...(mailboxes.ready ? [] : ['mailboxes']),
        ...tools.filter(t => ['instantly', 'webhook'].includes(t))];
      return row(blocked.length ? 'built' : 'ready', { step: launch.status === 'launching' ? 'starting' : 'launch', blocked });
    }
    if (launch && open.has(launch.status)) return row('built', { step: 'building' });
    if (!intelAllows(intelState.status)) return row('not_ready', { step: 'build', blocked: ['intel'] });
    if (openLaunch) return row('waiting', { step: 'build', blocked: ['one_at_a_time'], waitingFor: openLaunch.state });
    return row(tools.length ? 'not_ready' : 'can_build', { step: 'build', blocked: tools });
  });
}
