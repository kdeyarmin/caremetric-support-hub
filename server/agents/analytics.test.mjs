import { describe, expect, it, vi } from 'vitest';
import { analyticsDashboard, analyticsWindow, billingSummary, intelTrialCohort, intelGrowthEvidence, intelFeatureEvidence } from './analytics.mjs';
import { agentAdmin } from './admin.mjs';
import { websiteVisitors } from './scorecard/google-analytics.mjs';
import { easternMidnight } from './accounts/week.mjs';
import { zipSync, strToU8 } from 'fflate';

const keys = ['caremetric-intel', 'carebase'];
const fields = ['countyReports', 'trialStarts', 'verifiedTrialStarts', 'activated', 'verifiedPaid', 'delivered', 'replies', 'bounces', 'complaints'];
const emptyBilling = { mode: 'live', accounts: [], total: 0, truncated: false, coupons: [] };
const clock = () => new Date('2026-11-29T12:00:00Z');
const facts = value => ({ lifecycleStartedAt: '2026-01-01T00:00:00Z', products: keys.map(product => ({ product, ...Object.fromEntries(fields.map(field => [field, value])) })), aiSpendCents: 125, marketingSpendCents: 50 });
it('distinguishes outside trials, tests and missing contacts even when billing records three starts', async () => {
  const evidence = { report_requests: 12, internal_report_requests: 10, test_report_requests: 1, report_requests_without_usable_email: 0,
    outside_report_requests: 1, outside_billing_trial_accounts: 0, internal_billing_trial_accounts: 0, test_billing_trial_accounts: 1, trial_accounts_without_usable_contact: 2 };
  const store = { scorecardFacts: async () => ({ ...facts(3), intelInbound: evidence }), accountsSnapshot: async () => emptyBilling };
  const result = await analyticsDashboard({ store, now: clock })('7');
  expect(result.current.products['caremetric-intel'].verifiedTrialStarts).toBe(3);
  expect(result.current.intelInbound).toEqual(evidence);
  expect(result.trend[0].intelInbound).toEqual(evidence);
  const missing = await analyticsDashboard({ store: { ...store, scorecardFacts: async () => facts(0) }, now: clock })('7');
  expect(missing.current.intelInbound.outside_billing_trial_accounts).toBeNull();
  expect(missing.current.intelInbound.report_requests).toBeNull();
});

