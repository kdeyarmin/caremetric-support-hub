/**
 * Intel's marketing feed (Intel docs/HUB_MARKETING_FEED.md): the Medicare roster of home health agencies and hospices, headline
 * county figures, and the CCN of an agency found on the web (agency_match), read server to server. Public CMS and Census data only; Intel never sends customer data through it.
 *
 * - One fixed HTTPS address (Intel's production site), no redirects, a bounded response, checked with zod. Unknown fields Intel adds
 *   later are dropped, so a newer Intel never breaks this reader.
 * - Signed exactly as the feed checks: `X-CareMetric-Signature: v1=` and the hex HMAC-SHA256 of `<timestamp>.<raw body>` with the
 *   shared secret (HUB_INTEL_FEED_SECRET here, HUB_MARKETING_FEED_SECRET on Intel), which is the lead-form scheme (`leadSignature`),
 *   and `X-CareMetric-Route-Signature: v2=` over `<timestamp>.<route path>.<raw body>` (`routeSignature`), so a request signed for one
 *   of Intel's routes is refused by another (owner decision, November 29, 2026). Both are sent while Intel still takes the first alone.
 * - Failures carry a code only: never the secret, the request body or Intel's error text.
 */
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { leadSignature } from '../leads.mjs';
import { live } from '../live.mjs';

export const intelFeedFeature = 'platform.agents.growth-roster.v1';
export const intelFeedUrl = 'https://www.caremetricintel.com/api/hub/marketing-feed';
export const intelFeedContract = 'caremetric.marketing-feed.v1';
/** Which agency report links the Hub emailed were opened (Intel docs/HUB_MARKETING_FEED.md "Report views"), signed like the feed. */
export const intelReportViewsUrl = 'https://www.caremetricintel.com/api/hub/report-views';
/** Human opens of a county-report link that carries a lead reference. Absent until Intel deploys the route: a 404 is not a failure. */
export const intelCountyReportViewsUrl = 'https://www.caremetricintel.com/api/hub/county-report-views';
/** Which states Intel has verified, and why not for the rest (Intel docs/HUB_MARKETING_FEED.md "State readiness"). */
export const intelStateReadinessUrl = 'https://www.caremetricintel.com/api/hub/state-readiness';
/** The free county report for a prospect who said yes (Intel docs/HUB_MARKETING_FEED.md "County report"), signed like the feed. */
export const intelCountyReportUrl = 'https://www.caremetricintel.com/api/hub/county-report';
/** The feed allows 60 requests a minute per caller; pages are read at most one a second. */
export const intelFeedPaceMs = 1100;
const maxBytes = 2_000_000;
const validKey = key => typeof key === 'string' && key.length >= 32;
/** `v2=` and the hex HMAC-SHA256 of `<timestamp>.<route path>.<raw body>`: the signature bound to the Intel route it is sent to. */
export function routeSignature(secret, timestamp, route, body) {
  return 'v2=' + createHmac('sha256', secret).update(`${timestamp}.${route}.`).update(body).digest('hex');
}
/** Both signatures for one request to `target` (its path is the route Intel checks). */
const signed = (key, timestamp, target, raw) => ({ 'X-CareMetric-Timestamp': timestamp,
  'X-CareMetric-Signature': leadSignature(key, timestamp, raw), 'X-CareMetric-Route-Signature': routeSignature(key, timestamp, new URL(target).pathname, raw) });
const failure = (code, transient = false) => Object.assign(new Error('Intel\'s marketing feed could not be read.'), { code, transient });

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();
const signal = z.object({ type: z.enum(['newly_certified', 'change_of_ownership', 'closed']), detected_in: z.string().max(10),
  date, detail: z.string().max(500).nullable() });
