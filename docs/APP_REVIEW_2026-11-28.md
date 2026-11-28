# CareMetric Intel and Support Hub: review and plan, November 28, 2026

## Context

The owner asked for a full review of CareMetric Intel and the Support Hub, and a plan to make the product do
everything it says, without bugs, and to make it the best of its kind. This is the review as approved on November 28,
2026; it is a dated record, not a live status page. The same file is in both repositories (Intel:
`docs/operations/app-review-2026-11-28.md`; Hub: `docs/APP_REVIEW_2026-11-28.md`). "You" below is the owner.

This plan comes from a read-only review (plan mode): both codebases, the live sites, seven days of production traffic
and logs, DNS, CI history, the Hub's production database (advisors, audit rows and counts only, no customer records),
and three code sweeps covering every contract between the two apps, every frontend-to-server call in Intel, and every
route, setting and scheduled task in the Hub.

**The product is in good health.** Every gate is green, production fails 8 requests in 10,000, and nothing the
frontend calls is missing on the server. The review found 31 real gaps. None is a security hole or lost data. Four
should be fixed first: two are live today (every new organization starts on Eastern time; the Territory page times
out), and two will bite the moment the first Hub-built state launch starts sending.

**Why the order matters now.** The Hub's billing shows six trials running and one active subscription, and the last
two weeks brought three trial sign-ups and seven county report requests. The first trial conversions and the first
Hub-built state launch are days or weeks away, and the national launch brings customers outside Eastern time. The
"fix first" and "fix next" lists are ordered around those three events.

**What this pass did not do:** read all ~400,000 lines line by line, or click through the running app in a browser.
Phase 1 does that, one domain at a time. Until then, "no bugs across all domains" is not something I can claim.

## What is confirmed healthy

- **Gates.** Hub at `df17a48`, run locally on Node 24: docs check, typecheck, lint, 4,473 tests in 367 files, SDK,
  build, growth evaluation and `npm audit` all pass. Intel at `78944df`: dependency policy passes locally; lint,
  typecheck, tests and build are green in CI on the last six `main` commits. Hub CI is green on its last five. No open
  pull requests or issues in either repository.
- **Production (7 days).** Intel: 53,799 requests, 44 server errors (0.08%). Hub: 15,576 requests, 1 server error.
- **Live sites.** Every public Intel page, `robots.txt`, `sitemap.xml`, `llms.txt`, health and readiness answer 200;
  an unknown address answers 404; CSP, HSTS and the other security headers are present on both apps.
- **Contracts between the apps.** 21 pairs mapped. Signatures, key labels, plan codes, entitlement keys, contract
  version strings and money units match on both sides.
- **Wiring.** Every function and entity the Intel frontend calls exists on the server. No customer page calls
  something its role would be refused. Every Hub frontend call has a matching route; every setting read is in the
  catalog and seeded; all 47 scheduled tasks have a handler. No TODO or FIXME markers in either app.
- **Outbound safety (Hub).** Cold-email opt-outs are recognized by a fixed pattern before any model call; campaigns
  stop on reply; AI drafts go out only when approved or on an autonomy step you switched to automatic; growth and
  bulk email carry one-click unsubscribe; webhooks from Stripe, Twilio, SendGrid and SES are signature-checked.
- **Prices.** The Hub's audit trail shows the Nov 28 sync set every Stripe price to the amount Intel's live catalog
  publishes (plans, additional marketers per plan, extra locations and states, both AI packs, monthly and annual).
- **Claude API use.** Request shapes match what the current models accept; Intel's price table matches the current
  list.
- **Earlier incident already fixed.** `POST /api/public/visitor-session` answered 500 six times on Nov 23-25; PR #605
  fixed it on Nov 26 and it has not recurred.

## Findings

Each was confirmed by reading the code at the place cited, unless marked "to verify".

### Fix first

