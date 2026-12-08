/**
 * The county report link for the state launch campaigns built before it (owner, 2026-12-08, asked whether the campaigns already running
 * should get the link too: "yes"). Campaigns built before December 8, 2026 say 'Just reply "yes" and I'll send it.' with no link, and
 * their leads have no `report_path`. Each run of the Marketing Manager's `outreach.launch` task takes them a step further:
 * 1. every lead of such a campaign without a `report_path` is given its own (county-link.mjs: its facility's county, signed with Intel's
 *    feed secret), its other variables sent with it, so the lead keeps them whether Instantly merges what it is sent or replaces the lot;
 * 2. once every lead has one, the campaign's emails take the link: the two "reply yes" sentences become copy.mjs's (reportSentences),
 *    and nothing else changes: the steps' delays, subjects and the rest of their text stay as Instantly has them.
 * A campaign is changed only when a state launch built it: a launch lists it (outreach_reply_context answers for it) and it is not one of
 * Pennsylvania's five built by hand, whose copy is the owner's own. A completed campaign (Instantly's status 3) has nothing left to send
 * and is left. Nothing is done without the feed secret: a link to the report form is not the one click the owner asked for.
 * What is left is read from Instantly each time (a lead's `report_path`, a campaign's copy), so a run that stops part way, or a restart,
 * picks up where it was; the campaigns found finished are not read again until the server restarts.
 */
import { live } from '../live.mjs';
import { reportSentences } from './copy.mjs';
import { countyReportPath } from './county-link.mjs';

/**
 * Pennsylvania's campaigns built by hand on 2026-11-27 and 28 (the first launch, 20261128100000_state_launches.sql), and the batch the
 * owner held back: their copy and leads are left as the owner made them.
 */
