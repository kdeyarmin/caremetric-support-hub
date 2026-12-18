/**
 * The trial line in the first and second emails of the state launch campaigns built before it (copy.mjs withTrialLines; owner,
 * 2026-12-18, "FIX" to the cold emails naming the trial only in email 3). Each run of the Marketing Manager's `outreach.launch` task
 * brings a few of them up to it: the two emails' versions take the line just before the signature, and nothing else changes (the steps'
 * delays, subjects and the rest of their text stay as Instantly has them). Only the sequences change: no lead is written to.
 *
 * As report-links.mjs and county-fact.mjs: a campaign is changed only when a state launch built it (outreach_reply_context answers for one
 * of its leads) and it is not one of Pennsylvania's built by hand, whose copy is the owner's own; a completed campaign is left; and the
 * campaign is read again just before it is written, so nothing changed in Instantly since is undone. The campaigns found settled are not
 * read again until the server restarts.
 */
import { trialLineCopy, withTrialLines } from './copy.mjs';
import { handBuiltCampaigns } from './report-links.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Instantly's statuses with emails still to send: draft, active and paused. */
const sending = new Set([0, 1, 2]);

export function trialLineBackfill({ instantly = null, store = null, now = () => Date.now(), maxCampaigns = 10, budgetMs = 60_000 } = {}) {
  const settled = new Set();

  // Whether a launch lists the campaign, asked with its first leads: true, false (no launch lists it) or null (no lead to ask with).
  async function launchLists(campaignId, signal) {
    let after = null;
    for (let page = 0; page < 3; page += 1) {
      const { items, next } = await instantly.campaignLeads(campaignId, { after, signal });
      for (const lead of items ?? []) {
        const email = String(lead?.email ?? '').trim().toLowerCase();
        if (!email) continue;
        let answer;
        try { answer = await store.replyContext(campaignId, email); } catch (error) {
          // An address the database refuses is passed over, as report-links.mjs does.
          if (error?.code === '22023') continue;
          throw error;
        }
        if (answer === null) return false;
        if (answer?.launchId) return true;
      }
      if (!next) break;
      after = next;
    }
    return null;
  }

  async function run({ signal } = {}) {
    if (!instantly?.configured || typeof instantly.campaigns !== 'function' || typeof instantly.campaignLeads !== 'function'
      || typeof instantly.campaign !== 'function' || typeof instantly.updateSequences !== 'function' || typeof store?.replyContext !== 'function') return null;
    const started = now();
    const result = { updated: [], waiting: 0 };
    let checked = 0;
    for (const campaign of await instantly.campaigns({ signal })) {
      if (settled.has(campaign?.id)) continue;
      if (!uuid.test(String(campaign?.id ?? '')) || handBuiltCampaigns.has(campaign.id) || !sending.has(campaign.status)
        || trialLineCopy(campaign.sequences) !== 'ready') { settled.add(campaign?.id); continue; }
      if (checked >= maxCampaigns || now() - started > budgetMs) { result.waiting += 1; continue; }
      checked += 1;
      signal?.throwIfAborted();
      const listed = await launchLists(campaign.id, signal);
      // No launch lists it, or no lead to ask about it with: left as it is.
      if (listed !== true) { settled.add(campaign.id); continue; }
      const current = await instantly.campaign(campaign.id, { signal });
      if (trialLineCopy(current?.sequences) === 'ready') {
        await instantly.updateSequences(campaign.id, withTrialLines(current.sequences), { signal });
        result.updated.push(campaign.name || campaign.id);
      }
      settled.add(campaign.id);
    }
    return result.updated.length || result.waiting ? result : null;
  }

  return { run };
}