| # | App | What goes wrong today | Where |
| --- | --- | --- | --- |
| N1 | Intel | **Every new organization runs on Eastern time.** Sign-up and guided setup never set the time zone; it is the column default until an organization admin finds the control inside the Organization calendar. A customer in Texas or California gets "today", month ends, the 6 a.m. report emails, schedule reminders and the Monday digest on Eastern time. Help says "Eastern time"; the public profile and outcomes packet pages print Eastern times whatever the organization's zone. | `server/db/schema.ts:633`, `server/routes/facilities.ts:52`, `src/lib/orgTime.ts:1`, `src/components/public/AgencyProfile.jsx:12`, `OutcomesPacket.jsx:8`, `src/pages/Help.tsx:116,174` |
| C1 | Hub | **An unsubscribe does not stop an Instantly campaign.** A person who opts out through any Hub email after their address was uploaded to a state launch keeps getting that campaign's remaining steps. The Hub filters suppressed addresses only before upload and never tells Instantly afterwards. An opt-out has to cover every commercial email you send. Checked in production: the one Hub-built launch has uploaded no leads yet, so nobody is affected today. Close it before the first Launch. The Pennsylvania campaigns built by hand in Instantly have the same gap. | `supabase/migrations/20261128100000_state_launches.sql:206-219`; no blocklist or removal call in `server/outreach/` |
| X1 | Both | **The sixth "yes, send me the report" in an hour gets nothing.** The Hub asks Intel for each county report through Intel's public form endpoint, from the Hub's own server. Intel limits each caller of that endpoint to 5 an hour. The sixth reply gets a 429, no report, and an alert asking you to send it by hand. Checked in production: no report has gone through the Hub's path yet, so the first Hub-built launch is where this would first bite. | Hub `server/outreach/webhook.mjs:88-103`; Intel `server/routes/public.ts:363` |
| P1 | Intel | **Territory Intelligence still times out.** `getTerritoryData` failed twice at 12 seconds and answered once in 9.9 seconds on Nov 23-25, and has not changed since. County Intelligence and the Target Builder were fixed on Nov 26-27; this page was not. When it fails, the page tells the person to pick a state or a specialty. | `server/functions/territory.ts` |

### Fix next

