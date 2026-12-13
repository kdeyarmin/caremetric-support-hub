/**
 * Moves the home health and hospice owners' campaigns to each agency's own report (owner, 2026-12-13, "Do 1"; report-offer.mjs).
 * Each run of the Marketing Manager's `outreach.launch` task takes them a step further:
 * 1. every lead with emails left to send gets the report offer's variables, its county report as the email offered it before, unless it
 *    has them (a lead added since December 13 has them from the start: instantly.mjs leadFor), and a county offer whose link no longer
 *    matches the lead's `report_path` (one filled in by hand with scripts/mint-county-report-paths.mjs) is written again;
 * 2. once every lead of a campaign has them, its first email takes the offer (copy.mjs agencyOffer: the paragraph it had before, in both
 *    versions, so the county-fact test still compares only the opening), read again just before so nothing changed in Instantly since is
 *    undone;
 * 3. a home health agency or hospice with a CMS number is moved to its own report once Intel answers that report with the PDF (growth/
 *    report-link.mjs checkedAgencyLink: a check signed without the lead's reference, so Intel records no open): `agency_report` takes 'web'
 *    or 'pdf' and its link and words change. An agency Intel has no report for, or one Intel didn't answer, keeps its county report and is
 *    asked about again after `recheckMs`. At most `maxChecks` agencies are checked a run, one at a time, so Intel builds a few reports at once
 *    at most.
 * A campaign is changed only when a state launch built it (a launch lists it: outreach_reply_context answers for it) and it is not one of
 * Pennsylvania's built by hand or the held batch. What is left is read from Instantly each time, so a run that stops part way, or a
 * restart, picks up where it was. Nothing is done without the feed secret.
 */
import { live } from '../live.mjs';
import { reportLinks } from '../growth/report-link.mjs';
import { agencyOffer, REPORT_OFFER } from './copy.mjs';
import { heldCampaign } from './link-refs.mjs';
import { handBuiltCampaigns, leadVariables } from './report-links.mjs';
import { agencyEligible, agencyKinds, agencyReportModes, offerFor } from './report-offer.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Instantly's campaign statuses with emails still to send: draft, active and paused. */
const sendingCampaign = new Set([0, 1, 2]);
/** Instantly's lead statuses with nothing more to send: completed, bounced, unsubscribed and skipped. */
const finishedLead = new Set([3, -1, -2, -3]);
/** An agency Intel had no report for, or didn't answer, is asked about again after this long. */
export const recheckMs = 6 * 60 * 60 * 1000;
/** A campaign with nothing left to do is read again after this long: a launch adds leads to its campaigns. */
export const doneRecheckMs = 6 * 60 * 60 * 1000;

const bodies = sequences => (Array.isArray(sequences) ? sequences : []).flatMap(sequence => (Array.isArray(sequence?.steps) ? sequence.steps : []))
  .flatMap(step => (Array.isArray(step?.variants) ? step.variants : [])).map(variant => (typeof variant?.body === 'string' ? variant.body : ''));

/** Where a campaign's first email is: 'with' (it has the report offer), 'ready' (it has the paragraph from before) or 'other'. */
export function agencyOfferCopy(sequences) {
  const texts = bodies(sequences);
  if (texts.some(text => text.includes(REPORT_OFFER))) return 'with';
  return texts.some(text => text.includes(agencyOffer.before)) ? 'ready' : 'other';
}

/** The campaign's sequences with the paragraph from before as the report offer; every other field and word as it was. */
export function withAgencyOffer(sequences) {
  if (!Array.isArray(sequences)) return sequences;
  return sequences.map(sequence => (!Array.isArray(sequence?.steps) ? sequence : { ...sequence, steps: sequence.steps.map(step => (
    !Array.isArray(step?.variants) ? step : { ...step, variants: step.variants.map(variant => {
      if (typeof variant?.body !== 'string' || !variant.body.includes(agencyOffer.before)) return variant;
      return { ...variant, body: variant.body.split(agencyOffer.before).join(agencyOffer.now) };
    }) })) }));
}

const payloadOf = lead => (lead?.payload && typeof lead.payload === 'object' && !Array.isArray(lead.payload) ? lead.payload : {});
const hasOffer = payload => ['report_lead', 'report_url', 'report_tail'].every(name => typeof payload[name] === 'string')
  && Boolean(payload.report_url);

