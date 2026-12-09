/**
 * County-report opens for cold email (20261209040000_intel_campaign_attribution.sql).
 *
 * Intel's POST /api/hub/county-report-views, signed like the agency report feed. A 404 means that route is not deployed yet: the read
 * waits and the task still succeeds. Opens are stored by the hidden reference. The reference sync reads Instantly and does not write to it.
 */
import { syncOutreachLinkRefs } from '../outreach/link-refs.mjs';

export const countyViewPagesPerRun = 5;
const pageSize = 200;

/** One run of the open feed. `{ skipped: 'intel_not_deployed' }` when Intel has no such route yet. */
export async function pullCountyReportViews({ enabled, feed, store, signal, pages = countyViewPagesPerRun } = {}) {
  if (enabled !== true) return { skipped: 'off' };
  if (!feed?.configured || typeof feed.countyReportViews !== 'function' || typeof store?.countyReportViewsRecord !== 'function') {
    return { skipped: 'feed_not_configured' };
  }
  let after = Number(await store.countyReportViewsCursor()) || 0;
  const counts = { read: 0, recorded: 0, ignored: 0 };
  for (let page = 0; page < pages; page += 1) {
    signal?.throwIfAborted();
    let answer;
    try { answer = await feed.countyReportViews({ afterId: after, limit: pageSize, signal }); }
    catch (error) {
      if (error?.code === 'feed_not_ready') return { ...counts, skipped: 'intel_not_deployed' };
      throw error;
    }
    if (answer?.missing) return { ...counts, skipped: 'intel_not_deployed' };
    if (!answer?.views?.length) break;
    const saved = await store.countyReportViewsRecord(answer.views.map(view => ({
      id: view.id, ref: view.ref, county_fips: view.county_fips ?? null, viewed_at: view.viewed_at,
    })), answer.next_after_id);
    counts.read += answer.views.length;
    counts.recorded += Number(saved?.recorded ?? 0);
    counts.ignored += Number(saved?.ignored ?? 0);
    after = answer.next_after_id;
    if (answer.views.length < pageSize) break;
  }
  return counts;
}

/** References for Instantly leads, then the opens. A failure of one does not hide the other. */
export async function countyAttributionPass({ enabled, feed, store, instantly, signal } = {}) {
  if (enabled !== true) return { skipped: 'off' };
  const out = {};
  try { out.refs = await syncOutreachLinkRefs({ instantly, store, signal }); }
  catch (error) {
    if (signal?.aborted) throw error;
    out.refs = { skipped: 'failed' };
  }
  out.views = await pullCountyReportViews({ enabled: true, feed, store, signal });
  return out;
}
