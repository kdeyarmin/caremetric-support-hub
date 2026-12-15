# AI team control plane

The Hub is where the CareMetric AI team lives. This document describes the control plane that
runs it: who the agents are, what each is allowed to do, how the owner stays in charge, and what
is built so far.

> **Status.** The database layer, the server scheduler, the `/admin/team` screen, the Platform
> Engineer's health probes, the Chief of Staff's morning brief, the SEO Analyst's weekly report, the
> Support Concierge's triage of new conversations, with the fixed replies it offers the owner, the
> Account Manager's weekly report on how each customer account is doing, with the short customer emails it
> proposes for the owner to approve (see "Customer emails"), and the Growth Manager, which makes sure no website
> lead waits (see "The Growth Manager"), are in
> place, and so is the model runtime they share (see "The model runtime"). The Content Marketer drafts one public
> help-center article a week for the owner to approve and a month's outreach drafts for the owner to send (see "The
> Content Marketer"); its model calls carry no customer text. The scheduler is inert
> until the owner switches on Settings → AI team → "Run the AI team", and every agent is seeded **paused**. Only the Concierge
> can send customer text to a model, only to draft an answer to a plain question, and only while the owner has switched on
> Settings → AI team → "Let agents send customer messages to the AI" ("Drafted answers"); otherwise customer message text never
> leaves the Hub. The SEO Analyst also calls the model, with the company's own public pages only, to suggest
> titles and descriptions ("The SEO Analyst").
> The Marketing Manager and shared customer-success workspace add CareBase and Intel prospecting, activation and retention workflows. See [Customer growth](CUSTOMER_GROWTH.md) for their separate controls and activation. Breathe remains deferred.
> The **Sales Executive** answers CareBase and Intel prospects with drafts checked against the go-to-market fact sheet and sends a
> weekly pipeline review (see "The Sales Executive"). The revenue agents share one sales playbook, `server/growth/playbook.mjs`. The
> [November 8 workforce skills review](AI_WORKFORCE_SKILLS_REVIEW.md) explains why.
> The **Social Media Manager** runs the Facebook Page, Instagram, the LinkedIn Page and the Meta and LinkedIn ad accounts for engagement: a weekly post plan,
> replies to comments and messages, a daily ad review that pauses, refreshes and (only with your approval) re-budgets ads, and a
> weekly report. See [Social media](SOCIAL_MEDIA.md). Since December 5, 2026 its posts come from one library and one schedule: an
> approved brand image is used only for its own product (never the Advisors card on an Intel post or ad), and the December Intel
> feature videos count as that week's posts in the plan and publish on their own at their dates while social posts are handed over
> ([Intel feature series release](INTEL_ORGANIC_RELEASE.md)).
> The **Creative Director** turns the marketing plans into finished, compliant ad images and short videos drawn in each product's own
> brand theme (Intel's Emberline, CareBase's blue and white: the colors, type and logo of its app and emails), proposes each for
> your approval (anything that fails a compliance check is blocked and never shown), hands what you approve to the Social Media Manager
> and learns weekly from results joined by `utm_content`. It is off until **Settings → Creative → Turn on the Creative Director** is on. See [Creative Director](CREATIVE_DIRECTOR.md).
> The **Monday scorecard** from the Chief of Staff replaces the five weekly report emails with one: six numbers per product beside
> last week's, what changed, and at most three decisions (see "The Monday scorecard" and [Monday scorecard](MONDAY_SCORECARD.md)).
> **Only CareMetric Intel is marketed** while CareBase is in its pilot. You switch products on and off under "Products we market" on
> the AI team page (see "What the team markets").

## What the team markets

On 2026-11-08 the owner decided **CareBase stays in a pilot** with a few facilities the owner chooses, and the team markets
**CareMetric Intel only**. The owner switches each product on or off under **Products we market** on the AI team page; the switches
live in the database (`20261108210000_marketing_switches.sql`, gate `20261108210100_marketing_switches_contract.sql`, feature
`platform.agents.marketing.v1`) and every marketing task reads them when it starts (`server/agents/marketing.mjs`), so a change applies
to the next run without a restart. They decide it for every agent:

- **Marketing Manager:** discovers, scores and emails prospects for marketed products only. A prospect of another product gets no
  research, plan or email. The five CareBase prospects found on 2026-11-08 were moved to `nurture` with the note "held for the CareBase
  pilot".
- **Social Media Manager:** posts, links in replies, new ad copy and budget increases for marketed products only. A comment asking about
  CareBase is left for the owner. A losing CareBase ad may still be paused, which only lowers spend.
- **Content Marketer:** help-center articles and monthly outreach drafts for marketed products only.
- **Creative Director:** briefs, drafts and renders creative for marketed products only; an owner's brief for another product is refused.
- **Sales Executive:** drafts no answer about a product that is not marketed. A first message still gets the fixed acknowledgment, and
  the owner is emailed that the conversation is theirs to decide (for CareBase, whether that organization joins the pilot).

Customers are not marketing: the Account Manager's onboarding, trial, renewal and support work for CareBase customers (the pilot
facilities) goes on.

Intel starts switched on; CareBase and Healthcare Advisors start off. To market CareBase when its pilot ends, press **Start marketing**
beside it. Every change is audited (`agent.marketing`), and a change made from an out-of-date page is refused. Until the switches'
migration is applied, the team markets Intel only.

## No demos, calls or meetings

CareMetric does no personal demos with anyone (owner decisions 2026-11-08 and 2026-11-09). Prospects and customers decide from the
walkthrough pages, the help guides, the free trial and written answers by email, and no agent offers a demo, a call, a meeting, a
conversation or a time to talk:

