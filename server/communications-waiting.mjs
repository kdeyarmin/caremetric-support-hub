/**
 * Conversations still waiting for an answer (review of 2026-11-28, finding U1; 20261129100000_unanswered_reminders.sql).
 *
 * The Concierge alerts the owner once about each new customer message. Of the 16 emails that reached Communications from November 15
 * to 24, 14 had no answer on November 28, and nothing had reminded anyone after that first alert. Every half hour, from 7:00 to 21:00
 * Eastern, the Hub counts the conversations (new or open) whose newest message is the customer's, came in more than "Remind me about
 * unanswered messages after" hours ago (Settings → Support, 8 by default) and within the last 30 days, with no reply or note after it.
 * While any wait, the owner gets one reminder a day listing the oldest by reference, channel and waiting time (never a name, an
 * address or what was said), and another when a newer conversation joins them (never because one was answered). Answering a
 * conversation, adding a note to it or closing it takes it off. Nothing is sent to a customer.
 */
import { createHash } from 'node:crypto';
import { transaction } from './sms-auth.mjs';

export const unansweredFeature = 'support.unanswered-reminders.v1';
export const resolutionFeature = 'platform.agents.communications-resolution.v1';
export const waitingEveryMs = 30 * 60_000;
export const listedAtMost = 10;
export const defaultWaitHours = 8;
/** Reminders go out from 7:00 to 21:00 Eastern, as the Instantly reply reminders do. */
export const reminderHours = Object.freeze({ from: 7, until: 21 });

const channelNames = { phone: 'phone call', sms: 'text', email: 'email', chat: 'chat', web_form: 'web form' };
const eastern = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const easternDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const easternHour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' });

/** The Hub server's read of the waiting conversations (hub_app_server only). */
export function waitingStore(pool) {
  return {
    waiting: (hours, limit) => transaction(pool, db => db.query('select private.communications_waiting($1, $2) as result', [hours, limit])
      .then(result => result.rows[0].result)),
    resolutionWaiting: (hours, limit) => transaction(pool, db => db.query('select private.communications_resolution_waiting($1, $2) as result', [hours, limit])
      .then(result => result.rows[0].result)),
  };
}

/**
 * The owner's reminder, or null when nothing waits or it is outside 7:00 to 21:00 Eastern. Its key is the Eastern day and the newest
 * waiting conversation: the next morning, or a newer conversation joining the list, sends it again; nothing else does.
 */
export function waitingReminder(answer, { now = Date.now(), waitHours = defaultWaitHours } = {}) {
  const hour = Number(easternHour.format(new Date(now)));
  if (hour < reminderHours.from || hour >= reminderHours.until) return null;
  const count = Number(answer?.count) || 0;
  if (count < 1) return null;
  const oldest = Array.isArray(answer?.oldest) ? answer.oldest : [];
  const lines = oldest.map(item => `- #${item.reference}, ${channelNames[item.channel] ?? 'message'}, waiting since ${eastern.format(new Date(item.receivedAt))}`);
  const subject = count === 1 ? 'A customer message is waiting for an answer' : `${count} customer messages are waiting for an answer`;
  const newest = Date.parse(answer?.newest ?? '');
  if (Number.isInteger(answer?.ownerCount) && Number.isInteger(answer?.workforceCount)) {
    const reasons = {
      previously_rejected: 'prior response rejected; not replayed', approval_expired: 'previous approval expired',
      delivery_uncertain: 'delivery uncertain; reconcile before sending', delivery_failed: 'delivery failed',
      approval_required: 'specific approval required', workforce_disabled: 'workforce not authorized or running',
      workforce_processing: 'AI processing or awaiting confirmed delivery', workforce_recovery: 'AI recovery queued for review',
      sender_unverified: 'sender verification missing', knowledge_or_draft_blocker: 'knowledge or drafting blocker',
      business_notice_review: 'business notice requires classification', channel_review: 'response channel needs authorization',
      untriaged: 'no completed triage', automatic_notice_review: 'automatic notice not verified as no-action',
      unresolved_exception: 'no safe substantive response recorded',
      billing_authority: 'account review completed; authorized billing decision needed', billing_identity: 'account identity or billing authority could not be established',
      incident_diagnostics: 'engineering check completed; case-specific diagnostics or remediation needed', vendor_action: 'business correspondence reviewed; specific vendor action needs authority', vendor_finance_source: 'vendor financial notice; authoritative expense/payment evidence needed',
      specialist_review_failed: 'specialist review failed; check the agent task',
      staff_note_review: 'prior staff note requires disposition review; do not repeat contact',
      ack_sender_unverified: 'acknowledgment sent; historical sender verification missing',
      aged_backlog: 'older unresolved conversation; review relevance before contact',
      prior_action_review: 'prior executed action requires reconciliation before contact',
    };
    const owner = answer.ownerCount;
    const ownerKeys = Array.isArray(answer.ownerKeys) ? [...new Set(answer.ownerKeys.filter(key => typeof key === 'string' && /^[a-f0-9]{32}$/.test(key)))].sort() : [];
    const fingerprint = createHash('sha256').update(JSON.stringify(ownerKeys.length === owner ? ownerKeys : [owner, oldest.filter(item => !['workforce_processing','workforce_recovery'].includes(item.reason)).map(item => [item.reference,item.receivedAt,item.reason])])).digest('hex').slice(0,24);
    const team = answer.workforceCount;
    const title = owner === 0 ? 'AI workforce communications update' : `${owner} communications exceptions need review`;
    const details = oldest.map(item => `- #${item.reference}, ${channelNames[item.channel] ?? 'message'}, ${reasons[item.reason] ?? 'unclassified resolution state'} (since ${eastern.format(new Date(item.receivedAt))})`);
    return {
      severity: owner > 0 ? 'warning' : 'info', attention: owner > 0 ? 'decision' : 'update', subject: title,
      body: `The AI workforce owns routine communications. ${team} are in processing or recovery; ${owner} have a recorded exception. Only review the specific exceptions for which your authorization or help is required. An acknowledgment or generic note is not a completed answer.\n\n${details.join('\n')}${count > oldest.length ? `\n\n…and ${count - oldest.length} more.` : ''}`,
      dedupeKey: `communications-waiting:${easternDay.format(new Date(now))}:${owner ? `exceptions:${fingerprint}` : 'workforce-update'}`,
    };
  }
  return {
    severity: 'warning', attention: 'now', subject,
    body: `${subject}, ${waitHours} hours or more after it came in, with no reply or note after it. Answer each in Communications (or close the ones that need no answer, such as automatic mail); an answer, a note or closing it takes it off this list.\n\n${lines.join('\n')}${count > oldest.length ? `\n\n…and ${count - oldest.length} more, newer.` : ''}`,
    dedupeKey: `communications-waiting:${easternDay.format(new Date(now))}:${Number.isFinite(newest) ? new Date(newest).toISOString() : count}`,
  };
}

