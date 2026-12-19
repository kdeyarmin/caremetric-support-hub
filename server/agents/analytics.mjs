/** Owner analytics: only aggregate, read-only reports; no agent execution, emails, payments or ad changes. */
import { easternDate, easternMidnight } from './accounts/week.mjs';
import { monthlyTotals } from './accounts/money.mjs';
import { intelOnboardingSegment, intelSegments } from './accounts/intel-onboarding.mjs';
import { readAccountsSnapshot } from './tasks/accounts.mjs';
import { searchConsoleReader } from './seo/search-console.mjs';
import { searchFigures } from './scorecard/compose.mjs';
import { live } from '../live.mjs';
import { microsoftDelivery } from '../marketing/microsoft.mjs';
import { bingTraffic } from '../marketing/performance.mjs';
import { accounts } from '../marketing/inventory.mjs';

export const periods = ['month', 'lastMonth', '7', '30', '90'];
const dayMs = 86_400_000;
const shift = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * dayMs).toISOString().slice(0, 10);
const daysBetween = (a, b) => (Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / dayMs;
const known = n => typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
const sum = values => values.length > 0 && values.every(v => v !== null) ? values.reduce((a, b) => a + b, 0) : null;
const productKeys = ['caremetric-intel', 'carebase'];
const fields = ['countyReports', 'trialStarts', 'verifiedTrialStarts', 'activated', 'verifiedPaid', 'delivered', 'replies', 'bounces', 'complaints'];
const verifiedFields = new Set(['verifiedTrialStarts', 'verifiedPaid']);
const inboundFields = [
  'outside_report_requests', 'report_requests', 'internal_report_requests', 'test_report_requests', 'report_requests_without_usable_email',
  'outside_billing_trial_accounts', 'internal_billing_trial_accounts', 'test_billing_trial_accounts', 'trial_accounts_without_usable_contact',
];
export function analyticsWindow(period, now = new Date()) {
  if (!periods.includes(period)) throw new RangeError('Invalid analytics period.');
  const today = easternDate(now);
  const month = today.slice(0, 7) + '-01';
  const previousMonth = shift(month, -1).slice(0, 7) + '-01';
  const fallback = period === 'month' && month === today;
  const end = period === 'lastMonth' || fallback ? month : today;
  const start = period === 'lastMonth' || fallback ? previousMonth : period === 'month' ? month : shift(end, -Number(period));
  const days = daysBetween(start, end);
  return { start, end, previousStart: shift(start, -days), days, fallback };
}
const intervals = (start, end, size) => {
  const rows = [];
  for (let date = start; date < end;) {
    const until = shift(date, Math.min(size, daysBetween(date, end)));
    rows.push({ start: date, end: until });
    date = until;
  }
  return rows;
};
function factsOf(raw, range) {
  const start = easternMidnight(range.start).getTime();
  const coverage = Date.parse(raw?.lifecycleStartedAt ?? '');
  const covered = Number.isFinite(coverage) && coverage <= start;
  const products = Object.fromEntries(productKeys.map(key => {
    const row = Array.isArray(raw?.products) ? raw.products.find(p => p.product === key) : null;
    return [key, Object.fromEntries(fields.map(field => [field, verifiedFields.has(field) && !covered ? null : count(row?.[field])]))];
  }));
  const intelInbound = Object.fromEntries(inboundFields.map(field => [field, count(raw?.intelInbound?.[field])]));
  return { ...range, products, intelInbound, aiSpendCents: known(raw?.aiSpendCents), marketingSpendCents: known(raw?.marketingSpendCents) };
}
function aggregate(rows) {
  return { products: Object.fromEntries(productKeys.map(key => [key, Object.fromEntries(fields.map(field => [field, sum(rows.map(row => row.products[key][field]))]))])),
    intelInbound: Object.fromEntries(inboundFields.map(field => [field, sum(rows.map(row => row.intelInbound[field]))])),
    aiSpendCents: sum(rows.map(row => row.aiSpendCents)), marketingSpendCents: sum(rows.map(row => row.marketingSpendCents)) };
}
export function billingSummary(snapshot) {
  // Never mix test/unverified Stripe data, currencies or an incomplete paginated snapshot.
  if (snapshot?.mode !== 'live' || !Array.isArray(snapshot.accounts) || snapshot.truncated !== false || snapshot.accounts.length !== snapshot.total || !Array.isArray(snapshot.coupons)) return null;
  const subscriptions = snapshot.accounts.flatMap(account => account.subscriptions ?? []);
  const keys = [...new Set([...productKeys, ...subscriptions.map(s => s.app).filter(key => typeof key === 'string' && /^[a-z0-9-]{1,80}$/.test(key))])];
  return keys.map(product => {
    const rows = subscriptions.filter(s => s.app === product);
    const dollars = rows.every(s => Array.isArray(s.items) && s.items.length > 0 && s.items.every(item => item.currency === 'usd'));
    const totals = dollars ? monthlyTotals(rows, snapshot.coupons) : null;
    const valid = totals && Number.isFinite(totals.mrrCents) && Number.isFinite(totals.trialMrrCents);
    return { product, subscriptions: rows.length, active: rows.filter(s => s.status === 'active' && !s.pause_behavior).length,
      trialing: rows.filter(s => s.status === 'trialing').length, pastDue: rows.filter(s => s.status === 'past_due').length,
      paused: rows.filter(s => s.status === 'paused' || s.pause_behavior).length,
      canceled: rows.filter(s => s.status === 'canceled').length, canceling: rows.filter(s => s.cancel_at_period_end && ['active', 'trialing', 'past_due'].includes(s.status)).length,
      mrrCents: valid ? totals.mrrCents : null, trialMrrCents: valid ? totals.trialMrrCents : null };
  });
}
/** One bounded, complete live lifecycle snapshot. Its SQL already excludes internal accounts and non-live data.
 * Do not page across a moving snapshot, expose account identifiers, or treat missing receipts as proof of inactivity.
 * This is a current cohort, not a conversion rate or a historical funnel. */
export function intelTrialCohort(snapshot) {
  if (snapshot?.mode !== 'live' || !Array.isArray(snapshot.accounts) || snapshot.truncated !== false ||
      snapshot.accounts.length !== snapshot.total) return null;
  const asOf = Date.parse(snapshot.generatedAt ?? '');
  if (!Number.isFinite(asOf)) return null;
  const seen = new Set();
  const result = { asOf: new Date(asOf).toISOString(), trials: 0, expiredTrialing: 0, canceling: 0,
    endingWithin7Days: 0, cardConfirmed: 0, territoryRecorded: 0, firstValueRecorded: 0, firstValueUnknown: 0, activeReceipt7Days: 0,
    suppressed: 0, noUsableEmail: 0, segments: Object.fromEntries(intelSegments.map(key => [key, 0])) };
  const timestamp = value => typeof value === 'string' ? Date.parse(value) : NaN;
  for (const row of snapshot.accounts) {
    if (row?.product !== 'caremetric-intel' || typeof row.tenant !== 'string' || !row.tenant || seen.has(row.tenant)) return null;
    seen.add(row.tenant);
    // The lifecycle SQL emits only these statuses. An unknown status cannot establish an empty cohort.
    if (!['trialing', 'active', 'canceled', 'incomplete_expired', 'paused'].includes(row.status)) return null;
    if (row.status !== 'trialing') continue;
    const start = timestamp(row.trialStart ?? row.created), end = timestamp(row.trialEnd);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > asOf || end <= start) return null;
    if (end <= asOf) { result.expiredTrialing++; continue; }
    if (typeof row.cancelling !== 'boolean' || typeof row.countyChosen !== 'boolean' || typeof row.hasEmail !== 'boolean' || typeof row.suppressed !== 'boolean' ||
        !['cardConfirmedAt','firstValueAt','activeAt','industry'].every(key => Object.hasOwn(row,key))) return null;
    for (const key of ['cardConfirmedAt','firstValueAt','activeAt']) {
      if (row[key] !== null && (!Number.isFinite(timestamp(row[key])) || timestamp(row[key]) > asOf)) return null;
    }
    result.trials++;
    result.canceling += Number(row.cancelling);
    result.endingWithin7Days += Number(end - asOf <= 7 * dayMs);
    result.cardConfirmed += Number(row.cardConfirmedAt !== null);
    result.territoryRecorded += Number(row.countyChosen);
    // The snapshot exposes the lifetime earliest receipt, not a trial-scoped existence query.
    // A pre-trial receipt cannot establish whether a later receipt occurred during this trial.
    if (row.firstValueAt !== null && timestamp(row.firstValueAt) < start) result.firstValueUnknown++;
    else result.firstValueRecorded += Number(timestamp(row.firstValueAt) >= start);
    result.activeReceipt7Days += Number(timestamp(row.activeAt) >= Math.max(start, asOf - 7 * dayMs));
    result.suppressed += Number(row.suppressed);
    result.noUsableEmail += Number(!row.hasEmail);
    result.segments[intelOnboardingSegment(row.industry)]++;
  }
  if (result.firstValueUnknown > 0) result.firstValueRecorded = null;
  return result;
}

