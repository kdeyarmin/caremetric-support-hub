import type { AnalyticsData, AnalyticsFacts, AnalyticsProduct } from "./analyticsClient";

export const products = ["caremetric-intel", "carebase"] as const;
export const productName = (key: string) => key === "caremetric-intel" ? "CareMetric Intel" : key === "carebase" ? "CareBase" : key;
export type ProductScope = "all" | typeof products[number];
export const metricLabels: Record<keyof AnalyticsProduct, string> = {
  countyReports: "County report requests", trialStarts: "Website sign-up forms", verifiedTrialStarts: "Verified trial starts",
  activated: "First-value activations", verifiedPaid: "New paying customers", delivered: "Emails delivered",
  replies: "Replies", bounces: "Bounces", complaints: "Complaints",
};
export const sumKnown = (values: (number | null | undefined)[]) => values.length > 0 && values.every(v => typeof v === "number" && Number.isFinite(v)) ? values.reduce<number>((a, b) => a + (b ?? 0), 0) : null;
export const metricTotal = (facts: AnalyticsFacts, key: keyof AnalyticsProduct, scope: ProductScope) =>
  sumKnown((scope === "all" ? products : [scope]).map(product => facts.products[product]?.[key]));
export const numberLabel = (value: number | null | undefined) => value == null ? "Unavailable" : new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(value);
export const moneyLabel = (value: number | null | undefined, currency = "USD") => value == null ? "Unavailable" : new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value / 100);
export const changeLabel = (current: number | null | undefined, previous: number | null | undefined) => {
  if (current == null || previous == null) return "Comparison unavailable";
  if (current === previous) return "No change";
  if (previous === 0) return current > 0 ? "Up from zero" : "No change";
  const change = (current - previous) / previous * 100;
  return (change > 0 ? "+" : "") + change.toFixed(1) + "% vs prior";
};
export const ratio = (numerator: number | null | undefined, denominator: number | null | undefined, scale = 1) => numerator != null && denominator != null && denominator > 0 ? numerator / denominator * scale : null;
export const percentLabel = (value: number | null) => value === null ? "Unavailable" : value.toFixed(1) + "%";
export const inclusiveEnd = (exclusive: string) => new Date(Date.parse(exclusive + "T00:00:00Z") - 86_400_000).toISOString().slice(0, 10);
export const dateRange = (start: string, end: string) => start + " – " + inclusiveEnd(end);
/** A month request can return the previous completed month on the first Eastern day. Label the returned interval, not the requested filter. */
export const dashboardAnalyticsPeriod = (data: Pick<AnalyticsData, "start" | "end" | "fallback">) => `${dateRange(data.start, data.end)} · ${data.fallback ? "Previous month (no completed days this month yet)" : "Completed Eastern days"}`;
export const stateLabel = (state: string) => ({ read: "Connected", partial: "Partial data", unavailable: "Unavailable", not_configured: "Not connected" }[state] ?? state);

export function trackedSpend(data: AnalyticsData, period: "current" | "previous") {
  const rows = data.advertising.map(channel => channel[period]);
  const read = rows.filter(row => row.spendCents !== null && row.currency === "USD");
  const ai = data[period].aiSpendCents;
  const ads = read.length ? read.reduce((a, row) => a + (row.spendCents ?? 0), 0) : null;
  const observed = [ads, ai].filter((n): n is number => n !== null);
  return { ads, ai, total: observed.length ? observed.reduce((a, b) => a + b, 0) : null,
    read: read.length, expected: rows.length, complete: rows.length > 0 && read.length === rows.length && ai !== null };
}

export const intelInboundMetrics = [
  ["outside_report_requests", "Outside county report requests"],
  ["outside_billing_trial_accounts", "Confirmed outside trial starts"],
  ["internal_billing_trial_accounts", "Internal trial starts"],
  ["test_billing_trial_accounts", "Other test trial starts"],
  ["trial_accounts_without_usable_contact", "Trial starts without a usable contact"],
] as const;

export const intelReportBreakdown = [
  ["report_requests", "All county report requests"],
  ["internal_report_requests", "Staff requests"],
  ["test_report_requests", "Other test requests"],
  ["report_requests_without_usable_email", "Requests without a usable contact"],
] as const;

