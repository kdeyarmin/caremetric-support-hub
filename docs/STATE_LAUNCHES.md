# State launches

You choose the next state on **State launches** (`/admin/launches`, in the sidebar under Administration). The Marketing Manager builds that state's cold email in Instantly the
way Pennsylvania was built by hand on November 27 and 28, 2026. It finds the facilities, a decision-maker and a checked address at
each, your five campaigns with your copy, and the do-not-contact checks. When it is ready you are told, and nothing is sent until
you click **Launch**.

This was your decision on November 28, 2026: "I'd prefer this to be fully automated so that I can just choose the next state and
all of this is automatically done". Your choices were:

- Instantly sends every state.
- The Hub builds the lists and campaigns.
- Replies and opt-outs come back to the Hub's do-not-contact list.
- Pennsylvania is Instantly's too.
- Nothing goes out until you click Launch.

## One state at a time

Your rule, November 28: "Finish PA before going to the next state. I want to just be able to do 1 state at a time". Only one
state is open at a time: queued, building, ready to launch or starting. The next state can be chosen once that one is launched
or cancelled.

Pennsylvania is the first launch on the page. It is ready, with the five draft campaigns built by hand. The same-company extras stay
in the HOLD campaign, which is never launched. Click **Launch Pennsylvania** when the mailboxes are warm. A campaign you already
started in Instantly yourself is left as it is. Then choose the next state.

## The State launches page

The page has three parts, each answering one question (your request on November 28, 2026: "make sure the ui for me in the support hub
is easy to run campaigns, run new states, a checker that tells me what states are completely ready to be released").

1. **Ready to send?** Each thing a launch needs, with a tick or the exact fix: the setting, the Instantly key, Hunter, Intel's feed,
   the reply webhook, and the sending mailboxes. **Sending mailboxes** lists each one: its warm-up day, Instantly's warm-up health
   score, its daily limit, and when it will be ready. A mailbox is ready once it has warmed up for **Days a mailbox warms up before
   Launch** (Settings → Customer growth, default 14) with a health score of 90 or more.
2. **Campaigns.** Every state being built or sending, each campaign with Instantly's own figures: status (Draft, Sending, Paused,
   Finished), people, contacted, sent, people who replied, bounced and unsubscribed. **Launch** starts a built state. While a mailbox is
   still warming, or Intel has not verified the state, Launch tells you so and asks before going ahead. Once a state is sending, each
   campaign has **Pause** and **Resume**: the Hub records your choice and asks Instantly at once. A draft is never started here: Launch
   starts a state. **Find more people**, **Cancel** and **Facilities** are where they were.
3. **State checker.** Every state, in one table:

   | Column | What it says |
   | --- | --- |
   | Intel's data | Intel's own verdict from its Data Center (50-state rollout): **Verified**, **Reviews to record** (the data is in; reviews are left), **Data not ready**, or that Intel could not check. **N things left** opens Intel's own list of what remains. A partial licensing list says what it holds. |
   | Cold email | Not started, queued, being built, built (with its people), starting or sending. |
   | Ready to release? | **Released: sending**; **Yes: ready to launch** (built, Intel verified, mailboxes warm, Instantly and replies connected); **Ready to build** (Intel verified, nothing else open); **Ready to build next** (waiting for the open state); or **Not yet**. |
   | Next step | **Build <state>** when it can be built, else exactly what stands in the way: Intel has not verified it, the mailboxes are warming until a date, finish the open state first, or a setting or key to set. |

   **Show** narrows the table to the states ready to build or launch, the ones not ready yet, or the ones sending. Intel is asked every
   ten minutes. Its full check takes about a minute, so a page opened while it runs says so; refresh shortly. If Intel cannot be asked,
   building is still allowed and the row says it was not checked against Intel.

Customer growth keeps a link to the page.

## Before the first state

1. In Railway, paste an Instantly API key into `INSTANTLY_API_KEY`. Create the key in Instantly under Settings → Integrations →
   API keys, with all scopes. `HUNTER_API_KEY`, `HUB_INTEL_FEED_SECRET` and `HUB_GROWTH_SIGNING_KEY` are already set.