| # | App | What goes wrong | Where |
| --- | --- | --- | --- |
| M1 | Intel | A trial that uses up its AI allowance is told to "Add an AI pack on the Billing page"; Billing refuses packs during a trial. | `server/lib/assistant/cost.ts:183-187` vs `server/lib/addonPurchases.ts:83` |
| M2 | Intel | A seat can be bought only while inviting. Enabling a turned-off marketer, turning an Intake account into a Marketer, or adding a paid manager to a location at the seat limit answers "add a seat by inviting a marketer", which cannot be done for someone already in the organization. | `server/routes/adminUsers.ts:197,568`, `server/lib/adminUserAccess.ts:52,67`, `server/functions/managerProduct.ts:274` |
| M3 | Intel | Billing can show one seat count and charge another. Seats are trued up once, in the six hours before renewal. A marketer removed after that is still billed next period while Billing's preview shows the lower number. A window missed entirely (Hub outage, card added in a trial's last minutes) is never caught up; on annual billing that is a year. | `server/lib/addonPurchases.ts:247-323` |
| M4 | Intel | After the Hub has charged the card, a slow or failed follow-up step shows the admin a generic failure ("The service could not complete the request. Try again"). Nothing says the seat or AI pack may already have been added. Intel waits 10 seconds; the Hub's add-on call makes several Stripe requests. The careful sentences the server writes for these cases are 502s, and the app replaces every 5xx text with that generic line. A retry is safe (no double charge), but the admin can't know that. | `server/routes/billing.ts:373-390`, `server/routes/adminUsers.ts:219-230`, `server/lib/hubBilling.ts`, `src/api/client.ts:155-160` |
| X2 | Intel | If the Hub refuses to start a trial (for example no trial price for that plan and cycle), Intel asks again on every check, nobody is alerted, and the new customer is held on Billing with no reason given. Sign-up is the top of the funnel. | `server/lib/hubBilling.ts:549-580` |
| S1 | Intel | Help, the feature list and the plan cards describe features that were not configured in production on the last recorded check (Nov 10): voice-note transcription, Outlook/Google calendar sync, browser alerts, driving-route mileage, email-in referral files. The app hides or explains each one when unset, but the copy promises it. To verify against today's settings, then configure or reword. | `src/pages/Help.tsx:116`, `src/lib/planCatalog.ts:386`, `docs/feature-list.md`, `docs/operations/deployment-readiness-2026-11-10.md:52-56` |
| S2 | Intel | The CareMetric-admin "AI enrichment" tools invent provider facts. They ask a model with no sources for hospital affiliations, medical school, board certifications, languages, patient volume, insurance accepted, telehealth and hours, and store the guesses as suggestions with made-up confidence numbers. Nothing is applied without an admin's review (the one automatic write, a gender guessed from the name, is not reachable from any page), but an applied suggestion becomes a fact with no source. CMS's clinician file, already loaded, publishes the real ones. This breaks the product's own rule that nothing is invented. | `server/functions/providerIntelligenceBot.ts`, `server/functions/stubs.ts:896-1019`, `:1100-1240` |
| C2 | Hub | A failed move to a lower price is never retried. When a price drops, subscribers are moved in one pass of at most 1,000; a subscription that fails is only logged, and the next sync sees the new price already in the catalog and does nothing, so that customer would keep paying the higher price. Checked in production: the Nov 28 repricing moved every subscriber with 0 failures, so nobody is overpaying today. | `server/billing.mjs:614-633`, `:1274-1278` |
| B1 | Hub | The six Stripe product renames on Nov 28 (Local, Team, Multi-state and their "Additional marketer" products) went through, but none was audited. The audit function accepts only states, amounts and identifiers, and the rename sends the old and new names, so the database refused all six. Checked in production: the products carry the new names, there are 0 `billing.catalog.rename` rows, and six errors were logged at 07:01 UTC. Nobody was told (see C5). | `server/billing.mjs:1308-1322` |
| C5 | Hub | When a background job fails (billing reconciliation, catalog sync, bulk email, AI automation, a scheduler step), the only record is a console line. You are not told. Related, from production: the AI team's daily prospect discovery and content tasks failed on Nov 26 and Nov 27 with `research_unavailable` (three attempts each) and worked again on Nov 28; the cause is not yet known. | `server/main.mjs:231-300`, `server/agents/scheduler.mjs:41-46` |
| A1 | Hub | **The founder's LinkedIn posts are not going out.** Both attempts in the last seven days (Nov 24 and Nov 28) failed with `linkedin_token_invalid`. That token is a Railway variable no document mentions (O3), and nothing warns before it expires. Two Facebook/Instagram posts also failed with `meta_invalid_request` (Nov 22 and Nov 24) while 11 went out; cause not yet known. | production `private.agent_actions`; `server/agents/social/index.mjs:45`, `server/social-connections.mjs:18` |
| U1 | Hub | **Fourteen emails in the Communications queue have no reply.** Of 16 emails that arrived in the last two weeks (Nov 15-24), 14 are still marked new with no outbound message. The Concierge did its part: it alerted you about 12 and skipped 4. One drafted reply expired unapproved on Nov 23. To check first: whether these are real customer messages or automatic mail. After the first alert nothing reminds you again, and nothing closes mail that needs no answer, so the queue cannot tell you who is still waiting. | production `private.communications`, `private.agent_actions` |
| R1 | Intel | The web process also runs every import, rollup and scoring job, so a heavy job competes with customers' requests for the same database connections. `docs/RAILWAY_WORKER.md` already describes the worker service that fixes this; it has not been built. | `railway.toml`, `docs/RAILWAY_WORKER.md` |
| R3 | Intel | The database restarted twice this week (Nov 24 20:15 UTC and Nov 26 23:51 UTC, both clean). For up to half an hour after each, a SendGrid webhook, a maintenance call and Hub reads failed or timed out. Its memory peaked at 24.4 GB against a 24 GB limit, and its disk grew from 133 GB to 147 GB in seven days. To check: why it restarted, the volume's size, and how many weeks of room are left. | Railway metrics and Postgres logs |
| R2 | Intel | `main` deploys 10+ times a day and each restart is a short visible gap (502s on Nov 22, 23, 26, 27). No alert reaches anyone when errors or response times rise, and the error log is dominated by two known lines (an npm warning at every start, and New Hampshire's refusal, a source already loaded by hand). | Railway logs |
| D1 | Intel | Dated content is about to expire: two regulatory notices must be re-verified by **Dec 10** and one by **Dec 13**, or the app shows them as unverified; the payer enrollment benchmarks are due **Dec 15**. | `src/content/marketRegulatoryNotices.json:14,56,93`, `server/content/payerEnrollmentBenchmarks.json:5` |

### Tidy

- **S3** `validateDataQuality` is a public function that always returns zeros (`server/functions/stubs.ts:415-427`).
  **S5** About two dozen dispatcher routes are never called through the dispatcher (`server/routes/functions.ts`):
  fourteen have no caller at all, the rest have logic that other server code calls directly.
- **S4** Admin-only rough edges: Reconciliation offers PECOS and CMS sources the server refuses; Connections tells
  admins to set MatrixCare/HCHB variables that open no connection; the weekly calendar always says "Sync your
  connected calendar".
- **M5** The Hub's add-on call answers `unchanged` without refreshing its copy of the subscription
  (`server/billing.mjs:829`). **M6** The Hub prices Sonnet 5.5 cache reads at twice the list price
  (`server/agents/runtime/pricing.mjs`); budgets are over-counted, never under-counted.
- **X3** From the contract sweep, to confirm while fixing: a 429 on a report link is remembered as "no report" for an
  hour (`server/growth/report-link.mjs:76-85`); the visitor-metrics window check differs by a minute and around
  daylight-saving changes (`server/agents/scorecard/visitors.mjs:28` vs Intel `server/lib/publicVisitorMetrics.ts:22`);
  a failed Instantly inbox read is skipped silently for 30 minutes (`server/outreach/launch.mjs:91-92`).
- **O1** `caremetricintel.com` and `caremetric.ai` publish DMARC `p=none` with no report address; `caremetric.ai` has
  no SPF record. The apex domain redirects to `www` with a 302 from the registrar, not a 301. Supabase Auth has
  leaked-password protection off and few MFA methods.
- **O2** Intel's one-off Railway service `state-review-job-20261126` still deploys on every push and holds production
  credentials. **O3** The Hub reads `HUB_LINKEDIN_MEMBER_ACCESS_TOKEN`, documented nowhere; its storage URL, allowed
  origins and county report URL are hard-coded rather than settings.
- **O4** The retired customer self-service connection is still in both codebases (documented as "Not offered").
  **O5** Two Stripe products still carry retired plan names: "CareMetric Intel Onboarding — Growth" and "— Pro".

## Phase 0: fix the confirmed gaps

Nine pull requests. The two repositories run side by side; within each, in the order listed. Each carries its tests
and the Help, manual and docs updates the repositories' rules require.

**Intel**

1. **I-1 Time zone from day one (N1).** The schedulers already follow `organizations.time_zone`; only its starting
   value and some wording are wrong.
   - Sign-up sends the browser's zone (`src/lib/AuthContext.tsx` → `server/routes/auth.ts` → `createOrgWithOwner` in
     `server/lib/orgs.ts`), mapped to the nearest zone in `ORGANIZATION_TIMEZONES` (`src/lib/orgTime.ts`).
   - Guided setup suggests a zone from the plan's state when counties are saved (`saveCounties`,
     `server/functions/guidedSetup.ts`) and `src/pages/Setup.tsx` shows one line to confirm it.
   - The control moves from the Organization calendar to Admin Settings as **Time zone**.
   - Existing organizations are never changed silently: a one-time notice offers the organization admin the suggested
     zone or "Keep Eastern time". New column `time_zone_confirmed_at`.
   - The public profile and outcomes packet pages format times in the organization's zone.
   - Help lines 102, 116, 150 and 174 and the report note at `src/lib/performanceReports.ts:1130` stop saying Eastern.
   - Tests: new `tests/orgTimeZoneChoice.test.ts`; extend `signupInvite`, `guidedSetupBuild`, `facilityAccess`,
     `profileLinkPages`, `packetLinkPages`.