const count = z.number().finite().nullable();
const item = z.object({
  ccn: z.string().regex(/^[0-9A-Z]{6,10}$/), name: z.string().max(300).nullable(), setting: z.enum(['home_health', 'hospice']),
  city: z.string().max(200).nullable(), state: z.string().regex(/^[A-Z]{2}$/).nullable(), zip: z.string().regex(/^\d{5}$/).nullable(),
  county_fips: z.string().regex(/^\d{5}$/).nullable(), control_type: z.string().max(200).nullable(), control_type_code: z.string().max(20).nullable(),
  certification_date: date, termination_date: date, change_of_ownership_date: date, signals: z.array(signal).max(10),
  contact: z.object({ address: z.string().max(300).nullable(), phone: z.string().regex(/^\d{10}$/).nullable() }).nullable().optional(),
  quality: z.object({ care_star_rating: z.number().min(1).max(5).nullable(), data_year: z.string().max(10).nullable() }).nullable().optional(),
  volume: z.object({ data_year: z.string().max(10), medicare_patients: count, county_fips: z.string().max(5).nullable(), county_share: count,
    county_rank: count, county_providers: count, state_share: count, state_rank: count, state_providers: count }).nullable().optional(),
});
const rosterSchema = z.object({ contract: z.literal(intelFeedContract), action: z.literal('roster'), period: z.string().regex(/^\d{4}Q[1-4]$/).nullable(),
  source_line: z.string().max(1000), items: z.array(item).max(500), next_cursor: z.string().regex(/^[0-9A-Z]{6,10}$/).nullable() });
// company_directory (Intel's server/lib/companyDirectory.ts): one market's providers for the LinkedIn company lists. Intel sends only records
// whose source's terms allow advertising use, so every item says "permitted"; any other value is refused, never assumed.
const directoryMarkets = ['home_health', 'hospice', 'skilled_nursing', 'personal_care', 'assisted_living'];
const directoryItem = z.object({
  key: z.string().regex(/^(?:ccn:[0-9A-Z]{6,10}|license:[A-Z]{2}\|[a-z_]{1,60}\|.{1,64})$/), market: z.enum(directoryMarkets),
  source: z.enum(['cms_provider_of_services', 'cms_nursing_home_directory', 'state_licensing']), name: z.string().min(1).max(300),
  operator: z.string().max(300).nullable(), chain_id: z.string().max(40).nullable(), category: z.string().max(200),
  city: z.string().max(200).nullable(), state: z.string().regex(/^[A-Z]{2}$/), zip: z.string().regex(/^\d{5}$/).nullable(),
  county_fips: z.string().regex(/^\d{5}$/).nullable(), phone: z.string().regex(/^\d{10}$/).nullable(), ccn: z.string().regex(/^[0-9A-Z]{6,10}$/).nullable(),
  license_number: z.string().max(60).nullable(), source_issues: z.array(z.string().regex(/^[a-z_]{1,40}$/)).max(12), as_of: z.string().max(10).nullable(),
  use: z.literal('permitted'),
  // The person the license names, when Intel sends one. Absent until that feed is deployed; a person licensee is read from operator.
  administrator: z.object({ name: z.string().min(1).max(200), title: z.string().max(200).nullable().optional() }).nullable().optional(),
});
const directorySchema = z.object({ contract: z.literal(intelFeedContract), action: z.literal('company_directory'), market: z.enum(directoryMarkets),
  source_line: z.string().max(1000), items: z.array(directoryItem).max(500),
  summary: z.object({ listed: z.number().int().min(0), withheld: z.array(z.object({ reason: z.string().regex(/^[a-z_]{1,40}$/), count: z.number().int().min(0) })).max(10),
    sources: z.array(z.object({ state: z.string().regex(/^[A-Z]{2}$/).nullable(), source: z.string().max(40), use: z.enum(['permitted', 'restricted', 'unreviewed']),
      basis: z.string().max(500), checked: z.string().max(10).nullable(), rows: z.number().int().min(0) })).max(60) }).nullable(),
  next_cursor: z.string().regex(/^[A-Za-z0-9_-]{4,400}$/).nullable() });
/** A directory item as linkedin-cohorts.mjs reads a directory record. */
export const directoryRecordOf = item => ({ key: item.key, market: item.market, ccn: item.ccn, name: item.name, operator: item.operator,
  chainId: item.chain_id, category: item.category, city: item.city, state: item.state, zip: item.zip, phone: item.phone, use: item.use,
  sourceIssues: item.source_issues, licenseNumber: item.license_number,
  administrator: item.administrator ? { name: item.administrator.name, title: item.administrator.title ?? null } : null });
const owner = z.object({ name: z.string().min(1).max(200), kind: z.enum(['individual', 'organization']).nullable(), role: z.string().max(200).nullable(),
  percentage: z.number().min(0).max(100).nullable(), data_year: z.string().max(10).nullable() });