export function agencyReportBackfill({ instantly = null, store = null, secret = '', now = () => Date.now(), fetchImpl = globalThis.fetch,
  maxLeads = 150, maxChecks = 20, budgetMs = 90_000 } = {}) {
  // Campaigns that are not a launch's, or have nothing to send: not read again until the server restarts.
  const settled = new Set();
  // Campaigns found with nothing to do, and when: read again after doneRecheckMs.
  const doneAt = new Map();
  const owned = new Set();
  // Agencies Intel had no report for, or didn't answer: by CMS number, when they were asked.
  const notNow = new Map();
  let links = null; let linksKey = null;

  // Whether a launch lists the campaign, asked with the first lead of `items` whose address the database takes (county-fact.mjs).
  async function launchLists(campaignId, items) {
    for (const lead of items) {
      const email = String(lead?.email ?? '').trim().toLowerCase();
      if (!email) continue;
      let answer;
      try { answer = await store.replyContext(campaignId, email); } catch (error) {
        if (error?.code === '22023') continue;
        throw error;
      }
      if (answer === null) return false;
      if (answer?.launchId) return true;
    }
    return null;
  }

  // Whether the agency was asked about less than recheckMs ago and had no report then.
  const askedLately = ccn => now() - (notNow.get(ccn) ?? -Infinity) < recheckMs;

  // 'web' or 'pdf' once Intel answers the agency's report with it, else null (and the agency is asked about again after recheckMs).
  async function agencyMode(payload, signal) {
    const ccn = String(payload.ccn);
    const url = await links.checkedAgencyLink({ ccn, setting: agencyKinds[payload.setting].setting, ref: null, days: 1 }, { signal });
    const mode = typeof url === 'string' ? (url.endsWith('/view') ? 'web' : 'pdf') : null;
    if (!mode) notNow.set(ccn, now());
    return mode;
  }

  async function run({ signal } = {}) {
    const key = String(live(secret) ?? '').trim();
    if (key.length < 32 || !instantly?.configured || typeof instantly.campaigns !== 'function' || typeof instantly.campaignLeads !== 'function'
      || typeof instantly.updateLeadVariables !== 'function' || typeof instantly.updateSequences !== 'function'
      || typeof store?.replyContext !== 'function') return null;
    if (linksKey !== key) { links = reportLinks({ key, now, fetchImpl }); linksKey = key; }
    const started = now();
    const result = { leads: 0, agencies: 0, offers: [], waiting: 0 };
    let checks = 0;
    const spent = () => result.leads >= maxLeads || now() - started > budgetMs;
    for (const campaign of await instantly.campaigns({ signal })) {
      if (settled.has(campaign?.id)) continue;
      if (!uuid.test(String(campaign?.id ?? '')) || handBuiltCampaigns.has(campaign.id) || campaign.id === heldCampaign
        || !sendingCampaign.has(campaign.status)) { settled.add(campaign?.id); continue; }
      const copy = agencyOfferCopy(campaign.sequences);
      if (copy === 'other') { settled.add(campaign.id); continue; }
      if (now() - (doneAt.get(campaign.id) ?? -Infinity) < doneRecheckMs) continue;
      if (spent()) { result.waiting += 1; continue; }
      let after = null; let complete = true; let pages = 0; let notLaunch = false; let pending = false;
      do {
        signal?.throwIfAborted();
        if (pages > 0 && spent()) { complete = false; break; }
        const { items, next } = await instantly.campaignLeads(campaign.id, { after, signal });
        pages += 1;
        // Nothing is written to a campaign until a launch is found to list it.
        if (!owned.has(campaign.id)) {
          const listed = await launchLists(campaign.id, items);
          if (listed === false) { notLaunch = true; break; }
          if (listed) owned.add(campaign.id);
          else { after = next ?? null; continue; }
        }
        for (const lead of items) {
          if (!uuid.test(String(lead?.id ?? '')) || finishedLead.has(lead?.status)) continue;
          const payload = payloadOf(lead);
          const offered = hasOffer(payload);
          // A county offer whose link no longer matches the lead's county link (filled in by hand, or signed again) is written again.
          const stale = offered && !agencyReportModes.has(payload.agency_report) && offerFor(payload).report_url !== payload.report_url;
          const askable = agencyEligible(payload) && !agencyReportModes.has(payload.agency_report);
          if (offered && !stale && !askable) continue;
          if (spent()) { complete = false; break; }
          let mode = null;
          if (askable && !askedLately(String(payload.ccn))) {
            if (checks < maxChecks) { checks += 1; mode = await agencyMode(payload, signal); } else pending = true;
          }
          // A lead that has its offer and whose agency has no report yet is left as it is.
          if (offered && !stale && !mode) continue;
          const variables = { ...payload, ...(mode ? { agency_report: mode } : {}) };
          await instantly.updateLeadVariables(lead.id, { ...leadVariables(variables), ...offerFor(variables, { key, now: now() }) }, { signal });
          result.leads += 1;
          if (mode) result.agencies += 1;
        }
        if (!complete) break;
        after = next ?? null;
      } while (after && pages < 100);
      // No launch lists it: its leads and copy are left as they are.
      if (notLaunch) { settled.add(campaign.id); continue; }
      if (after && pages >= 100) complete = false;
      if (!complete) { result.waiting += 1; continue; }
      // No lead to ask about it with: left as it is, as report-links.mjs leaves it.
      if (!owned.has(campaign.id)) { settled.add(campaign.id); continue; }
      if (copy === 'ready') {
        const current = await instantly.campaign(campaign.id, { signal });
        if (agencyOfferCopy(current?.sequences) === 'ready') {
          await instantly.updateSequences(campaign.id, withAgencyOffer(current.sequences), { signal });
          result.offers.push(campaign.name || campaign.id);
        }
      }
      if (pending) result.waiting += 1;
      else doneAt.set(campaign.id, now());
    }
    return result.leads || result.offers.length || result.waiting ? result : null;
  }

  return { run };
}