2. **I-2 County report route for the Hub, and trial-start refusals (X1, X2).**
   - New `server/routes/hubCountyReport.ts`: a signed `POST /api/hub/county-report`, mounted like
     `hubStateReadiness.ts`, checked with `verifyMarketingFeedSignature`, then the same `deliverCountyReport`,
     suppression check and `sendCountyReportOnce` the public form uses. Its own cap (120 an hour, 500 a day).
   - `refreshOrgEntitlement` (`server/lib/hubBilling.ts`) treats a 400/409/422 as a refusal, not an outage: stored
     once (`trial_refused_at`, `trial_refusal`), retried hourly, the local trial stays open, a critical operations
     alert `trial_refused` goes to CareMetric admins, and Billing says the trial is open and CareMetric has been told.
   - Tests: new `tests/hubCountyReport.test.ts`; extend `countyReportRoutes`, `hubBilling`, `trialSignupPg`,
     `billingRoutes`.
3. **I-3 Seats and AI packs (M1-M4).**
   - M1: `allowanceRefusal` takes its advice from `addonPurchaseProblem(row, "pack")`, so a trial is told packs can
     be added once the plan starts. Test: `tests/assistantAllowance.test.ts`.
   - M4: 30-second timeout for the add-on and trial calls. Once the Hub has accepted, a local failure answers
     success with "it will show shortly" and forces a re-read. An unknown outcome answers 409 with a sentence the
     admin can read: it may have been added, the page checks again, adding it again can't charge twice.
   - M2: `withSeatPurchase` moves to a new `server/lib/seatPurchase.ts` and also wraps the role change
     (`adminUsers.ts:551-568`), enable (`server/lib/adminUserAccess.ts`) and adding one person to a location
     (`handleSetBranchMembers`). The invite's confirmation dialog becomes a shared `useSeatPurchase()` hook
     (`src/components/admin/UserManagement.jsx`, `src/pages/Branches.tsx`). The facility grant is CareMetric-admin
     only, so it gets a wording fix.
   - M3: `renewAddons` drops the once-per-renewal gate. It compares seats in use with seats billed locally on each
     tick and calls the Hub only on a difference. Increases apply from 48 hours out; decreases stay inside the last 6
     hours, because the Hub lowers a quantity at once and Billing promises "nothing changes before then". A new
     operations alert `seat_billing` fires when seats billed and seats in use disagree after a renewal, either way.
   - Tests: `seatPurchaseInvite`, `adminUsersSeatsAndLinks`, `managerProduct`, `addonPurchases`, `operationsAlerts`.
