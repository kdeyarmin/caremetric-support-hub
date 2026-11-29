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

## Decided by the owner and done (November 29, 2026)

The owner took the recommended fix for the seven items below; the SMS step-up is "a text code once per session". Each is in the same
pull request as this record, with its tests, and the migrations run in file order.

- **G1. The lockout rules** (`20261129134000_signin_cleanup.sql`, `server/sms-auth.mjs`, `server/password-auth.mjs`).
  - A new code no longer voids the codes already sent, so nobody can keep the owner's codes void.
  - Each caller has its own limits, in 15 minutes: ten password tries at a username and forty in all, five text codes for a number and
    one a minute. A caller is an address, an IPv6 address by its /64 and an IPv4-mapped address as the IPv4 address.
  - The shared limits are what a stranger could fill: fifty password tries at a username from anywhere, three hundred at the accounts
    that exist, ten codes for a number and a hundred texts in all. Tries at usernames that don't exist no longer count.
  - A browser that has signed in to the account before carries a device cookie (`__Host-caremetric_device`, kept hashed in
    `private.signin_devices` and dropped after 180 days unused). It is held only to its own limits, so the shared ones can't lock the
    owner out of it.
- **G2. A real step-up for owner commands** (`20261129135000_command_step_up.sql`, `src/auth/StepUpDialog.tsx`, `src/lib/stepUp.ts`).
  - `authorize_app_command()` now admits a session that signed in by text code, or one that confirmed a text code since
    (`stepped_up_at`).
  - The six writes in batch 4's S5 now take either gate: create, save, page and cancel an email campaign, import communications, save a
    phone number.
  - A password session's first command answers 403 `step_up_required`. The page asks for a text code once
    (`/api/auth/step-up/start` and `/verify`) and sends the command again. The confirmation lasts until sign-out.
  - `docs/CENTRAL_ADMIN_COMMANDS.md` and `docs/PLATFORM_OPERATIONAL_READS.md` describe it.
- **A2. The agents read Intel's live prices** (`server/agents/content/facts.mjs`).
  - Every prompt that carries the fact sheet is rebuilt when the catalog sync changes it (`onFactsChange`), so a model never quotes a
    price the checks would refuse.
  - When Intel stops offering founding member pricing, a draft that promises it is refused (`retired_offer`), and the account emails
    leave the offer out.
- **A3. No automatic answer to an address nobody verified** (`20261129136000_sender_verification.sql`).
  - Each inbound email records whether SPF or DKIM verified its sender (`sender_verified`).
  - An automatic answer by email goes only to a sender whose latest email was verified; otherwise the code is `sender_unverified`, and
    the agents propose a reply for the owner instead.
  - A website form's address still gets the fixed acknowledgment, as before. The owner's own approval sends either.
- **C1, the Hub's side. Plan changes keep Intel's seats and AI packs** (`server/customer-billing.mjs`).
  - The plan-change workspace counts Intel's per-unit add-ons with their quantities.
  - A seat moves to the new plan's seat price (each plan has its own seat product, `hub_for_plan`).
  - To verify after the first real plan change: Intel's plans carry no Stripe features, so the Hub may schedule every Intel change for
    the renewal rather than make it at once. The tests cover both.
- **C2. The seat price Intel quotes is the price the Hub charges** (`server/billing.mjs` `appAddons`; Intel `quoteHubAddon`).
  - Intel asks the Hub for the price with `dry_run: true` before it offers a seat. The Hub prices it from the item already on the
    subscription and answers a quote without changing anything.
  - A seat count that falls to 0 keeps the item at quantity 0, so a founding member's price for additional marketers is kept when seats
    are added again.
- **C6. Each request to Intel is signed for its own route** (`server/growth/intel-feed.mjs`; Intel `server/lib/hubMarketingFeed.ts`).
  - The Hub sends `X-CareMetric-Route-Signature` (`v2=`, HMAC-SHA256 of `<timestamp>.<route path>.<raw body>`) beside the old signature.
  - Intel checks it against the route it arrived on, so a request signed for one route is refused by the other three.
  - Intel takes the old signature alone until January 4, 2027, so the two apps can deploy in either order. It logs such a request once
    an hour a route, and refuses it from that day.
  - The vector is `routeSignature` in `contracts/cross-app-vectors.json`, pinned in both repositories.
  - **The Hub must deploy before January 4, 2027.** If it hasn't, move `ROUTE_SIGNATURE_REQUIRED_FROM` in Intel, or Intel will refuse
    the Hub's feed, report-view, state-readiness and county-report requests.

## Left for the owner or later

- **G5 (to verify in Advisors).** Advisors redeems reads and changes at one audience. Every other app has its own `*.command` audience.
  Whether a read can ever authorize a change depends on Advisors comparing the redeemed operation exactly, which its documentation says it
  does.
- **G6 (to verify in Supabase Auth).** The `platform-admin`, `platform-command` and `learning-receipts` edge functions forward the
  caller's raw Supabase token, and the owner-only rule lives only in the Node server. It matters only if Supabase Auth still issues
  tokens: sign-in or sign-up enabled, or TOTP factors that still verify. If it does, stop forwarding the token and retire the three
  functions.
- **A1, the rest.** Articles, help drafts and Google ads skip the per-product price check that sales and social replies run
  (`productAmounts`).
- **A5. A social reply whose product is unknown skips the product checks.** The model isn't told which post or ad a comment is on. When
  it answers `unknown`, both products' links and every fact-sheet number are allowed. The fix passes the parent post's product.
- **A6. The Concierge drafts follow-ups and sales inquiries** that `docs/AI_TEAM.md` reserves for the owner. With support answers
  handed over, they are sent without review. The fix proposes only an owner-sent reply for those.
