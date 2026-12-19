/**
 * Email security scanners' clicks are not report opens (marketing review, 2026-12-19; 20261219090000_report_open_scanner_window.sql).
 *
 * A mail gateway (Proofpoint, Mimecast and the like) fetches every link in an email as it lands, with a real browser's user agent, so
 * Intel's own scanner filter records it as an open. Most of the cold email leads' report opens from December 10 to 18 came 3 seconds to
 * 18 minutes after the email that carried the link, many again minutes after the sequence's next step; the few people who opened theirs
 * did so tens of minutes or hours later. An open within `scannerWindowMs` after the lead's last email is the scanner's.
 *
 * The lead behind each open's reference comes from the database (store.outreachLinkRefLeads) and when its last email went out from
 * Instantly's lead record (status_summary.lastStep). Read only: nothing is written to Instantly. An open that can't be checked (the
 * lookup not there yet, an unknown reference, Instantly not answering) is kept, as every open was before.
 */

export const scannerWindowMs = 20 * 60 * 1000;
/** Instantly lookups a page may make, and how long they may take together; the rest of its opens are kept unchecked. */
export const scannerLookupsPerPage = 50;
export const scannerLookupBudgetMs = 60_000;

/** Whether an open came within the window after the email that carried the link. */
export function scannerOpen(viewedAt, sentAt, windowMs = scannerWindowMs) {
  const viewed = Date.parse(viewedAt ?? ''), sent = Date.parse(sentAt ?? '');
  if (!Number.isFinite(viewed) || !Number.isFinite(sent)) return false;
  return viewed >= sent && viewed - sent < windowMs;
}

/** When Instantly says the lead's last email went out, or null. */
export function lastSentAt(lead) {
  const at = lead?.status_summary?.lastStep?.timestamp_executed;
  return typeof at === 'string' && Number.isFinite(Date.parse(at)) ? at : null;
}

/**
 * The opens of one page without the scanners': { kept, scanners, unchecked }. Each reference's lead is looked up once, at most
 * `maxLookups` a page.
 */
export async function withoutScannerOpens(views, { store, instantly, signal, maxLookups = scannerLookupsPerPage, budgetMs = scannerLookupBudgetMs, now = Date.now } = {}) {
  const list = Array.isArray(views) ? views : [];
  const asBefore = () => ({ kept: list, scanners: 0, unchecked: list.length });
  if (!list.length || typeof store?.outreachLinkRefLeads !== 'function' || !instantly?.configured || typeof instantly.lead !== 'function') return asBefore();
  const refs = [...new Set(list.map(view => String(view?.ref ?? '')).filter(Boolean))].slice(0, 500);
  let leads;
  try { leads = (await store.outreachLinkRefLeads(refs)) ?? {}; }
  catch (error) {
    if (signal?.aborted) throw error;
    return asBefore();
  }
  // Instantly not answering stops the checks for this page, as does the time budget: an unanswered lookup can take 30 seconds, and the
  // page must still be recorded and the cursor moved on within the task's run.
  const sentAt = new Map();
  const started = now();
  let lookups = 0;
  for (const ref of refs) {
    const lead = leads[ref];
    if (typeof lead?.email !== 'string' || typeof lead?.campaign !== 'string') continue;
    if (lookups >= maxLookups || now() - started >= budgetMs) break;
    lookups += 1;
    signal?.throwIfAborted();
    try { sentAt.set(ref, lastSentAt(await instantly.lead({ email: lead.email, campaignId: lead.campaign, signal }))); }
    catch (error) {
      if (signal?.aborted) throw error;
      break;
    }
  }
  const kept = [];
  let scanners = 0, unchecked = 0;
  for (const view of list) {
    const sent = sentAt.get(String(view?.ref ?? ''));
    if (!sent) { unchecked += 1; kept.push(view); continue; }
    if (scannerOpen(view.viewed_at, sent)) { scanners += 1; continue; }
    kept.push(view);
  }
  return { kept, scanners, unchecked };
}