2. In **Settings → Customer growth**, turn on **Build state launches in Instantly**.
3. **Instantly mailboxes for state launches** already lists the four Google mailboxes bought on November 28. The Airmail Rocket
   inbox is left out, as it was for Pennsylvania. Keep them warming in Instantly.

State launches lists anything still missing (Ready to send?).

## What happens after you choose a state

The Marketing Manager's `outreach.launch` task runs every five minutes. Each run takes the oldest open launch one step further:

1. **Gathering.** It collects:
   - every nursing home in the state, from CMS's Provider Data Catalog (dataset `4pq5-n9py`), with its chain and how many
     buildings the chain has;
   - every home health agency and hospice, from Intel's marketing feed;
   - the state's counties.
2. **Finding people.** It looks for a decision-maker and a checked work address at each facility (see "Finding the people"). It
   goes in this order:
   1. chains and groups;
   2. your local nursing homes;
   3. everyone else, smaller first.

   It stops when every facility is looked up or the state's Hunter searches are used.
3. **Building the campaigns.** It checks every person again against the do-not-contact list, keeping one person per address and
   one per business domain. It then creates one draft campaign per segment in Instantly, with your copy word for word and the
   people as leads. You get an email saying the state is ready, with the count in each campaign.
4. **Launch.** Click **Launch** on the state, and the next run starts each campaign in Instantly. Emails go out on weekdays from
   8:00 to 16:00 in the state's time zone, ten minutes apart, at most **Most emails a day from each Instantly mailbox** per
   mailbox. A lead stops at its first reply.

A large state takes a few hours to build. **Cancel** stops a launch before it sends. Campaigns it already made stay in Instantly
as drafts.

## Who gets which email

These are the rules Pennsylvania was built with (`server/outreach/segment.mjs`).

| Facility | Campaign |
| --- | --- |
| Nursing home in **Your local counties** (default: Cambria and the seven around it) | Local nursing homes (signed without "Dr.") |
| Nursing home in a chain of 20 or more buildings | Chains – corporate: one email to the chain's head office (its largest building's administrator when the head office has nobody to write to) |
| Nursing home in a group of 2 to 19 buildings | Regional groups – leadership: one email to the group |
| Any other nursing home | Skilled nursing administrators |
| Home health agency or hospice | Home health & hospice owners |

These are left out:

- a nursing home in a hospital;
- any facility run by a government;
- the other buildings of a chain or group;
- an agency in Cambria County, your home county;
- a national home health or hospice chain (Bayada, Amedisys, Gentiva and the like);
- the second agency of a business with two (a home health agency and its hospice).

The copy is `server/outreach/copy.mjs`. It is Pennsylvania's five sequences, and only each link's `utm_campaign` names the
state (`oh-snf`, `oh-starter`). A test checks that Pennsylvania's copy equals the campaigns built by hand. It also checks that
no email has a telephone number or a discount as a number.

## Finding the people

This is `server/outreach/people.mjs`.

1. **Domain Search.** Hunter is asked by the facility's name, or by a chain's or group's name for its corporate email. It answers
   the business's domain and up to ten senior people there with their addresses.
2. **Domain check.** The domain is kept only if it is the business's own: an operator's site carrying most of the facility's
   name, never a directory, a page builder or a government site.
3. **Choosing the person.**
   - At a facility: the owner, the CEO or president, the administrator, the executive director, or the director of admissions,
     marketing or business development.
   - At a head office: the officer for marketing, sales, business development or admissions first, then operations, then the
     CEO.
4. **Email Finder fallback.** When the domain is right but nobody there decides, one Email Finder search is tried for a name CMS
   lists: an agency's individual owner, or the official the NPI registry lists for the facility.
5. **Checking the address.** An address is kept only if all of these hold:
   - it is on the business's own domain;
   - Hunter's check calls it valid with a score of 80 or more, or, on a domain that accepts every address, Hunter saw it
     published with a score of 90 or more.

   An address is never guessed.

Hunter charges a search credit only when it returns an address. A facility usually costs one search, two at most, and a chain
up to four. **Most Hunter searches for one state** (default 400) caps a launch. Chains, groups and your local nursing homes come
first, then smaller facilities.