// Only validated aggregate fields from the existing server-scoped lifecycle read cross the owner API.
const attributionKeys=["currentTrials","uniqueSignupMatches","unmatched","ambiguous","insufficientWindow","matchesWithRecordedTags","matchesWithoutRecordedTags","signupReceipts90d","resolvedSignupReceipts90d"];
const conversionKeys=["observedFirstTrialAccounts","elapsed","inFlight","indeterminate","verifiedSameTrialPayment","unresolvedPaymentEvidence","noObservedPayment","elapsedVerifiedPayment","elapsedUnresolvedPayment","elapsedNoObservedPayment"];
const aggregateCounts = (value,keys) => {
  if (value?.state!=='observed' || !keys.every(key => count(value[key])!==null)) return null;
  return Object.fromEntries(keys.map(key=>[key,value[key]]));
};
const sourceKeys=["google_click_id","meta_click_id","linkedin_click_id","multiple_click_ids","utm_only","unknown_source","no_signup_match","ambiguous_signup","incomplete_window"];
const sourceCountKeys=["accounts","elapsed","inFlight","indeterminate","verifiedPaidEvidence","unresolvedPayment","noObservedPayment","indeterminatePayment","paidReceiptAtOrAfterSignup","paidReceiptBeforeSignup"];
function sourcePaymentEvidence(raw,conversion) {
  if(raw?.state!=='observed'||!conversion||count(raw.cohortAccounts)===null||
    raw.cohortAccounts!==conversion.observedFirstTrialAccounts||!Array.isArray(raw.sources)||raw.sources.length!==sourceKeys.length)return null;
  const rows=new Map();
  for(const row of raw.sources){
    if(!row||!sourceKeys.includes(row.source)||rows.has(row.source)||!sourceCountKeys.every(k=>count(row[k])!==null))return null;
    const platform=sourceKeys.slice(0,3).includes(row.source);
    const matched=sourceKeys.slice(0,6).includes(row.source);
    if(row.elapsed+row.inFlight+row.indeterminate!==row.accounts||
      row.verifiedPaidEvidence+row.unresolvedPayment+row.noObservedPayment+row.indeterminatePayment!==row.accounts||
      row.indeterminatePayment!==row.indeterminate||
      row.paidReceiptAtOrAfterSignup+row.paidReceiptBeforeSignup!==(matched?row.verifiedPaidEvidence:0)||
      (platform?(count(row.signupReportedToPlatform)===null||row.signupReportedToPlatform>row.accounts):row.signupReportedToPlatform!==null))return null;
    rows.set(row.source,{source:row.source,...Object.fromEntries(sourceCountKeys.map(k=>[k,row[k]])),signupReportedToPlatform:row.signupReportedToPlatform});
  }
  const sources=sourceKeys.map(key=>rows.get(key));
  const total=key=>sources.reduce((n,row)=>n+row[key],0);
  const mapping={accounts:'observedFirstTrialAccounts',elapsed:'elapsed',inFlight:'inFlight',indeterminate:'indeterminate',
    verifiedPaidEvidence:'verifiedSameTrialPayment',unresolvedPayment:'unresolvedPaymentEvidence',noObservedPayment:'noObservedPayment'};
  if(Object.entries(mapping).some(([k,v])=>total(k)!==conversion[v]))return null;
  return {cohortAccounts:raw.cohortAccounts,sources};
}
export function intelGrowthEvidence(snapshot) {
  if(snapshot?.mode!=='live') return null;
  const raw=snapshot.intelGrowthEvidence;
  const time=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():null;
  const asOf=time(raw?.asOf), attributionSince=time(raw?.attributionSince), conversionSince=time(raw?.conversionSince);
  if(!asOf||asOf!==time(snapshot.generatedAt))return null;
  let attribution=aggregateCounts(raw?.attribution,attributionKeys);
  if(!attributionSince||attributionSince>asOf||!attribution||
    attribution.uniqueSignupMatches+attribution.unmatched+attribution.ambiguous+attribution.insufficientWindow!==attribution.currentTrials||
    attribution.matchesWithRecordedTags+attribution.matchesWithoutRecordedTags!==attribution.uniqueSignupMatches||
    attribution.resolvedSignupReceipts90d>attribution.signupReceipts90d)attribution=null;
  let conversion=aggregateCounts(raw?.conversion,conversionKeys);
  if(!conversionSince||conversionSince>asOf||!conversion||
    conversion.elapsed+conversion.inFlight+conversion.indeterminate!==conversion.observedFirstTrialAccounts||
    conversion.verifiedSameTrialPayment+conversion.unresolvedPaymentEvidence+conversion.noObservedPayment+conversion.indeterminate!==conversion.observedFirstTrialAccounts||
    conversion.elapsedVerifiedPayment+conversion.elapsedUnresolvedPayment+conversion.elapsedNoObservedPayment!==conversion.elapsed||
    conversion.elapsedVerifiedPayment>conversion.verifiedSameTrialPayment||
    conversion.elapsedUnresolvedPayment>conversion.unresolvedPaymentEvidence||
    conversion.elapsedNoObservedPayment>conversion.noObservedPayment)conversion=null;
  const sourcePaymentSince=time(raw?.sourcePaymentSince);
  const sourcePayment=sourcePaymentSince&&sourcePaymentSince===conversionSince?sourcePaymentEvidence(raw?.sourcePayment,conversion):null;
  return attribution||conversion?{asOf,attributionSince,conversionSince,attribution,conversion,sourcePayment}:null;
}