export const handBuiltCampaigns = Object.freeze(new Set([
  'f00275f1-631f-4b7f-94e2-c121f78014a8', 'd1dead79-7e80-44dd-850c-6c06fdb4732a', '57f2418a-c125-4fdb-b26d-a3fd04ff4f38',
  'f1808c1a-a5c4-4370-b30a-5664c6745233', '3843a1e4-ef18-4b57-bdfe-b29b4f1a5e27', '7deb4b8f-30fd-4795-86cb-27e83fabf5f4',
]));
/** Instantly's statuses with emails still to send: draft, active and paused. */
const sending = new Set([0, 1, 2]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// A lead's `payload` carries Instantly's own fields beside the custom variables; only the custom variables are sent back.
const coreFields = new Set(['email', 'firstName', 'lastName', 'companyName', 'website', 'phone', 'personalization', 'jobTitle', 'job_title',
  'first_name', 'last_name', 'company_name']);

const bodies = sequences => (Array.isArray(sequences) ? sequences : []).flatMap(sequence => (Array.isArray(sequence?.steps) ? sequence.steps : []))
  .flatMap(step => (Array.isArray(step?.variants) ? step.variants : [])).map(variant => (typeof variant?.body === 'string' ? variant.body : ''));

/** Where a campaign's copy is: 'linked' (it links the report), 'before' (it has a "reply yes" sentence from before the link) or 'other'. */
export function reportCopy(sequences) {
  const texts = bodies(sequences);
  if (texts.some(text => text.includes('{{report_path}}'))) return 'linked';
  return texts.some(text => Object.values(reportSentences).some(sentence => text.includes(sentence.before))) ? 'before' : 'other';
}

/** The campaign's sequences with its "reply yes" sentences as the copy has them now; every other field and word as it was. */
export function withReportLinks(sequences) {
  if (!Array.isArray(sequences)) return sequences;
  return sequences.map(sequence => (!Array.isArray(sequence?.steps) ? sequence : { ...sequence, steps: sequence.steps.map(step => (
    !Array.isArray(step?.variants) ? step : { ...step, variants: step.variants.map(variant => {
      if (typeof variant?.body !== 'string') return variant;
      const body = Object.values(reportSentences).reduce((text, sentence) => text.split(sentence.before).join(sentence.now), variant.body);
      return body === variant.body ? variant : { ...variant, body };
    }) })) }));
}

/** A lead's custom variables from its `payload`, Instantly's own fields and anything but a plain value left out. */
export function leadVariables(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return {};
  return Object.fromEntries(Object.entries(payload).filter(([name, value]) => !coreFields.has(name)
    && (value === null || ['string', 'number', 'boolean'].includes(typeof value))));
}

export function reportLinkBackfill({ instantly = null, store = null, secret = '', now = () => Date.now(), maxLeads = 150, budgetMs = 90_000 } = {}) {
  // The campaigns that need nothing more (not a launch's, finished, or already linked), not read again until the server restarts.
  const settled = new Set();

  // Gives the campaign's leads their links, at most `budget` of them: { updated, complete, launch }. `launch` is true once a launch is
  // found to list the campaign (asked with its first lead whose address the database takes), and `complete` once no lead is without one.
  async function linkLeads(campaign, { key, budget, started, signal }) {
    let updated = 0; let launch = false; let state = null; let after = null;
    for (let page = 0; page < 100; page += 1) {
      const { items, next } = await instantly.campaignLeads(campaign.id, { after, signal });
      for (const lead of items) {
        const email = String(lead?.email ?? '').trim().toLowerCase();
        if (!uuid.test(String(lead?.id ?? '')) || !email) continue;
        let answer;
        if (!launch) {
          answer = await context(campaign.id, email);
          // No launch lists the campaign: it is left as it is.
          if (answer === null) return { updated, complete: false, launch: false };
          if (!answer?.launchId) continue;
          launch = true; state = answer.state ?? null;
        }
        const variables = lead.payload && typeof lead.payload === 'object' ? lead.payload : {};
        if (typeof variables.report_path === 'string' && variables.report_path) continue;
        if (updated >= budget || now() - started > budgetMs) return { updated, complete: false, launch };
        signal?.throwIfAborted();
        answer ??= await context(campaign.id, email);
        const path = countyReportPath({ countyFips: answer?.target?.countyFips, state: answer?.state ?? state, secret: key, now: now() });
        // A lead with no state to go on keeps the plain link, to the free report form.
        if (!path) continue;
        await instantly.updateLeadVariables(lead.id, { ...leadVariables(variables), report_path: path }, { signal });
        updated += 1;
      }
      if (!next) break;
      after = next;
    }
    return { updated, complete: launch, launch };
  }

  // The launch's word on a campaign and address (outreach_reply_context): null when no launch lists the campaign; an address the
  // database refuses (22023) counts as a lead with no facility.
  async function context(campaignId, email) {
    try { return await store.replyContext(campaignId, email); } catch (error) {
      if (error?.code === '22023') return {};
      throw error;
    }
  }

  async function run({ signal } = {}) {
    const key = String(live(secret) ?? '').trim();
    if (key.length < 32 || !instantly?.configured || typeof instantly.campaigns !== 'function' || typeof store?.replyContext !== 'function') return null;
    const started = now();
    const result = { leads: 0, linked: [], waiting: 0 };
    for (const campaign of await instantly.campaigns({ signal })) {
      if (settled.has(campaign.id)) continue;
      if (handBuiltCampaigns.has(campaign.id) || !sending.has(campaign.status) || reportCopy(campaign.sequences) !== 'before') { settled.add(campaign.id); continue; }
      const budget = maxLeads - result.leads;
      if (budget <= 0 || now() - started > budgetMs) { result.waiting += 1; continue; }
      const pass = await linkLeads(campaign, { key, budget, started, signal });
      result.leads += pass.updated;
      // Not a launch's (or no lead to ask about it with): left as it is.
      if (!pass.launch) { settled.add(campaign.id); continue; }
      if (!pass.complete) { result.waiting += 1; continue; }
      // Every lead has its link: the emails take it, read again just before so nothing changed in Instantly since is undone.
      const current = await instantly.campaign(campaign.id, { signal });
      if (reportCopy(current?.sequences) === 'before') {
        await instantly.updateSequences(campaign.id, withReportLinks(current.sequences), { signal });
        result.linked.push(campaign.name || campaign.id);
      }
      settled.add(campaign.id);
    }
    return result.leads || result.linked.length || result.waiting ? result : null;
  }

  return { run };
}