describe('current Intel trial cohort', () => {
  const trial = (over = {}) => ({ tenant: 'fixture-a', product: 'caremetric-intel', status: 'trialing',
    trialStart: '2026-11-23T12:00:00Z', trialEnd: '2026-12-23T12:00:00Z',
    industry: 'personal care', cancelling: false, countyChosen: true, hasEmail: true, suppressed: false,
    cardConfirmedAt: null, firstValueAt: '2026-11-24T12:00:00Z', activeAt: '2026-11-28T12:00:00Z', ...over });
  const snapshot = (accounts, over = {}) => ({ mode: 'live', generatedAt: clock().toISOString(), total: accounts.length, truncated: false, accounts, ...over });
  it('counts distinct current external trial rows, preserves fallback and excludes expired/paid rows; returns no identifiers', () => {
    const result = intelTrialCohort(snapshot([
      trial(),
      trial({tenant:'fixture-b', industry:'pch', trialEnd:'2026-12-06T12:00:00Z', cancelling:true, cardConfirmedAt:'2026-11-23T12:00:00Z', firstValueAt:'2026-11-01T12:00:00Z', activeAt:'2026-11-01T12:00:00Z', suppressed:true}),
      trial({tenant:'fixture-c', trialEnd:'2026-11-29T12:00:00Z'}),
      trial({tenant:'fixture-d', status:'active'}),
    ]));
    expect(result).toMatchObject({trials:2, expiredTrialing:1, endingWithin7Days:1, canceling:1, cardConfirmed:1, territoryRecorded:2, firstValueRecorded:null, firstValueUnknown:1, activeReceipt7Days:1, suppressed:1, noUsableEmail:0, segments:{personal_care:1, general:1, assisted_living:0}});
    expect(JSON.stringify(result)).not.toContain('fixture-');
  });
  it('withholds test, incomplete, duplicate, future/invalid or missing evidence snapshots rather than making zeros', () => {
    for (const input of [null, snapshot([], {mode:'test'}), snapshot([], {mode:'unverified'}), snapshot([], {truncated:true}), snapshot([], {total:1}), snapshot([trial(),trial()]), snapshot([trial({product:'carebase'})]), snapshot([trial({activeAt:'2026-12-01T00:00:00Z'})]), snapshot([trial({trialEnd:null})]), snapshot([trial({countyChosen:undefined})]), snapshot([trial({industry:undefined, firstValueAt:undefined})])]) expect(intelTrialCohort(input)).toBeNull();
    expect(intelTrialCohort(snapshot([]))).toMatchObject({trials:0, firstValueRecorded:0});
  });
  it('withholds trial-scoped first value if the lifetime minimum predates the trial', () => {
    const old = trial({firstValueAt:'2026-11-01T12:00:00Z'});
    expect(intelTrialCohort(snapshot([old]))).toMatchObject({trials:1,firstValueRecorded:null,firstValueUnknown:1});
    expect(intelTrialCohort(snapshot([old,trial({tenant:'fixture-b'})]))).toMatchObject({trials:2,firstValueRecorded:null,firstValueUnknown:1});
    expect(intelTrialCohort(snapshot([trial()]))).toMatchObject({trials:1,firstValueRecorded:1,firstValueUnknown:0});
    expect(intelTrialCohort(snapshot([trial({firstValueAt:null})]))).toMatchObject({trials:1,firstValueRecorded:0,firstValueUnknown:0});
    expect(intelTrialCohort(snapshot([trial({firstValueAt:'2026-11-23T12:00:00Z'})]))).toMatchObject({firstValueRecorded:1,firstValueUnknown:0});
  });
  it('refuses missing or unrecognized lifecycle status instead of reporting zero trials', () => {
    for (const status of [undefined, null, '', 'TRIALING', 'unknown', 'past_due', 1, {}]) {
      expect(intelTrialCohort(snapshot([trial({status})]))).toBeNull();
    }
    expect(intelTrialCohort(snapshot([{tenant:'missing-status',product:'caremetric-intel'}]))).toBeNull();
    const accounts = ['active', 'canceled', 'incomplete_expired', 'paused'].map((status,i) => trial({tenant:'fixture-'+i,status}));
    expect(intelTrialCohort(snapshot(accounts))).toMatchObject({trials:0,expiredTrialing:0});
  });
  it('adds only aggregate data through the existing read-only dashboard endpoint', async () => {
    const store = { scorecardFacts: async () => facts(0), accountsSnapshot: async () => emptyBilling, lifecycleSnapshot: vi.fn(async () => snapshot([trial()])) };
    const result = await analyticsDashboard({ store, now: clock })('7');
    expect(store.lifecycleSnapshot).toHaveBeenCalledWith({limit:200, product:'caremetric-intel'});
    expect(result.intelTrials).toMatchObject({trials:1, firstValueRecorded:1});
  });
});
describe('Intel acquisition and payment evidence',()=>{
 const at='2026-11-29T12:00:00.000Z';
 const sample=()=>({mode:'live',generatedAt:at,intelGrowthEvidence:{asOf:at,attributionSince:'2026-09-01T12:00:00Z',conversionSince:'2026-11-11T12:00:00Z',
  attribution:{"state":"observed","currentTrials":3,"uniqueSignupMatches":3,"unmatched":0,"ambiguous":0,"insufficientWindow":0,"matchesWithRecordedTags":0,"matchesWithoutRecordedTags":3,"signupReceipts90d":4,"resolvedSignupReceipts90d":4},conversion:{"state":"observed","observedFirstTrialAccounts":3,"elapsed":0,"inFlight":3,"indeterminate":0,"verifiedSameTrialPayment":0,"unresolvedPaymentEvidence":0,"noObservedPayment":3,"elapsedVerifiedPayment":0,"elapsedUnresolvedPayment":0,"elapsedNoObservedPayment":0}}});
 it('returns only reconciled aggregate fields; no conversion failure or rate is inferred for in-flight trials',()=>{
   const s=sample();s.intelGrowthEvidence.attribution.tenant='fixture-private';
   const result=intelGrowthEvidence(s);
   expect(result.attribution).toMatchObject({currentTrials:3,uniqueSignupMatches:3,matchesWithoutRecordedTags:3});
   expect(result.conversion).toMatchObject({inFlight:3,elapsed:0,verifiedSameTrialPayment:0});
   expect(JSON.stringify(result)).not.toContain('fixture-private');
 });
 it('withholds invalid, unavailable or inconsistent aggregate partitions independently',()=>{
   const s=sample();s.intelGrowthEvidence.attribution.matchesWithoutRecordedTags=2;
   expect(intelGrowthEvidence(s).attribution).toBeNull();
   expect(intelGrowthEvidence(s).conversion.inFlight).toBe(3);
   s.intelGrowthEvidence.conversion.elapsed=1;
   expect(intelGrowthEvidence(s)).toBeNull();
   expect(intelGrowthEvidence({...sample(),mode:'test'})).toBeNull();
   expect(intelGrowthEvidence({mode:'live',generatedAt:at})).toBeNull();
   expect(intelGrowthEvidence({...sample(),generatedAt:'2026-11-28T12:00:00Z'})).toBeNull();
 });
 it('validates all nine matched source partitions against the same payment cohort and strips raw fields',()=>{
   const s=sample(),raw=s.intelGrowthEvidence;
   raw.sourcePaymentSince=raw.conversionSince;
   const keys=["google_click_id","meta_click_id","linkedin_click_id","multiple_click_ids","utm_only","unknown_source","no_signup_match","ambiguous_signup","incomplete_window"];
   const rows=keys.map(source=>({source,accounts:source==='unknown_source'?3:0,elapsed:0,inFlight:source==='unknown_source'?3:0,indeterminate:0,verifiedPaidEvidence:0,unresolvedPayment:0,noObservedPayment:source==='unknown_source'?3:0,indeterminatePayment:0,paidReceiptAtOrAfterSignup:0,paidReceiptBeforeSignup:0,signupReportedToPlatform:keys.slice(0,3).includes(source)?0:null,rawTag:'fixture-secret'}));
   raw.sourcePayment={state:'observed',cohortAccounts:3,sources:rows};
   const out=intelGrowthEvidence(s);
   expect(out.sourcePayment.sources.find(x=>x.source==='unknown_source')).toMatchObject({accounts:3,inFlight:3,signupReportedToPlatform:null});
   expect(JSON.stringify(out)).not.toContain('fixture-secret');
   for(const change of [
     x=>x.sources.pop(),
     x=>{x.sources[0].source=x.sources[1].source;},
     x=>{x.sources[5].accounts=2;},
     x=>{x.sources[5].signupReportedToPlatform=0;},
     x=>{x.sources[0].signupReportedToPlatform=1;},
     x=>{x.sources[5].paidReceiptAtOrAfterSignup=1;},
     x=>{x.sources[5].accounts=4;x.sources[5].inFlight=4;x.sources[5].noObservedPayment=4;},
     x=>{x.state='unavailable';},
   ]){
     const broken=structuredClone(s);change(broken.intelGrowthEvidence.sourcePayment);
     expect(intelGrowthEvidence(broken).sourcePayment).toBeNull();
     expect(intelGrowthEvidence(broken).conversion.inFlight).toBe(3);
   }
   const other=structuredClone(s);other.intelGrowthEvidence.sourcePaymentSince='2026-11-12T00:00:00Z';
   expect(intelGrowthEvidence(other).sourcePayment).toBeNull();
   expect(intelGrowthEvidence(sample()).sourcePayment).toBeNull();
 });
 it('returns the new optional read with the existing snapshot, without a new write',async()=>{
   const s=sample();Object.assign(s,{accounts:[],total:0,truncated:false});
   const store={scorecardFacts:async()=>facts(0),accountsSnapshot:async()=>emptyBilling,lifecycleSnapshot:vi.fn(async()=>s)};
   const value=await analyticsDashboard({store,now:clock})('7');
   expect(store.lifecycleSnapshot).toHaveBeenCalledTimes(1);
   expect(value.intelGrowth.attribution.uniqueSignupMatches).toBe(3);
 });
});
describe('owner analytics reporting', () => {
  it('uses complete Eastern calendar days, including a month with a daylight-saving transition', () => {
    expect(analyticsWindow('month', clock())).toEqual({ start: '2026-11-01', end: '2026-11-29', previousStart: '2026-10-04', days: 28, fallback: false });
    expect(analyticsWindow('month', new Date('2026-12-01T05:00:00Z'))).toMatchObject({ start: '2026-11-01', end: '2026-12-01', fallback: true });
    expect(analyticsWindow('lastMonth', clock())).toMatchObject({ start: '2026-10-01', end: '2026-11-01', days: 31 });
    expect(() => analyticsWindow('all', clock())).toThrow();
  });
  it('aggregates nonoverlapping weekly data, preserves independent ad-provider failures, and caches one minute', async () => {
    const store = { scorecardFacts: vi.fn(async () => facts(2)), accountsSnapshot: async () => emptyBilling };
    const meta = { analyticsReport: vi.fn(async () => ({ currency: 'USD', spendCents: 1234, clicks: 8, impressions: 100 })) };
    const linkedin = { analyticsReport: vi.fn(async () => { throw Error('token unavailable'); }) };
    const read = analyticsDashboard({ store, now: clock, budget: () => 10000, ads: { sources: () => [{ name: 'Meta', client: meta }, { name: 'LinkedIn', client: linkedin }] } });
    const result = await read('month');
    expect(result.trend).toHaveLength(4);
    expect(result.current.products.carebase.trialStarts).toBe(8);
    expect(result.current.aiSpendCents).toBe(500);
    expect(result.previous.products.carebase.trialStarts).toBe(4);
    expect(result.advertising.map(row => row.state)).toEqual(['read', 'unavailable', 'not_configured', 'not_configured']);
    expect(meta.analyticsReport).toHaveBeenCalledWith({ since: '2026-11-01', until: '2026-11-28' }, expect.anything());
    expect(result.monthlyNewCampaignBudgetCents).toBe(10000);
    expect(result.billing).toHaveLength(2);
    await read('month');
    expect(store.scorecardFacts).toHaveBeenCalledTimes(6);
  });
  it('does not treat incomplete reads or pre-lifecycle coverage as measured zeros', async () => {
    const read = analyticsDashboard({ store: { scorecardFacts: async ({ since }) => since.toISOString().startsWith('2026-11-08') ? null : { ...facts(0), lifecycleStartedAt: '2026-11-20T00:00:00Z' }, accountsSnapshot: async () => ({ ...emptyBilling, mode: 'test' }) }, now: clock });
    const result = await read('month');
    expect(result.current.products.carebase.verifiedPaid).toBeNull();
    expect(result.current.products.carebase.trialStarts).toBeNull();
    expect(result.previous.products.carebase.trialStarts).toBe(0);
    expect(result.billing).toBeNull();
    expect(result.advertising[0].current.spendCents).toBeNull();
  });
  it('excludes incomplete billing and refuses mixed-currency recurring totals', () => {
    expect(billingSummary({ ...emptyBilling, truncated: true })).toBeNull();
    expect(billingSummary({ ...emptyBilling, total: 1 })).toBeNull();
    const row = billingSummary({ ...emptyBilling, total: 1, accounts: [{ subscriptions: [{ app: 'caremetric-intel', status: 'active', items: [{ currency: 'eur' }] }] }] }).find(item => item.product === 'caremetric-intel');
    expect(row.active).toBe(1);
    expect(row.mrrCents).toBeNull();
  });
  it('adds native first-seen session buckets but queries GA4 unique active users across the whole period', async () => {
    const native = { configured: true, read: vi.fn(async () => ({ products: { 'caremetric-intel': { visitors: 10 } } })) };
    const analytics = { configured: true, read: vi.fn(async () => ({ products: { carebase: { visitors: 17, previous: 11, state: 'read' } } })) };
    const input = { before: easternMidnight('2026-10-04'), since: easternMidnight('2026-11-01'), until: easternMidnight('2026-11-29') };
    const result = await websiteVisitors({ native, analytics }).dashboardRead(input);
    expect(result.products['caremetric-intel']).toMatchObject({ metric: 'anonymous_sessions', visitors: 20, previous: 20 });
    expect(native.read).toHaveBeenCalledTimes(4);
    expect(analytics.read).toHaveBeenCalledTimes(1);
    expect(analytics.read).toHaveBeenCalledWith(expect.objectContaining({ ...input, products: ['carebase'] }));
    expect(result.products.carebase).toMatchObject({ metric: 'active_users', visitors: 17 });
  });
  it('authorizes each request before accessing cached or live aggregates and rejects invalid periods', async () => {
    const analytics = vi.fn(async () => ({ version: 1 }));
    const query = vi.fn(async () => ({ rows: [{ result: {} }] }));
    const api = agentAdmin({ actions: {}, analytics, session: async (_token, work) => work({ query }) });
    await expect(api.analytics('token', { period: 'all' })).rejects.toBeTruthy();
    expect(analytics).not.toHaveBeenCalled();
    await api.analytics('token', { period: '7' });
    await api.analytics('token', { period: '7' });
    expect(query).toHaveBeenCalledTimes(2);
    expect(analytics).toHaveBeenCalledTimes(2);
    query.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { code: '42501' }));
    await expect(api.analytics('token', { period: '7' })).rejects.toBeTruthy();
    expect(analytics).toHaveBeenCalledTimes(2);
  });
});

