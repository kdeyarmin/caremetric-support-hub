import { describe, expect, it } from "vitest";
import { analyticsCsv, intelFeatureRows, intelSourceLabels, intelSourceMetrics, changeLabel, dashboardAnalyticsPeriod, dateRange, moneyLabel, ratio, sumKnown, trackedSpend } from "./analyticsModel";
import type { AnalyticsData } from "./analyticsClient";

describe("analytics model", () => {
  it("labels actual returned dates and distinguishes first-day fallback from current-month reporting", () => {
    expect(dashboardAnalyticsPeriod({ start: "2026-11-01", end: "2026-12-01", fallback: true })).toBe("2026-11-01 – 2026-11-30 · Previous month (no completed days this month yet)");
    expect(dashboardAnalyticsPeriod({ start: "2026-12-01", end: "2026-12-02", fallback: false })).toBe("2026-12-01 – 2026-12-01 · Completed Eastern days");
  });
  it("exports matched source evidence without converting nonapplicable signup uploads into zero", () => {
    const source={source:"unknown_source" as const,accounts:3,elapsed:0,inFlight:3,indeterminate:0,verifiedPaidEvidence:0,unresolvedPayment:0,noObservedPayment:3,indeterminatePayment:0,paidReceiptAtOrAfterSignup:0,paidReceiptBeforeSignup:0,signupReportedToPlatform:null};
    const facts={products:{},aiSpendCents:null,marketingSpendCents:null};
    const data: AnalyticsData = {version:1,period:"month",days:30,fallback:false,start:"2026-11-01",end:"2026-12-01",previousStart:"2026-10-02",loadedAt:"2026-12-01T07:00:00Z",current:facts,previous:facts,visitors:[],advertising:[],trend:[],search:null,billing:null,intelGrowth:{asOf:"2026-12-01T07:00:00Z",attributionSince:null,conversionSince:"2026-11-11T00:00:00Z",attribution:null,conversion:{observedFirstTrialAccounts:3,elapsed:0,inFlight:3,indeterminate:0,verifiedSameTrialPayment:0,unresolvedPaymentEvidence:0,noObservedPayment:3,elapsedVerifiedPayment:0,elapsedUnresolvedPayment:0,elapsedNoObservedPayment:0},sourcePayment:{cohortAccounts:3,sources:(Object.keys(intelSourceLabels) as (keyof typeof intelSourceLabels)[]).map(key=>key==="unknown_source"?source:{...source,source:key,accounts:0,inFlight:0,noObservedPayment:0,signupReportedToPlatform:["google_click_id","meta_click_id","linkedin_click_id"].includes(key)?0:null})}},monthlyNewCampaignBudgetCents:null};
    const csv=analyticsCsv(data);
    expect(csv).toContain(intelSourceLabels.unknown_source+" / "+intelSourceMetrics[0][1]);
    expect(csv).toContain('"Unknown source (no tags) / Signup upload recorded as sent","2026-11-11T00:00:00Z","2026-12-01T07:00:00Z","","accounts","Not applicable"');
    expect(analyticsCsv({...data,intelGrowth:null})).toContain('"Matched source cohort"');
  });
  it("does not present partial coverage as a complete sum", () => {
    expect(sumKnown([12, null])).toBeNull();
    expect(sumKnown([0, 0])).toBe(0);
    expect(sumKnown([])).toBeNull();
    expect(changeLabel(10, null)).toBe("Comparison unavailable");
    expect(changeLabel(10, 0)).toBe("Up from zero");
    expect(ratio(100, 0)).toBeNull();
    expect(dateRange("2026-11-01", "2026-12-01")).toBe("2026-11-01 – 2026-11-30");
  });
  it("shows USD-reported spending, does not add foreign currency, and makes missing data explicit", () => {
    const row = (spendCents: number | null, currency: string | null) => ({ spendCents, currency, impressions: 10, clicks: 2 });
    const data = { current: { aiSpendCents: 300 }, advertising: [
      { current: row(1000, "USD") }, { current: row(1500, "EUR") }, { current: row(null, null) },
    ] } as AnalyticsData;
    expect(trackedSpend(data, "current")).toEqual({ ads: 1000, ai: 300, total: 1300, read: 1, expected: 3, complete: false });
    expect(moneyLabel(null)).toBe("Unavailable");
  });
});

describe("Intel receipt-only feature rows", () => {
  it("exports recent receipt windows bounded by seven days and installation", () => {
    const asOf = "2026-12-20T12:00:00.000Z";
    const facts = {products:{},aiSpendCents:null,marketingSpendCents:null};
    const data: AnalyticsData = {version:1,period:"month",days:30,fallback:false,start:"2026-11-01",end:"2026-12-01",previousStart:"2026-10-02",loadedAt:asOf,current:facts,previous:facts,visitors:[],advertising:[],trend:[],search:null,billing:null,monthlyNewCampaignBudgetCents:null,
      intelFeatures:{asOf,receiverInstalledAt:"2026-12-01T12:00:00.000Z",currentTrials:3,indeterminateWindows:0,anyObservedAccounts:1,anyUnknownAccounts:2,recentObservedAccounts:1,recentUnknownAccounts:2,metrics:[
        {metric:"report_generated",observedAccounts:1,unknownAccounts:2,recentObservedAccounts:1,recentUnknownAccounts:2}
      ]}};
    const csv = analyticsCsv(data);
    expect(csv).toContain('"Any measured feature / Observed since trial start","2026-12-01T12:00:00.000Z","'+asOf+'","1"');
    expect(csv).toContain('"Any measured feature / Observed in last 7 days","2026-12-13T12:00:00.000Z","'+asOf+'","1"');
    expect(csv).toContain('"Populated Results PDF generated / Unknown in last 7 days","2026-12-13T12:00:00.000Z","'+asOf+'","2"');
    const installed = "2026-12-18T12:00:00.000Z";
    const recentCsv = analyticsCsv({...data,intelFeatures:{...data.intelFeatures!,receiverInstalledAt:installed}});
    expect(recentCsv).toContain('"Any measured feature / Observed in last 7 days","'+installed+'","'+asOf+'","1"');
  });
  it("distinguishes no coverage from zero observed and does not add distinct counts", () => {
    expect(intelFeatureRows({} as AnalyticsData)).toBeNull();
    const data = {intelFeatures:{anyObservedAccounts:0,anyUnknownAccounts:3,recentObservedAccounts:0,recentUnknownAccounts:3,
      metrics:[{metric:"report_generated",observedAccounts:0,unknownAccounts:3,recentObservedAccounts:0,recentUnknownAccounts:3}]}} as AnalyticsData;
    expect(intelFeatureRows(data)).toEqual([
      {label:"Any measured feature",observedAccounts:0,unknownAccounts:3,recentObservedAccounts:0,recentUnknownAccounts:3},
      {label:"Populated Results PDF generated",metric:"report_generated",observedAccounts:0,unknownAccounts:3,recentObservedAccounts:0,recentUnknownAccounts:3},
    ]);
  });
});
