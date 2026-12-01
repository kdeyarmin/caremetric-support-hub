import { describe, expect, it } from "vitest";
import { analyticsCsv, intelSourceLabels, intelSourceMetrics, changeLabel, dashboardAnalyticsPeriod, dateRange, moneyLabel, ratio, sumKnown, trackedSpend } from "./analyticsModel";
import type { AnalyticsData } from "./analyticsClient";

describe("analytics model", () => {
  it("labels actual returned dates and distinguishes first-day fallback from current-month reporting", () => {
    expect(dashboardAnalyticsPeriod({ start: "2026-11-01", end: "2026-12-01", fallback: true })).toBe("2026-11-01 – 2026-11-30 · Previous month (no completed days this month yet)");
    expect(dashboardAnalyticsPeriod({ start: "2026-12-01", end: "2026-12-02", fallback: false })).toBe("2026-12-01 – 2026-12-01 · Completed Eastern days");
  });
  it("exports matched source evidence without converting nonapplicable signup uploads into zero", () => {
    const source={source:"unknown_source",accounts:3,elapsed:0,inFlight:3,indeterminate:0,verifiedPaidEvidence:0,unresolvedPayment:0,noObservedPayment:3,indeterminatePayment:0,paidReceiptAtOrAfterSignup:0,paidReceiptBeforeSignup:0,signupReportedToPlatform:null};
    const facts={products:{},aiSpendCents:null,marketingSpendCents:null};
    const data={start:"2026-11-01",end:"2026-12-01",previousStart:"2026-10-01",loadedAt:"2026-12-01T07:00:00Z",current:facts,previous:facts,visitors:[],advertising:[],trend:[],search:null,billing:null,intelGrowth:{asOf:"2026-12-01T07:00:00Z",conversionSince:"2026-11-11T00:00:00Z",attribution:null,conversion:null,sourcePayment:{cohortAccounts:3,sources:[source]}},monthlyNewCampaignBudgetCents:null} as AnalyticsData;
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
