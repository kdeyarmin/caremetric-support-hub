/**
 * Which agencies opened their market report (20261116120000_growth_report_views.sql; owner decision 2026-11-16).
 *
 * `growth.views`, every 15 minutes, while Settings → Customer growth → "Learn which agencies opened their report" is on, reads the opens
 * Intel recorded since the last read (Intel's signed POST /api/hub/report-views: the Hub's reference on the link, the CCN and the time;
 * never who opened it), a few pages at most, and the database records each one that came after the agency's first email. The owner is
 * told when an agency opens its report for the first time; the Marketing Manager's second email to it reads the open
 * (draft.mjs `viewedTouchAngle`). Only counts are returned.
 */
import { live } from '../live.mjs';
import { countyAttributionPass } from './county-views.mjs';
import { withoutScannerOpens } from './scanner-opens.mjs';

export const growthReportViewsFeature = 'platform.agents.growth-report-views.v1';
// A cold email lead's agency report opens (20261213190000_agency_report_lead_views.sql; server/outreach/report-offer.mjs).
export const agencyReportLeadViewsFeature = 'platform.agents.agency-report-lead-views.v1';
export const viewPagesPerRun = 5;
const pageSize = 200;
const uuidRef = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function viewsHandlers({ growth, features = null, notifier = null }) {
  const has = feature => (features instanceof Set ? features.has(feature) : Array.isArray(features) && features.includes(feature));
  const declared = has(growthReportViewsFeature);
  const leadViews = has(agencyReportLeadViewsFeature) && typeof growth?.store?.agencyReportLeadViewsRecord === 'function';
  if (!growth || !declared || typeof growth.store?.reportViewsRecord !== 'function') return {};
  async function views(task, { signal } = {}) {
    if (task.agent?.autonomy === 'observe') return { result: { skipped: 'observe_only' } };
    const agencyOn = live(growth.views?.enabled) === true;
    const countyOn = live(growth.county?.enabled) === true;
    if (!agencyOn && !countyOn) return { result: { skipped: 'off' } };
    const feed = growth.views?.feed;
    if (agencyOn && (!feed?.configured || typeof feed.reportViews !== 'function') && !countyOn) return { result: { skipped: 'feed_not_configured' } };
    const counts = { read: 0, recorded: 0, ignored: 0, firstViews: 0 };
    if (agencyOn && feed?.configured && typeof feed.reportViews === 'function') {
      let after = Number(await growth.store.reportViewsCursor()) || 0;
      for (let page = 0; page < viewPagesPerRun; page++) {
        signal?.throwIfAborted();
        const answer = await feed.reportViews({ afterId: after, limit: pageSize, signal });
        if (!answer.views.length) break;
        // An owner sequence's link carries the send list's own reference (owner-sequence.mjs), never an opportunity's id: its opens are the
        // sequence's to record, before the cursor moves on.
        const sequenceViews = answer.views.filter(view => !uuidRef.test(String(view.ref ?? ''))).map(view => ({ ref: view.ref, viewed_at: view.viewed_at }));
        if (sequenceViews.length && growth.sequences?.declared?.()) counts.sequences = (counts.sequences ?? 0) + Number(await growth.sequences.recordViews(sequenceViews) ?? 0);
        // And a state launch lead's agency report (report-offer.mjs signs it with the lead's own reference): kept by that reference.
        const coldViews = answer.views.filter(view => !uuidRef.test(String(view.ref ?? '')));
        // A mail gateway's scan within twenty minutes after the lead's last email is not an open (scanner-opens.mjs).
        if (coldViews.length && leadViews) {
          const { kept: people, scanners } = await withoutScannerOpens(coldViews, { store: growth.store, instantly: growth.county?.instantly, signal });
          if (scanners) counts.leadScannerOpens = (counts.leadScannerOpens ?? 0) + scanners;
          const kept = people.length ? await growth.store.agencyReportLeadViewsRecord(people.map(view => ({ id: view.id, ref: view.ref, ccn: view.ccn, viewed_at: view.viewed_at }))) : null;
          counts.leadOpens = (counts.leadOpens ?? 0) + Number(kept?.recorded ?? 0);
        }
        const saved = await growth.store.reportViewsRecord(answer.views.map(view => ({ id: view.id, ref: view.ref, ccn: view.ccn, viewed_at: view.viewed_at })), answer.next_after_id);
        counts.read += answer.views.length; counts.recorded += Number(saved?.recorded ?? 0); counts.ignored += Number(saved?.ignored ?? 0);
        for (const first of saved?.firstViews ?? []) {
          counts.firstViews++;
          if (!notifier) continue;
          const name = String(first.name ?? 'An agency').slice(0, 120);
          await notifier.send({ severity: 'info', subject: `${name} opened its market report`,
            body: `${name} opened the free market report from its CareMetric Intel email (${new Date(first.viewedAt).toLocaleString('en-US', { timeZone: 'America/New_York' })} Eastern). Its second email will follow up on the report instead of starting a new angle. Open Growth to see the agency and its brief.`,
            dedupeKey: `growth:report-viewed:${first.opportunity}`, agentKey: task.agentKey, taskId: task.id, attention: 'update' });
        }
        after = answer.next_after_id;
        if (answer.views.length < pageSize) break;
      }
    }
    if (countyOn) counts.county = await countyAttributionPass({ enabled: true, feed: growth.county.feed, store: growth.store, instantly: growth.county.instantly, signal });
    return { result: counts };
  }
  return { 'growth.views': views };
}
