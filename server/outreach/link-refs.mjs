/**
 * A hidden reference for each Instantly lead (20261209040000_intel_campaign_attribution.sql).
 *
 * The reference is minted in the database, 16 random bytes as base64url with the padding removed, and stored against the Instantly
 * lead id. Asking again returns the same reference. This walk only reads Instantly (campaigns, one page of leads, and campaign
 * analytics). It does not change a campaign, a lead, or email open tracking. Re-minting report_path with the reference is a later step:
 * countyReportPath({ countyFips, secret, ref }) puts `r` on the token.
 */
import { handBuiltCampaigns } from './report-links.mjs';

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
