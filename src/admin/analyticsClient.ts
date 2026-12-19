import { z } from "zod";
import { config } from "../lib/config";
import { responseErrorMessage, sessionEvent } from "../lib/appSession";
import { hubFetch } from "../lib/stepUp";
import { TeamApiError } from "./teamClient";

export const analyticsPeriods = ["month", "lastMonth", "7", "30", "90"] as const;
export type AnalyticsPeriod = typeof analyticsPeriods[number];
const count = z.number().int().nonnegative().nullable();
const money = z.number().nonnegative().nullable();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const sourceState = z.enum(["read", "partial", "unavailable", "not_configured"]);
const product = z.object({
  countyReports: count, trialStarts: count, verifiedTrialStarts: count, activated: count, verifiedPaid: count,
  delivered: count, replies: count, bounces: count, complaints: count,
});
const intelInbound = z.object({
  report_requests: count.optional(), internal_report_requests: count.optional(),
  test_report_requests: count.optional(), report_requests_without_usable_email: count.optional(),
  outside_report_requests: count, outside_billing_trial_accounts: count, internal_billing_trial_accounts: count,
  test_billing_trial_accounts: count, trial_accounts_without_usable_contact: count,
});
const facts = z.object({ products: z.record(z.string(), product), intelInbound: intelInbound.optional(), aiSpendCents: money, marketingSpendCents: money });
const adPeriod = z.object({ spendCents: money, impressions: count, clicks: count, currency: z.string().regex(/^[A-Z]{3}$/).nullable() });
const searchPeriod = z.object({ startDate: date, endDate: date });
const analyticsSchema = z.object({
  version: z.literal(1), period: z.enum(analyticsPeriods), start: date, end: date, previousStart: date,
  days: z.number().int().positive(), fallback: z.boolean(), loadedAt: z.string(),
  current: facts, previous: facts, trend: z.array(facts.extend({ start: date, end: date })),
  visitors: z.array(z.object({ product: z.string(), metric: z.enum(["anonymous_sessions", "active_users"]).nullable(), state: sourceState, current: count, previous: count })),
  billing: z.array(z.object({
    product: z.string(), subscriptions: count, active: count, trialing: count, pastDue: count, paused: count, canceled: count, canceling: count, mrrCents: money, trialMrrCents: money,
  })).nullable(),
  search: z.object({
    window: z.object({ current: searchPeriod, previous: searchPeriod }),
    products: z.record(z.string(), z.object({ clicks: count, previous: count, properties: z.number().int().nonnegative(), failed: z.number().int().nonnegative() })),
  }).nullable(),
  // Bing organic search for Intel's site (Bing Webmaster Tools); null when Bing isn't connected or couldn't be read.
  bing: z.object({ site: z.string(), latest: date.nullable(),
    current: z.object({ clicks: z.number().int().nonnegative(), impressions: z.number().int().nonnegative(), days: z.number().int().nonnegative() }),
    previous: z.object({ clicks: z.number().int().nonnegative(), impressions: z.number().int().nonnegative(), days: z.number().int().nonnegative() }),
  }).nullable().optional(),
  advertising: z.array(z.object({ name: z.string(), state: sourceState, current: adPeriod, previous: adPeriod })),
  intelTrials: z.object({
    asOf: z.string(), trials: z.number().int().nonnegative(), expiredTrialing: z.number().int().nonnegative(),
    canceling: z.number().int().nonnegative(), endingWithin7Days: z.number().int().nonnegative(),
    cardConfirmed: z.number().int().nonnegative(), territoryRecorded: z.number().int().nonnegative(),
    firstValueRecorded: count, firstValueUnknown: z.number().int().nonnegative(), activeReceipt7Days: z.number().int().nonnegative(),
    suppressed: z.number().int().nonnegative(), noUsableEmail: z.number().int().nonnegative(),
    segments: z.object({ home_health: z.number().int().nonnegative(), hospice: z.number().int().nonnegative(),
      skilled_nursing: z.number().int().nonnegative(), personal_care: z.number().int().nonnegative(),
      assisted_living: z.number().int().nonnegative(), general: z.number().int().nonnegative() }),
  }).nullable().optional(),
  intelGrowth: z.object({
    asOf: z.string(), attributionSince: z.string().nullable(), conversionSince: z.string().nullable(),
    attribution: z.object({ currentTrials: z.number().int().nonnegative(), uniqueSignupMatches: z.number().int().nonnegative(), unmatched: z.number().int().nonnegative(), ambiguous: z.number().int().nonnegative(), insufficientWindow: z.number().int().nonnegative(), matchesWithRecordedTags: z.number().int().nonnegative(), matchesWithoutRecordedTags: z.number().int().nonnegative(), signupReceipts90d: z.number().int().nonnegative(), resolvedSignupReceipts90d: z.number().int().nonnegative() }).nullable(),
    conversion: z.object({ observedFirstTrialAccounts: z.number().int().nonnegative(), elapsed: z.number().int().nonnegative(), inFlight: z.number().int().nonnegative(), indeterminate: z.number().int().nonnegative(), verifiedSameTrialPayment: z.number().int().nonnegative(), unresolvedPaymentEvidence: z.number().int().nonnegative(), noObservedPayment: z.number().int().nonnegative(), elapsedVerifiedPayment: z.number().int().nonnegative(), elapsedUnresolvedPayment: z.number().int().nonnegative(), elapsedNoObservedPayment: z.number().int().nonnegative() }).nullable(),
    sourcePayment: z.object({cohortAccounts:z.number().int().nonnegative(),sources:z.array(z.object({source:z.enum(["google_click_id","meta_click_id","linkedin_click_id","multiple_click_ids","utm_only","unknown_source","no_signup_match","ambiguous_signup","incomplete_window"]),accounts: z.number().int().nonnegative(), elapsed: z.number().int().nonnegative(), inFlight: z.number().int().nonnegative(), indeterminate: z.number().int().nonnegative(), verifiedPaidEvidence: z.number().int().nonnegative(), unresolvedPayment: z.number().int().nonnegative(), noObservedPayment: z.number().int().nonnegative(), indeterminatePayment: z.number().int().nonnegative(), paidReceiptAtOrAfterSignup: z.number().int().nonnegative(), paidReceiptBeforeSignup: z.number().int().nonnegative(),signupReportedToPlatform:count})).length(9)}).nullable().optional(),
  }).nullable().optional(),
  intelFeatures: z.object({
    asOf: z.string(), receiverInstalledAt: z.string(),
    currentTrials: z.number().int().nonnegative(), indeterminateWindows: z.number().int().nonnegative(),
    anyObservedAccounts: z.number().int().nonnegative(), anyUnknownAccounts: z.number().int().nonnegative(),
    recentObservedAccounts: z.number().int().nonnegative(), recentUnknownAccounts: z.number().int().nonnegative(),
    metrics: z.array(z.object({ metric: z.enum(["report_generated","referral_research","crm_outreach_completed"]),
      observedAccounts: z.number().int().nonnegative(), unknownAccounts: z.number().int().nonnegative(),
      recentObservedAccounts: z.number().int().nonnegative(), recentUnknownAccounts: z.number().int().nonnegative() })).length(3),
  }).nullable().optional(),
  marketingHealth: z.object({
    since: date, until: date, checkedAt: z.string(), issues: z.array(z.string()), opened: z.array(z.string()), resolved: z.array(z.string()),
    reports: z.array(z.object({name:z.string(), account:z.string(), columns:z.array(z.string()), state:z.string(), detail:z.string().optional(),
      rows:z.array(z.array(z.union([z.string(),z.number(),z.null()]))) })),
  }).nullable().optional(),
  monthlyNewCampaignBudgetCents: money,
});