// Receipt-only measurement. Never infer non-use from missing prospective observations.
export function intelFeatureEvidence(snapshot) {
  if (snapshot?.mode !== 'live') return null;
  const raw = snapshot.intelFeatureEvidence;
  if (raw?.state !== 'receipts_only') return null;
  const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
  const asOf = date(raw.asOf), generatedAt = date(snapshot.generatedAt), receiverInstalledAt = date(raw.receiverInstalledAt);
  if (!asOf || !generatedAt || !receiverInstalledAt || receiverInstalledAt > asOf ||
      Math.abs(Date.parse(asOf) - Date.parse(generatedAt)) > 1000) return null;
  const keys = ['currentTrials','indeterminateWindows','anyObservedAccounts','anyUnknownAccounts','recentObservedAccounts','recentUnknownAccounts'];
  const isCount = value => Number.isSafeInteger(value) && value >= 0;
  if (keys.some(key => !isCount(raw[key]))) return null;
  const n = raw.currentTrials;
  if (raw.indeterminateWindows > n || raw.anyObservedAccounts > n - raw.indeterminateWindows ||
      raw.anyObservedAccounts + raw.anyUnknownAccounts !== n ||
      raw.recentObservedAccounts + raw.recentUnknownAccounts !== n ||
      raw.recentObservedAccounts > raw.anyObservedAccounts) return null;
  const metricKeys = ['report_generated','referral_research','crm_outreach_completed'];
  const fields = ['observedAccounts','unknownAccounts','recentObservedAccounts','recentUnknownAccounts'];
  if (!Array.isArray(raw.metrics) || raw.metrics.length !== metricKeys.length) return null;
  const metrics = [];
  for (const metric of metricKeys) {
    const matches = raw.metrics.filter(row => row?.metric === metric);
    if (matches.length !== 1) return null;
    const row = matches[0];
    if (fields.some(key => !isCount(row[key])) || row.observedAccounts + row.unknownAccounts !== n ||
        row.recentObservedAccounts + row.recentUnknownAccounts !== n ||
        row.observedAccounts > raw.anyObservedAccounts || row.recentObservedAccounts > raw.recentObservedAccounts ||
        row.recentObservedAccounts > row.observedAccounts) return null;
    metrics.push({metric, ...Object.fromEntries(fields.map(key => [key,row[key]]))});
  }
  if (metrics.reduce((sum,row) => sum + row.observedAccounts,0) < raw.anyObservedAccounts ||
      metrics.reduce((sum,row) => sum + row.recentObservedAccounts,0) < raw.recentObservedAccounts ||
      // An account outside the recent union must belong to at least one older-only metric set.
      metrics.reduce((sum,row) => sum + (row.observedAccounts - row.recentObservedAccounts),0) <
        raw.anyObservedAccounts - raw.recentObservedAccounts) return null;
  return {asOf, receiverInstalledAt, ...Object.fromEntries(keys.map(key => [key,raw[key]])), metrics};
}