4. **I-4 Territory page (P1).** Measure first with `EXPLAIN (ANALYZE, BUFFERS)` on the largest plan counties,
   including the utilization read for up to 1,000 providers that shares the same 12-second budget
   (`territoryProviderServicesSql`). Then: a partial boot index on practice locations by state and ZIP
   (`server/lib/bootIndexes.ts`), and `countyTerritorySql` rewritten to walk `idx_lead_scores_score_npi` against the
   county's providers, the shape the Target Builder already uses (`scoredPageText`, `server/lib/leadListBuilder.ts`).
   `tests/territoryCountySql.test.ts` stays the oracle; add a plan test like `leadListCountyIndexPg`.
5. **I-5 Copy matches what is running (S1-S5, log noise).**
   - S3/S5 first: remove `validateDataQuality` and the routes with no caller, with their entries in
     `server/lib/functionAcl.ts`, and add a test that every dispatcher case has a caller or a stated reason.
   - S2: retire the model-guess enrichment. A new `server/lib/clinicianProfile.ts` fills what CMS publishes
     (clinician national file, facility affiliations, NPPES); fields CMS doesn't publish are dropped; the scan
     buttons go. A dry-run-by-default operator script retires guesses already stored.
   - S1: a registry of what this installation has configured (`server/lib/capabilities.ts`), read by the deployment
     preflight, and a test (`tests/capabilityCopy.test.ts`) that fails when Help or a plan card promises a feature
     with no registry entry. An operations alert fires when a promised feature is not configured in production.
   - The two known error lines are downgraded so the error log means something.

