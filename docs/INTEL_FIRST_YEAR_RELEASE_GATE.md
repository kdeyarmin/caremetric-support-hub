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
- Use the exact test catalog and run `node scripts/verify-intel-stripe-test-clocks.mjs` with the dedicated **test-mode** key configured in a secure environment as STRIPE_INTEL_TEST_KEY. The script refuses live keys and verifies the account. Do not paste API secrets in chat or logs. Test mode must exercise all twelve monthly paid invoices plus the thirteenth regular invoice, and the first and second annual invoices, for each plan. The runner uses the production invoice-reconciliation function and verifies Stripe automatic test-clock payments. A provider success receipt is required; mocked tests are not a substitute.
- Also verify the application signup, checkout, no-card cancellation, card attachment, scope, invoice.created webhook receipt, billing mirror, entitlement and appropriate renewal notice in a test deployment. The provider runner alone is not an application E2E test.
- Resolve full Support Hub and Intel CI; review the fixed price activation/legacy-trial migration and explicit-coupon guards. Reconcile the latest main and dependent PRs.
- Do not enable INTEL_FIXED_INTRO_ENABLED, activate renewal prices, modify existing trials, or release the website on the strength of CI alone. The flag is unset in production at the time of this report. No live customer was charged.
