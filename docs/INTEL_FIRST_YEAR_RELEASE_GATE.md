# Intel fixed first-year billing release gate — November 29, 2026

Owner-approved catalog: Intel PR #648; Support Hub PR #338; issue #337; website PR #650.
Amounts in USD: Local 99 → 129 monthly, 990 → 1290 annual; Team 199 → 249 monthly, 1990 → 2490 annual; Multi-state 499 → 599 monthly, 4990 → 5990 annual.
The 30-day no-card trial precedes the first 12 paid months. Additional marketers and other add-ons are separate. Historical agreements are not repriced.

## Live Stripe staging (verified readback, November 29)
The following six renewal prices exist but are inactive; all matching fixed-dollar coupons are valid, restricted to their own plan product, repeating 12 months, and have zero redemptions.
| Plan | Cadence | Renewal price | Fixed discount |
| --- | --- | --- | --- |
| Local | month | price_1Uh5CGB06O2UFlNzRAVxNNp7 | $30 |
| Local | year | price_1Uh5CUB06O2UFlNzE4reH6rH | $300 |
| Team | month | price_1Uh5CWB06O2UFlNz5RR3N3ZB | $50 |
| Team | year | price_1Uh5CXB06O2UFlNzO33pcjO7 | $500 |
| Multi-state | month | price_1Uh5CZB06O2UFlNzI60CFl6q | $100 |
| Multi-state | year | price_1Uh5CbB06O2UFlNzIKt3dSOV | $1,000 |

Six live app-created Intel trials were observed on the previous Team monthly price, with no introductory marker or coupon. They remain unchanged until activation.
The staged-price rollout requires preflight of all six price/coupon pairs, eligible unpaid trials, a serialized catalog operation, exact trial preservation and a readback. Historical agreements and other products must not be touched.

## Mandatory test and deployment gates
- Reuse the existing Stripe Sandbox (acct_1UVIE766OwFQY1wC) via the connected Stripe account, authenticated dashboard or existing authenticated CLI. The owner explicitly declined creating another key. No new Actions secret is required. `docs/evidence/intel-fixed-first-year-sandbox-20261129.json` records actual 30-day no-card trial creation, zero-dollar trial invoices and exact introductory/regular invoice previews for all six plan/interval pairs. It is intentionally marked incomplete: clock advancement and actual paid-invoice/anniversary receipts remain outstanding. The current connector can create clocks but cannot advance them. Verify all twelve monthly paid invoices plus the thirteenth regular invoice, and the first and second annual invoices, per plan using the existing test clocks and actual Stripe readback. The optional `scripts/verify-intel-stripe-test-clocks.mjs` runner can use an already available test-only credential; it refuses live credentials. Never paste API secrets in chat or logs. `scripts/check-intel-stripe-release-evidence.mjs` enforces completeness and amount/period consistency of the recorded receipts in CI; independent provider readback and application end-to-end verification remain mandatory. Mocked tests and previews are not a substitute for actual paid-invoice evidence.
- Also verify the application signup, checkout, no-card cancellation, card attachment, scope, invoice.created webhook receipt, billing mirror, entitlement and appropriate renewal notice in a test deployment. The provider runner alone is not an application E2E test.
- Resolve full Support Hub and Intel CI; review the fixed price activation/legacy-trial migration and explicit-coupon guards. Reconcile the latest main and dependent PRs.
- Do not enable INTEL_FIXED_INTRO_ENABLED, activate renewal prices, modify existing trials, or release the website on the strength of CI alone. The flag is unset in production at the time of this report. No live customer was charged.

## Supplemental provider verification — November 29
The same existing Sandbox now has six independent direct-paid synthetic subscriptions with **actual paid** invoice receipts at the exact introductory rates. All six were canceled without proration or a final invoice. Read `docs/evidence/intel-fixed-direct-paid-sandbox-20261129.json` for provider IDs and exact cents. These do not replace the full clock receipts in the mandatory release check.
All six original test-clock trials now have a synthetic test card source attached. Stripe readback confirmed the same 30-day dates and unchanged zero-dollar trial invoices. At that initial snapshot no clock had been advanced. The connector can create clocks but does not expose advancement, so use the existing authenticated Sandbox dashboard or already authorized CLI. Do not create a key or change the live account. The required first-paid-service/anniversary receipts and application end-to-end evidence are still outstanding.


## Actual trial-conversion provider defect and correction — November 29, 2026
The Local monthly Sandbox clock `clock_1Uh9f166OwFQY1wCCJfK4tzs` advanced to the exact trial end (1798556617; 2026-12-29 15:03:37 UTC). Independent Stripe API readback showed draft invoice `in_1UhC3i66OwFQY1wCCq21Qrei`, subtotal and total 12900 cents, no discount, zero paid, and auto_advance true. The synthetic subscription, customer, price, coupon and trial marker were independently verified in Sandbox acct_1UVIE766OwFQY1wC. There was only one prior paid invoice for the customer, totaling zero.
Applying the repeating 12-month coupon to the subscription succeeded and created Discount `di_1UhD2Y66OwFQY1wCerDEv6Ko` (start 1798556617, end 1830092617). Applying the repeating coupon directly to the invoice was actually rejected by Stripe: a repeating coupon cannot be applied to a one-time object. Updating that same draft invoice to reuse the subscription's existing discount ID succeeded. Stripe readback confirmed subtotal 12900 cents, discount 3000 cents, total 9900 cents, status draft, amount_paid 0, livemode false, auto_advance true.
The implementation now retrieves the subscription discount and reuses its ID on the invoice, and holds a draft if the provider update fails. Regression tests model the provider rejection, partial retry and hold/release. This Sandbox mutation was a manual replay of the provider operations, not execution of the application webhook or an actual paid receipt. The authenticated dashboard subsequently required human verification during attempted clock advancement; the clock could not be advanced to settlement. No live account, live customer, live key or production rollout flag was touched.
The mandatory paid-invoice evidence gate remains unchanged. Complete actual clock settlement, all six full paid-year/renewal sequences, and application end-to-end verification before merging or activation.