**Hub**

6. **H-1 Opt-outs reach Instantly (C1).** New `server/outreach/optouts.mjs`, run from the `outreach.launch` task
   (`server/outreach/launch.mjs`). The suppression lists hold hashes, so the sweep starts from the addresses the Hub
   holds: each lead in a campaign whose address, domain or facility is now on either list gets a blocklist entry and
   is removed from the campaign (new `block()` and `removeLead()` in `server/outreach/instantly.mjs`), is stamped
   (`instantly_blocked_at`) and audited. New do-not-contact domains go to the blocklist too, which also covers the
   hand-built Pennsylvania campaigns. A new switch, Settings → Customer growth, default on. Migration, `_contract`
   and pgTAP test; `optouts.test.mjs`. First run in report-only mode and show you the list. To confirm against
   Instantly's API before building: that a blocklist entry stops a lead already in a sequence.
7. **H-2 Use Intel's signed county report route (X1).** `countyReport()` on the Hub's Intel feed reader
   (`server/growth/intel-feed.mjs`); `sendCountyReport` (`server/outreach/webhook.mjs`) tries it and falls back to
   the public endpoint on 404, so either side can deploy first.
8. **H-3 Money accuracy (C2, B1, M5, M6).** `reconcileLowerPrices()` in `syncAppCatalog` (`server/billing.mjs`):
   pairs each archived price with the lower price that replaced it, moves live items with the loop taken out of
   `migrateSubscribers`, leaves deliberately grandfathered prices alone, and alerts on failure. The rename audit
   carries identifiers the audit function accepts, and the six Nov 28 renames are recorded after the fact. The mirror
   is refreshed on `unchanged`. Sonnet 5.5 cache reads become $0.10. Tests: `billing-migrate.test.mjs`,
   `app-catalog-sync.test.mjs`, `app-addons.test.mjs`, `pricing.test.mjs`.
9. **H-4 Failures you can see (C5, A1, U1).** New `server/background-failures.mjs`: `guard(job, work)` wraps the
   timers in `server/main.mjs` and the scheduler's steps, records each failure, clears on success, and after three in
   a row notifies you through the existing notifier, once a job a day. A "Background jobs" block on the Control
   center. A failed post or an expiring social token alerts the same way; the `meta_invalid_request` posts get a
   root cause; the LinkedIn variable is documented or moved into Social connections. A conversation unanswered past a
   set number of hours reminds you again, on the pattern of `server/outreach/unanswered.mjs`. Migration, `_contract`
   and pgTAP test.

**Yours to do (no code):** look at the 14 waiting emails in Communications (U1); reconnect the founder's LinkedIn
(A1); set DMARC to `quarantine` with a report address on both product domains once SES/SendGrid
alignment is confirmed, then `reject`; add SPF for `caremetric.ai`; change the apex redirect to 301; turn on
leaked-password protection in Supabase Auth; remove or pause `state-review-job-20261126`; re-verify the three notices
and the payer benchmarks before Dec 10-15 (I can prepare the source review for each).

## Phase 1: deep audit, domain by domain

One pass per domain. Each pass reads the domain's code, traces every promise in Help, the manual and the docs to its
code and its test, runs the domain's tests and browser journeys, exercises it in a seeded local installation with a
real browser in each role, and writes up verified findings. Fixes ship as small pull requests with tests.