export const intelTrialMetrics = [
  ["trials", "Current external trials"], ["endingWithin7Days", "Trial ends within 7 days"],
  ["cardConfirmed", "Card confirmation recorded"], ["territoryRecorded", "Territory selection recorded (lifetime)"],
  ["firstValueRecorded", "First-value receipt since trial start"], ["firstValueUnknown", "Accounts with indeterminate trial first-value coverage"], ["activeReceipt7Days", "Activity receipt in last 7 days (includes setup)"],
  ["canceling", "Scheduled cancellations"], ["suppressed", "Suppressed contact"],
  ["noUsableEmail", "No usable billing email"], ["expiredTrialing", "Past-end trials still marked trialing"],
] as const;
export const intelTrialSegments = [
  ["home_health", "Home health"], ["hospice", "Hospice"], ["skilled_nursing", "Skilled nursing"],
  ["personal_care", "Personal care homes"], ["assisted_living", "Assisted living"], ["general", "General / unknown / conflicting"],
] as const;

export const intelAttributionMetrics = [
  ["currentTrials","Current external trials (billing audit)"], ["uniqueSignupMatches","Unique signup matches"],
  ["matchesWithRecordedTags","Matched accounts with recorded browser tags"], ["matchesWithoutRecordedTags","Matched accounts with unknown source"],
  ["unmatched","No matching signup receipt"], ["ambiguous","Ambiguous signup match"], ["insufficientWindow","Incomplete matching window"],
  ["signupReceipts90d","External signup receipts in lookback"], ["resolvedSignupReceipts90d","Signup receipts with canonical account"],
] as const;
export const intelConversionMetrics = [
  ["observedFirstTrialAccounts","Accounts with first observed trial"], ["inFlight","Trial window still open"],
  ["elapsed","Trial window elapsed"], ["indeterminate","Indeterminate trial window"], ["verifiedSameTrialPayment","Verified same-trial paid evidence"],
  ["unresolvedPaymentEvidence","Unresolved positive invoice or paid receipt"], ["noObservedPayment","No observed payment evidence"],
  ["elapsedVerifiedPayment","Elapsed trials with verified payment"], ["elapsedUnresolvedPayment","Elapsed trials with unresolved payment evidence"],
  ["elapsedNoObservedPayment","Elapsed trials without observed payment evidence"],
] as const;
export const intelSourceLabels = {"google_click_id":"Google browser click ID","meta_click_id":"Meta browser click ID","linkedin_click_id":"LinkedIn browser click ID","multiple_click_ids":"Multiple click IDs","utm_only":"UTM tags only","unknown_source":"Unknown source (no tags)","no_signup_match":"No signup match","ambiguous_signup":"Ambiguous signup","incomplete_window":"Incomplete matching window"} as const;
export const intelSourceMetrics = [["accounts","Accounts"],["elapsed","Trial window elapsed"],["inFlight","Trial window still open"],["indeterminate","Indeterminate trial window"],["verifiedPaidEvidence","Verified same-trial payment"],["unresolvedPayment","Unresolved payment evidence"],["noObservedPayment","No observed payment evidence"],["indeterminatePayment","Indeterminate payment"],["paidReceiptAtOrAfterSignup","Paid receipt at or after signup"],["paidReceiptBeforeSignup","Paid receipt before signup"],["signupReportedToPlatform","Signup upload recorded as sent"]] as const;
export const intelFeatureLabels = {report_generated: "Populated Results PDF generated", referral_research: "Populated referral research returned", crm_outreach_completed: "Scheduled CRM visit or call completed"} as const;
export const intelFeatureFields = [["observedAccounts","Observed since trial start"],["unknownAccounts","Unknown since trial start"],["recentObservedAccounts","Observed in last 7 days"],["recentUnknownAccounts","Unknown in last 7 days"]] as const;
export function intelFeatureRows(data: AnalyticsData) {
  const evidence = data.intelFeatures;
  if (!evidence) return null;
  return [{label:"Any measured feature", observedAccounts:evidence.anyObservedAccounts, unknownAccounts:evidence.anyUnknownAccounts,
    recentObservedAccounts:evidence.recentObservedAccounts,recentUnknownAccounts:evidence.recentUnknownAccounts},
    ...evidence.metrics.map(row=>({label:intelFeatureLabels[row.metric], ...row}))];
}