const factsSchema = z.object({ contract: z.literal(intelFeedContract), action: z.literal('agency_facts'), source_line: z.string().max(1000),
  agencies: z.array(z.object({ ccn: z.string().regex(/^[0-9A-Z]{6}$/), owners: z.array(owner).max(20),
    hhvbp: z.record(z.string(), z.unknown()).nullable(), hospice_care_index: z.record(z.string(), z.unknown()).nullable() })).max(25) });
const figure = z.object({ key: z.string().max(80), label: z.string().max(200), value: z.number().finite(), unit: z.string().max(40),
  data_year: z.string().max(10).nullable(), period: z.string().max(80).nullable(), dataset: z.string().max(200), source_line: z.string().max(1000),
  short_source: z.string().max(200).optional(),
  // The care setting a figure is about (Intel 2026-11-16): an email states county figures for the agency's own setting only.
  setting: z.enum(['home_health', 'hospice', 'nursing_home', 'general']).optional() });
const releasesSchema = z.object({ contract: z.literal(intelFeedContract), action: z.literal('releases'), source_line: z.string().max(1000),
  releases: z.array(z.object({ dataset: z.string().regex(/^[a-z0-9_]{1,100}$/), title: z.string().min(1).max(300), data_year: z.string().max(10).nullable(),
    period_start: date, period_end: date, published: date, loaded: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })).max(25) });
const observancesSchema = z.object({ contract: z.literal(intelFeedContract), action: z.literal('observances'), today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  observances: z.array(z.object({ id: z.string().regex(/^[a-z0-9-]{1,80}$/), name: z.string().min(1).max(200), category: z.string().max(40), audience: z.string().max(300),
    sponsor: z.string().max(300), start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), idea: z.string().max(1000) })).max(40) });
const countySchema = z.object({ contract: z.literal(intelFeedContract), action: z.literal('county_figures'), source_line: z.string().max(1000),
  counties: z.array(z.object({ county_fips: z.string().regex(/^\d{5}$/), county_name: z.string().max(200), state: z.string().max(2), figures: z.array(figure).max(40),
    // The hospital that treated the most of the county's residents' Medicare hospital stays (Intel 2026-12-13), or null when the county
    // report's rule names none (a tie, an estimated county). Absent from an Intel that predates it.
    top_hospital: z.object({ ccn: z.string().max(12), name: z.string().min(1).max(200), cases: z.number().finite().positive(), share: z.number().min(0).max(1).nullable(),
      data_year: z.string().max(10).nullable(), dataset: z.string().max(200), source_line: z.string().max(1000), short_source: z.string().max(200) }).nullable().optional() })).max(50),
  not_found: z.array(z.string()).max(50) });

// counties (Intel 2026-11-16): every county of the states asked for, from Intel's Census geography.
const countiesSchema = z.object({ contract: z.literal(intelFeedContract), action: z.literal('counties'),
  counties: z.array(z.object({ county_fips: z.string().regex(/^\d{5}$/), county_name: z.string().max(200), state: z.string().regex(/^[A-Z]{2}$/) })).max(5000) });

// agency_match (Intel docs/HUB_MARKETING_FEED.md): each candidate's CCN with how it matched, and the agency as a roster item, or why
// there is none.
const matchSchema = z.object({ contract: z.literal(intelFeedContract), action: z.literal('agency_match'), period: z.string().regex(/^\d{4}Q[1-4]$/).nullable(),
  source_line: z.string().max(1000), matches: z.array(z.object({ key: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/), ccn: z.string().regex(/^[0-9A-Z]{6}$/).nullable(),
    matched_by: z.enum(['phone', 'name_place']).nullable(), reason: z.string().regex(/^[a-z_]{1,40}$/).nullable(), agency: item.nullable() })).max(25) });

// agency_brief (Intel 2026-11-16): one agency's market report as data, for research only. Never physician names, NPIs or the SSVI. The
// agency's own share, rank, ratings and patient counts are never quoted to it: the Hub keeps them in a brief's research part.
const share = z.number().finite().nullable();
// Intel's Help as a customer reads it (Intel's server/lib/helpTopics.ts): static product documentation, never customer data.
const helpSchema = z.object({ contract: z.literal(intelFeedContract), action: z.literal('help_topics'), product: z.literal('caremetric-intel'),
  canonical_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  sections: z.array(z.object({ id: z.string().min(1).max(80), title: z.string().min(1).max(200),
    topics: z.array(z.object({ heading: z.string().min(1).max(300), summary: z.string().max(1000).optional(), text: z.string().min(1).max(20_000) })).max(100) })).max(60) });
