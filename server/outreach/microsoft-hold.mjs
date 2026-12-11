/**
 * Recipients on Microsoft held out of the state launch campaigns (owner, 2026-12-11: "yes" to "Take the Microsoft users out of every
 * campaign into a separate list, then resume the campaigns that are under the bounce limit?", and "yes" to doing it on every launch run).
 *
 * Why: Instantly's inbox placement tests of December 8 to 11, 2026 put the Google mailboxes' email to Outlook in junk (132 of 132), and the
 * Do Not Send rule (instantly.mjs providerRouting) does not hold back a follow-up: on December 11, Texas – Home health & hospice owners
 * sent 12 second emails from Google mailboxes to people on Microsoft whose first email went out on December 7, before the rule. Whether it
 * holds back a first email has not been seen. So the leads themselves are moved out of the campaigns, into one
 * Instantly lead list (Settings → Customer growth → Instantly list for recipients on Microsoft), where nothing is sent to them. Instantly's
 * move keeps each lead's id and every variable, so a lead can be moved back into a campaign once a mailbox reaches Outlook's inbox.
 *
 * Every five minutes (main.mjs, its own timer like the opt-out sweep, so whether or not the AI team runs) the Hub reads the leads of the
 * campaigns it built (store.campaignIds: every state launch's, Pennsylvania's included; never the HOLD batch, the TEST campaign or
 * anything else made by hand) that are a draft, active or paused, and moves the ones Instantly marks as Microsoft (`esp_code` 2) that
 * still have email to come (lead status active or paused) and never replied (no reply count, no interest status). A campaign found clear
 * is read again after `holdRecheckMs`; one the launch just added leads to (`touched`), or with a lead Instantly has not placed yet
 * (`esp_code` 0, "In queue"), is read again on the next run. At most `maxLeads` leads are moved and `budgetMs` spent a run; a campaign
 * stopped part-way goes on from that page on the next run. Nothing is done while Settings → Customer growth → Hold Instantly recipients
 * on Microsoft is off, or without a list id.
 *
 * Not covered: a lead added to a campaign that is already sending can be emailed before Instantly places it and the next run moves it.
 * New leads wait behind the campaign's earlier ones, so in practice the next run (five minutes) comes first.
 */
import { live } from '../live.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Instantly's `esp_code` for a recipient on Microsoft (Outlook, Microsoft 365), and for one it has not placed yet. */
export const microsoftEsp = 2;
const unplacedEsp = 0;
/** Instantly's campaign statuses with emails still to send: draft, active and paused. */
const sendingCampaign = new Set([0, 1, 2]);
/** Instantly's lead statuses with email still to come: active and paused. Completed, bounced, unsubscribed and skipped leads stay. */
const waitingLead = new Set([1, 2]);
/** Instantly's move takes the ids it is given as a filter inside one campaign; at most this many a request. */
export const holdIdsPerMove = 100;
/** A campaign found with no lead to move is read again after this long. */
export const holdRecheckMs = 30 * 60 * 1000;
/** How often the Hub runs the hold (main.mjs), whether or not the AI team runs. */
export const holdEveryMs = 5 * 60 * 1000;

/** The ids, in one page of a campaign's leads, of the leads to hold: on Microsoft, email still to come, never replied. */
export function leadsToHold(items) {
  return (Array.isArray(items) ? items : []).filter(lead => uuid.test(String(lead?.id ?? '')) && Number(lead?.esp_code) === microsoftEsp
    && waitingLead.has(Number(lead?.status)) && !(Number(lead?.email_reply_count) > 0) && lead?.lt_interest_status == null)
    .map(lead => String(lead.id).toLowerCase());
}

/** Whether a lead is one Instantly has not placed yet: its provider is not known, so its campaign is read again on the next run. */
export function unplacedLead(lead) {
  return waitingLead.has(Number(lead?.status)) && (lead?.esp_code == null || Number(lead.esp_code) === unplacedEsp);
}