export function analyticsCsv(data: AnalyticsData): string {
  const rows: (string | number | null)[][] = [["Section", "Scope", "Metric", "Start", "End inclusive", "Value", "Unit", "Coverage"]];
  const add = (section: string, scope: string, metric: string, start: string, end: string, value: number | null, unit: string, coverage = value === null ? "Unavailable" : "Reported") =>
    rows.push([section, scope, metric, start, end, value, unit, coverage]);
  const range = { current: [data.start, inclusiveEnd(data.end)], previous: [data.previousStart, inclusiveEnd(data.start)] } as const;
  for (const period of ["current", "previous"] as const) {
    const [start, end] = range[period];
    for (const key of products) for (const field of Object.keys(metricLabels) as (keyof AnalyticsProduct)[]) add("Acquisition / " + period, productName(key), metricLabels[field], start, end, data[period].products[key]?.[field] ?? null, "count");
    for (const [field, label] of intelInboundMetrics) add("Intel outside acquisition / " + period, "CareMetric Intel", label, start, end, data[period].intelInbound?.[field] ?? null, "count");
    for (const [field, label] of intelReportBreakdown) add("Intel county report requests / " + period, "CareMetric Intel", label, start, end, data[period].intelInbound?.[field] ?? null, "count");
    for (const visitor of data.visitors) add("Traffic / " + period, productName(visitor.product), visitor.metric ?? "Traffic", start, end, visitor[period], "count", stateLabel(visitor.state));
    for (const channel of data.advertising) {
      const row = channel[period];
      add("Advertising / " + period, channel.name, "Spend", start, end, row.spendCents === null ? null : row.spendCents / 100, row.currency ?? "unknown", stateLabel(channel.state));
      add("Advertising / " + period, channel.name, "Impressions", start, end, row.impressions, "count", stateLabel(channel.state));
      add("Advertising / " + period, channel.name, "Clicks", start, end, row.clicks, "count", stateLabel(channel.state));
    }
    add("AI / " + period, "Portfolio", "Recorded agent model costs", start, end, data[period].aiSpendCents === null ? null : data[period].aiSpendCents / 100, "USD");
    add("AI / " + period, "Portfolio", "Marketing Manager model costs (subset)", start, end, data[period].marketingSpendCents === null ? null : data[period].marketingSpendCents / 100, "USD");
    if (data.search) {
      const searchPeriod = data.search.window[period];
      for (const key of products) {
        const row = data.search.products[key];
        add("Organic search / " + period, productName(key), "Search Console clicks", searchPeriod.startDate, searchPeriod.endDate, row?.properties && row.failed === 0 ? (period === "current" ? row.clicks : row.previous) : null, "count", row?.failed ? "Partial property coverage" : row?.properties ? "Reported" : "Not connected");
      }
    }
  }
  for (const bucket of data.trend) {
    for (const key of products) for (const field of Object.keys(metricLabels) as (keyof AnalyticsProduct)[]) add("Trend", productName(key), metricLabels[field], bucket.start, inclusiveEnd(bucket.end), bucket.products[key]?.[field] ?? null, "count");
    add("Trend", "Portfolio", "AI model costs", bucket.start, inclusiveEnd(bucket.end), bucket.aiSpendCents === null ? null : bucket.aiSpendCents / 100, "USD");
  }
  for (const billing of data.billing ?? []) {
    const day = data.loadedAt;
    add("Billing snapshot", productName(billing.product), "MRR", day, day, billing.mrrCents === null ? null : billing.mrrCents / 100, "USD");
    add("Billing snapshot", productName(billing.product), "Trial MRR", day, day, billing.trialMrrCents === null ? null : billing.trialMrrCents / 100, "USD");
    for (const metric of ["subscriptions", "active", "trialing", "pastDue", "paused", "canceled", "canceling"] as const) add("Billing snapshot", productName(billing.product), metric, day, day, billing[metric], "count");
  }
  const cohort = data.intelTrials;
  if (cohort) {
    for (const [key, label] of intelTrialMetrics) add("Current trial cohort", "CareMetric Intel", label, cohort.asOf, cohort.asOf, cohort[key], "accounts", cohort[key] === null ? "Unavailable: lifetime earliest receipt predates trial" : "Observed live snapshot; activity receipts are not exhaustive");
    for (const [key, label] of intelTrialSegments) add("Current trial segments", "CareMetric Intel", label, cohort.asOf, cohort.asOf, cohort.segments[key], "accounts", "Observed live snapshot");
  } else add("Current trial cohort", "CareMetric Intel", "Current external trials", data.loadedAt, data.loadedAt, null, "accounts");
  const featureRows = intelFeatureRows(data);
  const features = data.intelFeatures;
  if (featureRows && features) {
    add("Intel feature evidence","CareMetric Intel","Current external trial accounts",features.receiverInstalledAt,features.asOf,features.currentTrials,"accounts","Current cohort; installation is not full producer coverage");
    add("Intel feature evidence","CareMetric Intel","Indeterminate trial windows",features.receiverInstalledAt,features.asOf,features.indeterminateWindows,"accounts","Unknown; no reconstructed activity");
    const recentStart = new Date(Math.max(Date.parse(features.receiverInstalledAt), Date.parse(features.asOf) - 7 * 24 * 60 * 60 * 1000)).toISOString();
    for (const row of featureRows) for (const [key,label] of intelFeatureFields) add("Intel feature evidence","CareMetric Intel",row.label+" / "+label,key === "recentObservedAccounts" || key === "recentUnknownAccounts" ? recentStart : features.receiverInstalledAt,features.asOf,row[key],"accounts","Prospective receipts only; unknown does not imply non-use");
  } else add("Intel feature evidence","CareMetric Intel","Feature evidence",data.loadedAt,data.loadedAt,null,"accounts","Unavailable; no coverage established");
  const growth=data.intelGrowth;
  if(growth?.attribution&&growth.attributionSince) for(const [key,label] of intelAttributionMetrics) add("Intel attribution evidence","CareMetric Intel",label,growth.attributionSince,growth.asOf,growth.attribution[key],key==="signupReceipts90d"||key==="resolvedSignupReceipts90d"?"receipts":"accounts","Observed browser tags, not verified paid attribution");
  else add("Intel attribution evidence","CareMetric Intel","Signup match coverage",data.loadedAt,data.loadedAt,null,"accounts");
  if(growth?.conversion&&growth.conversionSince) for(const [key,label] of intelConversionMetrics) add("Intel conversion evidence","CareMetric Intel",label,growth.conversionSince,growth.asOf,growth.conversion[key],"accounts","Observed same-subscription payment evidence, not conversion rate");
  else add("Intel conversion evidence","CareMetric Intel","First observed trial cohort",data.loadedAt,data.loadedAt,null,"accounts");
  if(growth?.sourcePayment&&growth.conversionSince) for(const row of growth.sourcePayment.sources) for(const [key,label] of intelSourceMetrics) add("Intel matched source and payment evidence","CareMetric Intel",intelSourceLabels[row.source]+" / "+label,growth.conversionSince,growth.asOf,row[key],"accounts",row[key]===null?"Not applicable":"Observed signup source and payment evidence; no provider-attributed paid conversion");
  else add("Intel matched source and payment evidence","CareMetric Intel","Matched source cohort",data.loadedAt,data.loadedAt,null,"accounts");
  add("Budget setting", "Portfolio", "Monthly new campaign budget (not actual spend)", data.loadedAt, data.loadedAt, data.monthlyNewCampaignBudgetCents === null ? null : data.monthlyNewCampaignBudgetCents / 100, "USD");
  const health = data.marketingHealth;
  if (health) for (const report of health.reports) {
    const section = "Marketing health / " + report.name;
    if (!report.rows.length) add(section,report.account,"Coverage",health.since,health.until,null,"",report.state);
    for (const row of report.rows) {
      const dimensions = row.flatMap((val,i) => typeof val === "string" ? [report.columns[i] + "=" + val] : []).join(" / ");
      const scope = dimensions ? report.account + " / " + dimensions : report.account;
      if (row.every(val => typeof val === "string")) add(section,scope,"Coverage",health.since,health.until,null,"",report.state);
      row.forEach((val,i) => {
        if (typeof val !== "string") add(section,scope,report.columns[i],health.since,health.until,val,"",val === null ? "Unavailable" : report.state);
      });
    }
  }
  const cell = (v: string | number | null) => {
    const text = v === null ? "" : String(v);
    const safe = typeof v === "string" && /^[\s]*[=+\-@\t\r]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  return rows.map(row => row.map(cell).join(",")).join("\r\n");
}
