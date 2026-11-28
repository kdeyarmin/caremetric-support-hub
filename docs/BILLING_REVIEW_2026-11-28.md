# Billing engine review (Phase 1, batch 1, November 28, 2026)

The first batch of the domain-by-domain audit in `APP_REVIEW_2026-11-28.md` read the billing engine (domain 15):
`server/billing.mjs`, `server/founders-sale.mjs`, `server/app-catalog-sync.mjs`, `server/customer-billing.mjs` and the
platform billing migration's mirror functions. Each finding was checked against the code before it was fixed; each fix
carries a test. Intel's side of the same batch is in Intel's `docs/operations/phase1-batch1-2026-11-28.md`.

## Findings and fixes

| # | What went wrong | Fix |
| --- | --- | --- |
| H1 | A Founders renewal the Hub held (`auto_advance` off) waited on Stripe's hour after its discount was applied, and a webhook that arrived before the replacement list was read applied no discount. | `applyFoundersToInvoice` releases the draft it held (marker `hub_founders_hold`) once the price is on it; the webhook loads the list first (`foundersFollowLoaded`). |
| H2 | The add-on route's "unchanged" answer mirrored the subscription without its discounts expanded. | It refreshes the subscription with the discounts expanded. |
| H3 | A price drop moved only the people on the price it replaced; those grandfathered on an older price still above the new one kept paying more. | `reconcilePriceMoves` (whose chain walk came with kdeyarmin/caremetric-support-hub#332) also walks past a link that grandfathered a rise, so the people it kept move once the new price is below what they pay. A link that grandfathered a drop, an administrator's choice, still ends the chain. |
| H4 | The full refresh stamped each record with when it was written, not when Stripe was read, so a list read minutes earlier could overwrite what a webhook read since. | Each record is seen as of when its list (or single read) was asked for: the reconcile, Sync from Stripe, the catalog sync and `refresh`. |
| Tidy | The price move listed subscriptions with `status: 'all'`, so canceled ones used up its 1,000. | Stripe's default list, which leaves canceled ones out. |
| Tidy | A start-up refresh that stopped part way counted as the process's one refresh. | It answers null, so the next sweep asks again. |

## Left as it is

- The subscription upsert checks `seen_at` and then writes in two statements; two mirrors of one subscription at the same
  moment can still interleave. A lock there means replacing the whole function in a migration; with the timestamps above,
  the window is two concurrent writes of the same object.
- Add-on changes are refused (409) while a plan change is scheduled. Intel catches the seats up in the two days after the
  renewal (`catchUpSeatsAfterRenewal`).