| Intel | Hub and shared |
| --- | --- |
| 1 Sign-up, trial, guided setup, sign-in (passwords, passkeys, text codes, invites, legal acceptance) | 15 Billing engine: Stripe, webhooks, catalog sync, invitations, coupons, reconcile, portal |
| 2 Plans, quotas, seats, add-ons, Billing page | 16 Sign-in and sessions, owner access, edge functions, delegations |
| 3 Tenancy and access: entity and function rules, row-level security, intake role, territory, exports | 17 Communications (phone, text, email, chat), lead desk, bulk email |
| 4 Accounts book: accounts, contacts, merge, activities, referrals, tiers, tasks, sequences | 18 AI team runtime: scheduler, budgets, actions and autonomy, notifier |
| 5 Field work: Today, Schedule, routes, Visit log, offline, mileage, expenses, card scan, field AI | 19 The agents: Concierge, Sales, Content, SEO, Social, Ads, Creative |
| 6 Results and reports: every report, the month rule, Team review, one-click reports, PDFs, CSV, Excel, scheduled emails | 20 Growth and outreach: research, sending, suppression, state launches, replies |
| 7 Market pages: counties, competitors, market share, new referral sources, site finder, facility and provider pages, lead scores, Target Builder | 21 SQL layer: policies, security-definer functions, contracts, pgTAP; performance advisors |
| 8 Data platform: imports, NPPES, reference loaders, rollups, retention, state verification, maintenance | 22 CareBase and Breathe administration (lower priority for this goal) |
| 9 AI: Assistant, MCP, allowance, outreach drafts | 23 The 21 cross-app contracts, end to end |
| 10 Email and notifications: every sender, suppression, unsubscribe, push | |
| 11 Public website: forms, county report, SEO, analytics and privacy, page weight | |
| 12 Every page in every role: loading, empty, error and narrow-screen states; accessibility | |
| 13 iOS and Android shells | |
| 14 Operations: deploys, migrations, backups, observability, dependencies | |

**Done means:** no open "fix first" or "fix next" finding in the domain, every other finding fixed or deferred by you,
and a dated record in `docs/operations/` (Intel) or `docs/` (Hub).

**Scale and cost.** Reading this much code well needs parallel reviewers: about 23 reviewer passes plus a verifier for
each severe finding. I can run it in batches of three or four, or, if you say "use a workflow", as one orchestrated
multi-agent run. Either way it is a large token spend; the batches let you stop after any domain.

## Phase 2: keep it correct

1. **Contract tests in both repositories.** One fixture per cross-app contract (request, response, signature vector),
   checked in to both repositories and tested in both CIs, so neither side can drift.
2. **Hourly production check.** Extend the Hub's `scripts/verify-live-flows.mjs` and Intel's
   `scripts/ops/deployment-preflight.ts`: public pages, readiness, the catalog's prices against Stripe's, the signed
   feeds, a county report, an agency report in under 10 seconds. A failure alerts you through the Hub's notifier.
3. **Alerts that reach you.** Sentry on both apps, an uptime monitor on `/api/ready`, alerts on error rate and slow
   responses, and a new operations alert for the database's size, growth and restarts (none exists in
   `server/lib/operationsAlerts.ts` today).
4. **A worker service for Intel's background jobs**, as `docs/RAILWAY_WORKER.md` lays out, and deploys that don't
   drop requests. For the database (R3): find the cause of the two restarts, confirm disk headroom, and turn on
   `pg_prewarm`'s autoprewarm so a restart comes back with its cache warm instead of slow for half an hour.
5. **A staging environment** (a second Railway environment with demonstration data and Stripe test mode). Today the
   only place the two apps and Stripe meet is production.
6. **Speed budget.** Track the slowest 20 requests from `/api/metrics`; one line in the weekly operations email; a
   request over budget becomes a task.
7. **Dated content can't lapse quietly.** An operations alert two weeks before any `reviewBy` or `nextReviewOn` date.
8. **Nightly browser run in all five roles** on demonstration data, built on the existing walkthrough and check
   scripts.

## Phase 3: best of its kind

Ranked by what it removes for a customer or wins against the competitors in `docs/competitive-research-2026-11-21.md`.

1. **Buy extra locations and states from Billing.** Today CareMetric adds them by hand in the Hub. The add-on route
   built on Nov 28 already does this for seats and AI packs.