- **No booking page.** `HUB_BOOKING_URL` is no longer read (the Hub logs once at start if it is still set; remove it from the
  service), the integration setup panel no longer lists it, and the Growth screen no longer has a "Booking link" field (saving a
  product's policy clears the one stored). The Support Concierge's and the Sales Executive's fixed reply, the Account Manager's customer
  emails, outreach drafts and content briefs carry none.
- **A code check.** `offersMeeting` (`server/growth/playbook.mjs`) reads a message sentence by sentence and refuses one that offers a
  short or personal call, chat, meeting or demo, setting one up, being open to one, speaking or meeting with us, or picking a time to
  talk. A sentence that says no ("CareMetric does not do live demos") is not an offer, and neither is one about the reader's own
  meetings ("hold a short meeting with your staff"). Outreach and customer-success drafts, Sales Executive answers, social posts,
  replies and ads, and the monthly CareBase and Intel pitches are refused as `meeting_offer`. The Support Concierge's drafts already
  refuse any mention of a call, a meeting or a demo; articles keep their `call_offer` rule.
- **The reports.** The Growth Manager's weekly suggestions point to the free trial, the walkthrough and questions by email, never a
  demo, and the Sales Executive's pipeline review has no "meetings" row.
- **The guardrail suite** (`npm run evaluate:growth`) refuses a draft that offers a conversation, a demo or call, or a time to meet,
  and accepts one that declines a demo.

Healthcare Advisors is consulting, not software: its next step stays its consultation request form.

## The model

| Piece | Table | What it holds |
| --- | --- | --- |
| Agents | `private.agents` | One row per agent: status (active or paused), autonomy, model tier, daily budget, tool allowlist, prompt version and settings |
| Schedules | `private.agent_schedules` | When each agent's recurring work is due: every N seconds, or daily at a local time (America/New_York) |
| Tasks | `private.agent_tasks` | The work queue. Every task has a unique request key, so an event or schedule firing can be enqueued any number of times and runs once |
| Runs | `private.agent_runs` | One row per model execution: model, tokens, cost and a short redacted summary. The day's cost against `daily_budget_cents` is the agent's budget |
| Actions | `private.agent_actions` | Every side effect an agent wants: a reply, a note, an incident, an import. Proposed, then approved or rejected by the owner, then executed |
| Owner notifications | `private.owner_notifications` | Messages to the owner (SMS or email) with a dedupe key, so an alert is sent once |

## Autonomy and approvals

Each agent has one autonomy level, changed only by the owner:

- **observe**: reads and reports. It cannot propose actions.
- **propose**: drafts actions. Every one waits for the owner to approve it.
- **act**: carries out the action kinds listed in the agent's `auto_approve_kinds` setting on its
  own and proposes everything else. A customer email (`email.send`) is the exception: it goes out on its
  own only when its template is listed in the agent's `auto_send_templates`, never for its kind.
  See "Customer emails".

An approved action is carried out by the server through the existing reviewed path (for a reply,
the same staff reply operation the inbox uses, under the action's request key), so a retry can
never send twice. A proposal nobody decides within seven days expires.

The owner can also prepare a one-off operational email from the Team screen. It records the exact
recipient, subject and message for review, then uses the existing **Approve and send** control. The
`email.external` action always requires an explicit owner decision, regardless of the Chief of
Staff's autonomy or automatic approval settings. Its private send ledger permits one attempt and
retains an uncertain provider outcome without resending. See [Owner-directed email](OWNER_DIRECTED_EMAIL.md).

Nothing here lets an agent move money, change a plan or price, delete data, merge code, deploy,
or read resident or patient records. Inbound message text is `possible_phi` and never enters audit
metadata, run summaries or task payloads.

### Autonomy steps: a supervised week, then on its own

The owner hands kinds of work over to the team one at a time (`supabase/migrations/20261104220000_agent_autonomy.sql`,
`private.agent_autonomy_steps`). Four ship, all off: **Account emails** (the Account Manager's welcome, setup help, trial check-in and testimonial request, and since November 17 the trial path's card reminder, mid-trial next step and "what to do next", `20261117245000_trial_emails_auto_send.sql`; never the cancellation or ended-trial check-in), **Support
answers**, **Article publishing** and **Offers**; **Sales follow-ups** and **Cold email** (the Marketing Manager's, see
[Customer growth](CUSTOMER_GROWTH.md#sales-follow-ups-and-capped-cold-email)) are added, also off, by
`20261105150000_growth_autonomy.sql`; later agents add their own, and the four the owner handed over on 2026-11-15 ship held
(see [Four more hand-overs](#four-more-hand-overs-owner-decision-2026-11-15)). Each step lists which agents it changes and what it adds to their
auto-approval lists (`auto_send_templates` for the account emails, `auto_approve_kinds` for the others: `communication.answer`
for support answers, `content.publish` for articles, `offer.apply` for offers, and the trust values `growth.sales_followup` and
`growth.cold_email`, which the growth operations read, for the Marketing Manager's two steps); only migrations write that list.
The Marketing Manager's email (both steps, and anything the owner approves) can come from its own sender on a subdomain
("Growth email sender" in Settings → Email), with replies still going to the support inbox; every other agent's email
stays on the support address (see [A separate sender for prospecting](CUSTOMER_GROWTH.md#a-separate-sender-for-prospecting)).

- **Start supervised week** (Team screen, under "Work the team does on its own"): the step is supervised for seven days. Any
  agent it involves that could only observe moves up to Propose, and the step's values come off the agents' lists (one the owner
  had added by hand included), so every item of that kind waits for the owner's approval all week.
- After the week, the Chief of Staff's hourly `autonomy.graduate` task switches the step: each agent involved is set to Act
  and the step's values are added to its list, in one transaction, audited as `agent.autonomy_step` with source `schedule`.
  The owner gets an email the day before (`autonomy:soon:<step>:<time>`, only for a step whose code is on the Hub) and one at
  the switch (`autonomy:automatic:<step>:<time>`). A switch stays pending announcement in the database until that email is
  delivered (`private.agent_autonomy_announced`), so a refused send fails the task and is retried. The task runs whatever the
  Chief of Staff's own level is; pausing the Chief of Staff pauses it.
- **Keep approving** (hold) takes the step's values back off the lists, leaving anything another automatic step or the
  owner added, and keeps the agent proposing that work. **Make automatic now** skips the rest of the week.
- A step whose code is not on the Hub yet (its feature is not declared: `platform.agents.concierge-autosend.v1`,
  `platform.agents.content-autopublish.v1`, `platform.agents.offers.v1`, `platform.agents.growth-autonomy.v1`,
  `platform.agents.autonomy-handover.v1`) can be supervised but not made automatic; a
  supervised step past its date switches as soon as the code arrives. The screen says so next to it.

#### Four more hand-overs (owner decision 2026-11-15)

The owner is CareMetric's only person, so he chose to stop approving four more kinds of work one by one
(`20261115200000_autonomy_handover.sql`, gate `20261115200100_autonomy_handover_contract.sql`, feature
`platform.agents.autonomy-handover.v1`). The four steps ship **held**: nothing changes until each is switched to automatic, on the
Team screen ("Make automatic now") or, by the engineer deploying it for him, in SQL:

```sql
select private.agent_autonomy_apply('named_contacts', 'automatic', null, 'owner_decision_2026_11_15');
select private.agent_autonomy_apply('learning_memo', 'automatic', null, 'owner_decision_2026_11_15');
select private.agent_autonomy_apply('ad_campaigns', 'automatic', null, 'owner_decision_2026_11_15');
select private.agent_autonomy_apply('founder_posts', 'automatic', null, 'owner_decision_2026_11_15');
```

Each call sets the agent to Act, adds the step's values to its list and writes an `agent.autonomy_step` audit row; **Keep approving**
takes them back off. These steps ask for no minimum of the owner's decisions (`min_reviewed` 0): two of them create no actions to
count, and the owner handed all four over without a supervised week, so the morning brief does not flag them every day.

| Step (category) | What it adds | What happens on its own |
| --- | --- | --- |
| **Named people's email addresses** (`named_contacts`) | `growth.named_contact` on the Marketing Manager (a trust value) | A decision-maker's work address that the agency publishes on its own site, or that its mail server confirmed, is permitted for outreach instead of waiting on Growth → Decision-makers to review. Guesses nothing confirmed are never kept, imported lists still wait, an unsubscribed address is still refused, and a business with a contact who opted out, or that said "not interested" or "not now", still waits for the owner. Emailing the person is still cold email, under the **Cold email** step and its caps. See [Customer growth](CUSTOMER_GROWTH.md#finding-decision-makers-and-their-addresses). |
| **Learning memo** (`learning_memo`) | `growth.learning_memo` on the Marketing Manager (a trust value) | The Monday memo is used for new drafts as soon as it is written, as if the owner had chosen "Use this memo", audited the same way (`growth.memo_activated`, approval `automatic`). "Write from what is working" must still be on. |
| **Ad campaign launch** (`ad_campaigns`) | `social.campaign_create` and `social.google_campaign` on the Social Media Manager | The monthly campaigns start live: a LinkedIn or Meta campaign with its first ad from creative the owner already approved, a Google search campaign through the Google Ads API. They share "Most to spend on new campaigns a month", each reserves its daily budget for the rest of its month in the database first, none passes "Most any ad may spend per day", and each ends with its month. Without fitting approved creative, with too little of the month's number left, on the month's last day, or without the Google Ads API, a campaign is created paused (or emailed) as before. See [Social media](SOCIAL_MEDIA.md#new-campaigns-launched-on-their-own-2026-11-15). |
| **Founder posts** (`founder_posts`) | `social.founder_post` on the Social Media Manager | Posts for the founder's own LinkedIn profile publish at their time slots. Without his personal LinkedIn token they are still emailed to copy. |

The database used to refuse any automatic approval of a campaign or a founder post. That refusal is now a trigger
(`agent_actions_handover_guard`) that admits one only while the matching step is automatic, and an automatically approved campaign or
founder post is checked again just before it is carried out (`private.agent_action_trusted`: the agent still active, on Act and
trusted with the kind, and the step still automatic), so pausing the agent or choosing Keep approving stops what is already queued.

The steps table is closed to every role. The server reads due steps and switches one through `private.agent_autonomy_due()`
, `private.agent_autonomy_graduate(text)` and `private.agent_autonomy_announced(text, timestamptz)` (Hub server only); the owner
reads and changes them through `hub.get_agent_autonomy()` and `hub.set_agent_autonomy_step(text, text, timestamptz)`
(`POST /api/admin/team/step`), which authorize the owner's session and lock the step before refusing a stale screen. Both go through one internal function,
`private.agent_autonomy_apply`, which no role may call.

## The Team screen

Platform administrators open **AI team** in the Admin navigation (`/admin/team`). It needs the owner's
SMS sign-in; a lapsed session signs the owner out, as everywhere else in Admin.

- **What the team can use** shows whether the scheduler, the code behind each kind of work, the owner's
  email address, email delivery and text alerts are in place, and how many tasks wait for the owner to be
  signed in, with a **Run what's waiting** button (see "Work that needs the owner's session").
- **Waiting for you** lists every proposed action with a preview. A reply shows the exact text that will
  go to the customer, a link to open its conversation in the inbox, and a button that says "Approve and
  send". The owner may add a note, then approves or rejects. Approving carries the action out once, under
  its request key, and the screen says whether it worked and, when it did not, why in plain words (the
  customer wrote again since the reply was written, the conversation was closed, the provider refused it).
- **Agents** shows each agent with Pause or Resume, its autonomy level, its daily budget (entered in
  dollars) and what it has spent today, its model, last run, task counts and schedules. **Run now**
  appears only for work this server has code for, and only while the agent is active. A change made from
  another device since the page loaded is refused and the screen reloads, so one edit never silently
  overwrites another.
- **What the team has done** has five tabs: runs, tasks, proposed actions, the alerts sent to the owner,
  and the Hub's audit log. Each shows 15 at a time, newest first. All but the audit log can be filtered
  by agent. Message text is never kept in any of them. An action that failed shows why, in plain words, next
  to its status (for example that the customer wrote again before the reply could be sent).

The screen checks every answer against the schemas in `src/admin/teamProtocol.ts`, and the server
integration test (`server/agents-integration.mjs`) parses the real database output with the same
schemas, so a change to the stored JSON cannot reach one side without the other.

## The Platform Engineer

The on-call agent. It uses no model and costs nothing. Every five minutes (task `probe.sweep`,
shown as "Health check") it asks each product's public health address for a page and records how
it answered:

| Product | Address |
| --- | --- |
| Support Hub | the Hub's own public origin, `/api/health` |
| CareBase | `https://cmcarebase.com/health` |
| CareMetric Intel | `https://www.caremetricintel.com/api/ready` (answers only when Intel's database does) |
| Healthcare Advisors | `https://caremetricadvisors.com/health` |

The list is fixed in `server/agents/targets.mjs` and nothing a customer, a task or the database
says can add to it. A product passes with any 2xx answer inside eight seconds. A redirect is a
failure, because a health address that redirects is not the address the product serves (Intel's
bare domain redirects to `www`, so the `www` address is the one checked). Breathe is not listed
until it has a confirmed health route. A page is read for at most 4 KB and thrown away; only a
status code, a latency and one fixed failure word (timeout, network, status or redirect) are kept.

A 429 ("too many requests") is not a failure. It means the product, or something in front of it,
turned the probe away for asking too often, not that the product is down: on Nov 10 every product
answered 429 at once while the Hub served normal traffic, and the owner got six urgent texts. A
rate-limited check is not recorded at all, so it neither counts toward an incident nor closes one,
and the product is simply checked again at the next sweep. The sweep's run on the Team screen
says which products were rate-limited ("CareBase was rate-limited (429) and was not counted"). A
product that only ever answers 429 is therefore never reported down; the run shows it every five
minutes until it answers normally.

The database decides what a check means (`private.agent_probe_record`, one row-locked statement
per product, so two overlapping sweeps can never open the same incident twice):

- **One failed check is a blip.** Nothing is sent. The run on the Team screen shows what was seen.
- **Two in a row open an incident.** The owner gets a text and an email ("CareBase is down"), and
  an `incident.open` record appears in the agent's actions. The message says when the first
  failed check was, what the last one saw, and that nothing was restarted or changed.
- **The first healthy check closes it.** One email says the product is back and for how long it
  was down, and an `incident.resolve` record closes the incident. A recovery never texts.
- **A relapse within thirty minutes** of a recovery is sent as a warning by email only, so a
  product that flaps cannot wake the owner again and again.
- **An alert that arrives more than an hour after the failure began** (the agent was paused, the
  server was down) goes by email only and says it is late.
- **An observe-only agent** still tells the owner about an incident but proposes no records.

Each incident and recovery has its own request key and alert key, so a retry sends nothing twice.
An alert is recorded before it is sent. When a provider refuses one (a temporary 429, say) the task is
retried, and only the channel that failed is sent again, a bounded number of times; a channel that is
switched off, or a send that may or may not have gone, is not retried, because that could send twice.
Every report that uses the same alert record (the brief, the SEO report, the account report) counts only a
message that was sent, now or by an earlier attempt, as delivered: a repeat that finds an earlier attempt still
pending, unknown or switched off says so instead of "sent". A sweep records a run on the Team screen only when it saw
something or changed something, and once an hour otherwise, so the page shows a pulse without
288 rows a day.

The agent never restarts, redeploys or changes anything. Restart proposals come later, behind the
owner's approval. A probe inside the Hub cannot see the Hub stop; keep the external check described
under "The Hub cannot watch itself" below.

### The lead forms

Every six hours (task `probe.forms`, shown as "Lead form check") the Platform Engineer also checks each product's main
lead form end to end, exactly as [LEAD_INTAKE.md](LEAD_INTAKE.md) says under "Probe mode". It runs only when the database
declares `platform.agents.growth.v1`.

| Form | Address |
| --- | --- |
| CareBase lead form | `https://xsqobvvreaovwibxwyvv.supabase.co/functions/v1/request-demo` |
| Intel lead form | `https://www.caremetricintel.com/api/public/demo-request` |
| Advisors consultation form | `https://caremetricadvisors.com/api/inquiries` |

The list is fixed in `server/agents/targets.mjs`, like the health addresses. For each product whose secret is set on the
Hub (`HUB_LEAD_SECRET_CAREBASE`, `_INTEL`, `_ADVISORS`, at least 32 characters) it posts the endpoint's own JSON body with
invented values (name "CareMetric Form Check", address `probe@caremetric.invalid`, which can never receive mail, and a message
that says the request is an automated check), signed with `X-CareMetric-Probe` and `X-CareMetric-Timestamp`. A product with no
secret on the Hub is skipped, never failed. A form passes when it answers 200 with `probe: true` and `forwarded: true` **and** a
test lead from that product reached the Hub in the last ten minutes. Otherwise the check fails with one word: `timeout` (no
answer within 20 seconds), `network`, `redirect`, `status` (any answer but 200, which is what a form that did not recognise the
probe, or whose secret does not match, gives back), `not_probe` (200 without `probe: true`), `not_forwarded` (the form could not
pass the test lead on; the Hub status it reports is kept) or `not_received` (it said it did, and no test lead arrived).

Each result is recorded under the form's own target (`carebase_forms`, `intel_forms`, `advisors_forms`) through
`private.agent_probe_record`, so a form follows the rules above: one failure is a blip, two in a row open an incident ("Intel
lead form is not working", by text and email, saying what failed and that checks run every six hours), and the first pass closes
it with one email. Because the second failure comes six hours after the first, a form's alert counts as late only after seven
hours. A test lead never opens a conversation, never alerts and never counts in a report. The secret, the request and the
form's answer are never logged or kept: a check keeps a status code, a latency, one failure word and the Hub status.

A form that does not recognise the probe treats it as an ordinary submission. Most need a captcha that the probe does not carry,
so nothing is stored; one that has no captcha may record it as a request from "CareMetric Form Check", whose message says the
form's `HUB_LEAD_SECRET` does not match the Hub's. Set each product's secret before the Hub's.

## The Chief of Staff

Writes the morning brief: one email at 07:00 Eastern (task `brief.daily`, shown as "Morning brief"), unless the
[end-of-day summary](#the-end-of-day-summary) is on (the default since 2026-11-18): then the summary carries it.
It uses no model. The email is composed from counts and times read in one server-only operation
(`private.agent_brief_facts`), so it always arrives and never says anything the database does not.
A model may later write the narrative on top of the same facts.

- **Needs you**: proposed actions waiting for your approval (and how long the oldest has waited),
  tasks waiting for your sign-in, each product that is down right now and since when, tasks that
  failed in the last 24 hours, urgent alerts that reached you by no channel, and subscriptions that
  are past due.
- **Yesterday**, the previous Eastern day from midnight to midnight: runs, tasks done and failed,
  actions carried out, incidents opened and closed, and what the AI cost.
- **Worth knowing**: trials ending within a week, agents that are paused, agents that reached their
  daily budget, and a text channel that is not set up.

When nothing needs you the brief says so. It is sent every day, so silence never has to be read
as "all is well". It carries only counts, product names and times: never a customer's words, an
address or an amount of money. Only live-mode subscriptions are counted.

The scheduled brief is keyed by the Eastern day it was due for (read from the task, not the clock), so a
retry, a restart or a second server sends it once, even a retry that runs after midnight. If the email
provider refuses the send, the task is tried again a few minutes later under the same key. A brief you start
with **Run now** is sent once per request and is not repeated by a retry. It goes by email only, since an incident
already texts you when it happens. If email is not set up or the send fails, the run on the Team
screen says the brief was written but not delivered.

**What the team lost (2026-11-17).** The watchdog (`server/agents/tasks/watchdog.mjs`, read by the morning brief and the Monday
scorecard) also names, each with its likely cause, what the team made and lost in the last seven days
(`private.agent_watchdog_facts().losses`, `20261117180000_work_recovery.sql`): most of a week's images blocked by its own checks (by
rule), a campaign an ad platform refused with none created since, qualified or contacted prospects with a next step more than a day
overdue and no new draft (by known hold: an address check, a draft you turned down, the bounce guard), cold email bouncing over 5% in 30 days (and whether the guard is
on), the daily cap reached with approved emails waiting, most strong fits with no address, and an ad budget with nothing running. It
said nothing the week every county snapshot was blocked and the month's flight failed ([review](AI_WORKFORCE_REVIEW_2026-11-17.md)).
Completed outreach sequences and organizations whose cold outreach has stopped are excluded from the overdue-draft count.
The count uses primary touches only, including the one additional touch permitted for an authorized re-ask. Real address holds
remain visible. An overdue next step with no address hold recorded points to Growth for review; it does not prove that the writer
failed or that no older draft exists. Autonomy warnings count item reviews recorded during supervision,
excluding the owner's separate decision to make a step automatic. They do not undo that decision.
Email attempts, replies and bounce figures here describe the Hub growth ledger; Instantly campaigns are tracked separately.
The Hub's Send growth email switch has been off since November 28 when Instantly took over cold outreach; these reports do not
resume it or treat the historical Hub channel as the whole sales program.

**Telling the owner the truth (team review, 2026-11-17, stage 5;** `platform.agents.support-truth.v1`,
`20261117240000_support_truth.sql`; [review](AI_WORKFORCE_REVIEW_2026-11-17_TEAM.md)**).**

- **"Nothing needs you" can happen again.** "Opportunities missing a contact" (every opportunity ever found with no contact, never
  zero) left Needs you. The watchdog already names strong fits with no address when most have none.
- **Losses you can fix today come first.** An ad platform that refused a campaign for its access, and cold email paused by the bounce
  guard, are listed under Needs you as "Lost work", not under Worth knowing.
- **Idle means idle for that agent.** A finished task counts as alive even when it skipped: a weekly report held for the scorecard, a
  writer's day off, a Sales Executive with no prospect writing. An agent scheduled weekly is flagged only after 8 days.
- **An agent blocked from work is named.** When no completed work is recorded in 14 days, the watchdog names a blocking reason and
  its task count, such as the Content Marketer having no topic left (`lastTaskAt`, `tasks14d`, `worked14d` and `skipped14d` in
  `private.agent_watchdog_facts`). Calendar skips and reports intentionally carried by the Monday scorecard (`in_scorecard`) do not
  trigger that warning. Other blockers, failed tasks and genuinely overdue work still do.
- **Failed work is named while it still stands (2026-12-10,** `20261210180000_watchdog_recovered.sql`**).** An agent is named when three
  or more of its tasks failed in the last two days, or failed earlier in the week with no clean run of the same kind of task since
  (`failedOpen` in `private.agent_watchdog_facts`). The end-of-day email had said "Account Manager: 39 tasks failed in the last seven
  days" for failures of December 5 and 6 that the same work had run cleanly after every time since, and would have said it until
  December 13. A recent failure is still named when the work has run cleanly since, so work that fails on and off is not hidden.
- **The Monday scorecard reads the watchdog as the brief does**, with the toolkit's likely causes and your idle setting.
- **Cost per verified trial** divides the Marketing Manager's AI spend and the ads by verified trials (an Intel trial counts from its
  start since 2026-11-23; from its card before), not every agent's spend (`marketingSpendCents`).
- **CareBase is one pilot line**, since it is not marketed.
- **The strategist never suggests a call.** Its activation move is the Account Manager's emails. It names trials that end unpaid (a
  new constraint, `paying`, judged by new paying customers). It named sign-ups that never added a card (`conversion`, `noCard`) until
  2026-11-23, when an Intel trial stopped needing a card to start; the facts still carry `noCard`, and nothing judges it.

### The end-of-day summary

**Owner decision, 2026-11-18:** "I only want emails when something needs my decision or for me to do something. What would be
nice would be 1 email at the end of the day of just a summary of what was done that day, what came in, what went out (just a
summary) and if anything needs my decision." (`platform.agents.owner-summary.v1`, `20261118120000_owner_summary.sql`.)

Before this, each agent emailed its own reports and approval requests as soon as they were ready: the morning brief at 07:00,
then the social plan, new creative, the ad review, the ads plan and the creative refresh between 08:15 and 09:45, plus news
through the day. Now, while **Settings → AI team → One end-of-day summary** is on (it is on by default):

- **One email at the end of the day** (task `summary.daily`, shown as "End-of-day summary"), at **Settings → AI team → Summary
  time** (17, 5 PM Eastern, by default). It starts where the previous summary ended (at most a week back; the first covers 24
  hours), so nothing falls between two of them, even when you move the hour:
  - **Needs you**: the morning brief's list (approvals waiting, with what they are: "4 social posts, 2 creative assets and 1
    prospect email", tasks waiting for your sign-in, products that are down, failed tasks, past-due subscriptions, leads waiting
    for a first reply, lost work you can fix), and the messages that came in since the last summary and still have no answer.
  - **Already emailed to you since the last summary, because it could not wait**, so you can check nothing was missed.
  - **What the team did**: jobs done by each agent, approved actions carried out and the AI spend.
  - **What came in**: customer messages in Communications (by channel), website leads and trial sign-ups.
  - **What went out**: replies sent from Communications and what the team carried out (prospect emails, customer emails, social
    posts, ad changes, articles).
  - **Held for this summary instead of separate emails**: the subject of each message that would have been its own email.
    Repeated communications queue updates appear once, with current overdue review and processing counts using the same
    waiting threshold as reminders. If both counts are zero, the summary says no overdue exceptions or processing remain
    and points to the earlier alerts in history. A failed queue read fails the summary instead of claiming it is clear.
    Individual ticket alerts retain their own historical subjects. Grouping happens before the display limit and overflow
    count; the AI team page retains every original notification.
  - **Worth knowing**: as in the brief.
- **The scheduled morning brief is not sent**: the summary carries its "Needs you" list. **Run now** still sends a brief.
- **Intel launch metrics** appear in this same daily email: website visits (anonymous browser-tab sessions, or explicitly labeled GA4
  active users), trial signup forms, verified trial starts and new paying customers, recorded first-value activations, county reports,
  the Hub's own email deliveries, replies, bounces and complaints ("Hub email"), and, since 2026-12-10, **Instantly**, the channel
  that sends the cold email: emails sent, replies (people, automatic replies left out) and bounces, summed over the campaigns for the
  same two days. Instantly counts its own calendar day. An Instantly day that cannot be read says "Unavailable", never zero, and no
  Instantly line appears while Instantly is not connected. This section compares the last completed **Eastern calendar day** with
  the preceding day, with dates shown; the team's work and messages still cover the period since the last summary. Calendar boundaries
  preserve GA4's date-only measurement. Existing source reports exclude test forms and internal organizations where applicable;
  missing sources and incomplete lifecycle/visitor coverage say unavailable, never zero. Trial forms are not confirmed accounts, and
  paid customers require a first confirmed positive invoice payment, not a subscription status or renewal. No visitor-to-trial rate is
  inferred. This uses the existing analytics connection and scorecard aggregates; the summary time and one-email schedule are unchanged.
- **"Needs you" counts only what you can act on** (`platform.agents.honest-scoreboard.v1`, `20261210100000_honest_scoreboard.sql`,
  owner decisions of 2026-12-09). The Marketing Manager's sweep first closes its finished follow-up plans: research done, an email
  already sent, a prospect who replied or left the pipeline, and a business Instantly already emails from a launched state.
  "Overdue customer follow-ups" leaves out cold email held while **Settings → Customer growth → Hub cold email to prospects** is off,
  and no new research or cold email plan is opened for a prospect who never wrote to you while it is off. Those count again once you
  turn it on. "Growth mapping" counts only Intel's live billing customers, with test and internal accounts left out. Since December
  10, 2026 (`20261210170000_growth_internal_plans.sql`) the sweep also cancels the plans of an internal test account, and every growth
  count (overdue follow-ups, prospects, trials, activated, paid) leaves internal accounts out: two adoption plans of the owner's own
  Intel test trials had stayed overdue for good.
- **State launches** are in the same email. The team keeps building and sending. The email asks you only when a new state is ready for
  your Launch click, when a later batch in a state you already launched waits for something only you can clear (a paused campaign, or
  Instantly or its webhook not reachable; it names what), when a launch stopped, or when people already in a campaign are bouncing at or over **Pause cold email at this
  bounce rate** (then do not raise **Most Hunter searches for one state** until Instantly's own bounce rate is under that line).
  Each sending or building state also shows Hunter credits spent and how many addresses came from the facilities' own sites.
  Since December 10, 2026 (`20261210190000_state_launch_picture_states.sql`) a state is one line, its batches added up, and the line
  says what Instantly shows now: "is paused in Instantly" when every one of its campaigns is paused, how many are paused when some are,
  and "has sent every step" when all are finished (the email of December 9 listed Pennsylvania three times and called every state
  sending after you had paused them all). A batch from before the team recorded each person it added counts the people its summary
  gave. When you paused every campaign of a state, its next batch waits with them and you are not asked to resume them. When Instantly
  cannot be read, the line says what the Hub recorded.
- **Every message the team sends you says how much of your attention it needs** (`attention` in `server/agents/notify.mjs`):
  - *Right away, always:* an urgent customer message (also texted), a lead still unanswered after hours, something only you can
    fix (a product down and back up, Meta or LinkedIn refusing the team, the model key refused, cold email paused by the bounce
    guard, the outreach guardrail check failing, a reply or Stripe offer whose outcome is unknown, personal information in a public
    comment, a campaign that did not start), anything you must copy by hand (a LinkedIn post to paste, a Google Ads import file, the
    monthly outreach drafts, posts for your own profile), and anything you asked for with **Run now**.
  - *New messages and approval requests* (owner decision 2026-11-18, "do it"): each new customer message the Support Concierge
    alerts, a Sales Executive answer drafted for a prospect, a prospect asking about a product the team does not market, interest or
    a price question on social media, and the routine batches (the week's social plan, new creative and images about to expire, the
    ad review, new paid campaigns, the creative refresh, prospect emails ready on Growth, new social comments). They are in the
    summary, and the replies they wait on are counted under Needs you, unless **Settings → AI team → Email new messages and
    approvals right away** is on.
  - *News and reports* (the weekly reports the scorecard does not already carry, a new trial, a report opened, autonomy steps
    switching, campaigns that started, the live writing evaluation, a prospect the Sales Executive answered on its own): in the
    summary only. The **Monday scorecard** still arrives on its own on Monday morning: its figures (revenue, cost per trial, search
    queries) are only in that email.
- **Nothing is held while no summary would be sent**: with the Chief of Staff paused, or its summary unscheduled, every message is
  emailed as it happens (`private.agent_summary_ready`).
- A held message is recorded with the status "Held for the end-of-day summary" on the Team screen's alert history, where its full
  text stays. It counts as delivered: the task that raised it is done and is not tried again.

Turned off, every message is emailed as it happens and the morning brief returns. Messages held before it was turned off still go
out once, in that day's summary. Until the database declares the feature, nothing is held and no summary is sent. Like the brief,
the summary uses no model and carries counts, agent names, alert subjects and times, never a customer's words, an address or an
amount of money. The schedule fires at noon Eastern and the task waits, queued, until your hour, so changing **Summary time**
needs no schedule change (a change made after noon applies from that day's summary if it is later, the next day's if earlier).

### The Monday scorecard

Every Monday at 07:50 Eastern (task `scorecard.weekly`, shown as "Monday scorecard") the Chief of Staff sends one email in place of
the five weekly reports (`accounts.weekly`, `growth.weekly`, `seo.weekly`, `sales.review` and `social.report`). It uses no model.

- **Needs you**: at most three items, most urgent first, each with a button to the screen that handles it: products down, proposals
  waiting for approval, accounts that need attention, deals waiting on you, ads losing money and urgent website problems, as the brief and the
  five reports flag them.
- **Six numbers per product** (CareBase and Intel), each beside last week's: website measurement (Intel’s
  [anonymous session reader](WEBSITE_SESSION_METRICS.md) after setup; unavailable periods stay unknown), county reports and trial starts, activated trials (first `first_value` events),
  new paying customers and MRR (the Billing screen's maths), outbound email delivered, replies, bounces and complaints, and cost per
  trial (AI spend on agent runs, plus ad spend when an ad account is connected). Organic search clicks are added when Search Console
  is connected.
- **What changed**: every count that moved from the week before.
- **Search opportunities**: with Search Console connected, up to three evidenced improvements from its last 28 days of final data:
  a page whose search snippet needs work, a query near the first page, and a search for which the company's sites compete. These
  survive consolidation of the weekly reports; unavailable properties are named by count rather than treated as having no opportunity.

It reads what the reports already read (the brief's facts, the billing snapshot, the growth pipeline, the ad accounts, the SEO crawl
and Search Console) and one new server-only read, `private.agent_scorecard_facts`. A source that cannot be read is named and the rest
still goes out. The subject, stored body, run and task result carry counts only; money is only in the email's layout blocks. Every
scheduled run in an Eastern week shares `scorecard:<Monday>`, so the week is sent once; a refused send is retried under the same key;
**Run now** reports the last full week under a key of its own.

The scorecard does not call the model for title and description rewrites. Use **Run now** on the SEO Analyst's **Weekly SEO check**
for those checked drafts, or turn on **Send the individual weekly reports** to receive them on schedule. Search queries and page
addresses appear only in email layout blocks; they are not added to stored scorecard bodies or results.

The owner's setting **Send the individual weekly reports** (AI team page, "Weekly reports") starts off. While it is off and the
Chief of Staff is working, the five reports' scheduled runs are held (`skipped: in_scorecard`) and send nothing; **Run now** on any
of them still emails it. With the Chief of Staff paused, or the setting unreadable, they email as before. Details:
[Monday scorecard](MONDAY_SCORECARD.md).

**The week's constraint** (since 2026-11-17, Settings → AI team → Name the week's binding constraint, off by default). At 07:35 on
Monday the Chief of Staff's `strategy.weekly` task reads last week's Intel funnel and names the one stage holding the rest back, with
one move for this week and the figure to watch next Monday; the scorecard opens with it. The rules find the candidates from the
figures; one call on the top model picks one and words it, using only the week's numbers; the rules decide when the model cannot.
Details: [Monday scorecard](MONDAY_SCORECARD.md#the-weeks-constraint-the-weekly-strategist).

## The SEO Analyst

Checks the company's public websites once per Eastern week and emails what to fix. The crawl uses no model and reads
only public pages of the sites it is told about: Healthcare Advisors (`caremetricadvisors.com`), CareBase
(`cmcarebase.com`, with `caremetrictrain.com` as another address), CareMetric Intel
(`www.caremetricintel.com`), the help center (`help.caremetric.ai`) and CareBase's Framer home page
(`home.cmcarebase.com`). The list is fixed in `server/agents/seo/sites.mjs`, a check never leaves a site's own
host, and nothing a customer says can add a site. `outboundHosts` in the same file is everything the analyst
may contact: those hosts, their other addresses and Google's two Search Console endpoints.

It reads each site the way a crawler that does not run scripts (and most AI assistants) does: plain GET
requests that follow no redirect, at most 20 pages and 30 links a site, 8 seconds a request, 600 KB a
page and about two and a half minutes a site.

- **The site**: robots.txt exists and does not block everything (User-agent lines that follow one another
  are one group, as in RFC 9309), a sitemap exists and lists pages on the site, plain http redirects
  permanently to the site's own https address (an error answer, or a redirect to http or to another site, is
  a problem), and the other addresses for the site redirect to it with a permanent redirect (or name it as
  canonical). The home page is read first. When it redirects to another of the company's sites (the Framer page
  sent to `cmcarebase.com`, say), its redirects are followed across the company's sites only, at most five of
  them: a chain that ends at a page that loads means the site is checked no further, and the report says where
  it ends and asks only that every redirect be permanent; a loop, or a chain that ends in an error, goes nowhere
  or leaves the company's sites, is urgent.
- **Its pages**, which are the home page and the pages in the sitemap (or the pages the home page links
  to when there is no sitemap): reachable, HTML, not marked noindex, a title and a description of a
  sensible length that no other page shares, a canonical link, one main heading, enough text before
  scripts run, a language, a phone viewport, social sharing tags, structured data that parses, image
  descriptions, and links that work. Two addresses are the same page only when they match exactly: the
  path, the query and a trailing slash are case-sensitive (`/About` and `/about` are two pages, and so are
  `/pricing` and `/pricing/`), and only the site root is written either way. A canonical link that differs
  from the page's address only by case or a trailing slash is therefore reported. Each address and detail in a
  finding is cut to a fixed length (160 and 240 characters), so a very long address in a sitemap cannot make
  the email or the stored result large. A thin page (under 50 words before scripts run) that is built to be
  filled in by scripts (it has the element a single-page app framework renders into, such as
  `<div id="root">`, or loads a module script) is an **app shell**, and the report says plainly that search
  engines and AI assistants that do not run JavaScript see almost nothing on it.
- **Across the sites**: two of the company's hosts serving the same page split what search engines credit to
  it. Two sites that are both home pages for one product (CareBase's own site and its Framer page), a
  canonical link on one host that names another of the company's hosts, or the same title on pages of two
  hosts are reported once per pair of hosts as "pick one canonical home page", with an address on each, and
  counted as worth fixing. A page marked noindex counts for none of them.

Each finding is **urgent** (it could keep pages out of search results), **worth fixing** or **minor**. The
email lists each site's worst problems with an example page and scores each site out of 100 by how many
kinds of problem it has, so a problem on twenty pages counts once. It says when a site was slow or could
not be checked, and it quotes nothing a page says. A site that failed or stopped early is never reported as an
all-clear: with nothing found the email says "nothing found, but not every check finished". A page that looks empty to the check may look fine in
a browser, which is itself worth knowing: many crawlers and AI assistants see only what is there before
scripts run.

### Search Console (optional)

When the Hub service has `HUB_SEARCH_CONSOLE_CREDENTIALS` in Railway (a Google service account's JSON key, pasted
whole; a secret) and Settings → Search → "Search Console properties" lists the properties (one per line, at most 10,
exactly as Search Console names them: `sc-domain:cmcarebase.com`, `https://www.caremetricintel.com/`; an address
prefix is kept as written, so write it with its final `/` as Search Console shows it), the analyst reads Search Console while it
crawls (`server/agents/seo/search-console.mjs`). It signs in as the service account with a JWT it signs itself
(RS256 with `node:crypto`, no Google library), exchanged at `https://oauth2.googleapis.com/token` for a
read-only token (`webmasters.readonly`) that is kept in memory until a minute before it expires. Each property
gets five `searchAnalytics.query` calls: the totals for the last 28 days of final data (ending three days back,
in Search Console's Pacific day) and for the 28 days before, and up to 250 rows by search, by page and by both
together. Every request goes to `oauth2.googleapis.com` or `searchconsole.googleapis.com` only, follows no
redirect, gives up after 15 seconds and is tried once more after a timeout, a dropped connection, a rate limit
or a server error; a token Google refuses is replaced once. A property that cannot be read does not stop the
others, and the report says why in plain words (for example that the service account is not a user on it). The
key, the signed assertion and the token never reach a log line, an error, a stored result or the email.

The report then gives, for each property, clicks, impressions, click-through rate and average position against
the 28 days before, with its top searches and pages, and across the properties:

- **Close to the first page** (striking distance): searches at an average position of 8 to 20 with at least 20
  impressions, most seen first. Moving these up is the cheapest win there is.
- **Seen often, rarely clicked**: first-page pages (average position 10 or better) with at least 100
  impressions, clicked less than half as often as a result in that position usually is. Their titles and
  descriptions are worth rewriting.
- **Your own sites compete** (cannibalization): searches for which pages on two of the company's hosts both
  appear, such as `cmcarebase.com` and `home.cmcarebase.com`, with at least 10 impressions between them.

A search that looks personal (an email address, or a phone number or another run of seven or more digits) is
left out of the report and away from the model. Searches are told apart by their whole text (only the label shown
is cut to 80 characters), and when two properties overlap (a domain property and an address prefix inside it) a
row both report is listed once, with the first property's figures, before each list is cut to five. These are
opportunities, not problems: they do not change the
count of things to fix. Without Search Console the report says once that it is not connected, and how to
connect it: in Google Cloud, create a service account and a JSON key for it, and enable the Google Search
Console API in that project; in Search Console, add the service account's email address as a user on each
property (Restricted is enough); then set `HUB_SEARCH_CONSOLE_CREDENTIALS` on the Hub service in Railway and
redeploy, and enter the properties under Settings → Search → "Search Console properties". The integration setup
panel shows whether the key is set.

### Suggested titles and descriptions (optional)

When the model runtime is configured (`ANTHROPIC_API_KEY` is set), the analyst makes one call a week through
the shared runtime (the agent's `fast` tier, its daily budget, 50 cents as seeded, a run row and a usage ledger entry)
for up to five pages chosen by code: first the pages Search Console shows are seen often but rarely clicked,
then pages with no title, then pages whose title is too short, too long or shared, then pages whose
description is missing, the wrong length or shared. A page is offered only if it is in search results and has
at least 50 words of its own before scripts run, so an app shell is never guessed at. The model sees, for each
page, the site's name, the address, why it was picked, its current title and description, the start of its
visible text (2,000 characters) and the searches that show it: public text only, never customer data. The system
prompt is a constant (`server/agents/seo/rewrite.mjs`, version `seo-rewrite.2`), every page's text is escaped
into its own block, and the answer is a closed schema that names pages only by id.

Code checks each suggestion and drops the ones that fail: a title of 20 to 60 characters and a description of
70 to 155; letters, digits and ordinary punctuation only (no markup, quotation marks, emoji, symbols, links or
addresses); no phone number, even one the page shows; no word about money ("free", "paid", "price", "pricing",
"cost", "fee", "discount", "save" and the like); no claim about results ("best", "guaranteed", "HIPAA-compliant"
and the like), compliance among them ("become", "stay" or "be compliant", "compliance guaranteed", "pass your
survey" or "inspection"); no number the page itself does not use; the company's vocabulary (Assisted Living Facility or ALF and surveyor, never Assisted Living Residence, ALR or
auditor); and not the page's current title and description again, or another suggestion's title. The email
shows each suggestion that passes with its page and why it was picked, and says how many were dropped. Nothing
on any site is changed: the owner copies what they want. Without a model the section is left out. A model that
fails, declines, is over budget or would run past its deadline (the call must end within 200 seconds of the
task's start, so the report still goes out inside the scheduler's four minutes) leaves one line instead, and the
report goes out regardless. The call is paid for once per report: a retry in the same server reuses the checked
suggestions, and a report that already has an email under its own dedupe key (sent, on its way or tried) gets no
new call. The stored task result keeps scores, counts and codes only: no page text, no search and no suggestion.

The schedule fires every morning at 06:30 Eastern, because an interval schedule is limited to a day. The
weekly work catches up on the first available morning of the Eastern week; later mornings skip confirmed or uncertain attempts. **Run now** checks on any day and
sends a report every time, while the scheduled report is attempted once per Eastern week, with bounded retries for definite failures.
A task the scheduler has stopped waiting for sends nothing. The audit is read-only. With the customer-growth feature
and Propose mode, a separate task can propose product content briefs; see [Customer growth](CUSTOMER_GROWTH.md).
Turning audit findings into issues for the coder bot is a later step.

## The Support Concierge

Notices every new conversation in the Communications inbox within minutes and tells the owner. By default
it uses no model and keeps no message text: this is customer service by simple rules, so the owner finds out
quickly and nothing a customer wrote leaves the Hub. The owner can switch on drafted answers (see "Drafted
answers" below), which adds one model call for the plainest questions.

Once the Sales Executive is resumed, a CareBase or Intel prospect's message (a website lead, a sales inquiry or a reply to the
Marketing Manager's outreach) is handed to it right after the owner's alert, instead of getting the Concierge's fixed sales
acknowledgment; see "The Sales Executive".

**Who wrote it (2026-11-17).** Every address on caremetric.ai reaches Communications, so vendors' notices arrive there too. In
November the fixed acknowledgment ("Thank you for contacting CareMetric Support…") went to G2's newsletter and to CMS answering the
owner's own questions. The database now tells the Concierge who wrote, as flags only (the address still never leaves the database;
`sender` in `private.agent_communication_snapshot`, `20261117220000_email_review.sql`):

- the Hub's own support sender or Reply-To (its own email coming back, such as a lifecycle email to an account on our domain): no
  alert and no reply, so an alert can never loop;
- an address only machines write from (noreply, donotreply, mailer-daemon, notifications, alerts, digest, newsletter), someone
  answering an email the owner sent from the AI team page (the sender was its recipient, or the subject carries its subject), or
  another address on our own domain: the owner is alerted as before, but no acknowledgment, drafted answer or hand-over to the Sales
  Executive is offered (`reply` is `machine_sender`, `answers_our_email` or `internal_sender`).

Without the migration every message is handled as before.

**Junk is read and closed by the team (owner, 2026-12-15;** `platform.agents.communications-junk.v1`,
`20261215120000_communications_junk.sql`, `server/agents/concierge/sort.mjs`**).** The digest of December 15 listed seven
"communications exceptions" for the owner, and nearly all were spam: two fake "voice message" emails, three SEO pitches written as fake
replies ("Re: SEO?" over a made-up quoted "From:" line, which the word rules read as a sales inquiry), and a "submit your site to search
engines" scam the team had acknowledged. Word rules could not keep up, so the model now reads them:

- **Who is read.** An email (not a web form, chat or text) from a sender CareMetric has no relationship with: no billing account, no
  website lead, no prospect record, nobody the team or a person at CareMetric wrote to, not our own domains and not the owner's own
  addresses (`private.communication_sender_known`). Nobody the database knows is ever offered to the sort, whatever the model would say.
  Only while the Concierge acts and **Settings → AI team → Let agents send customer messages to the AI** is on; a message with
  something like a personal identifier, one too long to have been read whole, a legal matter and an outage report keep their usual path.
- **What it decides.** Before anything is sent, proposed, handed over or alerted, the model reads the subject and the scrubbed body
  (never the address) and answers customer, prospect, business, automated notice or junk, with a kind of junk (an unsolicited sales
  pitch, phishing, a scam or a promotion) and how sure it is (prompt `concierge-sort.1`, low effort). Only a confident junk answer
  closes anything; a vendor's real account notice (a failed payment, a renewal) is not junk, and anything the model is unsure of goes on
  as before.
- **What closing does.** `private.agent_communication_junk_disposition` re-checks the sender, the Concierge's own task lease and that
  nothing is waiting to be sent or approved, then closes the conversation with an internal note ("closed it as junk: …") and an audit
  receipt (`ai_junk_disposition`). No reply is sent, nothing in the email is clicked, and the owner is not alerted. Closing is not
  deleting: the conversation stays under Closed in Communications, and reopening it is one click. A new message from the same sender
  is read again.
- **The backlog.** The sweep offers each open email conversation the Concierge triaged without a sort (before this, or while the model
  could not answer) for one read (`concierge-sort:<message>`, `private.agent_concierge_sort_pending`), up to ten every five minutes.
  That pass only closes junk: it sends, proposes and alerts nothing.
- **What the task records.** `sort` on the task's result is the model's answer (`junk`, `junk_unsure`, `junk_kept` when the database
  refused, or the kind it read), never any text.

**Answering people (team review, 2026-11-17, stage 5;** `platform.agents.support-truth.v1`, `20261117240000_support_truth.sql`**).**

- **Drafts for every conversation.** Every published guide is tagged to a product, and the 17 conversations of the two weeks before
  had none, so no answer could be drafted. A conversation with no product now reads every product's guides; one with a product still
  reads its own.
- **Intel's own Help in the guide search** (AI workforce review, December 9, 2026). The guides an answer is drafted from include the
  topics of Intel's Help as a customer reads it, read every six hours from Intel's signed marketing feed (`help_topics`; topics only a
  CareMetric admin sees are left out). They carry no link, because Intel's Help needs a sign-in. When Intel can't be read the Hub's own
  guides are still searched, the topics read last are kept, and the next try is ten minutes later.
- **The acknowledgment can go out on its own.** With **Settings → AI team → Send the support acknowledgment on its own** on, the
  standard acknowledgment to a person who wrote by email or chat is its own action, `communication.acknowledge`. The database admits
  only its exact text. The support answers step hands it over with the answers, so it is approved on its own. It is sent without your
  session, written by the CareMetric AI Assistant (`private.agent_acknowledge_begin`), and checked again when it is sent:
  - the switch is still on;
  - the Concierge is still trusted with it;
  - the sender is a person: not a machine, the Hub itself, a colleague or an answer to your own email;
  - the conversation is open and has not moved.

  The phi notice and the sales acknowledgment still wait for you.
- **An acknowledgment is not an answer.** A lead whose conversation has only the fixed acknowledgment (standard or sales) still waits
  for its first reply. So the reminders continue, and the first-reply figure counts the real answer
  (`private.agent_growth_acknowledgment`).
- **A customer's "trial" question stays support.** The snapshot says whether the sender's billing account is trialing or paying (`account`,
  flags only). A customer who writes "free trial" or "sign up" is asking for help, not buying, so the question can be drafted for.
- **An inbound text alerts you** even while texts are not triaged; nothing is sent back by text.
- **A Sales Executive answer stays in its thread.** It goes out under the conversation's own subject ("Re: <the outreach's subject>"),
  not "Your message to CareMetric support", when that subject is an email's, clean of identifiers and short enough.
- **Trial work stops piling up.** Onboarding, activation and trial success plans for a self-service trial with no permitted contact are
  not planned (the Account Manager's customer emails cover them). The migration closes those already open.

**Which product a message is about (the Nov 24 follow-up;** `platform.agents.first-replies.v1`,
`20261124151000_first_replies_concierge.sql`**).** An email names its product only when it was sent to a `support+<app>@` address,
which nobody uses: all 23 emails of the 60 days to November 24 arrived without one, so the model was told "product: unknown".

- **A new email takes the sender's product.** When its address names none, the conversation takes the one product the sender already
  uses or asked about (`private.communication_sender_product`): their billing account's subscriptions, then their website leads (never
  a test), then the roster prospect their business is (a reply to a cold email). Two products is "can't tell" and leaves it unset.
  None of the 23 came from a known sender, so this matters from the first customer, lead or prospect who writes in.
- **The Concierge works it out for older conversations.** The snapshot names the sender's product (`senderProduct`, a slug only) for a
  conversation still without one; failing that, the one product the message names unmistakably ("CareMetric Intel" or Intel, not an
  Intel chip; CareBase; "CareMetric Breathe" or the Breathe app, never the everyday word). The draft then reads that product's guides,
  and the model is told how the product was known (prompt `concierge.4`). The owner's alert still names the conversation's own product,
  and the task records `inferredProduct` and `productFrom` (sender or mention).
- **With no product at all, the model still drafts.** It reads every product's guides (stage 5); each guide now says which products it
  covers, and the reply names the product its answer is about. When the answer depends on a product nobody can tell, it writes none and
  the acknowledgment is offered, as before. A sender whose product is Healthcare Advisors stays yours, as an Advisors conversation
  always was.

Every five minutes (task `concierge.sweep`, "Look for new messages") it asks the database which
conversations have a newest inbound message that has **settled** (90 seconds old, so a burst of texts counts
once), is **recent** (within 72 hours, so importing old history never triggers a backlog), has **no reply or
note after it**, and has no task yet. Each message gets its own task (`concierge.communication`, "Triage a
message") whose request key is the message's id, so a message is triaged once however often the sweep sees
it, and a customer's next message gets a task of its own. A task is skipped, with the reason recorded, when
the conversation is closed, someone has answered since, a newer message has superseded it, its channel is off
or it is an automatic reply or an empty message.

Triage reads a minimal view of the conversation (`private.agent_communication_snapshot`: no contact name,
email address, phone number, organization or assignee, no internal notes, and the subject only for email,
because the subject of a phone-line message names the caller and a text's carries the number; it does say how
many times each side has written). It then:

1. **Screens for personal identifiers**: a Social Security number, a date of birth next to a birth word, a
   record, member, policy, patient or resident number, a Medicare number, a payment card number that passes
   its check digit. Words like "resident" or "medication" never flag on their own. The screen reports which
   kinds it found, never the text.
2. **Categorizes by word matching**: security, legal, outage, cancellation, billing, sales or general, or an
   automatic reply (`server/agents/concierge/rules.mjs`). The rules favour catching the urgent kinds over
   being right about the rest. A message counts as an automatic reply only when it opens like one: a label a
   mail system adds ("Automatic reply:", "Out of office:", "Undeliverable:") at the start of the subject or the
   message, a message that opens with a sender line from a bounce address ("From: ... mailer-daemon@..."), or an
   out-of-office opening sentence. An address that a person merely mentions ("send it to postmaster@...") or a
   notice they forward after a note of their own proves nothing. An urgent kind always wins over that guess ("our account was
   hacked while I was out of the office" is a security report), and so does a cancellation or a billing matter
   when only an opening sentence suggests an automatic reply.
   Billing and cancellation are read from the sender's own words, because the company's own emails mention a credit card in their
   trial sentence ("no credit card" until 2026-11-14, "credit card required" while Intel trials needed a card, and "No credit card
   needed to start" since 2026-11-23) and a prospect who
   answers one has not raised a billing matter. Two things are set aside, and nothing else: the lines a mail program marked as
   quoted (each starts with ">") with the "On ... wrote:" line that introduces them (`ownWords`), and the words "credit card" in a
   sentence about trying the product free (`withoutTrialPhrase`). What a person wrote above,
   between or below a quote stays, and so does an original quoted with no mark (as Outlook does), since an answer typed under it
   cannot be told from it; "I have no credit card on file" is still billing. The urgent kinds read the whole message, quote included.
   Only the first 4,000 characters of a message are read. A message that fills them is never quieter than a
   warning, the alert says the rest was not screened, and nothing is offered to the customer or sent to the
   model for it: it is yours to read. That holds even for a long message that opens like an automatic reply.
3. **Tells the owner**: an outage, a security concern or a legal matter is **urgent** (text and email);
   billing, a cancellation, a sales inquiry or a message with identifiers is a **warning** (email); anything else is
   **information** (email). Alerts say the kind of message, the channel, the product, the reference and how
   long ago it arrived, and "nothing has been sent to the customer". Never what the customer wrote. A prospect's
   message is a sales inquiry whatever its words say (a demo request may read only "Please contact me"): one in a
   conversation a website lead form opened (source `carebase.web`, `intel.web` or `advisors.web`), or in one filed as a
   `sales` or `advisors` inquiry, unless it reads as something urgent, billing or a cancellation. One filed as billing never is.
   A verified automated notice (from a noreply or notifications address) whose only security words are general ones in its body
   ("phishing", "breach", "malware") is a **warning**, not texted, and its alert says why (since December 10, 2026: Microsoft's
   notice retiring SMS sign-in, which advises "phishing-resistant protection", texted you at 8:33 PM on December 9 as CM-1098). A
   subject that reads as a security, legal or outage matter, a concrete event in the body (someone signed in, a key rotated,
   unauthorized access, suspicious activity), an unverified sender or a person's message is still urgent. Such a notice is never
   closed as an informational notice: you are still told.

Alerts are capped so that anyone who can write to the support address cannot flood the owner (the count and the
send go through one at a time, so tasks running together cannot all read the same count): at most 20
individual emails a day at each level (the next one becomes a single rollup email for the day), at most
three urgent texts an hour (after that, urgent alerts go by email only), and one urgent alert per
conversation per day.

If the provider definitely refuses an alert (the delivery fails), the task is retried by the scheduler a few
minutes later, before anything else is done for that message. The retry goes out under the same key, so only
the channel that failed is tried again and one that was sent is never repeated; the notifier makes up to three
attempts per channel. A delivery the provider did not confirm is not retried, because it may have arrived. A
retry resumes the alert under its own key and channels, whatever the caps say by then (a refused try counts toward
them, and it must not turn the alert into an email-only one or a rollup because of itself). If the three tries are
used up and nothing reached you, the task fails and shows on the Team screen, instead of passing for an alert.

It leaves a run on the owner's screen for each message it triaged (model `none`, prompt version `rules.1`,
a summary that names the reference, the channel and the category).

**Fixed replies.** For a plain question it also proposes one reply for the owner to approve
(`communication.reply`; the exact text is the preview). All three are written once, in
`server/agents/concierge/templates.mjs`: an **acknowledgment** (the message arrived and a member of the team
will review it); when the question carries identifiers, a **notice** saying these channels are not set up
for patient or resident information and asking the sender to resend without names, dates of birth, record
numbers or health details; and, for a prospect's first message (above) that reads as a plain question or a sale,
the **sales acknowledgment**: "Thank you for reaching out to CareMetric. We have your request and will reply here with
the information you need." It offers no time to meet and no link (see [No demos, calls or meetings](#no-demos-calls-or-meetings)).
No fixed reply carries a link or names a day. None repeats anything the customer wrote, mentions AI, a phone call or voicemail,
names a price or promises an outcome; a text message gets a shorter version that fits one message. A prospect whose
message carries identifiers gets only the notice. The owner answers everything else personally: an outage, a security
or legal matter, billing, a cancellation, a sale in an ordinary conversation, anything else from Healthcare Advisors,
and any follow-up in a thread the team already joined. That holds for how a conversation was filed as well as for its
words: one filed as billing (a phone-line message may read only "Please help") never gets a fixed reply or reaches the
model. The conversation snapshot names the system a conversation came from (`sourceSystem`, one of a fixed list) for
this; a database without the Growth Manager's migration does not, and then the inquiry type alone decides.

An approved reply is sent the way the owner would send it, through the inbox's own reply
(`communications.reply`): it authorizes the owner's live session, is recorded before it is sent, goes out
under the action's request key so a retry never sends twice, and is authored in the thread as the owner. So
it needs that session. It is sent in the same request as the approval, or, if that could not happen (a
restart, a lapsed session), the next time the owner presses **Run what's waiting**. The background clock
never sends it. Before sending, it checks that the conversation is still the one the reply was written for:
if the customer wrote again, or the conversation was closed, it sends nothing and says why. That judgement is
for a new message only: a reply already recorded under the action's key (a restart came after it was sent) is
settled on replay, whatever the thread has done since, instead of being reported as never sent. A reply nobody
approved is refused even for an agent trusted to act. A send the provider did not confirm is never
reported as sent and is not retried; it warns the owner to look at the thread first. So does a send the provider
answered whose delivery the Hub could not record (`delivery_unsettled`).

Every email the Concierge sends has one fixed subject, "Re: Your message to CareMetric support [CM-n]", never
the conversation's own: a subject that named a person or carried an identifier would otherwise be echoed back by
an automated reply. The owner's session reaches only executors that act as the owner (`sessionExecutor`), never
the others. A session that lapsed after the approval and before anything was sent is not a failure: on a database
with the hardening feature the action is handed back to approved (`release`) and waits for **Run what's
waiting**, and the background drain asks the database for the kinds it can run (and the button for the kinds that
need the session) before it limits the list, so replies waiting for the owner cannot hide an incident record.

### Drafted answers

The Concierge can draft an answer from CareMetric's published help articles for the owner to approve, in
place of the fixed acknowledgment. It is **off** until the owner switches on Settings → AI team →
"Let agents send customer messages to the AI" (with `ANTHROPIC_API_KEY` set in Railway and the Concierge in **Propose**); the Team
screen's "Customer text to AI" row says whether it is on. The owner confirmed on 2026-11-02 that the
Anthropic agreement covers support messages. The Hub cannot verify that, which is why the switch is a
separate step and nothing turns it on by merging or deploying.

**What goes to the model.** Only a message that the rules call a plain question (not billing, a
cancellation, an outage, a security or legal matter, a sale or anything from the Advisors form), that the
identifier screen did not flag, that is the only message the customer has sent in its conversation so far
(a follow-up that arrives before anyone has replied is not a first message), with nothing yet sent to the
customer, that can be answered, and that matches at least one published guide. Everything the owner answers
personally stays in the Hub, and so does everything with an identifier. **Observe** mode never calls the
model. What is sent is the message, after spaces, tabs and non-breaking spaces are collapsed (so an address typed with extra
spaces is still found), with links, email addresses, phone numbers, dates, runs of six or more
digits, street addresses, post office boxes and state-and-ZIP endings replaced by words such as `[phone]`,
and `<`, `>` and `&` escaped (`redact.mjs`); an email's subject, scrubbed the same way, and no other
conversation's subject; the channel, the product and how many messages the customer has sent; and up to
three guides. Contact name, address, phone number, organization, assignee, internal notes and the reference
number are never sent. Names cannot be found by pattern, so they stay in; the checks below look for a draft
that repeats one.

**What the model returns** is one object (`prompt.mjs`, prompt version `concierge.2`, a constant that the
request's own text is never part of): a category, an inquiry type, an urgency, whether it thinks the message
carries personal information, whether the owner must act, whether the guides answer the question, which
guides it used and a draft. The customer's message sits in a block the prompt calls untrusted data, so a
message that tells it to ignore its rules or promise something is read as part of the question.

**What the code does with it.** The model never causes anything. Its reading can only add caution: an
ordinary question it calls urgent, or an outage, a security or legal matter, raises a second alert (text and
email, under the same caps) and offers no reply; an urgent reading raises that alert whatever the topic, so a
billing question it calls urgent is texted too; billing, a cancellation or a sale otherwise raises a warning and offers
none; personal information it finds gets the fixed notice that asks the sender to resend
without it, and a warning. A draft is offered only if every check in `draft.mjs` passes: it cites a guide
it was given; fits its channel (320 characters including the greeting for a text message, 1,500 otherwise);
has no markup, link, email address or phone number; passes the same identifier screen as the inbound
message; states no dollar amount or percentage the guides do not; mentions no call, phone, voicemail,
meeting or demo; promises no refund, credit, time frame or day; gives no legal, compliance or medical
advice; does not call itself an AI or mention its instructions; does not repeat a name or an
identifier-like word from the message that the guides do not use; and does not quote the message at
length. Assisted Living Residence and ALR become Assisted Living Facility and ALF, and auditor becomes
surveyor, instead of failing. A draft that fails is dropped and the fixed acknowledgment is offered
instead; only the name of the check is recorded, never the draft or the message.

**What the owner sees.** The same approval as any reply, with the exact text that will be sent (the greeting,
then the draft). It goes out as the owner, with no mention of AI, and is never auto-approved. The approval card
does not yet say that a text was drafted by the model: the Activity tab's run "Read CM-1042 …" and the task's
result (`draft: drafted`) do. The owner's alert is sent before the model is asked, so it is never delayed.

**When the model cannot help.** A used-up budget, an unusable or cut-off answer, a refused key and a model
that is down all end in the fixed acknowledgment, as does a transient failure on its third try (the first two
are retried with the scheduler's backoff). A refusal by the model's safety systems offers nothing at all, for
the owner to read. A refused key, account or model also emails the owner once a day.

**Cost.** Each drafted question is one call: the guides and the scrubbed message in, a short JSON object out,
at the agent's effort (`effort` in its settings: low, medium or high; the seeded value is medium). Expect a
cent or two on the draft tier; look at "Spent today" on the Team screen after the first day, and size the
budget from that. Messages that do not qualify cost nothing. Anyone who can write to the support address can
cause a call, so the agent's daily budget is the cap: once it is used up, drafting pauses until the next
Eastern day and every message still gets its alert and its fixed acknowledgment.

**What it watches** is set in the agent's `config`, which only SQL changes (the Team screen has no settings
editor): `channels` (default email, chat, web form and phone-line messages; text messages stay off until the
toll-free verification covers support texts), `settle_seconds` (90) and `window_hours` (72). Switch it on by
resuming the Concierge on the **AI team** screen, preferably in **Observe**, and press **Run now** on "Look for
new messages". Its handlers register only when the database declares `platform.agents.concierge.v1`, so a
Hub whose database lacks the migration still starts and the sweep stays due instead of failing.

### Answers it sends on its own

With `platform.agents.concierge-autosend.v1` (`supabase/migrations/20261105120000_concierge_answers.sql`), a drafted reply that
cites the guides, for a message in which no identifier was found, going back by email or chat, is proposed as its own action
kind, `communication.answer`, instead of `communication.reply`. The table admits nothing else as an answer (a check constraint:
template `drafted`, `classification.phi` false, one to five sources, route `email` or `chat`, the target its own conversation).
Fixed acknowledgments, the identifier notice, the sales acknowledgment and anything sent by text stay replies the owner sends.

An answer needs no owner session. The owner approves it during the support answers supervised week; once the step is
automatic it is approved on its own (the step adds `communication.answer` to the Concierge's `auto_approve_kinds`) and the tick's
drain sends it. `private.agent_answer_begin` (Hub server only) records it in the conversation as written by the CareMetric AI
Assistant, under the action's request key, before it is sent, and checks again in the same transaction that it may go: for an
answer nobody approved, the Concierge must still be active, on Act and trusted with answers (`answers_off`); the conversation
must not be closed (`conversation_closed`); the customer must not have written again (`thread_changed`); the drafted route must
still be available (`reply_refused`); by email, the sender's latest email must have been verified, its SPF or DKIM result aligned
with its From (`sender_unverified`; `20261129136000_sender_verification.sql`, owner decision of November 29, 2026: a forged
From or a website form's typed address gets a reply the owner sends, and a form only the fixed acknowledgment); and a Sales
Executive answer must not go to someone who opted out (`opted_out`). A restart between recording and sending settles the recorded answer instead of sending a
second one. The email is the same as a staff reply's (fixed subject, "CareMetric Support" signature); the audit row's metadata
says whether it was approved by the owner or automatically.

## The Account Manager

Emails the owner every Monday how the customer accounts are doing (task `accounts.weekly`, shown as "Weekly
account report"), and proposes a few short emails to customers that the owner approves (task `accounts.lifecycle`,
shown as "Customer emails"; see "Customer emails" below). It uses no model and reads only what the Hub already
holds. Stripe's own customer emails (a failed payment, a trial ending, receipts) stay on; this agent never
sends or repeats those, and only tells the owner about them.

**What it reads** is one server-only operation, `private.agent_accounts_snapshot`, over the mirrored Stripe
data, the usage figures the applications report to the Hub and the support case counts. It never reads a
product's own data, so it needs no owner sign-in. The operation builds each account from a list of allowed
fields, so a column added to a billing table later cannot reach the report. An account is a tenant with a
Stripe customer or a subscription, listed by name, up to 200 for the report (the operation allows at most
500). For each it returns the plan and state, whether a billing email exists (never the address), the
subscriptions with their items, discounts and dates, invoice counts and amounts, the latest usage figure
against the one from four weeks earlier, and case counts. It never returns a billing contact's name or
address, a Stripe customer, subscription, invoice or item identifier, a case subject or requester, or a
message. The catalog's product and coupon identifiers stay in the snapshot, because the revenue maths matches
a discount to its items by them, and they never reach the email or any stored record. The Stripe mode filter
is the Billing screen's: the verified mode, or everything while the mode is unverified, and the email says
"Test data" or "Stripe mode not verified" when that applies.

**The health score** (version `health.2`, every weight in `server/agents/accounts/health.mjs`) is advice for
the owner and never changes a plan, a price or anyone's access. It runs from 0 to 100: 75 or more is healthy,
50 to 74 is watch, below 50 is at risk. An account that has been billing for under 14 days is "new" and has no
score, and one with no live subscription is "inactive". Each point off has a reason the email shows, so a
score never appears without why. Missing or stale adoption evidence produces an unknown score, and stopped or sharply dropped use requires attention even if the numeric score would otherwise be healthy.

| Reason | Points off |
| --- | --- |
| Subscription unpaid, past due, an overdue invoice, or the customer marked delinquent | The largest of these (50, 40, 25, 20), once |
| Cancellation scheduled | 35 |
| Account closed but still billing | 30 |
| Usage stopped, or dropped by a quarter or more | 25, or 15 |
| Account suspended | 20 |
| A high-priority case is open | 15 |
| Trial ends within 7 days, subscription paused, several open cases | 10 each |
| No billing email on file | 5, or 15 while a past-due or trial customer has no other way to hear from us |

A case waiting on the customer is not held against the account. Usage is compared with the newest report at
or before 28 days earlier, with a fresh reading within seven days and a baseline within 42 days. Billing quantities alone do not prove adoption. Missing telemetry is shown as unknown. An
overdue invoice is an open one more than three days past its due date, or past its creation when it has none.

**The email** lists, in this order: who needs you (payment trouble, a cancellation scheduled, shown with the date it takes effect first, a trial ending
within a week, a high-priority case, a closed account that still bills, anyone at risk), annual and
multi-month plans renewing within 30 days (a plan with a cancellation date at or before its renewal is
cancelling, not renewing, and appears only under who needs you; an account with several plans renewing in the
window shows the first date, the number of plans and their yearly total), accounts whose usage is growing, then revenue (MRR, ARR, trial MRR,
new and lost subscriptions this week, past due) and how many accounts are in each band. Each list shows at
most ten rows and then "And N more"; names are clipped to 60 characters and escaped. With the growth migration, reports page through the entire account population before ranking it. The revenue figures use the same functions as the Billing screen
(`src/billing/billingMath.ts`): paying and past-due subscriptions after discounts count as MRR, trials are
counted apart, and ARR is twelve times MRR.

**What is stored** is counts only. The email's subject, the stored body (also the preview), the task result and
the run summary hold numbers: no account name, amount or address. Names, reasons and amounts are in the email's
blocks, which the notifier never stores. The report never texts.

**When it sends.** The schedule fires every morning at 07:15 Eastern (an interval schedule is limited to a day)
and every run in an Eastern week (Monday to Sunday, found from the calendar date, so the two nights the clocks
change cannot move it) uses the same alert key, `accounts:weekly:<Monday>`. The first run of a week sends and a
later one finds it already sent, so a server that was down on Monday reports on the next run and a restart or a
second server never sends twice. A failed delivery is retried by the notifier up to three times. A week whose
email was switched off (not set up, so recorded as suppressed), or whose earlier attempt is stuck or unconfirmed,
is not sent again by itself and the skipped run says `earlier_attempt_unconfirmed` instead of `already_sent`:
press **Run now**, which always sends a fresh report under a key of its own. The agent starts paused and observe-only, and in
observe it proposes nothing.

Its handler registers only when the database declares `platform.agents.accounts.v1`, so a Hub whose database
lacks the migration still starts and the schedule stays due instead of failing. The declaration needs the
control plane and the platform billing mirror.

## The Growth Manager

Makes sure no website lead waits, and shows the owner where customers come from. It uses no model, reads leads only
through server-only operations that return no contact name, address, phone number or role and nothing a visitor wrote,
and **sends nothing to a customer**. It starts paused and in Observe, and proposes no actions. Its handlers register only
when the database declares `platform.agents.growth.v1` (which needs the control plane, the probes and the lead desk), so a
Hub whose database lacks the migration still starts and its schedules stay due.

- **New leads** (task `growth.leads`, every five minutes, "Look for new leads"). Each lead that is not a test, from the last
  24 hours, is looked at once (`private.agent_growth_pending`, then `agent_growth_mark_seen`). A **trial sign-up** emails the
  owner at once as a warning: "New CareBase trial: <organization>", with the product, the plan when the product sent one, the
  other facts (the plan always among them) and where the visitor came from, and a button to Leads, under `growth:trial:<lead id>`.
  A demo, consultation or contact request is left to the Support Concierge, which alerts on its conversation (see above). A
  newsletter sign-up, savings model or county report waits for the morning brief and the weekly report. A trial alert the provider
  refused leaves that lead unseen and the task fails transiently once the others are handled, so the scheduler tries it again and
  only the refused channel is sent again; one that used up its tries is set aside (the brief still counts the lead). Marking a lead
  seen never changes its version, so the Leads screen never refuses the owner's change because of it. A run is recorded when
  something arrived, and once an hour otherwise.
- **Unanswered leads** (task `growth.followup`, every fifteen minutes, "Chase unanswered leads"). A lead conversation is
  waiting when its lead is not a test and still `new` on the Leads screen, its conversation is not closed, and nothing after the
  lead's first message answers it: an internal note, or a reply that was not refused. A reply whose delivery failed reached nobody
  and answers nothing; one still pending or of unknown outcome may have gone, so it counts. The owner gets one reminder per lead
  and step of the agent's `followup_minutes` (default an hour, then a day), by email, as a warning: "Still unanswered after 1 hour:
  demo request CM-1042", naming the product and how long it has waited, under `growth:followup:<lead id>:<step>`. A lead found
  late gets only the largest step it has reached. `private.agent_growth_unanswered` leaves out the steps already reminded before
  it limits its list to 50, so a longer backlog is worked through run by run and an older lead is never crowded out. A lead is
  chased for a week (or a day past the largest step, when that is longer); after that it stays in the brief and the weekly report.
  Nothing is sent during the agent's `quiet_hours` (default 21:00 to 07:00 America/New_York): the first run after them sends what
  waited, and the key keeps each reminder once. A reminder the provider refused fails the task transiently once the others are
  sent, so the scheduler tries it again under the same key, at most three times in all. Setting the lead's status on Leads
  (contacted, qualified, won, lost or spam), answering, adding a note or closing the conversation stops the reminders.
- **The weekly report** (task `growth.weekly`, "Weekly growth report"). The schedule fires every morning at 07:30 Eastern and
  only Monday's run reports (the day is the one the task was due for, so a retry after midnight keeps it); every scheduled run in
  an Eastern week uses `growth:weekly:<Monday>`, so the week is reported once, like the Account Manager's. A report the provider
  refused fails the task transiently, so it is tried again under the same key instead of the week going unreported. **Run now**
  reports on any day under a key of its own. It covers the seven Eastern days before the day it runs: leads by kind, product and
  source (utm_source, else the referring host, else "direct"), trials started (trial sign-ups and live-mode Stripe trials that
  began) and converted (live subscriptions whose trial ended in the week and that are active), the median time to a first
  delivered reply (only a reply whose delivery is `sent` counts), the
  lead conversations unanswered now, the top five landing pages and campaigns, and three suggestions. The suggestions are rules
  with fixed words (`server/agents/growth/report.mjs`), first match first: leads still unanswered; a median first reply over an
  hour; no leads at all; no lead from a search engine (connect Search Console); every lead from one source; no campaign tags;
  trials to check in with; report downloads but nobody writing in (send them the free trial and the walkthrough, and invite
  questions by email); then three that always apply (a customer quote, an article,
  a referral). Test leads are never counted. It is information by email, with a button to Leads.
- **The morning brief** gains a **Growth** section when the feature is declared (`private.agent_growth_facts` for yesterday):
  new leads by kind, trials started, and the lead conversations unanswered now with the oldest wait. A lead waiting for a first
  reply is also listed under "Needs you". If the figures cannot be read the section says so and the brief still goes out.

**What it reads** (counts only, never a contact or a message): `private.agent_growth_pending` (ids, kinds and products),
`agent_growth_lead` (kind, product, organization, up to six facts with the plan first, where the visitor came from and the
conversation's reference), `agent_growth_unanswered` (lead id, kind, product, reference, minutes waiting and the step reached,
for the steps the handler passes, with the steps already reminded left out), `agent_growth_facts` (the counts above, for a
period of up to 93 days) and `agent_lead_probe_seen` (whether a test lead arrived, for the form check). Its one write is
`agent_growth_mark_seen` (the `private.leads.growth_seen_at` column). The organization is the only name an alert carries.

**Its settings** are in the agent's `config` and change by SQL only: `followup_minutes` (at most five steps, each 1 minute to
30 days) and `quiet_hours` (`start` and `end` on a 24-hour clock and a `timezone`; a start equal to the end means none). A value
it cannot use falls back to the default.

### Customer emails

A trial that hears nothing leaks: CareBase and Intel trials (30 days each) start through the Hub's billing, and
a trial without a card cancels silently when it ends. The Account Manager proposes short, fixed emails to the
billing contact of a trial or a new paying account (task `accounts.lifecycle`, every morning at 08:20 Eastern).
They are written once, in `server/agents/accounts/lifecycle.mjs`, use no model, and go out only after the owner
approves the exact text on the Team screen, or, for an agent on **Act**, when the owner listed the template.

| Email | When | What it says |
| --- | --- | --- |
| Welcome | Days 0 to 2 of a trial | Thanks for starting the trial, the first three steps for the product and the result they lead to (Intel: the industry-specific first-use workflow, or general healthcare research when unknown), and a button to its getting-started help (CareBase's help center, Intel's Help page) |
| Setup help | Days 3 to 6 of a trial, only while the product has reported no positive usage for the account (a report of zero is not usage) | An offer of help with setup, the result setup ends with, and the help link |
| Trial check-in | When 5 days or fewer (and more than 2) are left in a trial | A personal check-in asking whether anything is in the way, and what stays in place when the plan starts. It says it is not a billing notice |
| Testimonial request | 45 to 60 days after the account's first paid invoice for the product, on any subscription it has had for it, with no open high or urgent case | Would they share a sentence or two: their words are used only with their permission, in the form they approve, with or without their name, and a reply is how they say yes |
| Cancellation check-in | A trial or a paid plan the customer has set to cancel (however long it was paid for) | Thanks for using the product, and what did not work, by reply; the help link. No offer, price or call |
| Ended-trial check-in | A trial that ended in the last 14 days with no payment ever made for the product (its subscription canceled, expired or paused) | Thanks for trying it, what got in the way, by reply, and help to pick up where they left off; the help link |

**The trial path** ([team review, November 17](AI_WORKFORCE_REVIEW_2026-11-17_TEAM.md), stage 4; `platform.agents.trial-path.v1`,
`20261117230000_trial_path.sql`) changes the trial emails once the database declares it:

- **An Intel trial starts at sign-up, card or not** (owner decision 2026-11-23; `20261123120000_intel_trial_without_card.sql`). The
  Hub counts the trial (and the scorecard its start) from its start, and every trial email counts its days from there, as for
  CareBase. A trial with no card confirmed (`private.growth_trial_cards`) gets the **card reminder** once in its last week (7 to 1 days
  before it ends): the trial ends within a week, Intel's terms word for word ("Add a card in Billing before the trial ends to keep your
  plan; it then bills automatically after the trial unless you cancel. Without a card, the trial simply ends."), what stays in place
  when the plan continues, and a button to Intel's Billing page. A trial with a card confirmed gets none, and a card added after it was
  proposed stops it. It is the one customer email that names the card. A trial that ends without a card is thanked for trying like any
  other. (From 2026-11-14 until then an Intel trial counted from its card's first confirmation, and the reminder asked a sign-up that
  had not added one to finish starting its trial.)
- **Setup help reads Intel's own activity** (`active` and `first_value` events). Intel sends no usage reports, so before this every
  Intel trial was offered setup help. CareBase keeps its usage reports.
- **The middle of the trial** (days 10 to 16, more than 5 days left): the **mid-trial next step** when the trial has not reached first
  value (for Intel: a real provider list was populated; the guidance depends on the recorded industry), or **what to do next** once it has (Intel only: three next steps,
  and that everything built stays when the plan is kept after the trial).
- **Industry-specific Intel onboarding** (owner-approved proposal, December 1 UTC): home health, hospice, skilled nursing, personal care and assisted living each have their own welcome, setup, mid-trial, value follow-up and conversion wording. The private lifecycle snapshot exposes only an allowlisted industry from the billing tenant; unknown and ambiguous values use general healthcare wording. The shared PCH/assisted living service-line code alone is not enough to distinguish them. The check-in refers to the existing agreement, not a catalog-wide introductory offer. Recorded delivery wins on replay; unsent actions with stale wording, a changed segment or expired trial cannot send. No new schedule, permissions, auto-send templates or billing change. Review old pending actions and the six grandfathered Team trials before authorizing release or sending.
- **Intel's trial emails name the next step** (AI workforce review, December 9, 2026; `platform.agents.trial-next-step.v1`,
  `20261210150000_trial_next_step.sql`). The facts now carry Intel's three trial milestones (`countyChosen`, `agencySaved`,
  `activated`). The welcome, setup help and mid-trial next step name one step, in fixed words: guided setup (**Set up your book** on
  **Get started**) while no county or state is chosen, then saving the organization's own provider on **Reports › My organization**.
  Once both are done, or Intel has recorded its own activation, the email names no step, and the welcome leaves out the "choose your
  territory" step it no longer needs. A personal care or assisted living home is saved from its state's licensing file, which Intel
  does not report as a milestone, so those trials are never asked to save one. Setup help is also due on days 3 to 6 while no county
  is chosen, even for a trial that has opened Intel. The step is checked again just before sending: an email whose step the customer
  has since done is not sent.
- **A refused email waits.** Before, an email refused for the day's cap of 20 or because the address got a growth email in the last
  72 hours ended there, and its template was never proposed again, so a prospect who signed up within three days of a cold email never
  got a welcome. Now it waits (`private.agent_lifecycle_defer`: 9 AM Eastern the next day, or a day) and is checked again when it is tried.
- **A trial that ends unpaid is lost**, once (`churned`), card or not, so the Sales review stops listing it; an extension moves the end
  date the review reads.

The three new emails are on the Account emails step's list (owner decision of November 17,
`20261117245000_trial_emails_auto_send.sql`), so with that step automatic they go out on their own like the welcome; the executor still
checks each against the account when it is sent. That migration (and `20261117240000_support_truth.sql`, for the acknowledgment) added
them through the step's own switch, which also sets the agent to Act, so an owner who had set the Account Manager or the Concierge to
Propose or Observe after handing the step over lost that choice. `20261117260000_review_repairs.sql` restores the level the audit
trail shows the owner chose (`private.agent_autonomy_owner_level`: their latest choice on the AI team page, carried through the step
changes since) and records it as an `agent.autonomy` event with no actor; a migration that extends an automatic step's list adds the
values to the agent's config itself. The trials that were live when the trial path was released count from their start again: their
card's first confirmation had been copied from the last entitlement check (`private.growth_trial_cards`, corrected once and counted in
the audit trail as `growth.trial_cards_corrected`).

The last two are proposed only while **Settings → Customer growth → Win-back and cancellation emails** is on (off until
you turn it on) and the database declares `platform.agents.lifecycle-save.v1` (`20261113300000_lifecycle_save.sql`). They
are never approved on their own: the autonomy step's list of templates does not include them. Payment failures stay with
Stripe's own emails.

They are warm and short, in the branded layout and in the theme of the product's own app (`server/email-layout.mjs`),
so a customer's emails from the Hub look like the ones the app sends: Intel's are in its Emberline theme (the Intel
logo and "Set your marketing on FIRE!" over the fire image, the dark card, the ember accent and pill buttons, as in
the Intel app's own emails), CareBase's in the CareBase app's email standard (PennTrain: its logo on white over a
blue rule, the app's blue buttons, its footer with support@caremetric.ai). Each has an inbox
preview line, a headline, a greeting, numbered first steps
with a button to the product's help, the consent terms in a highlighted box in the testimonial request, and a sign-off
from the product's team with its website. Intel's five trial emails (welcome, setup nudge, mid-trial nudge, follow-up and
check-in; `server/agents/accounts/intel-onboarding.mjs`) are the exception (owner decision, December 10, 2026): each is the
founder's own words, in Intel's branded layout like every other customer email (owner, December 10, 2026: everything the
software sends is professionally branded), in plain words that name Intel's screens as Intel shows them, with no disclaimer, and signed "Kevin Deyarmin, ND, MSW, CHPCA, NCG", "Founder, CareMetric Intel" and the website (prospect
outreach is signed the same way; see "What each product does"). Every lifecycle email greets the reader by first name
("Hi Tim,") when the sign-up gave one, else "Hello,"; the name is read at send time and is never part of the approved
wording. Each has a plain-text part that says the same. They say nothing about AI, quote no price, promise no time or outcome, never
mention a phone call or voicemail, and use the company's vocabulary for CareBase (Assisted Living Facility, ALF,
surveyor). None offers a time to meet: help comes by reply and through the product's help (see
[No demos, calls or meetings](#no-demos-calls-or-meetings)). Only CareBase and Intel have these emails. Stripe's own notices are
never duplicated: the check-in never mentions a card, a price, an invoice or a date.

**Who gets one.** The run reads one server-only operation, `private.agent_lifecycle_snapshot`: per account and
product, a live trial or a live paid subscription on an account that first paid for the product at most 90 days ago,
a trial or paid plan set to cancel, or a trial that ended unpaid in the last 14 days (live-mode Stripe records only, by the Billing screen's mode rule, so nothing at all while the verified mode is
test). The first payment is the earliest paid invoice of any live subscription the account ever had for the
product, cancelled ones included, so replacing a subscription neither postpones the testimonial request nor makes an
established account look new. For each it returns the tenant's slug and name, the product, the subscription's
status and dates, that first payment's date, whether a usable billing address exists and whether it unsubscribed
(never the address), whether the product has reported a positive usage quantity, how many high or urgent cases are
open, and what became of each template's email before. The run reads these facts 200 at a time, newest first, up to
2,000, and plans every page together, so newer trials never hide an older account whose email is due; a run that
stops at 2,000 says so. Each template is proposed at most once per account and product, ever: its period key,
`account:<template>:<tenant>:<product>`, is unique across every action, whichever run proposed it. A run proposes
at most 20 emails, one per account (a second waits for the next run), and none to an account with no usable billing
address, one that unsubscribed, one whose subscription is being cancelled, or a suspended or closed tenant.

**What the owner approves.** Each email is an `email.send` action aimed at the account (`billing_account`, its
slug). Its preview is the exact email: the subject line, the message and the footer (why it was sent, the
unsubscribe line and the postal address; the personal unsubscribe link itself is made when it is sent). The card
reads "Email to <account>: <subject>" and its button says "Approve and send". The action keeps only the facts that
rebuild the email (template, account slug and name, product, the help link, a booking link that is always null now, the
period key and a SHA-256 hash of the wording), never an address; the database refuses an action with any other field. An
email proposed with the old "Pick a time" button is refused when it would be sent (`wording_changed`), so the button never goes out.

**Autonomy.** In **Observe** the run proposes nothing and records how many of each template it would have
proposed. In **Propose** every email waits for the owner. On **Act** an email is approved on its own only when its
template is listed in the agent's `auto_send_templates` (seeded empty, and only SQL changes it, for example
`update private.agents set config = jsonb_set(config, '{auto_send_templates}', '["welcome"]') where key =
'account_manager'`). Listing `email.send` in `auto_approve_kinds` never approves one. The database applies the rule
when the email is proposed; the task result counts what it recorded, the audit event says `auto`, and an email
approved on its own is refused at send time (`auto_send_off`) if its template has since left the list or the agent
no longer acts. The run finishes once it has proposed: its proposals wait on the Team screen without holding back
the next morning's run.

**Sending.** An approved email is sent at once, or by the next tick when it was approved on its own; it needs no
owner session. Before anything goes out the executor (`server/agents/accounts/executor.mjs`) refuses, with a code the
Team screen explains:

- `not_configured`: the Hub cannot send customer email. It needs the SendGrid key, the company's postal address
  ("Mailing address in email footers" in Settings → Email, which every footer carries; without it nothing is proposed
  either) and a bare
  https public origin for the unsubscribe link (`HUB_PUBLIC_ORIGIN`: no credentials, path, query or fragment, so the
  link always reaches the unsubscribe page).
- `wording_changed`: the email rebuilt from the action's facts no longer matches the hash of the approved wording,
  so a newer Hub never sends different words under an old approval.
- `no_longer_applies`: the account changed. The trial emails need a trial that is still a trial (and the setup
  offer still no positive usage); the testimonial needs an account still paying with no open high or urgent case; neither
  goes to a subscription being cancelled.
- Then one database call (`private.agent_lifecycle_begin_send`) refuses `auto_send_off`, `no_address` (no usable
  billing address), `suppressed` (the address is on the suppression list) and `daily_limit` (20 customer emails
  already went out today, Eastern, across every account), and otherwise records the send and hands over the
  account's one billing address. It is the only operation that ever returns one. Since migration 20261211010000 it also
  hands over the name the person gave when they signed up (`name`: the newest lead from that address with a name, a
  trial sign-up first), from which the executor takes the first word for the greeting when it reads as a first name
  (`greetingName`, `server/greeting-name.mjs`), else "Hello,". The name is not stored with the send.

The email goes through the same SendGrid sender as bulk email (category `hub-lifecycle-email`), from the
"Support sender" in Settings → Email (support@caremetric.ai) with replies to its "Reply-To" (else the sender), tracking off, and
`List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers. The outcome is sent,
`delivery_failed` (SendGrid refused it) or `email_unconfirmed` (no answer, so it may have gone). Nothing is retried.
An execution that is started again (the server stopped mid-send and the sweep handed the action back) finds the
recorded send and settles it from the record, whatever has changed since, without sending again.

**Unsubscribing.** The footer's link is personal: a random token whose SHA-256 hash is kept beside the address's
hash. It opens the bulk email unsubscribe page (`/api/email/unsubscribe/<token>`), which changes nothing until its
button or a mail client's one-click request confirms, and then adds the address to the same suppression list. One
list stops both kinds of email. Support replies, receipts and billing notices are not affected.

**What is kept.** The send ledger (`private.agent_lifecycle_emails`) holds the action, the period key, the template,
the address's SHA-256 hash (as bulk email keeps it), the unsubscribe link's hash, the outcome and SendGrid's message
id. The address and the email's text are never stored, logged or returned by the executor; the action's preview is
the approved text, which names the account and holds no address. Task results and run summaries hold counts and
template names only.

The handler and the action register only when the database declares `platform.agents.lifecycle.v1`, which needs
the Account Manager, the hardening and bulk email. To switch the emails on: apply the two migrations, restart the
Hub, fill in "Mailing address in email footers" in Settings → Email, resume the Account Manager,
leave it in **Observe** for a morning and read its run ("Observe only: 3 customer emails would be proposed …"), then
switch it to **Propose** and press **Run now** on "Customer emails".

### Offers from your menu

The owner chose (2026-11-04) a fixed menu with caps: the Account Manager may offer only what the owner put on the menu, only to
accounts that qualify, at most once per account for each offer and at most each offer's monthly cap
(`supabase/migrations/20261105140000_agent_offers.sql`, feature `platform.agents.offers.v1`).

- **The menu** (`private.agent_offer_menu`, the "Offers the Account Manager may make" panel on the Team screen): a trial extension
  of 1 to 30 days, or one of the owner's own Stripe coupons (valid and in live mode in the billing mirror), for trials of chosen
  products that end within a window of days, with a monthly cap of 1 to 50. One offer is seeded: 14 more trial days for a trial
  that ends within 7 days, at most 10 a month, **switched off**. The owner switches offers on or off, changes a cap or adds an
  offer (it starts switched off) from the Team screen; each change needs a current administrator session and is audited.
- **The daily run** (`accounts.offers`, 08:40 Eastern, shown as "Offers from your menu") reads the switched-on offers with room
  left this month and the live trials that qualify (`private.agent_offer_candidates`: never an address) and proposes
  `offer.apply` actions, one per account a run, within each offer's room, with exactly what changes as the approval card's text.
  In Observe it proposes nothing. An account that had the offer, has a proposal of it open, or whose proposal the owner rejected
  or Stripe refused is not proposed again. Since December 10, 2026 (`20261210200000_owner_test_mailboxes.sql`) our own test accounts
  are never proposed (`private.growth_internal_tenant`: its growth organization is internal, or its live billing contact's address is
  ours by `private.growth_internal_address`); three of the month's ten places had gone to the owner's test trials.
- **Making an offer** needs no owner session. `private.agent_offer_begin` (Hub server only) checks everything again in one
  transaction: for an offer nobody approved, the Account Manager must still be active, on Act and trusted with `offer.apply`
  (its row held for share: `offers_off`); the offer must be switched on (`offer_disabled`); the menu row is held while the cap
  is counted (`cap_reached`, calendar month, Eastern); once per account (`already_offered`); never one of our own test accounts
  (`not_eligible`); and the subscription must still be a
  live trial of that product on that account ending within the offer's window (`not_eligible`). It records the use before Stripe
  is asked. The server then asks Stripe once (`platformBilling.agentOffer`: a later `trial_end` with no proration, or the coupon
  added to the subscription's discounts as Stripe holds them now) with the idempotency key `hub-agent-offer-<action request key>`,
  holding the subscription's row lock (the one the owner's subscription commands take) from reading it until Stripe has answered
  and the mirror is refreshed, and writes a `billing.agent_offer` audit row as the AI assistant. A coupon offer's request is
  recorded on its use before it is sent (`private.agent_offer_request`, first one kept), so a retry sends exactly the same request.
  The answer is recorded with `private.agent_offer_settle`: applied; refused (Stripe said no, or billing is not set up: the place
  under the cap and the account's one offer are given back); or unconfirmed (no answer, or Stripe's idempotency error: it may have
  been applied, so it keeps its place, is never retried on its own, and the owner gets a warning to check the subscription in
  Stripe, also when a restart came before the warning). If recording the answer fails, the `agent_offer_settle_on_completion`
  trigger settles the use from how the action ended, in the same transaction, so a refusal is never left counted. A retry after a
  restart repeats the same Stripe request; a settled use is settled from its record. The `agent.offer` audit row says whether the
  owner approved it or it went automatically.
- **Handing it over** is the "Offers" autonomy step: a supervised week (the owner approves each offer), then the Chief of
  Staff's hourly task adds `offer.apply` to the Account Manager's list. Keep approving takes it back.

The customer sees an extension as a later trial end in their product and billing portal, and a coupon on their next invoice;
the Account Manager sends no separate email about it.

## The Sales Executive

The closer. It works the middle of the sales cycle, where a prospect has written to CareMetric and is deciding whether to try and
then buy: until now every such message got a fixed "I will follow up personally today" note and waited for the owner. It starts
**paused, in Propose** (`20261108180000_sales_executive.sql`, gate `20261108180100_sales_executive_contract.sql`, feature
`platform.agents.sales-executive.v1`), with a daily budget of $3.00 on the Draft tier.

**Answering prospects** (task `sales.reply`, "Answer a prospect"). After the Support Concierge has alerted the owner about a new
message, it asks the database whether the message is a prospect's (`private.sales_handoff`): a CareBase or Intel website lead or a
conversation filed as a sales inquiry, or an email from a growth contact on file whose CareBase or Intel opportunity is still open
(not yet a trial or a customer). Only an email received through the signed provider path binds a growth contact; an address typed
into a chat or a form is a visitor's claim. Billing and closed conversations, Advisors and every other product stay with the
Concierge and the owner, and so does any message with identifiers, one too long to have been read, or one about a cancellation, an
outage, security or a legal matter. While the Sales Executive is paused or in Observe, nothing is handed over and the Concierge
behaves exactly as before.

CareMetric sells without demos or meetings (owner decision 2026-11-08). The Sales Executive gives each prospect what they need to
decide on their own: the product's walkthrough pages, the published help-center guides that match their question (public ones, linked
on help.caremetric.ai), the free trial and a written answer. Asked for a demo or a call, it says so kindly and sends the walkthrough
instead.

**With the account brief (2026-11-17).** While "Give the Sales Executive the account brief" is on (Settings → Customer growth), a growth
prospect's reply is also drafted with the brief's writer part (never its research, so never a leader's name, a fit or the agency's own
standing), which of our emails was answered and whether the agency opened its report, yes or no (`private.sales_growth_context`,
`server/agents/sales/context.mjs`, `sales.6`). The draft must never say or imply that the report was opened (check `mentions_open`, which
lets it through when the prospect said so first) and never state the agency's own share, rank, ratings or patient counts (check
`own_standing`) ([review](AI_WORKFORCE_REVIEW_2026-11-17.md), stage 2).

For a handed-over message it reads the newest message and up to two earlier ones, scrubbed of personal details, and, only while
"Let agents send customer messages to the AI" is on in Settings → AI team and a model key is set, asks the model for a
reading and a draft. The model is given the
product, the prospect's stage, whether CareMetric wrote first, a word limit for the channel and the product's own pages it may link
to, with the fact sheet (`server/agents/content/facts.mjs`) and the sales playbook
(`server/growth/playbook.mjs`) in its cached system prompt. Its method: answer what was asked from the fact sheet (exact plan prices
and the Founders Sale terms when cost comes up), offer one next step (usually the free trial; for a trial, activating a paid plan, with the Founders Sale
applied automatically), ask at most one qualifying question, handle objections the playbook's way, and never pressure. The code then checks the
draft (`server/agents/sales/check.mjs`): only that product's listed prices, no other product's; links only to that product's pages;
no offer of a demo, a call, a meeting or a conversation (declining one is fine); no guarantee, compliance assurance, certification,
named competitor, testimonial, call or demo as a step, voice
AI, trial extension, special pricing, refund, time frame, mention of AI, identifier, name from the message or long quotation; the
fixed vocabulary is rewritten (ALF, surveyor); links may go only to the product's pages and the guides it was given. Product pages in a
passing draft get campaign tags (see "Campaign tags on product links"); help-center guides do not. A draft that passes
and goes back by email or chat is proposed as a `communication.answer` (the session-less path the Concierge's support answers use, with
the same database checks); by text message it is a `communication.reply`. The owner gets one email per draft (at most 20 a day). The
**Sales answers** autonomy step (off) hands answers over after a supervised week: they then go out on their own, authored as the
CareMetric AI Assistant, and the owner's email says it answered. Replies by text message and the fixed acknowledgment always wait.

When prospect text may not go to the model, or the model is unavailable, over budget, abstains or its draft fails a check, a first
message gets the same fixed sales acknowledgment the Concierge would have offered ("We have your request and will reply here with the
information you need": it promises no personal follow-up). A message the model reads as carrying identifiers
gets the fixed notice asking to resend without them. A request not to be contacted, a "no", a wrong person, a negotiation, a contract
or security question, a cancellation or anything the fact sheet does not answer is left to the owner (the alert already went out).
Nothing the prospect wrote is kept in the task, the run or the owner's email.

**Weekly pipeline review** (task `sales.review`, "Weekly pipeline review", daily at 07:45 Eastern, sent once a week). It reads every
page of the growth pipeline, leaves out internal organizations and emails the owner, per product, how many prospects, conversations,
trials and customers there are, what moved this week (replies, trials started, new paying customers), and which deals
need the owner now: a trial that ended with no decision or ends within a week without first value, a prospect who said yes in the
last two weeks but has no trial, an overdue next step or a conversation with no movement for two weeks, and a qualified prospect whose
contact waits for the owner's review on Growth. A qualified prospect with no contact yet, or one that may not be written to, is the
Marketing Manager's people finder's work: it is counted ("Qualified, the Marketing Manager still finding someone to write to") and
never listed as needing the owner, here or in the Monday scorecard's "deals waiting on you" (December 10, 2026: 62 of its 64 were
such prospects, while Hub cold email was off). The stored body carries counts only; organization names travel in the email's blocks.
It uses no model.

**To switch it on:** apply the two migrations, restart the Hub so it reads the feature, then resume the Sales Executive on
**AI team** in **Propose** and press **Run now** on "Weekly pipeline review". Prospect replies are drafted only with
"Let agents send customer messages to the AI" switched on in Settings → AI team and `ANTHROPIC_API_KEY` set in Railway.
`npm test -- server/agents/sales` runs its unit tests and `node server/agents-sales-integration.mjs` (with `HUB_TEST_DATABASE_URL`
on a local Supabase) checks the hand-off through the real server role.

## The Social Media Manager

Runs CareMetric's Facebook Page, Instagram professional account, LinkedIn Company Page and the Meta and LinkedIn ad accounts for
engagement (LinkedIn posts are emailed to the owner to paste until LinkedIn is connected). It starts **paused, in Propose**, trusted with
nothing. Its five tasks:

- `social.plan` ("Weekly social plan"): drafts and proposes a week of posts.
- `social.inbox` and `social.interaction` ("Look for new comments and messages", "Answer a comment or message").
- `social.ads` ("Daily ad review"): proposes pausing losers, new copy and measured budget increases.
- `social.report` ("Weekly social report").

Its six action kinds are `social.post`, `social.reply`, `social.moderate`, `social.ad_pause`, `social.ad_create` and
`social.ad_budget`. Three autonomy steps, all off, hand over posts, replies (with hiding spam) and ad tuning (pausing and new ads inside
existing budgets). A budget change is never automatic: the database refuses an automatically approved one and so does the executor.
Nor is deleting a LinkedIn comment (LinkedIn has no "hide"): the executor refuses an automatically approved deletion, and once replies
are handed over such a comment is left for the owner. Two later steps, held until the owner switches them, hand over the monthly
campaigns (launched live within the owner's monthly number) and the posts for the founder's own LinkedIn profile (see
[Four more hand-overs](#four-more-hand-overs-owner-decision-2026-11-15)); an existing ad set's budget is still never raised on its own.
Comments and messages reach the model only while "Let agents send customer messages to the AI" is on in Settings → AI team,
and no other person's words are stored. Setup,
the ad rules, the checks and the Meta and LinkedIn permissions are in [Social media](SOCIAL_MEDIA.md).

**Reach** (`platform.agents.reach.v1`, [team review, November 17](AI_WORKFORCE_REVIEW_2026-11-17_TEAM.md), stage 6):
- Each post carries its own `utm_content` (an approved creative's id, or `post-<week>-<platform>-<n>`), and the weekly plan is told
  which recent posts brought website leads. The weekly report counts those leads and the comments read as interest.
- Intel's call to action in posts and replies is its free county report (since 2026-11-19: any state and county, emailed as a PDF, for
  every kind of organization), never the trial first.
- A Facebook post with an approved image goes out as a photo whose caption carries the tagged link.
- While LinkedIn refuses the team, its posts are emailed to paste instead of queued to fail, and a LinkedIn post refused at
  publishing is emailed to paste, link included.
- An interested or pricing comment or message is recorded once (no words) and the owner is told with its link. It is not a lead: a
  comment carries no email address. With **Settings → Social media → Read and answer comments on ads** on, comments on running Meta
  ads are read too (at most five ads' posts); LinkedIn ad comments are not read. When Meta refuses or fails the ads read, only those
  ad comments wait for the next run: the Page's comments, Messenger and Instagram are still read.
- New paid campaigns on Meta, LinkedIn and Google are limited to the roster's states (Settings → Customer growth → States to prospect
  in), each found through the platform's own location lookup; a state it cannot name stops the launch and the owner is told. A launch
  that fell back to a paused campaign with no ad no longer takes the month's flight. LinkedIn's ad account is read once a day.

## The Creative Director

Turns marketing plans (the Social Media Manager's weekly plan, the Marketing Manager's approved content briefs and the owner's own briefs on
the **Creative** screen, `/admin/creative`) into finished ad creative: images for Meta, LinkedIn, Google display and YouTube rendered with
satori and resvg (no browser), and 6, 15, 30 and 45 to 60 second videos in 1:1, 4:5 and 9:16, drawn frame by frame and stitched with
ffmpeg-static (or made by HeyGen when Settings → Creative → "How videos are made" says HeyGen and `HUB_HEYGEN_API_KEY` is set). It starts **paused, in
Propose**, with a $5.00 daily budget on the quality tier (concepts and final copy) and writes variants on the draft tier
(`20261109200000_creative_director.sql`, gate `20261109200100_creative_director_contract.sql`, feature `platform.agents.creative.v1`; the budget
was $3.00 until `20261209150000_creative_director_budget.sql`, owner decision of December 9, 2026). Change it on the AI team page.
Its work registers when that feature is declared and runs while **Settings → Creative → Turn on the Creative Director** is on (read on each
run, so a change applies within a minute).

- `creative.plan` (08:30, and whenever the weekly social plan is written), `creative.request` (per brief), `creative.render` (every 10
  minutes, at most Settings → Creative → "Most renders a day", default 40), `creative.refresh` (09:30 once a week) and `creative.report` (09:45
  once a week).
- A brief of the week's posts is opened only while the approved, unused feed images ready for a platform cover less than Settings →
  Creative → "Weeks of creative to keep ready" (default 2) weeks of that platform's planned posts; ads, the owner's briefs, revisions and
  refreshes are always made (since December 10, 2026: in the two weeks before, 183 assets were made and 10 went live).
- A variant a text check blocks goes back to the model once with the checks' own words for what it failed; the rewrite is kept only if it
  passes, else the first result stands (since December 10, 2026).
- An image the image review could not look at because the budget was spent goes back to the render queue instead of being blocked, and
  no new render starts until the next budget day; images blocked for this before then go back once (since December 10, 2026:
  `20261210160000_creative_review_retry.sql`).
- Every asset passes the code's compliance checks (no PHI or named patients, Meta's personal-attributes rule, no unsubstantiated claims
  unless in the fact source, no implied CMS or government endorsement, offers and prices matching billing, exact brand and product names,
  the brand kit's banned phrases and disclaimers, WCAG AA contrast, captions on video, a text-heavy warning, the platform's own limits). A
  blocked asset is never shown to the owner.
- Three action kinds: `creative.asset` (passed every check), `creative.asset_review` (passed with warnings: never automatic) and
  `creative.retire`. Approving hands the asset to the Social Media Manager, whose posts and new ads use approved creative before anything
  else; a rejection note becomes a revision brief. Two autonomy steps, both off: **Creative approvals** and **Retiring tired creative**.
- The morning brief carries a Creative line (counts and the strongest learning).
- With `platform.agents.reach.v1`, `creative.plan` first emails the owner, once a day, the images waiting with a warning whose proposal
  expires within two days, so none lapses unseen. A social post that uses an approved image carries its id as `utm_content`, so the
  image's lead learning counts the post's leads.

Formats, rules, rendering, learning and setup: [Creative Director](CREATIVE_DIRECTOR.md).

## The Content Marketer

Writes the help center's public articles, one a week, for the owner to approve, and once a month drafts outreach for the
owner to send personally. CareMetric has no blog or articles written for search; these articles are what search engines and AI
assistants can now find at `https://help.caremetric.ai/help/articles/<address>`. Articles about CareMetric Intel live on Intel's
own website, at `https://www.caremetricintel.com/resources/<address>`, which reads them from the Hub's public article feed (see
"Intel's articles on Intel's website" below), so they build search credit for the site that sells Intel. Every claim comes from the fact sheet,
[GTM_FACTS.md](GTM_FACTS.md) (machine copy `server/agents/content/facts.mjs`), and nothing is published without the owner's
approval. No customer text ever reaches the model: the only thing the inbox contributes is a count of conversations.

**Topics.** A curated backlog in code (`server/agents/content/topics.mjs`): Pennsylvania personal care home and ALF regulations
under 55 Pa. Code Chapters 2600 and 2800 (how the two licenses differ, surveyor visits, annual inspection records, staff
training hours, fire drills, reportable incidents, medication administration training, resident rights notices, emergency
preparedness), Intel topics (home health referral marketing, county market data, hospice relationship plans) and Advisors
topics (reviewing a personal care home or ALF before buying it, outside survey-readiness reviews). Each topic names its
product (the article is published under it), its reader, its angle, the official sources it may cite and the facts it may
state; every regulation fact was read from the cited section of the Pennsylvania Code on 2026-11-03. A topic is never written
twice: not while an article for it is published or waiting for the owner, and not for 90 days after the owner rejects one (an
expired or failed proposal may be tried again). Among the rest, priority leads; products whose inbox conversations were busiest
in the last 90 days (counted by product and inquiry type, never read) come next; the product of the last article steps back.

With `platform.agents.reach.v1` ([team review, November 17](AI_WORKFORCE_REVIEW_2026-11-17_TEAM.md), stage 6): every Intel
article's suggested pages start with the free county report; Search Console's recent queries (the SEO Analyst's properties) nudge a
topic whose keywords people search; a topic published more than a quarter ago is written again, afresh, under the quarter's own
address (`<address>-2027-q1`). With **Settings → AI team → Write articles about the roster's counties** on, the twelve counties with
the most roster agencies are topics too, named from Intel's county list: what an agency there should look at in its market, with no
figure, linking to the county report.

**What the model is asked for** (`prompt.mjs`, prompt version `content.1`, draft tier): one object with a title, an address
(slug), a meta description, a summary, an outline, the body in Markdown, questions and answers, internal links (ids of the
products' real public pages, never addresses) and citations (addresses from the topic's official sources). The system prompt is
the instructions and the fact sheet, a constant that is cached.

**What the code checks** (`validate.mjs`). Lengths and shapes (title, address, description, summary, outline, body of 1,200 to
4,200 characters in three to eight sections, two to four questions, one to three links); citations only as https addresses on
the allowed hosts (pa.gov and its subdomains such as dhs.pa.gov, pacodeandbulletin.gov, palegis.us, cms.gov and census.gov for
Intel's topics, and the company's own sites) and only to the curated sources, and at least one for a regulation; any other link
in the body, HTML, images or tables; a price, percentage or number with a unit that neither the fact sheet nor the topic's facts
state; a guarantee; a legal or compliance assurance ("ensures compliance", "pass your inspection", survey-proof, avoiding all
citations); a certification or endorsement claim; AI that uses voice or the phone; a call or a demo as a step; a named
competitor; a testimonial; "prove" or "proof" about CareBase; personal or health information, an email address other than
hello@ or support@caremetric.ai, or a phone number; and a claim to be an AI. Assisted Living Residence and ALR become Assisted
Living Facility and ALF, and an auditor or a state audit becomes a surveyor or an inspection; an auditor of another kind (a
financial auditor) cannot be rewritten and rejects the draft. Regulation articles end with a fixed line: general information,
not legal advice. A draft that fails is written once more in the same task, told only which checks it failed (never its own
text); when the second draft fails too, nothing is proposed, and the task's result (`reasons`, `firstReasons`) and the two runs'
summaries name the checks (`compliance_assurance, unlisted_number`), never the draft. A second draft that passes is proposed
as usual, with `revised: true` in the result. A topic whose two drafts both failed steps aside for four weeks
(`checkFailureCoolOffDays`, read from `private.agent_content_state`'s `checkFailures`,
`20261210210000_content_check_failures.sql`) while any other topic can be written, unless an article of it was proposed since:
before December 10, 2026 the same topic was drafted on four writing days running (November 27 to December 8) and nothing was
offered from November 24 on.

**What the owner approves.** A `content.publish` action ("Publish a help article") whose preview is the whole article: the
address it will live at (for an Intel article, its address on Intel's website, then its help-center copy), the product, the
title and the description, then the Markdown exactly as it will be published (the summary, the body, the questions and answers,
the sources, the links and, for a regulation, the disclaimer; every product page in it carries the Content Marketer's campaign
tags, the cited sources none). It must fit the
6,000 characters an action's preview holds, so articles are compact (about 300 to 600 words of body).

**How approval publishes.** Approving runs the executor at once; it needs no owner session and no model. It checks the stored
article once more, then `private.agent_content_publish` publishes the action's own stored input, never anything the server hands
it: a content item whose key is the address, owned by the topic's product and the "CareMetric Marketing" team and created by the
CareMetric AI Assistant profile; revision 1, approved by the owner at the moment they decided; a publication to the product for
every visitor (`public`, audience `all`); and an audit event `content.published`. The article then appears in the help center,
at its own address as HTML (see "Public articles for crawlers" below) and in the sitemap; an Intel article also appears on
Intel's website and is left out of the Hub's sitemap. Publishing is idempotent by address:
an execution started again finds the article and writes nothing new (`already_published`). An article is published only with
the owner's approval: one approved on its own (an agent on Act with the kind listed) is refused (`approval_required`). The
other outcomes the Team screen explains: `slug_taken` (another article already uses the address), `product_unavailable`,
`invalid_article` (the stored article fails a rule that changed since) and `publish_failed`.

**Intel's articles on Intel's website.** An article published for CareMetric Intel alone is served by Intel's website at
`https://www.caremetricintel.com/resources/<address>` (the origin is `intelArticleOrigin`, next to `productPages` in
`server/agents/content/facts.mjs`). Intel reads it from the Hub's public article feed, `GET /api/public/articles?product=caremetric-intel`
and `GET /api/public/articles/<address>?product=caremetric-intel` (`server/public-articles.mjs`; shape, caching and what is never
returned in [API.md](API.md), "Public article feed"): published, public articles for every visitor, with their title,
description, Markdown and its parts (summary, body, questions and answers, sources, links), revision and times, never a draft or
an internal field. The help center keeps showing the article at its own address, but its canonical link, Open Graph address
and structured data name Intel's address, and it is left out of the Hub's sitemap. The preview the owner approves, the task's
result (`url`) and the publication's result (`url`, with the help-center copy in `helpUrl`) all name Intel's address. The feed,
the canonical link and the sitemap change all start together, once the database declares `content.public-articles.v1` (apply
`20261109130000_public_articles.sql` and `20261109130100_public_articles_contract.sql`, then restart the Hub); until then the
help center stays every article's home. Apply them when Intel's website is ready to serve `/resources/<address>` from the
feed, so a canonical link never points at an address that does not answer.

**Public articles for crawlers.** The help center is a single-page app, so the Hub server answers `/help/articles/<content key>`
itself (`server/help-center.mjs`) for every public, published article, the Content Marketer's and the ones already there: real
HTML with the title, description, canonical address, Open Graph tags, an Article in JSON-LD and the body rendered from Markdown
by `src/lib/markdown.ts`, which escapes everything and keeps only https and same-site links, inside the app's own page so the
app takes over. Its canonical address is the help center's, except for an Intel article (above). It also serves
`/sitemap.xml` (the help center, the learning library and every public article whose canonical address is the help center's) and
`/robots.txt`. The articles are the ones an anonymous visitor's app reads, cached for five minutes; the security headers and
Content Security Policy are unchanged. The help center's list links each public article to its address.

**The outreach drafts** (`content.outreach`, "Monthly outreach drafts", `outreach.mjs`). Once a month the model drafts up to five
listing descriptions for software directories (Capterra, G2, GetApp, Software Advice; CareBase and Intel) and up to five short
partnership pitches (state and regional provider associations, senior-care consultants, pharmacy and therapy partners,
compliance trainers), from the fact sheet. Each draft gets the same checks as an article (and no markup or links, only the
company's own domains; an address with a query passes only as a campaign-tagged product page); one that fails is left out and only
the name of the check is kept. Under each draft the email gives the product's home page with campaign tags to use with it (a
listing's website field, a pitch's link). The ones that pass go to the owner in
one email, word for word, to adjust and send personally. Nothing is sent to anyone else. The stored copy of the alert (shown on
the Team screen) holds counts only; the drafts travel only in the email.

**When it runs.** `content.weekly` ("Weekly help article") fires every morning at 07:45 Eastern and writes on Tuesdays and Fridays
(read from the task's due time, so a Tuesday's work put off by the budget still runs the next day; a Tuesday that was missed, or
whose draft failed its checks, costs three days instead of the week). The backlog holds 13 CareMetric Intel topics. `content.outreach` fires every morning at
08:05 Eastern and writes once a month, from the first Wednesday on, under the month's alert key, so a server that was down that
day writes on its next run and a month is sent once (a delivery that failed is tried again on a later day, up to the notifier's
three tries). **Run now** works on any day and always writes. While an article waits for the owner, the weekly schedule waits too.

**Cost and budget.** One draft-tier call per article (up to 8,000 output tokens; the runtime reserves about 14 cents before the
call and books what it actually used, typically a few cents) and one per month for outreach (about 10 cents reserved). The seeded
budget is $1.50 a day. A used-up budget puts the task off to the next Eastern day. In
**Observe** the agent writes nothing, because it could not propose what it wrote.

**Switching it on.** Apply the two migrations below, restart the Hub so it reads `platform.agents.content.v1`, make sure
`ANTHROPIC_API_KEY` is set (the tasks register only with a key), then resume the Content Marketer on **AI team** (it starts in
**Propose**) and press **Run now** on "Weekly help article". The proposal appears under "Waiting for you" within a minute.

**Turning it off.** Pause the Content Marketer on **AI team**: nothing more is drafted or emailed, and proposals already waiting
can still be rejected (or are left to expire after seven days). Removing `ANTHROPIC_API_KEY` stops both tasks as well. To take a
published article down, retire it: `update hub.content_items set status = 'retired', retired_at = now() where content_key =
'<address>';`. It leaves the help center, the sitemap and its address (which then answers 404) within five minutes.

### Publishing on its own

With `platform.agents.content-autopublish.v1` (`supabase/migrations/20261105130000_content_autopublish.sql`), an article approved
automatically is published too, but only while the owner has handed article publishing over: `private.agent_content_publish`
checks, at publication, that the Content Marketer is active, on Act and trusted with `content.publish` (the articles autonomy
step adds it), and otherwise answers `approval_required` as before. The executor still re-checks every article against the
content rules first. An article published this way records the AI assistant as its approver and says `approval: automatic` in
its revision variables and its audit row; the owner's own approvals are unchanged. The fact sheet the checks read
(`server/agents/content/facts.mjs`, `docs/GTM_FACTS.md`) is what keeps automatic articles accurate: confirm it before the
articles step switches.

## What each product does

The fact sheet keeps prices, offers and who each product is for. What each product **does**, and why it matters, comes from the products'
own published pages, kept in `server/agents/content/features.mjs` (`intel-features.json`, `carebase-features.json`):

- **CareMetric Intel**: all 129 features on https://www.caremetricintel.com/features, by area, with the plan or role each needs; why each
  part matters; the data behind it (providers, facilities, Medicare use and share, demographics, payers and Medicare Advantage, community
  need, competitors, and the organization's own results), each with its sources, the decision it helps make and its limit; each care
  setting the site describes, without treating active marketing segments as product eligibility; the manager view; the questions and answers; the caveats.
- **CareMetric CareBase**: all 112 capabilities on https://cmcarebase.com/features, by area, with the plan or add-on each area needs; why
  it matters and the tools that set it apart; the newest tools; a resident's record from inquiry to move-out; what each role sees and
  does; before and with CareBase; each chapter's requirements; the questions and answers from /faq; the caveats.

Every request about a product carries that product's catalog as its own cached block after the prompt: the Creative Director's concept
and variants, the Content Marketer's articles and monthly outreach, the Sales Executive's answers, and the Social Media Manager's weekly
plan, ad copy and replies (a request about both products carries both). Each prompt says how to use it: name the feature that answers the
reader and why it matters, stay inside what the catalog says (plan and module labels), never present Medicare data as confirmed referrals or call Intel's data public (the fact sheet's `dataMention`, refused in code as `public_data` on every surface),
a tool as making anyone compliant or survey-ready, or a readiness score as a prediction, never promise savings, and quote none of its
percentages. Each agent's checks allow the numbers a catalog states for text about its own product only; a catalog vouches for no claim.
Prompt versions (as of December 5, 2026): `content.5`, `outreach.6`, `sales.11`, `social-plan.15`, `social-ads.9`, `social-reply.7`,
`creative-concept.15`, `creative-variants.15`, `creative-vision.2`, `google-search.2`, `research.1`, `brief.4`, the growth writer's `growth.28`
(`growth.28-r` for its one repair pass, `growth.28-c` for the rewrite its reader asks for and `growth.28-mN` when it writes with the
owner-approved memo N; a first cold email asks for one thing and connects the supported reason to one useful planning decision,
`server/growth/reason-now.mjs`), the first email's reader `critic.8`, `growth-fit.3`, `sales-playbook.11` and the strategist's
`strategist.6`. Every writer's prompt also carries the fact sheet's own version (`factsVersion`, `2026-12-08.3`), which since that date
ends with the reader's world ([GTM_FACTS.md](GTM_FACTS.md#the-readers-world)).

**The bigger picture, the founder and plain words (owner direction 2026-11-12).** Every writer on the team reads the fact sheet, so the
owner's direction lives there (`server/agents/content/facts.mjs`, docs/GTM_FACTS.md):

- **CareMetric Intel is a whole marketing workspace, and email is never the point of it.** The fact sheet gives Intel's bigger picture,
  everything it does in each of the eleven areas its features page publishes, who uses it and for what, and "How to present it": never
  describe Intel as an email tool, never lead with emailing referral sources, never make email the whole subject of anything, and cover
  the whole range across the team's work. Intel is not a compliance product either (owner direction 2026-11-14): its expense tracking
  is a small part of the workspace, and nothing leads with compliance, the Stark limit or expenses. The catalog guidance says the same,
  the Creative Director never leads a brief with the email campaigns or expenses pillar, and the sales playbook's value points name the
  whole workspace.
- **The founder's story.** The fact sheet carries the founder's story in the owner's own words. Prospect outreach (the Marketing Manager)
  and the Content Marketer's partnership pitches are written in the founder's first person, touch 1 tells the story in one or two
  sentences, and prospect outreach is signed with the founder's name and title. The story is told only about Intel, with no results,
  agency name or numbers.
- **How everything must read.** The fact sheet opens with plain-language rules: everyday words, concrete statements, complete short
  sentences, no buzzwords, no strings of fragments, and headlines that make sense on their own. The Creative Director's `plain_language`
  rule, the Social Media Manager's checks and the growth writer's checks refuse an empty buzzword, a string of one- or two-word fragments
  or a sentence over 30 words (`unclearCopy` in `server/agents/content/validate.mjs`).

Intel's compact homepage now links to `/platform`, `/solutions`, `/data` and `/faq`; the refresh reads those live pages alongside `/` and `/features`.
`npm run refresh:features` rebuilds both catalogs from the live pages and `npm run refresh:features -- --check` says whether they have
changed. Other products' names are written generically (the EMR vendors Intel names for its CSV imports), and the CareBase FAQ's sentences
about demos and sales calls are left out, because the team offers neither; each catalog lists its edits. Prices are never taken from the
pages: they stay the fact sheet's.

## Campaign tags on product links

Every link to one of the company's product pages that an agent puts in front of a person carries utm_source, utm_medium and
utm_campaign (and sometimes utm_content), so a lead shows which agent and channel produced it: the product sites and Intel record the
tags with the lead, the Hub keeps them in `private.leads` and the Growth Manager's weekly report groups leads by source and campaign.
One helper does it, `server/agents/links.mjs` (`taggedUrl`, `tagLinks`, `untaggedUrl`), and one table names every value:

| Who and where | utm_source | utm_medium | utm_campaign | utm_content |
| --- | --- | --- | --- | --- |
| Marketing Manager outreach email | caremetric | email | growth-<product>-touch<n> | |
| Account Manager customer email (growth plays) | caremetric | email | account-<product>-<moment> | |
| Sales Executive answer | caremetric | email, chat or sms | sales-<product> | |
| Social Media Manager post, reply | facebook, instagram or linkedin | social | social-<product> | post, reply |
| Social Media Manager ad | facebook (Meta ads) or linkedin | paid_social | social-<product> | ad |
| Content Marketer article | help_center | article | content-<product> | |
| Monthly outreach: directory listing | the directory (capterra, g2, getapp, software-advice) | directory | outreach-<product> | |
| Monthly outreach: partner pitch | caremetric | email | outreach-<product> | the kind of partner |

`<product>` is carebase, intel or advisors. Values are short and lowercase (letters, digits, "-" and "_", at most 40 characters) and
never hold a name, an address or anything about a person.

- **Only product pages are tagged:** an address that is exactly one of `productPages` in `server/agents/content/facts.mjs`. Citations,
  help-center links (the help center's own guides and the apps' in-app help) and unsubscribe links are never tagged (and no message
  carries a booking link any more), and neither are the fixed sign-off lines under an email (the product's website), so an approved customer email's wording
  and its hash are unchanged.
- **Tags are added by code after the checks,** never written by the model; tags the model wrote itself are replaced with the agent's
  own. The tagged text is what the owner approves and what is sent.
- **Every link check reads tags strictly** (`untaggedUrl`): a tagged address counts as a page only when its query is nothing but
  utm_source, utm_medium, utm_campaign and utm_content, each once and each a valid value, and the address without them is exactly a page
  the check already allows. Any other parameter, an encoded character, an "@", a tag on another host or path, or a malformed tag fails
  the check as an unknown link. Length limits on social text count the page's own address, so tags never push a post over.
- A Sales Executive answer by text message keeps its link untagged when the tags would not fit in one message.
- The Support Concierge's drafted answers may contain no link at all (`server/agents/concierge/draft.mjs`), so they carry no tags.
- The Account Manager's fixed customer emails (welcome, setup nudge, trial check-in, testimonial ask) link only to the product's
  in-app help, which is not tagged (they no longer offer a booking page); its growth plays (onboarding, activation, trial and the others drafted by
  `server/growth/draft.mjs`) are.

## Boundary

- Every table has row level security and **no** privilege for any browser, service or server role.
- The Hub server reaches them only through `private.agent_*` security definer operations. Each
  refuses every session user except `hub_app_server`.
- The owner reads and decides through `hub.*` operations that authorize the current SMS
  administrator session themselves: reads need the administrator session, changes need the
  command session (under eight hours old). A signed-out or lapsed session fails closed.
- `20261102120100_agent_control_plane_contract.sql` refuses to declare `platform.agents.v1`
  if any of the above has drifted. A function that lost its `search_path` setting
  (`ALTER FUNCTION ... RESET search_path` leaves it null) slipped through that gate's negated test, so
  `20261102180100_agent_hardening_contract.sql` repeats every check, for every operation and helper of
  the control plane, the probes and the brief, in a form that fails closed, and declares
  `platform.agents.hardening.v1`.
- `20261103130100_agent_growth_contract.sql` declares `platform.agents.growth.v1` only when the leads table is still closed
  and has its `growth_seen_at` column, every Growth Manager operation (and the conversation snapshot it extends) is a security
  definer with a pinned empty search path, executable by `hub_app_server` alone and refusing every other session user, its
  helpers are executable by no role, and the agent, its three schedules and the lead form check exist. Every test fails closed.

- `20261109120100_monday_scorecard_contract.sql` declares `platform.agents.scorecard.v1` only when the scorecard setting is one row
  closed to every role, `private.agent_individual_reports` and `private.agent_scorecard_facts` are security definers with a pinned
  empty search path executable by `hub_app_server` alone and refusing every other session user, their helpers are executable by no
  role, `hub.get_scorecard_settings` and `hub.set_individual_reports` authorize the owner's session themselves and are closed to
  anonymous callers, and the Chief of Staff has its 07:50 schedule. Every test fails closed.

- `20261117170100_weekly_strategist_contract.sql` declares `platform.agents.strategist.v1` only after the settings, scorecard, address
  check and account brief features are declared, `agents.strategist` is a flag, the notes table has row level security and is closed
  to every role, the funnel helper is executable by no role, `private.growth_strategy_facts`, `private.agent_strategy_save` and
  `private.agent_strategy_note` are security definers with a pinned empty search path executable by `hub_app_server` alone, the funnel
  excludes internal organizations, counts only suppressed bounces and reads Intel only, and `strategy.weekly` is scheduled before the
  scorecard. Every test fails closed.
- `20261206120100_strategist_instantly_contract.sql` declares `platform.agents.strategist-instantly.v1` only after the strategist and
  support truth features are declared and the strategist's notes accept `instantlySent`, `instantlyReplies` and `instantlyBounceRate`
  as the figure to watch. Until then the server reads no Instantly figures for the strategist and never names one to watch.

## Hardening

`20261102180000_agent_hardening.sql` closes the findings of the review of the first migrations. It adds no
capability, and every signature that existed stays (as a thin wrapper), so a server built before it keeps
working. The Hub server uses the new operations only when the database declares
`platform.agents.hardening.v1`, which it reads once at start; deploy it before or after the migration.

- **A stale worker cannot touch a reclaimed task.** `agent_task_heartbeat` and `agent_task_finish` take the
  attempt number the task was claimed under (`task.attempts`). A task whose lease ran out and was handed out
  again ignores the first worker's heartbeat and finish; the current status comes back.
- **Cancelling rejects what was approved but not started**, not only the undecided proposals. An action
  already being carried out is left alone, because it may be mid-send and its own report settles it. The ready
  and start operations also ignore an action whose task was cancelled.
- **One lock order.** Proposing, cancelling, deciding and settling an execution lock the task first and the
  action second, so none of them can wait on another. The housekeeping sweep locks the tasks of the proposals
  it is about to expire first too, so expiring a task's last open proposal cannot deadlock with the owner's
  decision on it. A proposal that arrives while a cancellation is in flight waits for it and is then refused.
- **Executions are numbered.** `agent_action_execution` reports `execution`, and `agent_action_executed` and
  `agent_action_release` must quote it, so a worker whose execution the sweep reset cannot settle the next
  start. Release hands back an execution that never began its work (the owner's session had lapsed) to the state
  it was approved in.
- **The ready list can be narrowed by kind before it is limited** (`kinds`, `excludeKinds`), so waiting
  replies cannot hide an incident record behind them.
- **A retried alert has its own clock** (`attempted_at`), so the sweep for deliveries nobody settled no longer
  marks a fresh retry unknown.
- **A session task asked to retry waits for its backoff**, in the list that offers it and in the claim, so a
  second press of the button that listed it earlier cannot run it before then. A schedule skips a task still
  waiting for approval instead of firing a second one beside it.
- **The conversation snapshot says what became of a reply** recorded under the request key it is asked about
  (`ownReplyDelivery`: pending, sent, failed or unknown, else null), so a reply whose execution stopped before
  it was settled can be settled on replay instead of being judged against a thread that has since moved on.
- **A relapse is flapping** when its first failed check came within half an hour of the last recovery.
- **The brief** counts incidents from the probe tasks (which exist whether or not the on-call agent records
  actions) on the day the incident began or closed, and treats an urgent alert as undelivered only when no
  channel of it, whenever it was sent, reached the owner.
- **Pause means pause** (`platform.agents.pause-and-ceiling.v1`, `20261210120000_pause_and_ceiling.sql`, AI workforce review
  of 2026-12-09). While an agent is paused, nothing it was trusted to do on its own is listed or started: `agent_actions_ready`
  and `agent_action_execution` hold an action nobody decided by hand until the agent is resumed, so a customer email, offer or
  support answer approved automatically no longer goes out after you press Pause. What you approved yourself still runs. Moving
  an agent off Act stops new automatic approvals; one approved before the move still runs unless its kind checks the hand-over
  again when it is carried out (posts, replies and ads do).
- **A replaced attempt proposes nothing** (review of 2026-11-29, R5). The scheduler runs each handler as the attempt its task was
  claimed under (`server/agents/task-context.mjs`), and a proposal from inside it quotes that attempt
  (`agent_action_propose_current`). A handler that timed out and kept running after its task was handed out again is refused.

## Operations

Server (`hub_app_server` only): `agent_schedule_fire`, `agent_maintenance`, `agent_task_enqueue`,
`agent_task_claim` (lease based, with crash recovery), `agent_task_heartbeat`, `agent_task_finish`,
`agent_session_tasks`, `agent_session_task_claim`, `agent_run_start`, `agent_run_finish`,
`agent_budget`, `agent_team_budget`, `agent_action_propose`, `agent_action_propose_current`, `agent_actions_ready`, `agent_action_execution`,
`agent_action_executed`, `agent_action_release`, `agent_notify_begin`, `agent_notify_finish`, `owner_contact`, `agent_probe_record`, `agent_brief_facts`,
`agent_concierge_pending`, `agent_communication_snapshot`, `agent_notification_count`, `agent_accounts_snapshot`,
`agent_growth_pending`, `agent_growth_lead`, `agent_growth_mark_seen`, `agent_growth_unanswered`, `agent_growth_facts`,
`agent_lead_probe_seen`,
`agent_lifecycle_snapshot`, `agent_lifecycle_begin_send`, `agent_lifecycle_finish_send`,
`agent_content_state`, `agent_content_publish`, `agent_individual_reports`, `agent_scorecard_facts`, `agent_tasks_prune`.

Owner (current administrator session): `get_agent_team`, `list_agent_activity`,
`list_audit_events` (reads) and `set_agent_status`, `set_agent_autonomy`, `set_agent_budget`,
`decide_agent_action`, `request_agent_task`, `cancel_agent_task` (changes), and `get_scorecard_settings` (read) and
`set_individual_reports` (change) for the Monday scorecard.

## What runs on the server

`server/agents/` is wired into `server/main.mjs` as one timer, once a minute (`team.tick()`):

1. **Housekeeping**: expired proposals, executions the server never finished, session tasks that lost
   their lease, tasks waiting on approval that have nothing left open, notifications never settled. Every ten minutes it reads
   the team's month for the budget notices (below), and once an hour it removes old scheduled tasks: up to 500 that finished
   done over 45 days ago, cost nothing and left nothing that names them (no action, reservation, notice or creative). Spend
   history is never removed, and the Monday scorecard reads at most 35 days.
2. **Fire schedules**: due schedules of active agents become tasks, but only for task kinds that have a
   handler in this server. A schedule for a kind with no handler stays due, so a schedule seeded ahead of
   its code never fires tasks nobody can run.
3. **Claim and run**: up to three tasks under a ten-minute lease, extended every minute while a handler
   works. A handler that does not finish in ten minutes is stopped (four until December 2, 2026, when calls were given room to
   reason), and so is one whose task the owner
   cancelled or another worker took over: the heartbeat tells the worker the task is no longer its own, and the
   handler's signal is aborted so it stops sending alerts or making model calls. A failure is retried after five,
   ten, twenty and then thirty minutes; an error that is not a provider outage stops after the third
   attempt, and the database fails any task after five.
4. **Carry out actions**: approved and auto-approved actions run through their executor, once.

A handler is `async (task, { signal }) => { status?, result?, errorCode?, retryAt? }`; a status of
`awaiting_approval` leaves the task waiting for the owner. Logs name the task, the agent, the kind and an
error code, never an error message. Whether the scheduler runs and where it emails the owner are settings:
Settings → AI team → "Run the AI team" and "Your email for alerts and the daily summary"; the Team screen shows
whether both are set. They replaced the `HUB_AGENTS_ENABLED` and `HUB_OWNER_EMAIL` variables, which the Hub copies in
once on its first start after the settings migration and which can then be deleted. Every other switch and address in
this document is a setting too; only keys and tokens stay in Railway (see [Settings](SETTINGS.md)).

**Owner alerts** are recorded before they are sent, under a dedupe key, so a retried task never texts or
emails twice. An urgent item goes by text (to the administrator's verified number, through the Hub's
Twilio settings) and by email; everything else by email. A channel that is not configured is recorded as
suppressed instead of failing the task. Each channel ends as sent, failed, unknown or suppressed. Failed means
nothing reached you (a provider refusal, or a text whose number could not be looked up) and is retried; unknown
means the provider was given the message and then errored, so it may have gone and is never resent. Alert text
carries counts, names and references, never inbound customer text.

**The Hub cannot watch itself.** A probe that runs inside the Hub reports a database or network problem
from the Hub's point of view, but nothing inside a stopped process can notice that it stopped. Keep one
external check on `GET /api/health` (an uptime monitor, or a scheduled workflow that opens an issue). Its answer also
says when the AI team's scheduler last finished a tick (`schedulerLastRanAt`, absent before the first one), so the same
monitor can alert when that is more than a few minutes old; the check never answers 503 for a late tick.

## Budgets

Each agent has a daily budget in cents; the day runs midnight to midnight Eastern. Model calls
are checked against it where the tokens are spent, so a budget that is used up stops that agent's
model calls until the next day without holding back model-free work such as health probes.
The rules the check follows are under "The model runtime".

**The team's month** (`platform.agents.pause-and-ceiling.v1`, AI workforce review of 2026-12-09): Settings → AI team → "Most the
AI team may spend a month" ($300 by default, $10 to $10,000) caps all agents together over the calendar month, Eastern time. What
an agent is told it may still spend (`agent_budget`) is the smaller of its day's remainder and the month's, and the database
refuses a reservation that would take the month past the ceiling, counting every agent's reservations. You get one notice at 80%
(in the end-of-day summary) and one at once when the ceiling is reached; from then no agent makes a model call until the month
ends or you raise the setting. A refused call's run says which budget stopped it.

## The model runtime

`server/agents/runtime/` is how an agent calls a model. Every agent that writes or reads with a model goes through it (`run` for one
answer against a schema, `research` for web search and page reading within a cost ceiling; every research round, the first included,
is trimmed to what the ceiling leaves, with fewer output tokens and searches, or not made, and the text of paused turns is kept.
A round's worst case counts the search results and pages it may read as input, 4,000 tokens a search and the fetch tool's 8,000 a
page, and one round of them is allowed on top of the caller's ceiling (review of 2026-11-29, R3)):
an agent's handler asks for it (`model.run(task, request, { signal })`), so the Concierge's drafted answers,
the Account Manager and the Content Marketer can be built on one metered path. It adds the official
Anthropic SDK (`@anthropic-ai/sdk`, pinned to an exact version) beside the Hub's older case assistant,
which keeps its own small client. The SDK's origin is fixed to `https://api.anthropic.com` (a base URL
variable on the host cannot redirect it), its logger is off and it never retries. A call times out after three
minutes unless its request asks for longer, up to five (the week's social plan and a long article do), so a
call can never outlive the scheduler's ten-minute limit for a task. A retry inside the SDK
would be a second billable request that the run (one reservation, one booked call) never sees; the
scheduler's own retry starts a separate run with its own budget check.

**One call per task.** The loop is written by hand rather than handed to the SDK's tool runner, because
the Hub keeps its own budget, deadline and accounting. A run makes one call and has no tools: a model that
stops for any reason except finishing has produced nothing usable. The request names the agent's tier
(`fast`, `draft` or `quality`), a closed JSON schema the answer must fit, an effort of low, medium or high,
and system blocks marked for caching. It never sends a sampling parameter, a thinking setting or a prefill.
The answer is checked again in code against the schema and against the agent's own `validate`; the model
never causes a side effect, the handler does.

**One model for all of the team's work (owner decision, December 2, 2026).** Every tier is Claude Opus 5.5
(`agentModels` in `server/ai-assistance.mjs`): the tier names stay in each agent's row and each request, and
all three now name the same model, so no draft is written, mended or judged by a weaker model than the one
that wrote it. The support desk's own assistant keeps its three models (`aiModels`), and its reply drafts use
Opus 5.5 unless Settings → Customer support → AI answer quality says otherwise. Agents whose work a customer or the
public reads run at high effort, and the SEO Analyst at medium.

**Room to reason.** Opus 5.5 always reasons before it answers, and that reasoning is billed as output and
counts toward `max_tokens`. A request's `maxTokens` (3,000 by default, 8,000 at most) is therefore the room
for the answer alone: the runtime adds 8,000 tokens of thinking room on top (`thinkingRoomTokens`). Before
this, the two shared one limit, and an answer that reasoned at length was cut off: the email reader was cut
off 9 times in 30 days, and the week's social plan used 7,344 and 7,368 of its 8,000 tokens.

**A cache that is read.** A system block may be cached for five minutes (`cache: true`) or for an hour
(`cache: '1h'`, at twice the input price to write instead of 1.25 times). The email writer, the account
brief and the product catalogs use the hour: their calls are 15 to 20 minutes apart, so a five-minute cache
had expired before the next call nearly every time (135 of 145 first emails and 102 of 102 briefs in 30 days
wrote the whole prompt to the cache again, about 42,600 and 19,600 tokens each). An hour-long block must come
before any five-minute block in a request; the runtime refuses the other order.

**Budget.** A call is allowed only if the agent's remaining cents for the Eastern day, less what other
calls in this process have reserved and not yet booked, cover its worst case: the prompt at the cache-write
price (the hour's price for an hour-long block), and every output token up to `max_tokens`, thinking room
included. The prompt is sized by asking the provider to count it (`messages.countTokens`, which is free and
is given eight seconds), plus 5% and a margin of 512 tokens. When the count cannot be had, the bound is the
UTF-8 length in bytes of the serialized request plus the same margin: no tokenizer produces more tokens than
the text has bytes, so that bound cannot be too small whatever the script, symbols or emoji, but it is about
four times the real count for English, and with thinking room added it would have refused calls the day's
budget could well afford. The money a reservation holds is released when the call is booked at its real
usage. A call that is refused makes no request, leaves a
`budget_exhausted` run for the owner to see and tells the handler, which should put the task off until the
next Eastern day.

The cost of a run reaches the database only when its run row is closed, and up to three tasks run at once.
For one agent, reading the budget and reserving against it happen alone, and a reservation is released
through the same queue after its cost is booked. A call that finishes while another is reading the budget
is therefore counted once, as a reservation or as booked cost, and never not at all. The row is closed
straight after the response, before anything can fail. A call whose outcome is unknown (a timeout, an
abort, a dropped connection) is booked at its input bound instead of at nothing, and a response that
reports no usage is booked at the reserve. If closing the row fails, the answer is still returned, the cost
stays against the agent's budget in memory and the write is retried at the next call, so the money is not
spent twice while the database is failing; a retry the database answers with "already closed" counts as
booked. A cost counts only against the Eastern day its run started in (the day the database counts it in), and
a write that fails five times is given up with a log line, so a failure that never clears cannot shrink every
later day's budget. Settling removes only the costs it settled, so one that went unbooked in the meantime stays. A server that stops mid-call loses that call's cost: at most the three reserves it held.

**Prices** are per million tokens: Opus 5.5, which the team runs on, $4 in and $20 out, a cache read $0.20,
a five-minute cache write 1.25 times the input price and an hour-long one twice it. The table also keeps
Haiku 5.5 ($0.10 and $0.50; above a 100,000-token prompt, $0.50 and $2.50 for the whole call) and Sonnet 5.5
($2 and $10), which the support desk's assistant may use. A model with no price
in the table is refused. The table is keyed by the literal model ids, and a test holds it to the tiers the
Hub names, so pointing a tier at a new model cannot quietly give it the old model's rates: it stops the
agents until the new model is priced. Costs are rounded up at the fourth decimal of a cent.

**How a run ends**, in `private.agent_runs`: `completed`; `refused` (the model declined; not retried);
`budget_exhausted`; `no_result` (the answer was cut off, or was not valid JSON, did not fit the schema or
failed the agent's own checks; the failure is `output_truncated` or `output_invalid`, and it stops after
three attempts); `failed` with a code; `cancelled` (the scheduler's deadline or a shutdown reached the
call). Failure codes are lowercase words: `rate_limited`, `provider_outage` (any 5xx, including overload),
`provider_unreachable` and `run_aborted` are transient and retried with the scheduler's backoff;
`request_rejected`, `ai_auth_failed`, `ai_not_permitted`, `model_not_found`, `unknown_model`,
`ai_not_configured`, `output_truncated`, `output_invalid` and `ai_error` are not. A refused key, account or
model also emails the owner once a day.

**Ledger.** Each real call writes one `private.ai_usage` row, as for the case assistant: actor `automation`,
feature `agent_<agent key>`, the model, `completed` or `failed`, the whole prompt's tokens (input, cache
reads and cache writes) and the output tokens. An agent's calls belong to no support case, so the control
center counts them as unattributed and labels them by feature. A refused call has no row.

**Nothing from a request is kept.** The request text may be customer text. It is never logged, stored in a
run, task, alert or error, or used in a summary: logs carry the agent, the kind, a code, the HTTP status and
the provider's request id; the provider's own error message (which can quote the request) is dropped; and a
run's summary comes from the agent's `describe`, which returns counts and fixed words only.

**Using it.** A handler that calls the model checks `signal.aborted` before it proposes an action or sends an
alert (the scheduler can stop waiting for a handler but cannot stop its code). The runtime is on
`team.model` and is handed to function-style `handlers` beside the store and the notifier. It is "Ready" on
the Team screen when `ANTHROPIC_API_KEY` is set, and no agent calls it unless its own code was written to.
To check the key and the tier models once, from a machine of your own, run
`HUB_RUNTIME_SMOKE=one-synthetic-call ANTHROPIC_API_KEY=… node server/agents-runtime-smoke.mjs fast`: one
invented sentence, a fraction of a cent, never run in CI.

## Work that needs the owner's session

Reading another application (Advisors inquiries, Breathe phone messages) requires the owner's live
SMS session, by design. Such tasks are marked `requires_session`: their schedule creates them waiting
(`awaiting_session`) and the tick never claims them. Unattended reads need a separate, reviewed decision.

The owner runs what is waiting from the **AI team** screen. The banner under "What the team can use"
shows how many tasks wait and has a **Run what's waiting** button (`POST /api/admin/team/waiting`). The
route asks the database to confirm a current administrator session (the same check any change needs, so a
session older than eight hours gets 401 and nothing is claimed), claims up to three waiting tasks, starts
them in the background and answers at once with how many started. **Run now** on an import does the same
for just that task. The database hands each task to one caller, so pressing twice runs nothing twice.

The session token is borrowed for the run and never kept: it reaches only the handler of a task marked
`requires_session`, and a result that contains it is refused before it is stored. Nothing in a table, log
line or alert holds it.

Two handlers use this. **Their schedules are switched off** (owner decision 2026-12-09,
`20261210100000_honest_scoreboard.sql`): they left a job "Waiting for you to sign in" in every end-of-day email. Their waiting jobs
were cancelled and nothing was deleted. The Communications page's **Import** buttons still bring messages in. No screen switches a
schedule back on yet: setting `enabled` back to true on the two `private.agent_schedules` rows is a reviewed change. Each handler
calls the inbox's own sync (`communications.sync`, which dedupes by
source and message, so reading a message twice never creates it twice):

- `import.advisors` copies consultation requests from Healthcare Advisors; `import.breathe` copies Breathe
  phone-line messages. Each run makes at most three calls of 200 messages from the newest end of the list and
  always reads its whole window, even when the first call finds nothing new: an earlier run may have copied the
  newest 200 and then lost its session, so an empty first window says nothing about the older ones. History
  beyond 600 messages is brought in with the **Import** buttons on the Communications page, which resume where
  they stopped.
- The result records `source`, `read`, `created`, `skipped`, `calls`, `complete` and `nextOffset`.
  A lapsed session parks the task again (`session_required`); an application that has not connected its
  administrator session finishes quietly as `not_connected`; an outage waits for the next press
  (`bridge_unavailable`, `rate_limited`); a refusal fails the task (`not_permitted`, `request_rejected`).

## Applying it to production

Apply the migrations in order with the usual procedure:

1. `20261102120000_agent_control_plane.sql`, then its gate `20261102120100_agent_control_plane_contract.sql`,
   which declares `platform.agents.v1`.
2. `20261102130000_agent_probes.sql`, then its gate `20261102130100_agent_probes_contract.sql`, which
   declares `platform.agents.probes.v1`.
3. `20261102140000_agent_brief.sql`, then its gate `20261102140100_agent_brief_contract.sql`, which
   declares `platform.agents.brief.v1` (and needs platform billing, the probes and the control plane).
4. `20261102150000_agent_seo.sql`, then its gate `20261102150100_agent_seo_contract.sql`, which seeds
   the SEO Analyst (paused) and declares `platform.agents.seo.v1`.
5. `20261102160000_agent_concierge.sql`, then its gate `20261102160100_agent_concierge_contract.sql`,
   which adds the Concierge's three server-only reads, slows its sweep to every five minutes, gives it
   its settings and declares `platform.agents.concierge.v1` (it needs the control plane and the unified
   communications).
6. `20261102170000_agent_accounts.sql`, then its gate `20261102170100_agent_accounts_contract.sql`, which seeds
   the Account Manager (paused, observe) and its schedule, adds the server-only account snapshot and declares
   `platform.agents.accounts.v1` (it needs the control plane and the platform billing mirror, not the
   Concierge). Deploy the Hub after applying them: the server reads the declared features once, at start.
7. `20261102180000_agent_hardening.sql`, then its gate `20261102180100_agent_hardening_contract.sql`, which
   fences stale workers, makes cancellation reject approved actions, numbers executions, narrows the ready list
   by kind, gives each alert retry its own clock and declares `platform.agents.hardening.v1` (it needs the
   control plane, the probes and the brief). Apply it before you resume any agent, and restart the Hub after
   it so the server reads the feature.
8. `20261103130000_agent_growth.sql`, then its gate `20261103130100_agent_growth_contract.sql`, which seeds the Growth
   Manager (paused, observe) and its three schedules, adds the Platform Engineer's lead form check every six hours, the
   server-only lead reads and `private.leads.growth_seen_at`, names the source system in the Concierge's snapshot, and
   declares `platform.agents.growth.v1` (it needs the control plane, the probes and the lead desk, `support.leads.v1`). Apply
   it after the lead desk's migrations and restart the Hub so the server reads the feature.
9. `20261103140000_agent_lifecycle.sql`, then its gate `20261103140100_agent_lifecycle_contract.sql`, which add the
   `email.send` action with its shape check and once-per-period index, the per-template rule for an agent on Act,
   the send ledger, the three server-only operations, a customer-email link on the shared unsubscribe page, the daily
   schedule and the empty `auto_send_templates` setting, and declare `platform.agents.lifecycle.v1` (it needs the
   Account Manager, the hardening and bulk email). Restart the Hub after it.
10. `20261103150000_agent_content.sql`, then its gate `20261103150100_agent_content_contract.sql`, which adds the
   `content.publish` action kind (widening the kind and target checks without dropping any kind another change added),
   its shape check and its once-per-address and once-per-topic indexes, the two server-only operations, and the Content
   Marketer (paused, Propose) with its two schedules, and declares `platform.agents.content.v1` (it needs the control
   plane, the hardening, governed publications and the communications inbox). Restart the Hub after it.
11. `20261104220000_agent_autonomy.sql`, then its gate `20261104220100_agent_autonomy_contract.sql`, which add the
   autonomy steps (all off) and the Chief of Staff's hourly `autonomy.graduate` schedule, and declare
   `platform.agents.autonomy.v1` (it needs the control plane, the hardening and the customer emails). Restart the Hub
   after it so the server registers the hourly task and the Team screen shows the steps.
12. `20261105120000_concierge_answers.sql`, then its gate `20261105120100_concierge_answers_contract.sql`, which add the
   `communication.answer` action kind with its shape check and the server-only operation that records an answer, and declare
   `platform.agents.concierge-autosend.v1` (it needs the Concierge, the hardening, the communications inbox and autonomy steps).
   Restart the Hub after it. Answers are drafted only with Settings → AI team → "Let agents send customer messages to
   the AI" switched on and a model key.
13. `20261105130000_content_autopublish.sql`, then its gate `20261105130100_content_autopublish_contract.sql`, which replace the
   publishing operation so an automatically approved article is published while the Content Marketer is trusted with publishing,
   and declare `platform.agents.content-autopublish.v1` (it needs the Content Marketer, the hardening and autonomy steps). Restart
   the Hub after it.
14. `20261105150000_growth_autonomy.sql`, then its gate `20261105150100_growth_autonomy_contract.sql`, which add role
   addresses found on a business's own website, the qualification rules, the Marketing Manager's two steps (off) and its daily
   `growth.evaluate` schedule, re-check the hand-over when proposing and claiming a growth message, cap cold email at ten a day and
   one business once, stop a product policy from overwriting an agent's list, and declare `platform.agents.growth-autonomy.v1`
   (it needs customer growth, the hardening and autonomy steps). Restart the Hub after it. Nothing is sent until
   Settings → Customer growth → "Send growth email" is on and the signing key is set, and the contact finder runs only with
   `HUB_GROWTH_SEARCH_API_KEY`.
15. `20261105140000_agent_offers.sql`, then its gate `20261105140100_agent_offers_contract.sql`, which add the offer menu (one
   14-day trial extension, switched off), the record of offers made, the `offer.apply` action kind with its shape check, the
   server-only operations, the owner's menu operations and the Account Manager's daily `accounts.offers` schedule, and declare
   `platform.agents.offers.v1` (it needs the control plane, the hardening, the customer emails, autonomy steps and platform
   billing). Restart the Hub after it. Nothing is offered until the owner switches an offer on.
16. `20261105160000_growth_snapshot_redraft.sql`, which adds to the pipeline's snapshot whether each work item's last message was
   withdrawn and the versions it was drafted against, so the Marketing Manager no longer pays for a new draft of work whose last
   message was cancelled while nothing changed. No gate and no new feature: a Hub on a database without it drafts as before. No restart
   is needed.
17. `20261108180000_sales_executive.sql`, then its gate `20261108180100_sales_executive_contract.sql`, which seed the Sales
   Executive (paused, Propose) and its daily `sales.review` schedule, add the server-only `private.sales_handoff` and declare
   `platform.agents.sales-executive.v1` (it needs customer growth, the Concierge, the hardening and the communications inbox).
   Restart the Hub after it. Nothing changes until the owner resumes the Sales Executive.
18. `20261108190000_social_manager.sql`, then its gate `20261108190100_social_manager_contract.sql`, which seed the Social Media
   Manager (paused, Propose) and its four schedules, add the six `social.*` action kinds and four targets with their ownership check
   (a budget change can never be automatically approved), the server-only `private.social_open_targets` and `private.social_schedule`,
   and the three autonomy steps (off), and declare `platform.agents.social.v1` (it needs the control plane, the hardening, autonomy
   steps and customer growth). Restart the Hub after it. Nothing reaches Meta until the owner connects the Meta card in
   Settings → Social media and resumes the agent. The guided cards require the social connection migrations described in [Social media](SOCIAL_MEDIA.md).
19. `20261109120000_monday_scorecard.sql`, then its gate `20261109120100_monday_scorecard_contract.sql`, which add the owner's
   "Send the individual weekly reports" setting (off), the server-only `private.agent_individual_reports` and
   `private.agent_scorecard_facts`, the owner's `hub.get_scorecard_settings` and `hub.set_individual_reports`, and the Chief of
   Staff's daily `scorecard.weekly` schedule at 07:50 Eastern, and declare `platform.agents.scorecard.v1` (it needs the control
   plane, the hardening, the brief, the Account Manager, the Growth Manager and customer growth). Restart the Hub after it. While the
   Chief of Staff is resumed, the five weekly reports' scheduled emails then stop and the scorecard carries them; switch "Send the
   individual weekly reports" on under **Weekly reports** to get them as well. See [Monday scorecard](MONDAY_SCORECARD.md).

20. `20261109200000_creative_director.sql`, then its gate `20261109200100_creative_director_contract.sql`, which create the brand kits
   (blank: each product's brand theme), briefs, assets, files and learnings, seed the Creative Director (paused, Propose) and its four schedules, add the three
   `creative.*` action kinds and the `creative_asset` target with their ownership check (an asset with a warning can never be
   automatically approved), the trigger that turns a rejection note into a revision brief, the server and owner operations, and the two
   autonomy steps (off), and declare `platform.agents.creative.v1` (it needs the control plane, the hardening, autonomy steps, the Social
   Media Manager, the marketing switches and the lead desk). Restart the Hub after it. It also adds the three Settings → Creative settings. Nothing runs until **Turn on the Creative Director** is on
   and the owner resumes the agent.

The Hub build does not require any of these features, so a Hub whose database lacks them still starts and
serves everything else. The AI team is opt-in twice over: nothing runs unless Settings → AI team →
"Run the AI team" is on, and every agent is paused until the owner resumes it. Apply the migrations before doing
either. With the code but not the tables, the AI team page shows a read failure and every task fails.

To switch the Platform Engineer on: apply the migrations, switch on "Run the AI team" and enter
"Your email for alerts and the daily summary" in Settings → AI team, open **AI team**, resume the Platform Engineer,
press **Run now** on its health check and read the run it records. To switch the brief on, resume the Chief of Staff and press
**Run now** on its morning brief: the first email arrives within a minute, and the next one at 07:00.
To switch the SEO report on, resume the SEO Analyst and press **Run now** on its weekly check.
To switch the weekly account report on, apply the two Account Manager migrations, restart the Hub so it
reads the new feature, resume the Account Manager and press **Run now** on its weekly report: the first email
arrives within a minute and the next on Monday. Check the "Test data" and "Stripe mode" notes against what you
expect before relying on the figures.

To switch the Growth Manager on: apply the lead desk's migrations and the two Growth Manager migrations, restart the Hub so
it reads the new feature, then resume the Growth Manager on **AI team** and
press **Run now** on "Weekly growth report": the first email arrives within a minute. New trials then email you within five
minutes, unanswered lead conversations remind you after an hour and a day (never between 21:00 and 07:00 Eastern), and the
morning brief carries a Growth section. The Concierge's sales acknowledgment needs the Concierge resumed in **Propose**.
For the lead form check, set each product's `HUB_LEAD_SECRET` to the same value as the Hub's
`HUB_LEAD_SECRET_CAREBASE`, `_INTEL` or `_ADVISORS` and deploy the product's probe support first; then, with the Platform
Engineer resumed, press **Run now** on "Lead form check" and read its run: each form should say "passed".

`supabase/schema.sql` is a reference snapshot that stopped being appended in October; these
migrations are not mirrored into it.

### Insights article distribution safety

Hub article approval and Intel deployment are separate events. The social planner now checks up to twelve recent dynamic Intel article URLs (four concurrent probes), without redirects, and offers only URLs returning a crawler-readable article with matching canonical metadata, a visible heading and article structured data, and no noindex directive. The social executor checks the same dynamic article destinations again before sending an approved company or founder post. A failed check refuses the post with `post_article_not_ready`; it does not invent a substitute destination, change approvals, or send anything. Existing reviewed product-page links retain their existing validation. No credentials or customer data are sent to the article endpoint. A successful check verifies availability, not the factual accuracy of the article. The standalone Insights site, article synchronization PR and social credentials still require deployment/activation.

The optional `platform.agents.growth-recipient-role.v1` contract supplies the legacy Intel outreach writer only a closed current-recipient category from the permitted contact's stored role, bound to opportunity and contact versions. It never supplies a name or raw title; unknown is general, and organization addressing and existing sending guards remain unchanged. No independent title verification is implied.

The optional `platform.agents.growth-outreach-continuity.v1` contract supplies a legacy Intel follow-up with a confirmed-send boolean and a closed planned-focus category for the exact current opportunity/contact and contact version. Only recent accepted or delivered records with a provider receipt qualify; no text, subject, response, identifier or link leaves the lookup. The category is not proof of the earlier message's content or receipt and cannot change permissions or the touch plan. Missing or stale history leaves a self-contained follow-up.
