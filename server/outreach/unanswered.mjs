/**
 * Replies waiting for the owner in Instantly's Unibox (docs/STATE_LAUNCHES.md, "Replies waiting for your answer"). The owner answers
 * cold email replies himself, in Instantly; the Hub's alert for each reply (webhook.mjs) is sent once, so a reply read on a phone and
 * forgotten would wait for good. The owner asked on 2026-11-28 to "make sure all emails and replies are answered": the Marketing
 * Manager's `outreach.launch` task reads the Unibox every half hour and reminds him of every reply from a lead that has no answer.
 *
 * A reply needs an answer when it is the newest email a lead sent in its thread, in the last 14 days, and it is:
 * - from a lead (an email with a lead or a campaign; the mailboxes' warm-up and other mail have neither);
 * - not an automatic reply (Instantly's `is_auto_reply`, or an out-of-office or "has left" by the Hub's own reading);
 * - not a "no thanks" (Instantly stops the lead and the Hub's do-not-contact list takes it: an answer would be one more email they
 *   asked not to get), by the Hub's reading of its words or by Instantly's own reading of the email (`ai_interest_value`, else the lead's
 *   `i_status`, -1: not interested, which Instantly also sends as the lead_not_interested event the Hub takes as an opt-out);
 * - not a short "yes" to the county report, which the report itself answers.
 * It is answered once the thread holds an email sent from the Unibox (`ue_type` 3) or scheduled there (4) after it.
 *
 * Only Instantly's own fields are read: the lead's address, the thread, the times and the reply's first words to classify it. Nothing
 * is written to Instantly and nothing is sent to the lead.
 */
import { classifyReply } from './webhook.mjs';

export const watchEveryMs = 30 * 60_000;
export const defaultWaitHours = 4;
export const windowDays = 14;
/** Instantly allows 20 reads of its email list a minute. */
export const paceMs = 3_100;
const pagesAtMost = 3;
const threadsAtMost = 10;

const lower = value => String(value ?? '').trim().toLowerCase();
const timeOf = email => Date.parse(email?.timestamp_email ?? email?.timestamp_created ?? '');
const textOf = email => String(email?.body?.text ?? email?.content_preview ?? '').slice(0, 20_000);
const fromLead = email => Boolean(email?.lead || email?.campaign_id);
const automatic = email => Number(email?.is_auto_reply) === 1 || classifyReply(textOf(email)) === 'auto';
const received = email => email?.ue_type === undefined || email?.ue_type === null || Number(email.ue_type) === 2;
// Instantly's reading of this email, else of its lead: -1 is not interested. A polite no the Hub's words miss ("at this time, we are no
// interested") is still a no: one was listed twice a day from December 7, 2026, after the Sales Executive had read it and opted the lead
// out. The email's own reading comes first, so a question a lead sends after saying no is still listed.
const interest = email => {
  for (const value of [email?.ai_interest_value, email?.i_status]) if (value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
};
const notInterested = email => interest(email) === -1;

/** Whether this reply, the newest a lead sent in its thread, waits for a person's answer. */
export function needsAnswer(email) {
  if (!received(email) || !fromLead(email) || automatic(email) || notInterested(email)) return false;
  const answer = classifyReply(textOf(email));
  return answer !== 'no' && answer !== 'yes';
}

/** Whether the thread's emails hold an answer from the Unibox, sent or scheduled, after the reply. */
export function answeredIn(thread, reply) {
  const at = timeOf(reply);
  return (Array.isArray(thread) ? thread : []).some(email => [3, 4].includes(Number(email?.ue_type)) && (!Number.isFinite(at) || timeOf(email) >= at));
}

/**
 * The replies still waiting, oldest first: [{ id, email, campaignId, at }]. `checked` is how many threads were read; `more` says some
 * threads were left for the next run (at most ten a run, to stay inside Instantly's limit).
 */
/**
 * `answered`: the replies already found answered on an earlier run (by Instantly's email id), kept by the caller. They are not read
 * again, so the threads read each run are the ones still open: with no memory, the ten oldest were read every run and, once all ten
 * were answered, a newer reply was never read until they aged out (Phase 1 review, November 28, 2026).
 */
export async function waitingReplies({ instantly, now = () => Date.now(), sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), signal, answered = new Set(), seen = new Map() } = {}) {
  const since = new Date(now() - windowDays * 86_400_000).toISOString();
  const inbox = [];
  let cursor = null;
  for (let page = 0; page < pagesAtMost; page += 1) {
    signal?.throwIfAborted();
    if (page) await sleep(paceMs);
    const answer = await instantly.unibox({ email_type: 'received', min_timestamp_created: since, sort_order: 'desc', limit: 100, starting_after: cursor ?? undefined }, { signal });
    inbox.push(...answer.items);
    cursor = answer.next;
    if (!cursor) break;
  }
  // The newest email each lead sent in each thread, automatic replies aside (an out-of-office after a question leaves the question).
  const newest = new Map();
  for (const email of inbox) {
    if (!received(email) || !fromLead(email) || automatic(email)) continue;
    const thread = email.thread_id ? `thread:${email.thread_id}` : `lead:${lower(email.lead ?? email.from_address_email)}`;
    const kept = newest.get(thread);
    if (!kept || timeOf(email) > timeOf(kept)) newest.set(thread, email);
  }
  // Each run reads the threads read longest ago, those never read first, so replies left unanswered can't keep newer ones from being
  // read: ten of them stayed at the front of the oldest-first list for up to 14 days (Phase 1 review, batch 3, November 29, 2026). A
  // reply read and found waiting is remembered in `seen` and stays listed until a later read finds its answer.
  const idOf = reply => String(reply.id ?? '');
  const lastRead = reply => (idOf(reply) && seen.get(idOf(reply))?.readAt) || 0;
  const candidates = [...newest.values()].filter(needsAnswer).filter(reply => !answered.has(idOf(reply)))
    .sort((a, b) => lastRead(a) - lastRead(b) || (timeOf(a) || 0) - (timeOf(b) || 0));
  let checked = 0;
  // A reply Instantly gave no id can't be remembered: it is listed when this run finds it waiting.
  const nameless = [];
  for (const reply of candidates.slice(0, threadsAtMost)) {
    signal?.throwIfAborted();
    await sleep(paceMs);
    const query = reply.thread_id ? { search: `thread:${reply.thread_id}` } : { lead: lower(reply.lead ?? reply.from_address_email) };
    const thread = await instantly.unibox({ ...query, sort_order: 'desc', limit: 20 }, { signal });
    checked += 1;
    if (answeredIn(thread.items, reply)) { if (reply.id) { answered.add(idOf(reply)); seen.delete(idOf(reply)); } continue; }
    const at = timeOf(reply);
    const entry = { id: idOf(reply), email: lower(reply.lead ?? reply.from_address_email), campaignId: reply.campaign_id ?? null,
      at: Number.isFinite(at) ? new Date(at).toISOString() : null };
    if (entry.id) seen.set(entry.id, { readAt: now(), entry });
    else nameless.push(entry);
  }
  // Every reply known to wait, read this run or before; a remembered reply no longer in the window (or answered) is forgotten.
  const current = new Set(candidates.map(idOf).filter(Boolean));
  for (const id of [...seen.keys()]) if (!current.has(id)) seen.delete(id);
  const waiting = [...candidates.map(reply => seen.get(idOf(reply))?.entry).filter(Boolean), ...nameless]
    .sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')));
  return { checked, waiting, more: candidates.some(reply => !idOf(reply) || !seen.has(idOf(reply))) && candidates.length > threadsAtMost };
}

