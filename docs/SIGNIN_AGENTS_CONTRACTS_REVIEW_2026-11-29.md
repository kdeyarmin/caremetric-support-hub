# Sign-in, the agents and the cross-app contracts: review (November 29, 2026)

Phase 1, batch 5, of the November 28 review (Intel's `docs/operations/review-and-plan-2026-11-28.md`). It covers domain 16 (sign-in,
sessions, owner access, edge functions, delegations), domain 19 (the agents) and domain 23 (the cross-app contracts, read on both
sides). Three reviewers read the code. Each finding below was checked again before it was fixed, and each fix carries a test. The new
migrations were applied twice each to the scratch PostgreSQL 16 that holds every migration (the second run is a no-op). The behaviour
pgTAP can't reach was run there as the Hub server. Every function they rewrite by text was checked against production's current
definition, read only. Intel's side of the contracts is in its `docs/operations/phase1-batch5-2026-11-29.md`.

## What was covered

- **Sign-in:**
  - read in full: `sms-auth.mjs`, `password-auth.mjs`, `gateway.mjs`, `delegations.mjs`, `sms-provider.mjs`, `bounded-session.mjs`,
    `admin-transport.mjs`, `support-registration.mjs` and `self-service.mjs`;
  - the session, delegation and command-gate functions in the scratch database.
- **The agents:**
  - read in full: the Concierge's triage, draft, prompt, redaction, answers and executor; the Sales Executive; the social content checks,
    handlers and executor; the ads planner and executors; the fact sheet and claim checks; the Creative executor and offers; the
    Account Manager's lifecycle executor; Instantly replies;
  - in SQL: `sales_handoff`, `sales_growth_context`, the acknowledgment and answer begin functions, and growth reply reading;
  - skimmed: Creative tasks and compliance, the content executor, lifecycle templates, Google ads and the runtime tools.
- **The contracts:**
  - traced on both sides: entitlements, trials and invitations; add-on purchase and renewal; the app catalog and its sync; the
    plan-change workspace; the county report in both directions; report tokens and views; state readiness; visitor metrics; the four
    signed Hub-to-Intel routes;
  - skimmed: the marketing feed's actions, lead intake, plan-change idempotency, `agency_match` and the Stripe webhook mirror.
- **Not covered:**
  - SEO rewrite and audit beyond confirming they only report to the owner;
  - Creative video, HeyGen and vision;
  - the account health and report tasks, the strategist and the scorecard;
  - prompt-injection depth for growth research and briefs;
  - Advisors' own code, which isn't in this session.

The sign-in reviewer found no way in for an unauthenticated user or a non-owner:
- Capabilities are 256-bit, stored as a sha256 hash, single-use and live 30 seconds. Each is bound to one audience by its endpoint path.
- Permissions are checked again when a capability is redeemed and again after the native call returns.
- Cookies are `__Host-`, HttpOnly, Secure and SameSite=Strict, and a request with a duplicate cookie is refused.
- Writes need the exact Origin and Sec-Fetch-Site.
- Every sign-in replaces the previous session.

The contracts' signatures, contract names and money units match on both sides.

## Findings and fixes

| # | What went wrong | Fix |
| --- | --- | --- |
| A1 | The retired Founders Sale passed every claim check for Intel. Percentages and month counts are allowed when the fact sheet has them, and CareBase's Founders terms put 75% and 12 months there. The Sales prompt told the model to quote "the Founders Sale terms as written" for any cost question, and Instantly replies, which are Intel only, use it. | `textProblems` refuses Founders Sale wording, or 50% or 75% off a first period, about Intel (`retired_offer`). Sales replies, social posts and replies, Google ads and articles all read it. The prompt names each product's own offer: the Founders Sale for CareBase and Train, founding member pricing for Intel. |
| A4 | An inbound "take me off your list" opts the contact out and suppresses the address at ingest. The Sales Executive still took the conversation, and only the model's reading stopped a reply: one read as an objection had its playbook answer sent automatically to the address that had just opted out. | `20261129133000_sales_answer_optouts.sql`: `agent_answer_begin` refuses an automatic Sales Executive answer with `opted_out` when the address is suppressed, its contact is opted out, or it is on do-not-contact. The owner can still approve one themselves. Support answers are unchanged: unsubscribing from marketing email doesn't stop an answer to a support question. Run as the Hub server on the scratch database: each of the three refuses, an address with none goes through, a Concierge answer goes through. |
| G3 | The SMS verify endpoint answered an unregistered number at once and a registered one only after its send and a provider call. So the timing told which numbers are registered, which `start` is built never to do, and that opens the lockout below. | Every refused code takes at least 1.5 seconds (`refusedVerifyFloorMs`). |
| G4 | Nothing deleted SMS challenges or app delegations. The SMS limiter counts 15 minutes of challenges under one global lock with no index on `created_at`, so every sign-in scanned the whole table. A delegation kept its command's body (an Advisors note can be 3,000 characters) for good. Production holds 18 challenges and 980 delegations today. | `20261129134000_signin_cleanup.sql`: an index on `sms_challenges(created_at)`, and `private.signin_cleanup()`, run by the server's 15-minute cleanup. It deletes challenges a day old once spent or expired, and delegations a day past their use or expiry. The longest window anything reads is 15 minutes, and no table refers to either row. Sessions are kept, because requests, reviews, invitations and billing quotes refer to them. |
| C3 | A catalog mistake that lowered a price by up to half moved every subscriber within 15 minutes. Putting it back up is a rise, which is grandfathered, so they stayed on the wrong price for good. | Every cut waits, like a move outside the automatic range, until its new amount is listed in `REVIEWED_PRICE_MOVES`. A held cut is reported as a background failure (`price_cut_waiting_for_review`) with what to do. A rise is still applied on its own. |
| C5 | The Hub stops waiting for a county report after 30 seconds, while Intel keeps working, so the report may well go. That timeout, and Intel's own unknown outcome, read as "not sent": the claim was given back, the owner was asked to send it from Intel, and a later "yes" sent a second report. A suppressed address read as `status_429`, like a limit. | A timeout keeps the claim, and the owner is told the report may already be on its way and to check Intel before sending it again (`report_unconfirmed`, in state launches and Instantly replies). Intel now answers an unknown outcome 202 `pending`, which counts as sent, and a suppressed address 409 `suppressed`, which the owner's alert names. |
| C4 | After Stripe had changed an add-on (and charged the card), a failure to mirror or audit it (a Stripe 429 on the read-back, a database error, the commit) answered 400 or 409. Intel reads those as "nothing was added". A retry was always safe, but the message was wrong. | Once Stripe has accepted the change, any later failure answers 502 `outcome_unknown` and is audited as `unknown`. Intel reads it as `billing_unknown` ("can't tell yet whether it was added"); a test on each side holds that. |

