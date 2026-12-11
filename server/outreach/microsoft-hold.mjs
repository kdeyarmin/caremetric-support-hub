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
 * Each run of the state launch task reads the leads of the campaigns the Hub built (store.campaignIds: every state launch's, Pennsylvania's
 * included; never the HOLD batch, the TEST campaign or anything else made by hand) that are a draft, active or paused, and moves the ones
 * Instantly marks as Microsoft (`esp_code` 2) that still have email to come (lead status active or paused) and never replied (no reply
 * count, no interest status). A campaign found clear is read again after `holdRecheckMs`; one the launch just added leads to (`touched`),
 * or with a lead Instantly has not placed yet (`esp_code` 0, "In queue"), is read again on the next run, five minutes later. At most `maxLeads` leads are moved and
 * `budgetMs` spent a run. Nothing is done while Settings → Customer growth → Hold Instantly recipients on Microsoft is off, or without a
 * list id.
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

  async function run({ signal } = {}) {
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
      if (!ours.has(id) || !sendingCampaign.has(Number(campaign?.status))) continue;
      if (now() - (checkedAt.get(id) ?? -Infinity) < holdRecheckMs) continue;
      if (spent()) { result.waiting += 1; continue; }
      const ids = [];
      let after = null; let pages = 0; let complete = true;
      do {
        signal?.throwIfAborted();
        // The budget holds between pages too: a campaign stopped here is read again on the next run.
        if (pages > 0 && now() - started > budgetMs) { complete = false; break; }
        const { items, next } = await instantly.campaignLeads(id, { after, signal });
        pages += 1;
        ids.push(...leadsToHold(items));
        if (items.some(unplacedLead)) complete = false;
        after = next ?? null;
      } while (after && pages < 100);
      if (after) complete = false;
      const take = ids.slice(0, Math.max(0, maxLeads - result.held));
      if (take.length < ids.length) complete = false;
      let moved = 0;
      for (let at = 0; at < take.length; at += holdIdsPerMove) {
        signal?.throwIfAborted();
        const chunk = take.slice(at, at + holdIdsPerMove);
        await instantly.moveLeads({ campaignId: id, ids: chunk, listId: list }, { signal });
        moved += chunk.length;
      }
      if (moved) {
        result.held += moved;
        result.campaigns.push({ name: String(campaign?.name ?? '').slice(0, 200), held: moved });
        log(JSON.stringify({ event: 'instantly_microsoft_held', campaign: id, name: String(campaign?.name ?? '').slice(0, 200), held: moved }));
      }
      if (complete) checkedAt.set(id, now());
      else result.waiting += 1;
    }
    return result.held || result.waiting ? result : null;
  }

  /** A campaign the launch just added leads to: read again on the next run, whenever it was last found clear. */
  function touched(campaignId) { checkedAt.delete(String(campaignId ?? '').toLowerCase()); }

  return { run, touched };
}