When the searches run out, the launch is still built from the people found. Choose **Find more people** once Hunter is topped
up. It looks up the rest and adds them to the same campaigns. On November 28, Hunter had about 800 searches left until it resets, and a
large state has 2,000 facilities or more. A big state needs more searches than that, or a larger Hunter plan.

## Replies and opt-outs

Instantly reports every campaign in the workspace to the Hub, Pennsylvania's built by hand included. The address is
`/api/growth/instantly`. It carries a key made from `HUB_GROWTH_SIGNING_KEY`, so it needs no secret of its own. The Hub
subscribes the webhook itself once `INSTANTLY_API_KEY` is set (`server/outreach/webhook.mjs`).

| Instantly reports | The Hub |
| --- | --- |
| "no thanks", "not interested", "remove me", an unsubscribe, or a lead Instantly marks not interested | Puts the address, its business's own domain and the facility on the do-not-contact list for good. That list also covers your own sequences and the Marketing Manager's cold email. |
| A bounce | Marks the facility bounced. Instantly stops the lead. |
| "yes" to a state launch's email | Intel emails the free county report for the lead's county, once, and you are told. |
| "yes" to one of Pennsylvania's campaigns built by hand | That campaign's own Instantly workflow ("County report on "yes" reply") emails the county report, and you are told. |
| Any other reply, in any campaign (Pennsylvania's included) | You are told at once, one email for each reply, with the link to its thread in Instantly's Unibox. Until you answer, the reminders below follow. |
| A lead marked interested | Recorded. The reply that made it interested has already told you. |
| An automatic reply (out of office, has left) | Nothing. Instantly keeps or stops the lead itself. |

The alert names the person, the facility and the campaign, never what they wrote: an alert never quotes a message someone sent us
(`server/agents/notify.mjs`). Read the reply in the Unibox.

Pennsylvania's hand-built campaigns keep their own Instantly workflows for the county report. Their opt-outs reach the do-not-contact
list and their replies reach you, like any state's. (Until November 28, 2026 the Hub told you nothing about a reply to them.)

## Replies waiting for your answer

You answer cold email replies yourself, in Instantly's Unibox. So that none waits forgotten (your request on November 28, 2026: "make
sure all emails and replies are answered"), the Marketing Manager reads the Unibox every half hour (`server/outreach/replies.mjs`).

A reply waits for you when it is the newest email a lead sent in its thread in the last 14 days and it is not:

- an automatic reply (Instantly's own flag, or an out-of-office or "no longer with the company");
- a "no thanks" (Instantly stops the lead and it goes on the do-not-contact list, so an answer would be one more email they asked not to get);
- a short "yes" to the county report, which the report answers.

It is answered once its thread holds an email you sent, or scheduled, from the Unibox after it. A reply still waiting four hours after it
arrived is listed in one email to you, "A reply in Instantly is waiting for your answer", between 7:00 and 21:00 Eastern. It comes again
when a new reply joins the list, and each morning while any waits. Mail that reaches the mailboxes without a lead or a campaign (warm-up, notices) is never listed.

The Hub reads ten threads a run, oldest first, to stay inside Instantly's limit of 20 reads a minute. Nothing is written to Instantly and
nothing is sent to anyone but you. The task's result on the AI team page shows `replies`: threads checked, replies waiting, and whether
you were reminded. Why it was added: the [November 28 review](AI_WORKFORCE_REVIEW_2026-11-28_INSTANTLY.md).

## Drafted answers

The Sales Executive drafts the answer to each reply that waits for you, and you approve it (your choice on November 28, 2026, "Build AI
reply drafts"; your rule stands: you approve every answer). It works like its answers in the support inbox, with the same prompt, fact
sheet, playbook and checks, but the answer goes back through Instantly: from the mailbox the prospect wrote to, in the same thread.

1. Each half hour (within five minutes of a reply's alert) the Marketing Manager reads the Unibox, and each reply that waits for an
   answer (see "Replies waiting for your answer") gets one task for the Sales Executive.
2. The Sales Executive reads the email from Instantly and makes no draft when the thread was answered meanwhile, the prospect wrote
   again, or the address is on the do-not-contact list. It reads only the prospect's own words (the quoted email below them is left
   out), with personal details removed, and only while Settings → AI team → **Let agents send customer messages to the AI** is on. A
   reply that may carry a patient's or resident's details is never sent to the model.
3. The draft is checked exactly as every sales answer is (fact sheet prices only, no demo, call or meeting, no promise, no identifier, no
   quoting them, links only to Intel's own pages, with campaign tags). Anything the model leaves to you (a negotiation, a contract, a
   complaint, "remove me") and any draft that fails a check gets no draft: the alert and the reminders still reach you.
4. A draft that passes waits on **AI team → Waiting for you** as "Answer to <address> in Instantly", with the whole email: "Hi <first
   name>,", the answer, and your sign-off (Kevin Deyarmin, Founder, CareMetric Intel). You get one email saying it is there.
5. **Approve and send** answers in the thread. Just before sending, the Hub reads the thread again and sends nothing if you answered it
   in Instantly yourself, the prospect wrote again (their new reply gets its own draft), or the address went on the do-not-contact list.
   An answer already in the thread is never sent twice. **Reject** leaves it to you in the Unibox.

The database refuses an answer approved on its own (`agent_actions_instantly_reply_check`), so no autonomy step can hand these over.
Nothing the prospect wrote is kept in the task, the run or your email: the draft is in the approval, which you read in full.

## Pennsylvania

**States Instantly sends to** is Pennsylvania by default. While it lists Pennsylvania:

- your weekly sequence batches stop (Settings → Customer growth → Build your next sequence batch), so an agency never gets both;
- Hunter's owner lookups for those batches stop too, keeping the searches for state launches.

Your own sequences' three Pennsylvania batches (batch 1 on December 1, 4 and 9, batches 2 and 3 after it) were stopped on
November 28, 2026, before any email went out, and Settings → Customer growth → Send your own email sequences is off. Eleven of their
17 agencies were already leads in the Instantly campaign "PA home health & hospice – owners, wave 1". Batch 1's six, held out of
Instantly while the Hub was to email them, were added to that campaign at your request the same day: three moved from the HOLD campaign,
three added (All Care Home Care, which had no first name, is greeted "Hi there" as batch 1 did). The campaign holds 272 people, not the
266 the Pennsylvania launch on State launches still shows.

## For developers

| Part | Where |
| --- | --- |
| Migration and contract | `20261128100000_state_launches.sql` adds the settings, `private.state_launches`, `private.state_launch_targets`, the Hub server's functions and the owner's commands. `20261128100100_state_launches_contract.sql` declares `platform.agents.state-launches.v1`. |
| Server | `server/outreach/`: `launch.mjs` runs each stage, handles the webhook and runs the half-hourly reply check. The other modules are `cms.mjs`, `segment.mjs`, `people.mjs`, `instantly.mjs`, `copy.mjs`, `webhook.mjs`, `replies.mjs` and `store.mjs`. |
| Owner commands | The growth service's `launches`, `launch`, `launchRequest`, `launchApprove`, `launchMore`, `launchCancel` and `launchCampaign` (pause or resume) operations. |
| Controls | `20261128200000_state_launch_controls.sql` adds **Days a mailbox warms up before Launch** (`outreach.warmup_days`) and `hub.state_launch_campaign`, the owner's audited pause and resume. `20261128200100_state_launch_controls_contract.sql` declares `platform.agents.state-launch-controls.v1`; until then the page shows no Pause or Resume. |
| Drafted answers | `server/agents/sales/instantly.mjs` (the Sales Executive's `sales.instantly_reply` task and the `instantly.reply` executor). `20261128210000_instantly_reply_drafts.sql` admits the action, refuses one approved on its own and adds `private.instantly_reply_blocked`; `20261128210100_instantly_reply_drafts_contract.sql` declares `platform.agents.instantly-replies.v1`. |
| Readiness | `server/outreach/readiness.mjs` (mailboxes, the State checker's rules); Instantly's figures and warm-up come from `instantly.mjs` (`analytics`, `mailboxes`, read at most once a minute); Intel's verdict from its signed `POST /api/hub/state-readiness` (Intel's `docs/HUB_MARKETING_FEED.md`, "State readiness"), read by `server/growth/intel-feed.mjs` (`stateReadiness`) every ten minutes. |
| Page | `src/admin/StateLaunches.tsx`, the State launches page (`/admin/launches`). |