describe('Intel feature evidence', () => {
  const stamp = '2026-12-01T12:00:00.000Z';
  const metric = (metric, observedAccounts=0, recentObservedAccounts=0) => ({metric,observedAccounts,unknownAccounts:3-observedAccounts,recentObservedAccounts,recentUnknownAccounts:3-recentObservedAccounts});
  const raw = {state:'receipts_only',asOf:stamp,receiverInstalledAt:'2026-11-30T12:00:00.000Z',currentTrials:3,indeterminateWindows:1,anyObservedAccounts:1,anyUnknownAccounts:2,recentObservedAccounts:1,recentUnknownAccounts:2,metrics:[metric('report_generated',1,1),metric('referral_research'),metric('crm_outreach_completed')]};
  const snapshot = value => ({mode:'live',generatedAt:stamp,intelFeatureEvidence:value});
  it('distinguishes actual observations from unknown and strips extraneous source data', () => {
    const result = intelFeatureEvidence(snapshot({...raw,account:'synthetic-not-exported',metrics:raw.metrics.map(row=>({...row,account:'synthetic-not-exported'}))}));
    expect(result).toMatchObject({currentTrials:3,anyObservedAccounts:1,anyUnknownAccounts:2,metrics:raw.metrics});
    expect(JSON.stringify(result)).not.toContain('synthetic-not-exported');
  });
  it('rejects unavailable, stale, inconsistent or duplicate evidence instead of fabricating zero', () => {
    for(const value of [null,{...raw,state:'unavailable'},{...raw,asOf:'2026-11-30T12:00:00Z'},{...raw,anyUnknownAccounts:0},{...raw,indeterminateWindows:3},{...raw,metrics:[raw.metrics[0],raw.metrics[0],raw.metrics[2]]},{...raw,metrics:[metric('report_generated'),raw.metrics[1],raw.metrics[2]]}]) expect(intelFeatureEvidence(snapshot(value))).toBeNull();
    expect(intelFeatureEvidence({...snapshot(raw),mode:'test'})).toBeNull();
  });
  it('rejects contradictory nested unions but permits a supported older-only account', () => {
    const metrics = [metric('report_generated',1,1),metric('referral_research',1,1),metric('crm_outreach_completed',1,1)];
    const nested = {...raw,anyObservedAccounts:2,anyUnknownAccounts:1,metrics};
    expect(intelFeatureEvidence(snapshot(nested))).toBeNull();
    expect(intelFeatureEvidence(snapshot({...nested,metrics:[metric('report_generated',2,1),...metrics.slice(1)]}))).toMatchObject({
      anyObservedAccounts:2,recentObservedAccounts:1
    });
  });
  it('preserves observed zero with all accounts unknown', () => {
    expect(intelFeatureEvidence(snapshot({...raw,anyObservedAccounts:0,anyUnknownAccounts:3,recentObservedAccounts:0,recentUnknownAccounts:3,metrics:[metric('report_generated'),metric('referral_research'),metric('crm_outreach_completed')]}))).toMatchObject({anyObservedAccounts:0,anyUnknownAccounts:3});
  });
});