export function analyticsDashboard({ store, marketingReports = null, visitors, ads, google, searchCredentials, searchSites, microsoft = null, bingKey = null,
  bingSite = Object.keys(accounts.BW)[0], fetchImpl = fetch, budget = () => null, now = () => new Date() }) {
  const cache = new Map();
  const quiet = async work => { try { return await work(); } catch { return null; } };
  async function read(period, moment, window) {
    const signal = AbortSignal.timeout(32_000);
    const { start, end, previousStart, days } = window;
    const readFacts = async range => factsOf(await quiet(() => store.scorecardFacts({ since: easternMidnight(range.start), until: easternMidnight(range.end) })), range);
    // Full-period totals are aggregated from nonoverlapping buckets. Each SQL read is at most 14 calendar days,
    // including DST. Counts refer to first events, not repeated renewals or opens.
    const currentRanges = intervals(start, end, 7);
    const previousRanges = intervals(previousStart, start, 14);
    const all = [...currentRanges, ...previousRanges];
    const facts = async () => {
      const rows = [];
      // Bound concurrent reads to avoid overwhelming the shared pool.
      for (let i = 0; i < all.length; i += 4) rows.push(...await Promise.all(all.slice(i, i + 4).map(readFacts)));
      const trend = rows.slice(0, currentRanges.length);
      return { current: aggregate(trend), previous: aggregate(rows.slice(currentRanges.length)), trend };
    };
    const reader = searchConsoleReader({ credentials: searchCredentials, sites: Array.isArray(live(searchSites)) ? live(searchSites).join(',') : live(searchSites), fetchImpl });
    const readSearch = async () => {
      if (!reader.configured) return null;
      // Historical periods use their own end date when the provider's final-data lag permits.
      const finalAnchor = new Date(shift(end, 2) + 'T20:00:00Z');
      const result = await reader.totals({ now: finalAnchor < moment ? finalAnchor : moment, days, signal });
      return { window: result.window, products: searchFigures(result)?.products ?? {} };
    };
    const readAd = async (name, client, configured) => {
      const empty = { spendCents: null, impressions: null, clicks: null, currency: null };
      if (!configured) return { name, state: 'not_configured', current: empty, previous: empty };
      const report = async (a, b) => {
        const value = await quiet(() => client.analyticsReport({ since: a, until: shift(b, -1) }, { signal }));
        return value && count(value.spendCents) !== null && count(value.impressions) !== null && count(value.clicks) !== null && /^[A-Z]{3}$/.test(value.currency ?? '') ? value : null;
      };
      const [current, previous] = await Promise.all([report(start, end), report(previousStart, start)]);
      return { name, state: current && previous ? 'read' : current || previous ? 'partial' : 'unavailable', current: current ?? empty, previous: previous ?? empty };
    };
    const sources = ads?.sources?.() ?? [];
    const googleClient = google?.();
    const channels = ['Meta', 'LinkedIn'].map(name => { const source = sources.find(s => s.name === name); return readAd(name, source?.client, Boolean(source)); });
    channels.push(readAd('Google Ads', googleClient, googleClient?.configured === true));
    // Microsoft Advertising (the Bing search ads), read with the Hub's connection (Settings → Paid ads) through the campaign report the
    // marketing reports use (owner, 2026-12-19: the table listed Meta, LinkedIn and Google only). A read with no delivery in its dates is a
    // measured zero, which needs no currency; a report in two currencies is not added up.
    const signIn = microsoft ? await quiet(microsoft) : null;
    channels.push(readAd('Microsoft Ads', { analyticsReport: async ({ since, until }, options) => {
      const rows = await microsoftDelivery(microsoft, since, until, options?.signal, fetchImpl, true);
      const currencies = [...new Set(rows.map(row => row[3]))];
      if (currencies.length > 1) return null;
      const total = index => rows.reduce((a, row) => a + row[index], 0);
      return { spendCents: Math.round(total(4) * 100), impressions: total(5), clicks: total(6), currency: currencies[0] ?? 'USD' };
    } }, Boolean(signIn?.refreshToken && signIn?.developerToken)));
    // Bing organic search for Intel's site (Bing Webmaster Tools, its key in Railway). Bing publishes a day's figures a few days late, so
    // the answer says the newest day it had.
    const readBing = async () => {
      const key = live(bingKey);
      if (!key) return null;
      const rows = await bingTraffic(key, bingSite, previousStart, shift(end, -1), signal, fetchImpl);
      const total = (a, b) => {
        const days = rows.filter(([day]) => day >= a && day < b);
        return { clicks: days.reduce((n, row) => n + row[1], 0), impressions: days.reduce((n, row) => n + row[2], 0), days: days.length };
      };
      return { site: bingSite, latest: rows.at(-1)?.[0] ?? null, current: total(start, end), previous: total(previousStart, start) };
    };
    const [data, traffic, billing, search, advertising, intelSnapshot, marketingHealth, bing] = await Promise.all([
      facts(),
      visitors?.dashboardRead ? quiet(() => visitors.dashboardRead({ before: easternMidnight(previousStart), since: easternMidnight(start), until: easternMidnight(end), signal })) : null,
      quiet(async () => billingSummary(await readAccountsSnapshot(store))),
      quiet(readSearch), Promise.all(channels),
      quiet(() => store.lifecycleSnapshot({ limit: 200, product: 'caremetric-intel' })),
      marketingReports ? quiet(() => marketingReports.latest()) : null,
      quiet(readBing),
    ]);
    const currentBudget = count(await quiet(budget));
    return { version: 1, period, ...window, loadedAt: now().toISOString(), ...data,
      visitors: productKeys.map(product => {
        const value = traffic?.products?.[product];
        return { product, metric: value?.metric ?? null, state: value?.state ?? (visitors ? 'unavailable' : 'not_configured'), current: count(value?.visitors), previous: count(value?.previous) };
      }),
      billing, search, bing, advertising, marketingHealth, intelTrials: intelTrialCohort(intelSnapshot), intelGrowth: intelGrowthEvidence(intelSnapshot), intelFeatures: intelFeatureEvidence(intelSnapshot), monthlyNewCampaignBudgetCents: currentBudget };
  }
  return async period => {
    const moment = now();
    const window = analyticsWindow(period, moment);
    const key = period + ':' + window.end;
    const existing = cache.get(key);
    if (existing && (existing.pending || existing.expires > moment.getTime())) return existing.promise;
    if (cache.size >= 10) for (const [k, v] of cache) if (!v.pending) cache.delete(k);
    const entry = { pending: true, expires: 0, promise: null };
    entry.promise = read(period, moment, window).then(value => {
      entry.pending = false; entry.expires = now().getTime() + 60_000; return value;
    }, error => { cache.delete(key); throw error; });
    cache.set(key, entry);
    return entry.promise;
  };
}