const briefSchema = z.object({ contract: z.literal(intelFeedContract), action: z.literal('agency_brief'), ccn: z.string().regex(/^[0-9A-Z]{6}$/),
  source_line: z.string().max(1000).optional(), found: z.boolean(),
  brief: z.object({
    setting: z.string().max(20), agency: z.object({ ccn: z.string().max(10), name: z.string().max(300), place: z.string().max(300).nullable().optional() }).nullable(),
    unpublished: z.boolean().optional(),
    county: z.object({ fips: z.string().max(5), name: z.string().max(200), state: z.string().max(2) }).nullable(),
    year: z.string().max(10).nullable(),
    position: z.object({ patients: count, county_share: share, county_rank: count, county_providers: count, state_share: share, state_rank: count,
      state_providers: count, state_code: z.string().max(2).nullable().optional() }).nullable(),
    history: z.array(z.object({ data_year: z.string().max(10), patients: count, county_share: share, county_rank: count, state_share: share.optional(),
      state_rank: count.optional() })).max(15).default([]),
    competitors: z.array(z.object({ name: z.string().max(300), patients: count, share, is_agency: z.boolean() })).max(12).default([]),
    county_patients: count.optional(), county_providers: count.optional(),
    figures: z.array(z.object({ key: z.string().max(80), label: z.string().max(200), value: z.string().max(80), source: z.string().max(200).nullable().optional() })).max(12).default([]),
    hospitals: z.array(z.object({ name: z.string().max(300), city: z.string().max(200).nullable().optional(), share, cases: count.optional() })).max(8).default([]),
    hospital_year: z.string().max(10).nullable().optional(),
    clinicians: z.object({ count_label: z.string().max(200).nullable().optional(), listed: count.optional(),
      specialties: z.array(z.object({ specialty: z.string().max(200).nullable(), count })).max(20).default([]) }).nullable().optional(),
    ratings: z.array(z.string().max(300)).max(12).default([]),
    moves: z.array(z.object({ title: z.string().max(200), body: z.string().max(1500) })).max(3).default([]),
  }).nullable() });

// state_readiness (Intel 2026-11-28): the Data Center's 50-state rollout, each state's status and the sentences that say what is left.
const readinessSchema = z.object({ contract: z.literal('caremetric.state-readiness.v1'), at: z.string().max(40), verified: z.number().int().min(0),
  total: z.number().int().min(0), unreadable: z.boolean(),
  states: z.array(z.object({ state: z.string().regex(/^[A-Z]{2}$/), status: z.enum(['verified', 'needs_review', 'blocked', 'unknown']),
    licensing_reviewed: z.boolean(), coverage_reviewed: z.boolean(), workflows_reviewed: z.boolean(), partial: z.string().max(500).nullable(),
    review_due: z.string().max(40).nullable(), counties: z.number().int().min(0).nullable(), homes: z.number().int().min(0),
    gaps: z.array(z.string().max(500)).max(40) })).max(60) });
const countyViewsSchema = z.object({ contract: z.literal('caremetric.county-report-views.v1'),
  views: z.array(z.object({ id: z.number().int().nonnegative(), ref: z.string().regex(/^[A-Za-z0-9_-]{16,40}$/),
    county_fips: z.string().regex(/^\d{5}$/).nullable().optional(), viewed_at: z.string().max(40) })).max(500),
  next_after_id: z.number().int().nonnegative() });
const viewsSchema = z.object({ contract: z.literal('caremetric.report-views.v1'),
  views: z.array(z.object({ id: z.number().int().nonnegative(), ref: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/), ccn: z.string().max(10).nullable(),
    county_fips: z.string().max(5).nullable(), setting: z.string().max(10).nullable(), viewed_at: z.string().max(40) })).max(500),
  next_after_id: z.number().int().nonnegative() });

async function readJson(response) {
  const declared = Number(response.headers?.get?.('content-length'));
  if (declared > maxBytes) throw failure('feed_response_too_large');
  const reader = response.body?.getReader?.();
  if (!reader) throw failure('feed_response_invalid');
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw failure('feed_response_too_large');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw failure('feed_response_invalid'); }
}