export function microsoftHold({ instantly = null, store = null, enabled = true, listId = '', now = () => Date.now(), maxLeads = 500, budgetMs = 60_000,
  log = line => console.info(line) } = {}) {
  const checkedAt = new Map();
  // Where a campaign's scan stopped: the page to read next, and whether a lead Instantly had not placed was seen before it.
  const cursors = new Map();
  // One run at a time: a slow Instantly can make one outlast the timer.
  let running = false;

  async function run({ signal } = {}) {
    if (running) return null;
    running = true;
    try { return await pass({ signal }); } finally { running = false; }
  }

  async function pass({ signal } = {}) {
    const list = String(live(listId) ?? '').trim().toLowerCase();
    if (live(enabled) !== true || !uuid.test(list) || !instantly?.configured || typeof instantly.campaigns !== 'function'
      || typeof instantly.campaignLeads !== 'function' || typeof instantly.moveLeads !== 'function' || typeof store?.campaignIds !== 'function') return null;
    let rows;
    try { rows = await store.campaignIds(); }
    catch (error) {
      if (signal?.aborted) throw error;
      if (error?.code === '42883') return null;
      throw error;
    }
    const ours = new Set((Array.isArray(rows) ? rows : []).map(row => String(row?.id ?? '').toLowerCase()).filter(id => uuid.test(id)));
    if (!ours.size) return null;
    const started = now();
    const result = { held: 0, campaigns: [], waiting: 0 };
    const spent = () => result.held >= maxLeads || now() - started > budgetMs;
    for (const campaign of await instantly.campaigns({ signal })) {
      const id = String(campaign?.id ?? '').toLowerCase();
      if (!ours.has(id) || !sendingCampaign.has(Number(campaign?.status))) { cursors.delete(id); continue; }
      if (!cursors.has(id) && now() - (checkedAt.get(id) ?? -Infinity) < holdRecheckMs) continue;
      if (spent()) { result.waiting += 1; continue; }
      // A scan stopped part-way goes on from the page it stopped at, so leads past it are reached however long the campaign is.
      const saved = cursors.get(id) ?? { after: null, unplaced: false };
      let { after, unplaced } = saved;
      let pages = 0; let finished = false; let moved = 0;
      while (true) {
        signal?.throwIfAborted();
        // The budget holds between pages too.
        if (pages > 0 && spent()) break;
        const { items, next } = await instantly.campaignLeads(id, { after, signal });
        pages += 1;
        if (items.some(unplacedLead)) unplaced = true;
        const ids = leadsToHold(items);
        const take = ids.slice(0, Math.max(0, maxLeads - result.held));
        for (let at = 0; at < take.length; at += holdIdsPerMove) {
          signal?.throwIfAborted();
          const chunk = take.slice(at, at + holdIdsPerMove);
          await instantly.moveLeads({ campaignId: id, ids: chunk, listId: list }, { signal });
          moved += chunk.length; result.held += chunk.length;
        }
        // A page with more to move than this run may: read again next run (the ones moved are gone from it by then).
        if (take.length < ids.length) break;
        if (!next || next === after) { finished = true; break; }
        after = next;
      }
      if (moved) {
        result.campaigns.push({ name: String(campaign?.name ?? '').slice(0, 200), held: moved });
        log(JSON.stringify({ event: 'instantly_microsoft_held', campaign: id, name: String(campaign?.name ?? '').slice(0, 200), held: moved }));
      }
      if (!finished) { cursors.set(id, { after, unplaced }); result.waiting += 1; continue; }
      cursors.delete(id);
      // A lead Instantly has not placed yet is looked at again from the first page on the next run.
      if (unplaced) result.waiting += 1;
      else checkedAt.set(id, now());
    }
    return result.held || result.waiting ? result : null;
  }

  /** A campaign the launch just added leads to: read again from its first page on the next run, whenever it was last found clear. */
  function touched(campaignId) { const id = String(campaignId ?? '').toLowerCase(); checkedAt.delete(id); cursors.delete(id); }

  return { run, touched };
}