Intel's side of C1 and C5 is in its batch 5 record:
- C1: a renewal takes every AI pack off a plan without the AI Assistant.
- C5: the 202 and 409 answers.

## Left for the owner or later

- **G1. An unauthenticated attacker can lock the owner out.**
  - How: the per-number SMS cap (5 in 15 minutes) and the rule that a new code voids every open one ignore who asks. The password cap
    (300 attempts in 15 minutes) counts every attempt, unknown usernames included. Someone who knows the owner's number can keep their
    codes void and their requests at 429. About eight addresses can fill the password cap. When the session ends, the owner has no way
    in until an operator acts. G3 closes the easiest way to learn the number.
  - The fix: void only the same browser's codes, let the cap stop texts rather than verifying, count only existing usernames, and bucket
    IPv6 by /64. That changes the lockout policy, so it is the owner's call.
- **G2, and a correction to the batch 4 record.**
  - Every session is created for eight hours, so `authorize_app_command()` admits exactly the sessions `authorize_app_admin()` does.
    It doesn't check how the session signed in either, so a password-only session has full command authority. `docs/CENTRAL_ADMIN_COMMANDS.md`
    and `docs/PLATFORM_OPERATIONAL_READS.md` describe a step-up that isn't there.
  - S5 in `AI_RUNTIME_AND_SQL_REVIEW_2026-11-29.md` said moving six writes to the command gate would make owners sign in again; it
    wouldn't (corrected there).
  - The choice: either a real step-up (an SMS session, or a recent re-check), or correct the two documents and move the six writes.
- **G5 (to verify in Advisors).** Advisors redeems reads and changes at one audience. Every other app has its own `*.command` audience.
  Whether a read can ever authorize a change depends on Advisors comparing the redeemed operation exactly, which its documentation says it
  does.
- **G6 (to verify in Supabase Auth).** The `platform-admin`, `platform-command` and `learning-receipts` edge functions forward the
  caller's raw Supabase token, and the owner-only rule lives only in the Node server. It matters only if Supabase Auth still issues
  tokens: sign-in or sign-up enabled, or TOTP factors that still verify. If it does, stop forwarding the token and retire the three
  functions.
- **A1, the rest.** Articles, help drafts and Google ads skip the per-product price check that sales and social replies run
  (`productAmounts`).
- **A2. The models never see Intel's live prices.**
  - Every prompt captures the fact sheet when the server starts, before the first catalog sync, while the checks follow the live catalog.
  - After Intel's next price change, a draft that quotes the old price is refused and falls back to the fixed answer or the owner.
  - If Intel stops offering founding member pricing, the models keep promising it.
  - The fix builds the fact sheet per call (a cached block). It touches every prompt, so it is its own change.
- **A3. Addresses nobody verified get automatic answers.**
  - An email whose sender fails SPF and DKIM starts a new conversation, and a website form carries whatever address was typed. Nothing
    marks either as unverified, so the acknowledgment and drafted answers go there once handed over.
  - Someone can forge a prospect's address and have CareMetric send that person an AI answer under the forger's subject.
  - The fix stores `sender_verified` at ingest and allows answers only for verified senders. That is a schema and contract change.
- **A5. A social reply whose product is unknown skips the product checks.** The model isn't told which post or ad a comment is on. When
  it answers `unknown`, both products' links and every fact-sheet number are allowed. The fix passes the parent post's product.
- **A6. The Concierge drafts follow-ups and sales inquiries** that `docs/AI_TEAM.md` reserves for the owner. With support answers
  handed over, they are sent without review. The fix proposes only an owner-sent reply for those.
- **C1, the Hub's side.** Once a seat or AI pack is on the subscription, the plan-change workspace has no allocation, so every plan
  change is CareMetric's by hand. The fix builds the allocation with per-unit add-ons and their quantities, so a change keeps the seats
  and drops packs the new plan can't use. That changes the plan-change contract, so it is its own change.
- **C2. The seat price Intel quotes isn't always what the Hub charges.**
  - The Hub charges at the price of the seat item already on the subscription, while Intel quotes the current catalog price.
  - A seat count that falls to 0 deletes the item, so the founding member price lock for additional marketers isn't kept.
  - The fix has the Hub price the quote and keeps the item at 0. That is a contract change.
- **C6. One signature covers four Hub-to-Intel routes and doesn't name the route.** A captured state-readiness request is also valid at
  the report-views route for five minutes. The fix signs `<ts>.<route>.<body>` on both sides, with a new vector. Both apps must ship it
  together.