/**
 * One round: read the waiting conversations and remind the owner. `enabled` and `waitHours` are live readers. Until the database
 * declares the feature it does nothing.
 *
 * A reminder goes out once a day and again only when a newer conversation joins the list (Codex review of #331): the round keeps
 * the day's high-water mark, the newest conversation a reminder has named, so answering the newest one (which makes an older one the
 * newest) sends nothing. The mark moves only once the notifier delivered: a channel that answered `failed` (it doesn't throw) leaves
 * it, so the next round asks again and the notifier's own retries of that key go on (Codex review of #332).
 *
 * After a restart the mark is gone. `toldToday(key, prefix)` reads the notifier's log: the reminder for this exact list counts as told
 * unless its delivery failed; a list never reminded counts as told when a reminder for an earlier list went out today (so answering
 * conversations and a restart don't add a reminder). A conversation that joined between that reminder and the restart is then named
 * the next morning.
 */
const failedDelivery = result => Array.isArray(result)
  && result.some(entry => entry?.delivery === 'failed' || (entry?.delivery === 'duplicate' && entry?.original === 'failed'));

export function communicationsWaiting({ store, features = null, notify = null, waitHours = () => defaultWaitHours, now = () => Date.now(), toldToday = null }) {
  let told = { day: null, newest: null, seeded: false };
  let resolutionTold = { day: null, keys: new Set(), notices: new Set() };
  return {
    async tick() {
      if (features && !features.has(unansweredFeature)) return { skipped: 'not_declared' };
      const hours = Math.max(1, Math.min(72, Math.round(Number(waitHours()) || defaultWaitHours)));
      const at = now();
      const hour = Number(easternHour.format(new Date(at)));
      if (hour < reminderHours.from || hour >= reminderHours.until) return { skipped: 'quiet_hours' };
      const useResolution = features?.has?.(resolutionFeature) === true;
      if (useResolution && typeof store.resolutionWaiting !== 'function') throw new Error('Communications resolution is declared but unavailable.');
      const answer = useResolution ? await store.resolutionWaiting(hours, listedAtMost) : await store.waiting(hours, listedAtMost);
      const reminder = waitingReminder(answer, { now: at, waitHours: hours });
      const waiting = Number(answer?.count) || 0;
      if (!reminder) return { waiting, reminded: false };
      const day = easternDay.format(new Date(at));
      if (useResolution && Number.isInteger(answer?.ownerCount) && Number.isInteger(answer?.workforceCount)) {
        if (resolutionTold.day !== day) resolutionTold = { day, keys: new Set(), notices: new Set() };
        const ownerKeys = Array.isArray(answer.ownerKeys) ? [...new Set(answer.ownerKeys.filter(key => typeof key === 'string' && /^[a-f0-9]{32}$/.test(key)))] : [];
        const completeKeys = ownerKeys.length === answer.ownerCount;
        const known = resolutionTold.notices.has(reminder.dedupeKey)
          || (answer.ownerCount > 0 && completeKeys && ownerKeys.every(key => resolutionTold.keys.has(key)));
        if (known) return { waiting, reminded: false };
        // Check only this digest, not the day's earlier workforce update or an unrelated exception digest.
        // On restart the durable notification ledger deduplicates the identical state.
        const already = typeof toldToday === 'function'
          ? await Promise.resolve(toldToday(reminder.dedupeKey, reminder.dedupeKey)).catch(() => false) : false;
        if (!already) {
          const result = typeof notify === 'function' ? await notify(reminder) : null;
          if (failedDelivery(result)) return { waiting, reminded: false, failed: true };
        }
        resolutionTold.notices.add(reminder.dedupeKey);
        if (completeKeys) for (const key of ownerKeys) resolutionTold.keys.add(key);
        return { waiting, reminded: !already };
      }
      if (told.day !== day) told = { day, newest: null, seeded: false };
      const newest = Date.parse(answer?.newest ?? '');
      const mark = Number.isFinite(newest) ? newest : waiting;
      if (!told.seeded) {
        told.seeded = true;
        const already = typeof toldToday === 'function'
          ? await Promise.resolve(toldToday(reminder.dedupeKey, `communications-waiting:${day}:`)).catch(() => false) : false;
        if (already === true) told.newest = mark;
      }
      if (told.newest !== null && mark <= told.newest) return { waiting, reminded: false };
      const result = typeof notify === 'function' ? await notify(reminder) : null;
      if (failedDelivery(result)) return { waiting, reminded: false, failed: true };
      told.newest = mark;
      return { waiting, reminded: true };
    },
  };
}
