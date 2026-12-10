/**
 * A hidden reference for each Instantly lead (20261209040000_intel_campaign_attribution.sql).
 *
 * The reference is minted in the database, 16 random bytes as base64url with the padding removed, and stored against the Instantly
 * lead id. Asking again returns the same reference. This walk (syncOutreachLinkRefs, the growth attribution pass) only reads Instantly
 * (campaigns, one page of leads, and campaign analytics). It does not change a campaign, a lead, or email open tracking.
 *
 * The state launch task then signs each lead's report link with its reference (linkRefSigner below; owner, 2026-12-10: "fix the report
 * links that can't credit opens"): countyReportPath({ countyFips, secret, ref }) puts `r` on the token, and Intel credits the opens.
 */
import { live } from '../live.mjs';
import { countyReportPath } from './county-link.mjs';
import { handBuiltCampaigns, leadVariables } from './report-links.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One lead as the database stores it. A lead without an id or an email is left out. */
export function linkRefLead(lead, campaign) {
  const email = String(lead?.email ?? '').trim().toLowerCase();
  if (!uuid.test(String(lead?.id ?? '')) || !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email)) return null;
  const payload = lead.payload && typeof lead.payload === 'object' && !Array.isArray(lead.payload) ? lead.payload : {};
  const fromPayload = /^[A-Z]{2}$/.test(payload.state) ? payload.state : null;
  const fips = /^\d{5}$/.test(String(payload.county_fips ?? '')) ? payload.county_fips : null;
  return {
    leadId: String(lead.id).toLowerCase(), campaignId: String(campaign.id).toLowerCase(),
    campaignName: String(campaign.name ?? '').slice(0, 200), email, countyFips: fips,
    state: fromPayload ?? (handBuiltCampaigns.has(campaign.id) ? 'PA' : null),
  };
}

/**
 * Records references for up to `maxLeads` Instantly leads and the campaigns' emailed counts. Returns where it stopped.
 * Never calls a write on Instantly.
 */
export async function syncOutreachLinkRefs({ instantly, store, maxLeads = 200, signal } = {}) {
  if (!instantly?.configured || typeof instantly.campaigns !== 'function' || typeof instantly.campaignLeads !== 'function'
    || typeof store?.outreachLinkRefsEnsure !== 'function') return { skipped: 'instantly_not_configured' };
  let emailedCampaigns = 0;
  if (typeof instantly.analytics === 'function' && typeof store.outreachCampaignStats === 'function') {
    const stats = await instantly.analytics({ signal });
    const rows = Object.entries(stats).map(([campaignId, row]) => ({ campaignId, campaignName: row.name ?? '', emailed: row.contacted }));
    emailedCampaigns = Number(await store.outreachCampaignStats(rows) ?? 0);
  }
  const campaigns = await instantly.campaigns({ signal });
  if (!campaigns.length) return { leads: 0, emailedCampaigns };
  const cursor = typeof store.outreachLinkRefCursor === 'function' ? await store.outreachLinkRefCursor() : {};
  let index = campaigns.findIndex(campaign => campaign.id === cursor?.campaignId);
  if (index < 0) index = 0;
  let after = campaigns[index]?.id === cursor?.campaignId ? (cursor?.after ?? null) : null;
  let leads = 0;
  while (leads < maxLeads && index < campaigns.length) {
    signal?.throwIfAborted();
    const campaign = campaigns[index];
    const page = await instantly.campaignLeads(campaign.id, { after, limit: Math.min(100, maxLeads - leads), signal });
    const batch = page.items.map(lead => linkRefLead(lead, campaign)).filter(Boolean);
    if (batch.length) leads += Number(await store.outreachLinkRefsEnsure(batch) ?? 0);
    else leads += page.items.length;
    const save = typeof store.outreachLinkRefCursorSave === 'function' ? store.outreachLinkRefCursorSave.bind(store) : async () => {};
    if (page.next && leads < maxLeads) {
      await save(campaign.id, page.next);
      break;
    }
    if (page.next) { await save(campaign.id, page.next); break; }
    index += 1;
    after = null;
    const next = campaigns[index];
    await save(next?.id ?? null, null);
    if (!next) break;
  }
  return { leads, emailedCampaigns };
}

/** The batch the owner held back and said not to launch (report-links.mjs handBuiltCampaigns): its leads are left as they are. */
export const heldCampaign = '7deb4b8f-30fd-4795-86cb-27e83fabf5f4';
/** Instantly's campaign statuses with emails still to send: draft, active and paused. */
const sendingCampaign = new Set([0, 1, 2]);
/** Instantly's lead statuses with nothing more to send: completed, bounced, unsubscribed and skipped. */
const finishedLead = new Set([3, -1, -2, -3]);
/** A campaign whose leads were all found signed is read again after this long: a launch adds leads to its campaigns. */
export const signedRecheckMs = 6 * 60 * 60 * 1000;

