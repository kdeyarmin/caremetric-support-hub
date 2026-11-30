import { describe, expect, it } from "vitest";
import { changeLabel, dashboardAnalyticsPeriod, dateRange, moneyLabel, ratio, sumKnown, trackedSpend } from "./analyticsModel";
import type { AnalyticsData } from "./analyticsClient";

describe("analytics model", () => {
  it("labels actual returned dates and distinguishes first-day fallback from current-month reporting", () => {
    expect(dashboardAnalyticsPeriod({ start: "2026-11-01", end: "2026-12-01", fallback: true })).toBe("2026-11-01 – 2026-11-30 · Previous month (no completed days this month yet)");
    expect(dashboardAnalyticsPeriod({ start: "2026-12-01", end: "2026-12-02", fallback: false })).toBe("2026-12-01 – 2026-12-01 · Completed Eastern days");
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