const eastern = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const easternDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const easternHour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' });
/** Reminders go out from 7:00 to 21:00 Eastern; each reply's own alert is sent whenever it arrives. */
export const reminderHours = Object.freeze({ from: 7, until: 21 });

/**
 * The owner's reminder for the replies waiting longer than `waitHours`, or null when none is (or outside 7:00 to 21:00 Eastern). One
 * email lists them all. Its key is the Eastern day and the newest reply on the list: a new reply that joins the list, or the next
 * morning, sends it again; nothing else does.
 */
export function waitingReminder(waiting, { now = Date.now(), waitHours = defaultWaitHours, more = false, aiAnswering = false } = {}) {
  const hour = Number(easternHour.format(new Date(now)));
  if (hour < reminderHours.from || hour >= reminderHours.until) return null;
  const overdue = (Array.isArray(waiting) ? waiting : []).filter(reply => !reply.at || now - Date.parse(reply.at) >= waitHours * 3_600_000);
  if (!overdue.length) return null;
  const lines = overdue.map(reply => `- ${reply.email}${reply.at ? `, waiting since ${eastern.format(new Date(reply.at))}` : ''}`);
  const count = overdue.length === 1 ? 'A reply in Instantly is' : `${overdue.length} replies in Instantly are`;
  const newest = overdue.reduce((latest, reply) => (!latest || String(reply.at ?? '') > String(latest.at ?? '') ? reply : latest), null);
  return {
    severity: 'warning', attention: 'now',
    subject: `${count} waiting for your answer`,
    body: `${count} waiting for your answer, ${waitHours} hours or more after it arrived. ${aiAnswering ? 'The Sales Executive answers most replies on its own; these have no answer in the thread yet. Its answer may be waiting for your approval on the AI team page (Cold email replies), or the reply was left to you: answer it' : 'Answer each'} in Instantly's Unibox (https://app.instantly.ai/app/unibox). An answer sent takes it off this list.\n\n${lines.join('\n')}${more ? '\n\nThere may be more: the Hub reads ten threads each half hour.' : ''}\n\nA "no thanks" or an automatic reply needs no answer and is not listed.`,
    dedupeKey: `instantly-waiting:${easternDay.format(new Date(now))}:${newest.id || newest.email}`,
  };
}