export type AnalyticsData = z.infer<typeof analyticsSchema>;
export type AnalyticsFacts = z.infer<typeof facts>;
export type AnalyticsProduct = z.infer<typeof product>;

export async function recheckMarketing() {
  if (config.demoMode) throw new TeamApiError(503, "Live reporting is unavailable in the preview.");
  const response = await hubFetch("/api/admin/team/recheckMarketing", { method:"POST", credentials:"same-origin",
    cache:"no-store", redirect:"error", headers:{"Content-Type":"application/json"}, body:"{}", signal:AbortSignal.timeout(180_000) });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event(sessionEvent));
    throw new TeamApiError(response.status, responseErrorMessage(data) ?? "The reporting check could not be completed.");
  }
  return z.object({status:z.enum(["collected","busy","recent","limit"]),report:analyticsSchema.shape.marketingHealth}).parse(data);
}

export async function loadAnalytics(period: AnalyticsPeriod, signal: AbortSignal): Promise<AnalyticsData> {
  if (config.demoMode) throw new TeamApiError(503, "Live analytics is not available in the preview.");
  const response = await hubFetch("/api/admin/team/analytics", {
    method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ period }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(55_000)]),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event(sessionEvent));
    throw new TeamApiError(response.status, responseErrorMessage(data) ?? "Analytics could not be loaded.");
  }
  const result = analyticsSchema.parse(data);
  if (result.period !== period) throw new Error("The analytics period did not match this request.");
  return result;
}