/**
 * `enabled` is a live setting (Settings → Customer growth → Find prospects from the Medicare roster); `key` the process secret.
 * Readiness makes no request.
 */
export function intelFeedReader({ features = null, enabled = false, key = '', fetchImpl = fetch, now = Date.now, timeoutMs = 30_000, url = intelFeedUrl, viewsUrl = intelReportViewsUrl,
  countyViewsUrl = intelCountyReportViewsUrl, readinessUrl = intelStateReadinessUrl, countyReportUrl = intelCountyReportUrl } = {}) {
  const readiness = () => ({ declared: features?.has?.(intelFeedFeature) === true, enabled: live(enabled) === true, signing: validKey(key) });
  const configured = () => Object.values(readiness()).every(Boolean);
  async function call(body, schema, { signal, target = url, timeout = timeoutMs } = {}) {
    if (!configured()) throw failure('feed_not_configured');
    signal?.throwIfAborted();
    const raw = JSON.stringify(body);
    const timestamp = String(Math.floor(now() / 1000));
    const bounded = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout);
    let response;
    try {
      response = await fetchImpl(target, { method: 'POST', redirect: 'error', cache: 'no-store', signal: bounded,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...signed(key, timestamp, target, raw) }, body: raw });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw failure('feed_unavailable', true);
    }
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      if (response.status === 401 || response.status === 403) throw failure('feed_not_permitted');
      if (response.status === 400) throw failure('feed_request_refused');
      if (response.status === 429) throw failure('feed_rate_limited', true);
      if (response.status === 503 || response.status === 404) throw failure('feed_not_ready', true);
      throw failure('feed_unavailable', true);
    }
    const parsed = schema.safeParse(await readJson(response));
    if (!parsed.success) throw failure('feed_response_invalid');
    return parsed.data;
  }
  return {
    readiness, get configured() { return configured(); }, paceMs: intelFeedPaceMs,
    /** One page of the roster for `states`, with the agencies' public contact, quality and volume details. */
    roster: ({ states, cursor = null, limit = 500, include = ['contact', 'quality', 'volume'], signal } = {}) =>
      call({ action: 'roster', states, ...(cursor ? { cursor } : {}), limit, include }, rosterSchema, { signal }),
    /** Headline figures for up to 50 counties, each with its unit, year and source line. */
    countyFigures: ({ countyFips, signal } = {}) => call({ action: 'county_figures', county_fips: countyFips }, countySchema, { signal }),
    /** Every county of `states` (two-letter codes): its FIPS code, name and state, so a county with no agency located in it is known too. */
    counties: ({ states, signal } = {}) => call({ action: 'counties', states }, countiesSchema, { signal }),
    /** The CMS and Census datasets Intel loaded a new release of in the last `sinceDays` days (catalog metadata only). */
    releases: ({ sinceDays = 30, signal } = {}) => call({ action: 'releases', since_days: sinceDays }, releasesSchema, { signal }),
    /** Healthcare observances starting in the next `days` days, from Intel's fixed calendar. */
    observances: ({ days = 45, signal } = {}) => call({ action: 'observances', days }, observancesSchema, { signal }),
    /**
     * For up to 25 agencies found on the web ({ key, name, state, city?, zip?, phones?, domain? }), the home health or hospice CCN each
     * one is, by a number it publishes or its name and place, or none. The numbers go to Intel in this request only.
     */
    agencyMatch: ({ candidates, signal } = {}) => call({ action: 'agency_match', candidates }, matchSchema, { signal }),
    /**
     * One page of a market's company directory for the LinkedIn company lists (`market`: home_health, hospice, skilled_nursing,
     * personal_care or assisted_living). The first page also says what Intel withheld and why: a state whose terms do not allow advertising
     * use, a family-home program, a withheld name, a hospital's swing beds, a closed agency.
     */
    companyDirectory: ({ market, states, cursor = null, limit = 500, signal } = {}) =>
      call({ action: 'company_directory', market, states, ...(cursor ? { cursor } : {}), limit }, directorySchema, { signal }),
    /** Up to 25 agencies' owners (CMS All Owners), HHVBP score and Hospice Care Index, for research only. */
    agencyFacts: ({ ccns, signal } = {}) => call({ action: 'agency_facts', ccns }, factsSchema, { signal }),
    /** One agency's market report as data (share, rank, county leaders, hospitals, ratings, moves): research only, never quoted to it. */
    agencyBrief: ({ ccn, signal } = {}) => call({ action: 'agency_brief', ccn }, briefSchema, { signal }),
    /** Intel's Help guide as a customer reads it, for the Hub's guide search (concierge/knowledge.mjs, intelHelpGuides). */
    helpTopics: ({ signal } = {}) => call({ action: 'help_topics' }, helpSchema, { signal }),
    /** One page of the report opens Intel recorded after `afterId`: { views: [{ id, ref, ccn, viewed_at }], next_after_id }. */
    reportViews: ({ afterId = 0, limit = 200, signal } = {}) => call({ after_id: afterId, limit }, viewsSchema, { signal, target: viewsUrl }),
    /**
     * One page of county-report opens after `afterId`: { views: [{ id, ref, county_fips, viewed_at }], next_after_id }.
     * `{ missing: true }` when Intel answers 404, so a Hub deploy before that route does not fail the read.
     */
    async countyReportViews({ afterId = 0, limit = 200, signal } = {}) {
      try { return await call({ after_id: afterId, limit }, countyViewsSchema, { signal, target: countyViewsUrl }); }
      catch (error) {
        if (error?.code === 'feed_not_ready' && signal?.aborted !== true) return { missing: true };
        throw error;
      }
    },
    /**
     * Which states Intel has verified: { checkedAt, verified, total, unreadable, states: { PA: { status, gaps, partial, reviewDue, counties,
     * homes, reviews } } }. Intel runs its 50-state audit for it (kept ten minutes there), so it may take up to a minute.
     */
    /**
     * Asks Intel to email the free county report to someone who asked for it: { sent: true }, { sent: false, why }, or { missing: true }
     * when this route can't be used (the feed is not set up, or an Intel release without the route answers 404 with no message), so the
     * caller asks through the public form instead (outreach/webhook.mjs sendCountyReport). Never throws but for the caller's own abort.
     */
    async countyReport({ state, countyFips, email, attribution, signal } = {}) {
      if (!configured()) return { missing: true };
      const raw = JSON.stringify({ state, county_fips: countyFips, email, ...(attribution ? { attribution } : {}) });
      const timestamp = String(Math.floor(now() / 1000));
      let response;
      try {
        response = await fetchImpl(countyReportUrl, { method: 'POST', redirect: 'error', cache: 'no-store',
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...signed(key, timestamp, countyReportUrl, raw) }, body: raw });
      } catch (error) {
        if (signal?.aborted) throw error;
        // Intel kept working after this side gave up, so a report asked for may well have gone: the claim is kept and the owner
        // told it may be on its way, never asked to send it again (cross-app contracts review of November 29, 2026, 5).
        if (error?.name === 'TimeoutError') return { sent: false, why: 'unconfirmed', uncertain: true };
        return { sent: false, why: 'unreachable' };
      }
      const body = await readJson(response).catch(() => null);
      if (response.status === 404 && !(body && typeof body.message === 'string')) return { missing: true };
      // A 202 is a report that may already be on its way (Intel's mail service didn't confirm it): sent, as far as asking again goes.
      if (response.ok) return { sent: true, ...(response.status === 202 ? { pending: true } : {}) };
      // A suppressed address (409 suppressed) is said as such, apart from a limit (429).
      return { sent: false, why: typeof body?.code === 'string' && /^[a-z_]{1,40}$/.test(body.code) ? body.code : `status_${response.status}` };
    },
    async stateReadiness({ signal } = {}) {
      const answer = await call({}, readinessSchema, { signal, target: readinessUrl, timeout: Math.max(timeoutMs, 90_000) });
      return { checkedAt: answer.at, verified: answer.verified, total: answer.total, unreadable: answer.unreadable,
        states: Object.fromEntries(answer.states.map(s => [s.state, { status: s.status, gaps: s.gaps, partial: s.partial, reviewDue: s.review_due,
          counties: s.counties, homes: s.homes, reviews: { licensing: s.licensing_reviewed, coverage: s.coverage_reviewed, workflows: s.workflows_reviewed } }])) };
    },
  };
}
