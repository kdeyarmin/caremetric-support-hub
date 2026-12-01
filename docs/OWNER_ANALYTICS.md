# Owner analytics dashboard

Open **Administration → Analytics** (`/admin/analytics`) as a platform administrator. The authenticated endpoint is `POST /api/admin/team/analytics`, guarded by the existing owner authorization procedure. It only reads aggregated facts; it cannot mutate campaigns, Stripe, customers, agents, or budgets. No schema migration is required.

## Date selection and metrics

- Default: completed Eastern calendar days this month. Last month, 7, 30, and 90 days are also available, each compared with an equally long preceding interval. On the first day of a month the default shows the previous full month with a notice.
- Intel and CareBase acquisition: non-test county report and trial form submissions, first-value activation, verified lifecycle starts and new paying accounts, delivery/reply/bounce/complaint events. Lifecycle events are not assumed to be measured before their coverage date.
- Traffic: Intel's native first-seen anonymous browser sessions when configured; otherwise GA4. GA4 active users are requested for entire periods (never summed across weekly buckets). These are different metrics and cannot be combined.
- Search Console uses the provider's finalized reporting window; its dates are displayed separately. Configured properties that overlap can overlap traffic.
- Advertising: Google Ads, Meta and LinkedIn account-level spend, impressions and clicks, independent of campaign status. Rates are computed only from measured values. Each account is queried separately; failures and missing configuration remain distinct from zero. Account calendars may differ from Eastern time.
- Recorded agent model cost is not an invoice. Marketing-manager model cost is a subset. A tracked USD subtotal is not a complete business-expense figure. New campaign budget is a configuration value, not spend. Period cost-per-trial/new-customer ratios are not matched attribution.
- Stripe live snapshot: discount-adjusted MRR, annualized MRR, subscription status and potential trial MRR for all products with subscriptions. Test/unverified or incomplete snapshots are withheld. Mixed-currency recurring amounts are withheld. The snapshot is current, not historical cash receipts or profit.
- Seven-day trend buckets expose missing coverage. The CSV includes current and previous periods, trend rows, source coverage, live billing snapshot and the budget configuration. The export covers all products regardless of the acquisition filter.

## Deployment checks

Run normal CI (lint, typecheck, tests and build). Confirm the administrator sees the page, customer/support sessions cannot call the endpoint, dates are accurate and real provider responses display correctly. Compare an actual selected period to each connected reporting console before treating its figures as reconciled. All data integrations reuse existing server-only credentials; the dashboard neither installs new tracking nor grants new permissions. Existing weekly email scorecards remain unchanged.

Unintegrated infrastructure expenses, SaaS invoices, payment processing costs, full website attribution, realized cash revenue and traffic for products without existing measurement are intentionally not estimated. Connect verified read-only sources before extending coverage.

## Current Intel trial activation

The owner-only growth analytics endpoint additionally summarizes one bounded, complete live Intel lifecycle snapshot (up to 200 lifecycle rows); incomplete, duplicate, invalid or non-live snapshots yield unavailable, not zero. It contains only aggregate counts, no account identifiers. The snapshot excludes internal accounts through existing SQL. Current trials have not passed their recorded end; past-end trialing rows are shown separately. Card confirmation and lifetime territory are existing receipts; first value and seven-day activity are constrained to the current trial start. The snapshot exposes the lifetime earliest first-value receipt, so if it predates the current trial for any account, the trial-scoped total is unavailable and the number of accounts with indeterminate coverage is reported separately. Activity includes setup milestones, not heartbeat, and is not a comprehensive feature-usage measure. Unknown/multiple/conflicting segments use general. The card count does not prove a payment method is missing and zero receipts do not prove no activity. This panel and its CSV are independent of the historical date filter and do not estimate conversion or attributed acquisition cost.
