# AI team runtime and SQL layer review (November 29, 2026)

Phase 1, batch 4, of the November 28 review (Intel's `docs/operations/review-and-plan-2026-11-28.md`): domain 18, the AI team runtime,
and domain 21, the SQL layer. Two reviewers read the code. The SQL reviewer also applied all 327 migrations to a scratch PostgreSQL 16
and read the final definitions from the catalog. Each finding below was checked again before it was fixed, and each fix carries a test.
The new migrations were applied to that scratch database, twice each (the second run is a no-op), and their checks run there. Every
function they rewrite by text was checked against production's current definition, read only.

## What was covered

- **AI team runtime:**
  - the scheduler, actions, notifier, store and admin;
  - the model runtime (run, pricing, client, tools);
  - the social, Concierge and content executors, and autonomy;
  - the background-failure alerts;
  - the control-plane, hardening, autonomy and handover migrations;
  - `docs/AI_TEAM.md`.
- **SQL layer:**
  - every security-definer function's `search_path` and its grants to `anon`, `authenticated`, `service_role` and `hub_app_server`;
  - RLS on every `hub` and `private` table, and the views;
  - every `ON CONFLICT` target against its unique index;
  - the backend contract;
  - the guards added by text rewrite.
- **Not covered:**
  - prompt-injection depth for the Concierge, Sales Executive and social replies;
  - the Creative Director's executors;
  - most of the roughly 470 private agent, growth, creative and social functions;
  - publication, DocStudio and course distribution;
  - the checkout and portal state machines.

The SQL reviewer found these clean: all 616 security-definer functions in `hub` and `private` pin `search_path=''`. `anon` can run three
functions. Each of the 129 `authenticated` functions authorizes its caller. Every table has RLS. Both views use `security_invoker`. The
backend contract's 121 features match `006_backend_contract.test.sql`. Every guard added by text rewrite survived the later
redefinitions.

## Findings and fixes

| # | What went wrong | Fix |
| --- | --- | --- |
| R1 | A social post, reply, moderation, ad pause or new ad that was approved automatically, and waited for its slot (up to eight days), went out even after the owner paused the Social Media Manager, moved it off Act or chose Keep approving. An automatic answer to an Instantly reply did the same. Founder posts and campaigns already checked again. | Each of these executors asks `agent_action_trusted` just before it acts, after a post's slot has come, and refuses with `approval_required` when the kind is no longer handed over or the check can't be read. The owner's own approval needs no check. |
| R2 | An action cut off mid-flight (a deploy ending the pool, a kill, a database error after the provider accepted it) was handed back to approved after ten minutes and run again. Email paths have a send ledger. A post, reply, new ad or campaign doesn't, so it published twice, or started a second live campaign past the month's limit. | `20261129130000_agent_unconfirmed_actions.sql`: housekeeping settles those kinds as failed with `social_unconfirmed` instead of re-running them, audited. The scheduler tells the owner to look before approving again. Every other kind is reset as before. |
| R4 | A background-failure alert was marked sent before it was sent. One that failed (the notifier records alerts in the database, which is usually what was failing) silenced the job for the day, and "works again" followed an alert that never arrived. | An alert counts as told only when the notifier delivered it or held it for the summary. Otherwise it is tried again at the next failure, under the day's key. |
| S1 | Do-not-contact domains compared two kinds of domain. An Instantly opt-out writes the address's mail domain. An owner sequence and a growth organization carry the agency's website. A "no thanks" from the mail domain didn't stop owner-sequence or cold email to that agency, and an owner-sequence opt-out blocked only the website. | `20261129131000_outreach_mail_domains.sql`: the owner-sequence check, the owner-sequence opt-out and the Marketing Manager's stop also read the address's own mail domain, free mail excepted. |
| S2 | Releasing claimed bulk email (batch 3) put messages of a campaign cancelled meanwhile back in the queue for good, with their addresses and unsubscribe tokens kept. | Fixed in `20261129121000_bulk_email_release.sql`, which is not yet in production: a message of a campaign no longer sending is settled as cancelled, its address cleared. The bulk email integration test covers both cases. |
| S3 | A support viewer with `case.read` alone could resolve a customer's case through the customer's "Did this fix it?" answer. | `20261129132000_staff_gates.sql`: that answer refuses every staff principal. |
| S4 | The lesson-media storage gates still accepted a portfolio-wide `content.write` after the owner's October 15 rule moved course editing to `platform.admin`. Such a user could upload to any lesson path and read draft media. | The same migration: both gates require `platform.admin`. A learner's read is unchanged. |

## Left for the owner or later

- **R3. A research round's spend bound leaves out what the web tools bring in.** The bound is the prompt, every output token and each
  search. Fetched pages (up to 8,000 tokens each) and search results come back inside the same call and are billed as input. Counting them
  would stop some research runs at today's ceilings: three searches and two fetches add about 28,000 input tokens. So it waits for a
  decision on the ceilings. **Done 2026-12-10** (AI workforce review): a round's worst case counts 4,000 tokens a search and 8,000 a page,
  and one round of them (about 11 cents for a website search, 16 for a prospect's research, on the top model) is allowed on top of
  each research ceiling, so research is not stopped and the budget reservation covers what it can cost.
- **R5. A task that timed out can still propose actions under its retry.** The fix passes the task's attempt to `agent_action_propose`.
  That changes the RPC every agent calls, so it needs a contract gate the server checks first. **Done 2026-12-10**
  (`20261210120000_pause_and_ceiling.sql`, `platform.agents.pause-and-ceiling.v1`): the scheduler runs each handler as its attempt
  (`server/agents/task-context.mjs`) and the store proposes through `agent_action_propose_current`, which refuses a replaced attempt.
- **S5. Six owner writes sit behind the read gate:** `create_email_campaign`, `save_email_campaign`, `add_email_audience_page`,
  `cancel_email_campaign`, `import_communications` and `save_phone_number` call `authorize_app_admin()` rather than
  `authorize_app_command()`. Corrected in batch 5 (`SIGNIN_AGENTS_CONTRACTS_REVIEW_2026-11-29.md`, G2): this record said moving them would
  make an owner signed in more than eight hours ago sign in again. It wouldn't. Every session lasts eight hours, so the two gates admit
  the same sessions today, and moving the writes changes nothing until the command gate has a real step-up. Which of the two to do is
  the owner's choice.
- **S3, the rest.** A tenant colleague, a participant or a facility admin who can see a case can still give its "Did this fix it?"
  answer. The page shows the prompt to anyone on the customer side.

## Checked, not a problem

- **R6.** The growth email daily limit is counted in Eastern time: production's `growth_claim_message` uses `agent_day_start`, not a UTC
  day.