// Owner, 2026-12-19: the ad table listed Meta, LinkedIn and Google Ads, and the search section Google only.
describe('Microsoft Ads and Bing organic search', () => {
  const store = { scorecardFacts: async () => facts(0), accountsSnapshot: async () => emptyBilling };
  const header = 'TimePeriod\tAccountId\tCurrencyCode\tCampaignId\tCampaignName\tSpend\tImpressions\tClicks\tConversionsQualified';
  const microsoft = async () => ({ clientId: 'client', clientSecret: '', refreshToken: 'refresh', developerToken: 'dev', customerId: '255204751', rotate: null });
  const fetchFor = (reports, bingDays) => vi.fn(async (url, init) => {
    const address = String(url);
    if (address.includes('oauth2')) return Response.json({ access_token: 'access' });
    if (address.endsWith('/Submit')) {
      const start = JSON.parse(init.body).ReportRequest.Time.CustomDateRangeStart;
      return Response.json({ ReportRequestId: start.Year + '-' + String(start.Month).padStart(2, '0') + '-' + String(start.Day).padStart(2, '0') });
    }
    if (address.endsWith('/Poll')) return Response.json({ ReportRequestStatus: { Status: 'Success', ReportDownloadUrl: 'https://reports.blob.core.windows.net/' + JSON.parse(init.body).ReportRequestId } });
    if (address.startsWith('https://reports.blob.core.windows.net/')) {
      const lines = reports[address.split('/').pop()] ?? [];
      return new Response(zipSync({ 'report.tsv': strToU8([header, ...lines].join('\n')) }));
    }
    if (address.includes('GetRankAndTrafficStats')) return Response.json({ d: bingDays.map(([day, clicks, impressions]) => ({ Date: '/Date(' + Date.parse(day + 'T00:00:00Z') + ')/', Clicks: clicks, Impressions: impressions })) });
    throw new Error('unexpected ' + address);
  });

  it('adds Microsoft Ads to the ad table, with a period of no delivery as a measured zero', async () => {
    const fetchImpl = fetchFor({ '2026-11-01': ['2026-11-03\t189422935\tUSD\t555\tIntel search\t12.34\t400\t6\t0', '2026-11-04\t189422935\tUSD\t555\tIntel search\t0.66\t100\t1\t0'] }, []);
    const result = await analyticsDashboard({ store, now: clock, microsoft, fetchImpl })('month');
    const row = result.advertising.find(channel => channel.name === 'Microsoft Ads');
    expect(row).toEqual({ name: 'Microsoft Ads', state: 'read', current: { spendCents: 1300, impressions: 500, clicks: 7, currency: 'USD' },
      previous: { spendCents: 0, impressions: 0, clicks: 0, currency: 'USD' } });
  });

  it('lists Microsoft Ads as not connected without a connection, and refuses a report in two currencies', async () => {
    expect((await analyticsDashboard({ store, now: clock })('month')).advertising.find(channel => channel.name === 'Microsoft Ads').state).toBe('not_configured');
    const fetchImpl = fetchFor({ '2026-11-01': ['2026-11-03\t189422935\tUSD\t555\tA\t1\t1\t1\t0', '2026-11-04\t189422935\tCAD\t556\tB\t1\t1\t1\t0'] }, []);
    const row = (await analyticsDashboard({ store, now: clock, microsoft, fetchImpl })('month')).advertising.find(channel => channel.name === 'Microsoft Ads');
    expect(row.state).toBe('partial');
    expect(row.current.spendCents).toBeNull();
  });

  it('totals Bing search clicks for the period and the one before, and says the newest day Bing had', async () => {
    const fetchImpl = fetchFor({}, [['2026-10-10', 2, 30], ['2026-11-02', 3, 40], ['2026-11-25', 4, 50], ['2026-11-29', 9, 90]]);
    const result = await analyticsDashboard({ store, now: clock, bingKey: 'key', fetchImpl })('month');
    expect(result.bing).toEqual({ site: 'https://www.caremetricintel.com/', latest: '2026-11-25',
      current: { clicks: 7, impressions: 90, days: 2 }, previous: { clicks: 2, impressions: 30, days: 1 } });
    expect((await analyticsDashboard({ store, now: clock })('month')).bing).toBeNull();
  });
});