2. **Self-guided product tour on demonstration data**, and short recordings of the AI field assistant working. The
   research's top marketing item; competitors show slides, you can show the product.
3. **Outcomes packet: tell the marketer when a hospital opens the link**, and let a link expire.
4. **Editable PowerPoint** of the one-click reports and the outcomes packet.
5. **CMS facts in the customer's own HubSpot, then Salesforce.**
6. **MCP: a sign-in connection (OAuth) and a directory listing**, in place of pasted tokens.
7. **Phone apps: native alerts, background sync of offline visits, and a real-device test pass** (GPS, microphone,
   screen readers), which the Nov 10 backlog still lists as open. Version 1.1.1 built cleanly for both stores on
   Nov 18, but crash reports can't be read from here: the Expo account has no App Store Connect or Google Play key.
   Adding them makes app crashes visible.
8. **Two-way texting and call tracking** from an account page. A structural gap against every CRM competitor; the Hub
   already runs the phone and text lines. Your decision.
9. **Family inquiry funnel** for personal care and assisted living homes. Your decision (research section 9).
10. **A live EHR connection.** Needs a vendor choice and their sandbox.
11. **Nearby route opportunities and automatic mileage** in the phone apps.
12. **A public status page and stated service levels.** Enterprise buyers ask; the Phase 2 monitoring makes it honest.

## Decisions that are yours

1. **Features that need a service set up** (S1): voice transcription needs a paid speech-to-text key; calendar sync
   needs Google and Microsoft app registrations; browser alerts need keys I can generate; driving mileage needs a
   routing service; email-in needs an inbound mail domain. For each: set it up, or I reword the copy. My
   recommendation: set up browser alerts and calendar sync, decide transcription on cost, reword the rest for now.
2. **AI enrichment** (S2): retire the guessed fields and use CMS's published ones. Recommended.
   **A refused trial** (X2): keep the new customer working on a local trial while CareMetric is alerted
   (recommended), or hold them on Billing as today.
3. **Worker service and staging environment**: two more Railway services. Recommended.
4. **How Phase 1 runs**: batches of reviewers, or one workflow.
5. **Branches and merging**: this session may push only to `claude/eager-ramanujan-2ogo7p` in each repository, so
   pull requests go one at a time per repository unless you allow a branch per task (`fix/...`), as the Hub's rules
   prefer. I open each as a draft, mark it ready so CI runs, and merge only on your word.
6. **Phase 3 picks**: which of items 8-10 you want.

## How the work runs

- First action after approval: commit this review and plan to both repositories (`docs/operations/` in Intel, `docs/`
  in the Hub) so it outlives this session.
- Each pull request passes its repository's gate before pushing: Hub `npm run check`; Intel `npm run lint`,
  `npm run typecheck`, `npm test` (against a local Postgres 16, as CI does) and `npm run build`.
- Hub migrations are applied to production right after each merge, feature migration before its `_contract`
  migration, as you asked on Nov 28. Intel's run on deploy (`npm run db:migrate`).
- Help changes regenerate the Help inventory and the manual PDFs, as Intel's rules require.
- Nothing is deployed by hand; merging is the deploy.

## Verification

- **Per fix:** a failing test first where the behavior can be tested, then the fix. Named above for each pull request.
- **In a browser:** a seeded local Intel (`npm run db:seed-demo`, `npm run dev:full`) driven with Playwright in the
  affected role, with screenshots: sign-up in a Pacific-time browser lands on Pacific time; inviting, enabling and
  role changes at the seat limit all offer the purchase; the territory page answers inside its budget for a large
  county.
- **Across the apps:** the Hub's integration scripts against local Supabase for billing, add-ons and state launches;
  the new contract fixtures in both CIs.
- **In production after each deploy (read-only):** Railway error rate and response times for the changed routes; the
  Hub's `verify:live`; for H-1 the report-only list before any address is sent to Instantly; for H-3 the audit rows
  for moved subscriptions; Stripe's prices against Intel's catalog (with your OK to read the Stripe account).
- **Phase 1:** each domain's record lists what was read, run and clicked, so coverage is stated, not assumed.