/**
 * What a lead's `report_path` names: the county its link opens and the reference it carries. `/<token>` is Intel's signed link
 * (county-link.mjs; its claims are read, not checked: the Hub signs it again); `?state=..&county=..` is the free report form.
 */
export function reportPathClaims(path) {
  const value = String(path ?? '').trim();
  const fipsOf = raw => (/^\d{5}$/.test(String(raw ?? '')) ? String(raw) : null);
  if (value.startsWith('/')) {
    try {
      const claims = JSON.parse(Buffer.from(value.slice(1).split('.')[0], 'base64url').toString('utf8'));
      return { fips: fipsOf(claims?.f), ref: typeof claims?.r === 'string' && claims.r ? claims.r : null };
    } catch { return { fips: null, ref: null }; }
  }
  if (value.startsWith('?')) return { fips: fipsOf(new URLSearchParams(value.slice(1)).get('county')), ref: null };
  return { fips: null, ref: null };
}

/**
 * Signs each lead's county report link with that lead's own reference, so Intel credits its opens to the lead. A link with no reference,
 * or another lead's, is signed again for the county it already opens (a form link with a county becomes the one-click link); the lead's
 * other variables are sent with it, as report-links.mjs does. A lead with no county, or no reference yet (the growth attribution pass mints
 * them a page at a time), keeps its link until a later run. Leads with nothing more to send, finished campaigns and the held batch are
 * left. At most `maxLeads` leads are changed and `budgetMs` spent a run; a campaign stopped part-way is read again on the next run,
 * one found all signed after `signedRecheckMs`. Nothing is done while County report attribution is off (`enabled`,
 * growth.county_report_views), or without the feed secret and the database's references (store.linkRefsFor).
 */
export function linkRefSigner({ instantly = null, store = null, secret = '', enabled = false, now = () => Date.now(), maxLeads = 150, budgetMs = 90_000 } = {}) {
  const signedAt = new Map();

  async function run({ signal } = {}) {
    const key = String(live(secret) ?? '').trim();
    if (live(enabled) !== true || key.length < 32 || !instantly?.configured || typeof instantly.campaigns !== 'function' || typeof instantly.campaignLeads !== 'function'
      || typeof instantly.updateLeadVariables !== 'function' || typeof store?.linkRefsFor !== 'function') return null;
    const started = now();
    const result = { signed: 0, waiting: 0 };
    const spent = () => result.signed >= maxLeads || now() - started > budgetMs;
    for (const campaign of await instantly.campaigns({ signal })) {
      if (!uuid.test(String(campaign?.id ?? '')) || campaign.id === heldCampaign || !sendingCampaign.has(campaign.status)) continue;
      if (now() - (signedAt.get(campaign.id) ?? -Infinity) < signedRecheckMs) continue;
      if (spent()) { result.waiting += 1; continue; }
      let after = null; let complete = true; let pages = 0;
      do {
        signal?.throwIfAborted();
        // The budget holds between pages too, signed or not: a campaign stopped here is read again on the next run.
        if (pages > 0 && spent()) { complete = false; break; }
        const { items, next } = await instantly.campaignLeads(campaign.id, { after, signal });
        pages += 1;
        const leads = items.filter(lead => uuid.test(String(lead?.id ?? '')) && !finishedLead.has(lead?.status));
        const refs = leads.length ? (await store.linkRefsFor(leads.map(lead => String(lead.id).toLowerCase()))) ?? {} : {};
        for (const lead of leads) {
          const payload = lead.payload && typeof lead.payload === 'object' && !Array.isArray(lead.payload) ? lead.payload : {};
          const { fips, ref: carried } = reportPathClaims(payload.report_path);
          const ref = refs[String(lead.id).toLowerCase()] ?? null;
          if (!fips) continue;
          if (!ref) { complete = false; continue; }
          if (carried === ref) continue;
          if (spent()) { complete = false; break; }
          const path = countyReportPath({ countyFips: fips, secret: key, ref, now: now() });
          await instantly.updateLeadVariables(lead.id, { ...leadVariables(payload), report_path: path }, { signal });
          result.signed += 1;
        }
        if (!complete && spent()) break;
        after = next ?? null;
      } while (after && pages < 100);
      if (after && pages >= 100) complete = false;
      if (complete) signedAt.set(campaign.id, now());
      else result.waiting += 1;
    }
    return result.signed || result.waiting ? result : null;
  }

  return { run };
}
