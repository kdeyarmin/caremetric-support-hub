# State launches

You choose the next state on **State launches** (`/admin/launches`, in the sidebar under Administration). The Marketing Manager builds that state's cold email in Instantly the
way Pennsylvania was built by hand on November 27 and 28, 2026. It finds the facilities, a decision-maker and a checked address at
each, your five campaigns with your copy, and the do-not-contact checks. When it is ready you are told, and nothing is sent until
you click **Launch**. A later batch in a state you already launched starts on its own after the same checks
([Later batches start on their own](#later-batches-start-on-their-own)).

This was your decision on November 28, 2026: "I'd prefer this to be fully automated so that I can just choose the next state and
all of this is automatically done". Your choices were:

- Instantly sends every state.
- The Hub builds the lists and campaigns.
- Replies and opt-outs come back to the Hub's do-not-contact list, and an opt-out through any Hub email reaches Instantly's blocklist.
- The AI team answers the replies (your decision the same day: "My ai workforce should handle all of that").
- Pennsylvania is Instantly's too.
- Nothing goes out until you click Launch. Since December 9, 2026 that is true of a new state; a later batch in a state you already
  launched starts on its own.

## One state at a time

Your rule, November 28: "Finish PA before going to the next state. I want to just be able to do 1 state at a time". Only one
state is open at a time: queued, building, ready to launch or starting. The next state can be chosen once that one is launched
or cancelled.

### The next state on its own

Your request on December 6, 2026, once Pennsylvania was sending and nothing was finding new addresses: "Send it to code to build".
While **Settings → Customer growth → Build the next state on its own** is on (the default) and no state is open, the Marketing Manager
queues the first state in **States to build next** that never had a launch and that Intel has verified, as if you had chosen it, and
tells you. It is built like any other state and waits for
your **Launch** click: a new state is never started on its own.

### Later batches start on their own

Your decision on December 9, 2026 ("Auto for launched states"): a batch that becomes ready in a state you already launched starts
sending without your click. A batch is the state chosen again for a kind of organization it did not reach, or a campaign for a new kind
that **Find people with Instantly** or the website pass made. "Already launched" means you launched the state before, with the Launch
button or by asking a session to do it for you; a batch that started on its own does not count as an approval of its own.

Before it starts, the Marketing Manager makes the Launch button's checks and one more:

- Instantly is reachable and its webhook is set up, so replies and opt-outs reach the Hub.
- Every sending mailbox has finished its warm-up with a health score of 90 or more. That is every mailbox the state's sending campaigns
  use in Instantly, not only the ones Settings → Customer growth lists: a mailbox added to a campaign in Instantly itself is checked too
  (review of December 19, 2026, which found eight mailboxes whose warm-up began on December 8 sending in every campaign by December 11).
- Intel does not block the state.
- None of the state's campaigns is paused in Instantly, by you, by the bounce guard or by Instantly itself.

When they pass, the batch moves to starting and its campaigns start within ten minutes. You get one update when it sends. Each
campaign keeps its mailboxes' daily limits, and the bounce guard watches it like the rest. When a check fails, the batch stays ready and
you get one email saying what it waits for. It starts on its own once that clears; to start it sooner, click **Launch**. You are asked
only about what only you can clear: a paused campaign, or Instantly or its webhook not reachable. Those are listed under what needs you
in the end-of-day email, except when you paused every campaign of the state: then the batch waits with them, and both emails say so
without asking you to resume them. A paused campaign is named before the mailboxes, so a batch in a state you paused never reads as
starting once the warm-up ends: it waits for you to resume them, then for anything else that is not ready yet. A mailbox still warming up, Intel's next check or a failed read clears without you, so you are only told (your
words on December 10, 2026: "I want them to be autonomous with little input from me"). A brand-new state still waits for your click.

- The list is in order, two-letter codes. The default is Intel's own rollout order (the ten largest states by Medicare Advantage
  enrollment after Pennsylvania): Texas, Florida, California, New York, Ohio, Michigan, North Carolina, Georgia, Illinois, Tennessee.
  Clearing the list restores that order; it does not turn this off.
- A listed state Intel has not verified is passed over until it is. One Intel could not check, or whose last answer is more than ten
  minutes old, is not built unattended (you can still choose it on the page).
- A state that already had a launch (launched, cancelled or failed) is never queued again on its own. To skip a state, cancel it on the
  page; to stop, turn off **Build the next state on its own**.
- One state at a time still holds: the next one is queued only after you launch or cancel the open one.
- Each build spends up to **Most Hunter searches for one state**, and the people found count against Instantly's plan.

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
   starts a state. **Find more people**, **Cancel** and **Facilities** are where they were. **Find people with Instantly** looks up the
   facilities Hunter missed ([Instantly's people search](#instantlys-people-search)).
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
   - every assisted living and personal care home Intel's company directory may give for this use (see "Assisted living and personal
     care homes" below);
   - the state's counties.

   A state you choose again, after an earlier launch of it was launched, gathers only the kinds of organization none of its earlier
   campaigns reached. Choosing Pennsylvania again gathers only its personal care homes, which have a campaign of their own.
2. **Finding people.** It looks for a decision-maker and a checked work address at each facility (see "Finding the people"). It
   goes in this order:
   1. chains and groups;
   2. your local nursing homes;
   3. everyone else, one of each kind of organization in turn (nursing home, home health, hospice, assisted living, personal care),
      smaller first.
      Every kind gets its share of the state's Hunter searches.

   It stops when every facility is looked up or the state's Hunter searches are used.
3. **Building the campaigns.** It checks every person again against the do-not-contact list, keeping one person per address and
   one per business domain (a chain's or group's buildings may share its domain). It then creates one draft campaign per segment in Instantly, with your copy word for word and the
   people as leads. You get an email saying the state is ready, with the count in each campaign.
4. **Launch.** Click **Launch** on the state, and the next run starts each campaign in Instantly (a later batch in a state you
   already launched starts on its own: [Later batches start on their own](#later-batches-start-on-their-own)). Emails go out on weekdays from
   8:00 to 16:00 in the state's time zone, ten minutes apart, at most **Most emails a day from each Instantly mailbox** per
   mailbox. Each lead gets three emails, on days 1, 4 and 9 of its sequence; one that falls on a weekend goes out the next weekday.
   A lead stops at its first reply. **Track opens in Instantly campaigns** is off unless you turn it on: the tracking image can
   send cold email to spam, most of all at Outlook. On: a campaign records when an email is opened, and the count on State
   launches is approximate, because Apple Mail and spam filters can open mail on their own. Links are not tracked. The Marketing
   Manager sets this on campaigns it creates and on the ones already built, Pennsylvania's included, and again when you change the
   setting. Nothing else on those campaigns is changed.
   A new campaign also keeps Google mailboxes off Microsoft inboxes (Instantly's Campaign Settings → Advanced Settings → Sending
   Rules → Provider Matching): Provider Matching is on, a "Do Not Send" rule stops a Google mailbox from writing to anyone on
   Microsoft, a Google mailbox writes to people on Google or another provider, and a mailbox that is neither Google nor Microsoft
   writes to people on Microsoft. Until a campaign has such a mailbox in **Instantly mailboxes for state launches**, its people on
   Microsoft wait. Instantly's free starter mailbox can't be that mailbox: Instantly allows it only in its AI Sales Agent campaigns.
   The Hub sets these rules only when it creates a campaign; rules you change in Instantly stay as you left them.
   Until December 10, 2026 the Hub sent the rules without turning Provider Matching on and without the "Do Not Send" rule, so
   Instantly ignored them: it sends from whatever mailbox a campaign has when none matches a person's provider. Every campaign
   built before then, the drafts included, was corrected in Instantly that day. A follow-up goes from the mailbox that sent the
   person's first email, so check a campaign's first follow-ups after any change to these rules.
   The rules do not hold back a follow-up: on December 11, 2026, with Provider Matching on and the "Do Not Send" rule first, Texas –
   Home health & hospice owners sent 12 second emails from Google mailboxes to people on Microsoft whose first email had gone out on
   December 7, before the rules. Whether they hold back a first email has not been seen. So the people on Microsoft are now taken out
   of the campaigns ([People on Microsoft are held](#people-on-microsoft-are-held)).

Every email names the reader's county whole, as the Census does: "Cambria County", "Orleans Parish", "Matanuska-Susitna Borough",
"Bethel Census Area", "Capitol Planning Region". An independent city reads "Richmond City", "Baltimore City" or "St. Louis City", apart from
the county of the same name. Alaska's consolidated cities read by the city's own name ("Juneau", "Anchorage"), and the District of Columbia
reads "Washington, DC". Each lead carries the name as `place`, taken from Intel's list of the state's counties when the campaigns are built
(`placeName` and `placeFor` in `server/outreach/places.mjs`), and the copy writes `{{place}}`. Until December 15, 2026 the copy wrote
"{{county}} County", which would have read "Orleans County" for a Louisiana parish and "Richmond city County" for a Virginia city. Every
state launched before then has only counties. Its campaigns keep "{{county}} County", and its leads, including those added later, keep
`county` beside `place`, so they read as before. If Intel's list can't be read, a parish, a city and Washington are still named from
the county code. Alaska's people wait for a run when Intel answers, because only Intel's list tells a borough from a census area.

The first and second emails offer the free county report two ways: reply "yes", or click **open it here** (your request on December
8, 2026: "so they can at least click on it if they don't want to send an email"). The link opens the lead's own county's report as a
PDF on Intel, with no form to fill in; it is signed for that county when the lead is added and works for 150 days
(`server/outreach/county-link.mjs`, Intel's docs/HUB_MARKETING_FEED.md "County report links"). It names the county and, once the lead
has one, the lead's hidden reference (`r`), never the person's name or address. An open of a link with a reference is credited to its
campaign on Customer growth; a click still sends no lead the way a "yes" does. A lead with no county (or added while Intel's feed is not
set up) gets the free report form instead, with its state and county already chosen where known.

The reference comes from **County report attribution** (Settings → Customer growth), which records one for each Instantly lead after
the lead is added. Each run of the state launch task then signs the report link again, with the reference, for up to 150 leads
(`linkRefSigner` in `server/outreach/link-refs.mjs`, your request of December 10, 2026: links signed before it, or by hand, could not
credit an open). It changes only `report_path` on the lead, never the campaign, and skips a finished lead or campaign and "HOLD – PA
same-company extras". A lead whose reference isn't recorded yet keeps its link and is signed on a later run; with attribution off,
no lead gets one.

Campaigns built before December 8, 2026 get the link too (you answered "yes" the same day; `server/outreach/report-links.mjs`). Each
run of the state launch task gives a few of their leads their own link, and once every lead of a campaign has one, the campaign's first
and second emails take the link: the two "reply yes" sentences become today's, and nothing else in the campaign changes. Emails already
sent are not changed; a lead's next email carries the link. A finished campaign is left, and so are Pennsylvania's five built by hand,
whose leads the Hub has no county for (their copy was brought up to the December 10 copy by hand).

**Home health and hospice owners get their own agency's report** (your request on December 13, 2026, "Do 1": an owner cares more
about where their own agency stands than about their county). Their first email's report paragraph is written for each person:

- When Intel draws a report for the person's agency (a home health agency or hospice with a CMS number, and Intel has answered that
  report with the PDF), it reads: "Want to see where your agency ranks among the agencies in Cambria County? Your free report also
  shows the hospitals the county's residents use most and the physicians to see first. You can open it here, or reply "yes" and I'll
  send you the full Cambria County report too." (a hospice reads "your hospice … among the hospices"). **open it here** opens the
  agency's own market report on Intel, its web view when Intel has one, with no form, for 150 days. A "yes" still sends the county
  report.
- Everyone else (an agency Intel has no report for, a lead with no CMS number, or before Intel has been asked) reads exactly what the
  first email said before, with the county report link.

Each run of the state launch task asks Intel about up to 20 agencies, one at a time, and moves each one Intel answers to its own report
(`server/outreach/agency-report.mjs`). The check is signed without the person's reference, so it never counts as an open. An agency Intel
has no report for keeps the county report and is asked about again six hours later. Campaigns built before December 13 move the same way:
every lead gets the paragraph first (written as it read before), then the campaign's first email takes it, in both versions of the
county-fact test, so the test still compares only the opening. Emails already sent are not changed. Finished campaigns, Pennsylvania's
five built by hand, "HOLD – PA same-company extras" and campaigns no launch built are left alone. Only the first email changes; the
second still offers the county report.

The agency's link carries the same hidden reference as the person's county link and is signed again with it (`linkRefSigner`), so an
open of the agency's own report is credited to its campaign on Customer growth, beside county report opens, and counts in the Monday
scorecard's report openers. Recording those opens needs Settings → Customer growth → **Learn which agencies opened their report**, which is on.

**A mail gateway's scan is not an open** (marketing review of December 19, 2026). A company's mail gateway (Proofpoint, Mimecast and the
like) opens every link in an email as it lands, with a real browser, so Intel records it as an open: most of December 10 to 18's report
opens came 3 seconds to 18 minutes after the email that carried the link, often again after the next step, and only a handful came tens of
minutes or hours later, as a person reads. So an open of a county or agency report within twenty minutes after the lead's last email is
left out (`server/growth/scanner-opens.mjs`): the lead behind the reference comes from `private.outreach_link_ref_leads`, and when its last
email went out from Instantly's lead record, read only. An open it can't check (Instantly not answering, a reference with no lead yet) is
kept, as before. Opens recorded before the change stay as they are, so the open counts of December's campaigns still include scans.

A lead that already exists in Instantly and has no `report_path` can be filled in without rebuilding the campaign. From a checkout
of the Hub, linked to the Hub service in Railway (so `HUB_INTEL_FEED_SECRET` is injected and never typed):

```
railway run -- node scripts/mint-county-report-paths.mjs --csv leads.csv > report-paths.csv
```

The CSV needs `email` and `pa_fips` (or `fips` / `county_fips`). The output is `email,campaign,county,fips,report_path`. Put each
`report_path` on that lead in Instantly. It starts with `/` and the email already links
`https://www.caremetricintel.com/county-report{{report_path}}` (the home health and hospice owners' first email links `{{report_url}}`,
which the next run of the state launch task writes from the new `report_path`). Rows with no email or no five-digit FIPS are counted on the
terminal and left out. Do not pass the secret as an argument. After this release is deployed, the same command works inside the
service image (`node scripts/mint-county-report-paths.mjs`).

A large state takes a few hours to build. **Cancel** stops a launch before it sends. Campaigns it already made stay in Instantly
as drafts.

## Who gets which email

These are the rules Pennsylvania was built with (`server/outreach/segment.mjs`).

| Facility | Campaign |
| --- | --- |
| Nursing home in **Your local counties** (default: Cambria and the seven around it) | Local nursing homes (signed without "Dr.") |
| Nursing home in a chain of 20 or more buildings | Chains – corporate: one email to the chain's head office (its largest building's administrator when the head office has nobody to write to) |
| Nursing home in a group of 2 to 19 buildings | Regional groups – leadership: one email to the group |
| Each other building of a chain or group | Skilled nursing administrators: to the building's own administrator or executive director (owner, December 8, 2026: "yes chain and group") |
| Any other nursing home | Skilled nursing administrators |
| Home health agency or hospice | Home health & hospice owners |
| Assisted living home | Assisted living: one email per operator of two or more homes, to the operator first |
| Personal care home | Personal care homes: one email per operator of two or more homes, to the operator first |

These are left out:

- a nursing home in a hospital;
- any facility run by a government;
- a home health agency or hospice in Cambria County, your home county (its nursing homes and assisted living homes are written to);
- a national home health or hospice chain (Bayada, Amedisys, Gentiva and the like);
- the second agency of a business with two (a home health agency and its hospice);
- the other assisted living or personal care homes of an operator;
- an assisted living or personal care home with fewer licensed beds than **Fewest beds for a home to be looked up** (40), or whose state
  publishes no bed count for it;
- a person whose facility the launch has no county for ("No county on file"). Every email names the reader's county ("referral
  sources in {{place}}"), so such a person would get "referral sources in  County". Nine leads of Florida's, Texas's and
  New York's launches nearly did on December 12, 2026 (agencies the feed listed without an address); their counties were filled in
  from the NPI registry by hand. Since then the campaigns step leaves such a person out, and the notice that the people were added
  says how many. To write to one later, its county and county code are filled in on the launch and the person is set back to
  "Found"; the next run adds them.

### Assisted living and personal care homes

You decided on December 6, 2026: "this software is designed for home health, hospice, nursing homes, personal care and assisted
living. Make sure marketing to all entities - not just home health and hospice." For email: "We aren't sending emails to pch's right
now", then "You can do assisted living." On December 7 you set who in Cambria County is left out: "no home health or hospice
agencies in Cambria county should get an email. everybody else can." So Cambria County's assisted living homes get the assisted living
email like any other.

On December 8, 2026 you added: "Don't search any assisted living/personal care under 40 beds", then "Also do personal care homes."
Settings → Customer growth → **Fewest beds for a home to be looked up** (default 40) leaves out a home with fewer licensed beds, and a
home whose state publishes no bed count (Intel sends each home's licensed beds as `beds`; the launch keeps them as its size). 0 looks
up every home. Personal care homes get a campaign of their own, **Personal care homes**, with the assisted living letter in a personal
care home's words, so a state whose assisted living campaign was built before can be chosen again for them.

The homes come from Intel's company directory (its `assisted_living` market: assisted living and memory care; its `personal_care`
market: personal care and domiciliary care homes). Intel gives
a home only where its state's licensing list may be used this way, and it says how many it held back. When it holds back every home of a
state, you get a note and the other kinds go ahead. A licensed home has no CMS number, so its launch id is `L` and nine letters or
digits made from Intel's key.

The copy is `server/outreach/copy.mjs`: one sequence for each kind of organization (home health and hospice, skilled nursing, your
local nursing homes, chains, regional groups, assisted living and personal care homes). Only each link's `utm_campaign` names the
state (`oh-snf`, `oh-starter`). A test checks that Pennsylvania's copy equals `server/outreach/fixtures/pa-*.json`, the copy its
campaigns in Instantly carry. It also checks that no email has a telephone number or a discount as a number, that no sentence is
longer than 30 words, and that every email greets the reader.

The copy was rewritten on December 10, 2026 at your request ("professional, compelling, and speak almost personally to the prospective
customers"), after 398 emails of the December 9 wording drew no reply. Each first email opens with a question about the reader's own
county, your story follows in a sentence or two, and its one ask is the free county report: the hospitals residents use most, the
physicians who see the most Medicare patients, and the county's largest providers of each kind. The second email offers the report
again, and the third offers the trial (free for 30 days, no credit card required), the starting price and an easy reply. No email
refers to an earlier one, so a lead part-way through a sequence when the copy changes still reads it sensibly. Every email opens
`Hi {{firstName | there}},`: a lead Instantly has no first name for reads "Hi there," instead of "Hi ,". The same week every campaign
with emails still to send was brought up to it in Instantly, Pennsylvania's built by hand included; the finished, held and test
campaigns were left as they were.

The third email's caremetricintel.com is a link tagged with its campaign and its email (`utm_content` `e3-trial`, or `e3-pilot` for
chains), so a trial started from it is counted for it. Until December 6, 2026 the emails named the address as plain text, which mail
clients link without tags; Pennsylvania's campaigns were changed in Instantly the same day, before any email went out. Campaigns
built before December 10 also carry `e1-ps`, `e2-trial` and `e3-competitors` on the emails sent before that day.

Since December 18, 2026 the first and second emails also close with one line naming the free 30-day trial with no credit card
(owner: every Intel email names it), linked and tagged `e1-trial` and `e2-trial`; the report stays the first email's main ask. The
Marketing Manager's `outreach.launch` task brings the running campaigns a launch built up to it, a few each run (`trial-lines.mjs`):
only the first and second emails change, every version of them, just before the signature; Pennsylvania's campaigns built by hand and
finished campaigns are left as they are. The trial links still open Intel's sign-up form tagged `utm_source=cold-email`, which Intel
now counts by campaign (`cold-email-<campaign>`) in the marketing reports' **Intel sign-up form by link**.

Each email in the copy names the day it goes out (1, 4, 9), and `copy.mjs` turns those days into Instantly's waits. Instantly reads a
step's wait as the time after that email, before the next one ([its help](https://help.instantly.ai/en/articles/7916860-time-to-wait-between-steps)).
Until December 6, 2026 the waits were 0, 3 and 5, written as if each were the wait before its own email. That would have sent every
lead's second email right after its first. It was found before any email went out, and the five Pennsylvania campaigns were corrected
in Instantly the same day (3, 5, 5). A test now checks that every sequence sends on days 1, 4 and 9 and that no step waits 0 days.

The emails promise only what Intel's catalog publishes (December 5, 2026). The chain and regional emails no longer mention a discount
for more than one building: no such discount exists. The Founders Sale's introductory rate ended on December 8, 2026, so the only
price an email names is "Plans start at $99 a month." A launch whose copy names any other price or discount is refused
before anything goes to Instantly. The AI team's answers to replies are held to the same offer.

## Finding the people

This is `server/outreach/people.mjs`. Free sources come first (December 8, 2026: spend as few Hunter credits as possible). Hunter is asked only after they find no one, and a credit is spent only when Hunter returns an address.

1. The facility's website, by a web search, before any Hunter call. It is kept only when a page names the facility. Hunter's Domain Search by company name runs only when that search cannot place a site. A chain's or group's head office is still asked by its company name, because its page is not one building's.
2. The confirmed site's contact, team and about pages. A named person with a title that decides, whose address those pages publish on that domain, is kept with no Hunter call. Never info@. A domain that accepts every address keeps a published address; Hunter's own accept-all result is kept only when Hunter saw it published, at a score of 90 or more.
3. Names gathered for free (CMS owners, the license administrator or a person licensee, the team page, the NPI authorized official), then Hunter's Email Finder for at most two of those names on the confirmed domain. A miss is free.
4. Hunter's Domain Search only when those found no one, within **Most Hunter searches for one state**. Each facility records which source found the address and how many Hunter credits it spent. The launch summary shows the credits spent and how many addresses came off the facilities' own sites.

The checks that follow still decide whether a domain and a person are the facility's own.

1. **Domain Search.** When the web search cannot place the site, Hunter is asked by the facility's name, or by a chain's or group's name for its corporate email. It answers
   the business's domain and up to ten senior people there with their addresses.
2. **Domain check.** The domain is kept only if it is the business's own: an operator's site carrying most of the facility's
   name, never a directory, a page builder or a government site. A website abroad is never kept either: a country's domain
   (`.co.uk`, `.com.au`, `.pl`, `.eu` and the like; `.us`, `.co`, `.io` and other domains US businesses use stay) is a
   same-named business in another country, which Hunter can answer for a US facility's name.
   Hunter places few companies, so unless it places the domain in the facility's own state, the business's own pages are read
   (the contact finder: robots.txt honoured, private addresses refused) and one of them must name the kind of care and the
   facility's state, or its town on a page that names no other state. A chain's or group's head office may be anywhere, but its
   pages must still be a care provider's. A site that doesn't show it, or can't be read, is not used ("The website Hunter found
   does not show this facility's state and care"). On December 7, 2026, before this check, about one in six of the people found
   for Florida's and Texas's launches was at a same-named business elsewhere or one that gives no care, and was taken out by hand.
3. **Choosing the person.**
   - At a facility: the owner, the CEO or president, the administrator, the executive director, or the director of admissions,
     marketing or business development.
   - At a head office: the officer for marketing, sales, business development or admissions first, then operations, then the
     CEO.
4. **Email Finder.** Before a broad Domain Search, and after a published address, Email Finder searches are tried for up to two
   names, best first: an agency's individual owner CMS lists, the person the business's own pages name with a title that decides
   (its team, about or contact page: the administrator, executive director, owner …; since December 8, 2026), and the official the
   NPI registry lists for the facility. A nursing home's individual owners come from CMS's Ownership file. An assisted living or personal
   care home uses the administrator Intel sends with the license, or the licensee when that name is a person's rather than a company's.
   A miss costs no credit. The Domain Search runs only when this finds no one.
5. **The website by a web search.** This now comes before Hunter (the order at the top of this section). The search is the
   facility's name, town and state, and its kind of care when the name doesn't say it (the same search as the roster's,
   `HUB_GROWTH_SEARCH_API_KEY`). The result must carry the facility's name and clearly beat every other result. It must be an
   operator's own site in the United States, never a directory, a page builder or a site abroad. It is kept only once one of its
   own pages names the facility (most of the words that tell it apart), its kind of care, and its state, or its town on a page
   that names no other state. On December 8, 2026 Hunter had given no website for any of North Carolina's 175 misses, and a web
   search found it for most of 20 tried by hand. A website with nobody who decides is noted "Nobody who decides found". The launch
   counts both (`webSites`, `webFound`). A web search costs no Hunter credit.
   **When the web search is turned away** (its account is out of credits, its key is refused, its limit is reached, or it is
   down), the facility is not looked up at all and stays "To look up": it is never saved as having no website. The run asks again
   a few times, then stops until the next run, and State launches says the state is waiting for the web search. After about a
   quarter of an hour of refusals you get one email saying so. Add credits in your Brave Search account; the lookup goes on by
   itself once the search answers. Until December 10, 2026 a refused search read as "no website": New York's 620 lookups that day
   found no website through the search, and its facilities were looked up again once the account had credits.
6. **The website pass.** For a facility the company-name search could not place, for one whose website named nobody who decides, and for a chain building an earlier gather left out, the web search comes first (Brave). Hunter is asked only about a domain a page of that site confirmed, and only up to **Most Hunter searches for one state**. A company-name search that returns another business does not spend that number. When nothing else is open, and **Look up websites for facilities already gathered** is on, the Marketing Manager starts this for the oldest launched state that still has such facilities. People it finds join the campaigns already sending. A website found after the Hunter number is used waits. Raise that number one step, and only while bounces stay under **Pause cold email at this bounce rate**, then choose **Look up websites** again.
7. **A chain's or group's other buildings.** Since December 8, 2026 (owner: "yes chain and group") each building beside the head office
   is written to its own administrator or executive director, never an owner or chief executive, whom the chain's own email reaches.
   On the building's own website (its domain carries a word of its name that is not the chain's, such as its town) Hunter's people
   are chosen as usual. On the chain's domain Hunter lists people from anywhere in the chain, so only the name the NPI registry lists
   for the building is looked up with the Email Finder. Instantly's people search takes only someone in the building's town with a
   facility title, and looks a building up even when it already found someone at its chain. In the campaigns a building's person may
   share the chain's domain; the same person twice is still left out, by address and, at one chain's buildings, by first and last name
   (the Email Finder can give one official an address at each building's own domain). A computer administrator ("Senior System
   Administrator") is never taken for a facility's administrator. Before then, the other buildings were left out ("Its chain's
   head office gets the email").
8. **Checking the address.** An address is kept only if all of these hold:
   - it is on the business's own domain;
   - Hunter's check calls it valid with a score of 80 or more, or, on a domain that accepts every address, Hunter saw it
     published with a score of 90 or more.

   An address is never guessed.

Hunter charges a search credit only when it returns an address. A facility usually costs one search, three at most (with the web search), and a chain
up to four. **Most Hunter searches for one state** (default 400) caps a launch. Chains, groups and your local nursing homes come
first, then smaller facilities.

A facility Instantly's people search already answered for (below) can be put back to be looked up again with the web search: it
is not asked about in Instantly again, and keeps Instantly's note when nothing more is found.

When the searches run out, the launch is still built from the people found. Choose **Find more people** once Hunter is topped
up.

**When Hunter's own plan is used up.** Hunter answers 429 when the plan's searches are used up (403 is only its per-second rate limit).
Then the launch goes on without Hunter: the web search still finds each facility's website, a person is kept where the facility's own
pages publish their address, and a website that needs Hunter to name its person is saved for later. You get one email, "Hunter is out of
searches", and the launch moves on to its campaigns as usual. Each run asks Hunter once more, so it picks up again by itself once you add
searches. Until December 19, 2026 the Hub read the two codes the other way round: California's launch waited "for the rate" from
December 14 with Hunter's searches used up, told no one, and the people it had found never reached a campaign. It looks up the rest and adds them to the same campaigns. On November 28, Hunter had about 800 searches left until it resets, and a
large state has 2,000 facilities or more. A big state needs more searches than that, or a larger Hunter plan.

### Instantly's people search

Hunter is asked by a facility's name, and it places few assisted living homes and small facilities. On December 8, 2026 Pennsylvania's
assisted living build found one person for 57 homes, and Hunter gave no website for about four of five of Florida's. So where Hunter
places no one ("No website of its own found", "Nobody who decides found", or a website that was not the facility's), the Hub asks
Instantly's people search (`server/outreach/supersearch.mjs`; owner, December 8, 2026):

1. **Who works there.** The people of the business named like the facility: its operator's name, its own name, and the part of its name
   before " of " or " at " ("Providence Place Of Pottsville" asks for "Providence Place"), in its state, with a title that decides. A
   person counts only when the business's name is the facility's own: every word that tells the business apart is in the facility's
   name, and two such words unless the facility has only one ("Rosecrest"). "Providence" alone, or a different operator of the same
   town, does not count.
2. **Who to write to.** At a chain, a group or an operator of two or more homes, the operator's leaders first (chief executive,
   operations, marketing …); elsewhere the facility's own first: someone in its town with a facility title (executive director,
   administrator …). A head office's vice president who lives in town is not the facility's own.
3. **Their work address.** Instantly looks up that person's work address and checks it. An address it did not find valid, at a free
   mail service, abroad, or at a website that does not show a care provider, is not used. The lookup list Instantly makes is deleted
   once read.
4. **One person per business.** A campaign keeps one person per business, so once Instantly has found someone at a business (its
   LinkedIn company), another home of it is not looked up: it is marked "Someone at the same business was already found" and costs
   no lookup. Pennsylvania's re-run on December 8 spent 4 of its 20 lookups on more people at Providence Place Senior Living, whom
   the campaign then dropped, and about 300 of Florida's homes share a name with another of its homes.

**States Instantly hides.** On December 8, 2026 Instantly's people search showed the people it found in Pennsylvania, North Carolina
and Georgia, and hid everyone in Florida, Texas, Ohio and California (its preview answers how many it found and shows none, and a paid
lookup in Florida imported no one). Where it hides a state's people, the Hub stops asking for that state, tells you once, and leaves
each facility as Hunter left it, so a later **Find people with Instantly** can ask again. Florida's first re-run had marked 235 homes
"Not found in Instantly's people search either" from those hidden answers; they were put back as Hunter left them.

A lookup that finds an address uses one Instantly credit. **Most Instantly email lookups a month** (default 300, from the 1st, Eastern
time) caps them; 0 turns the people search off. A facility Hunter misses during a build goes to Instantly at once, while lookups are
left.

**Find people with Instantly**, on a ready or launched state with facilities not found, looks up the facilities Hunter could not place
in a build that came before the people search, without spending Hunter searches again. A launched state is built again (one state at a
time: no other may be open), the people found join its campaigns, which are already sending, and it is launched again on its own. A
campaign made for a kind of organization it did not have starts on its own after the Launch button's checks
([Later batches start on their own](#later-batches-start-on-their-own)). When the month's lookups run out, the facilities
not yet asked about go back to "Not found" and the button asks about them next month. A facility Instantly also could not place is
marked so ("Not found in Instantly's people search either") and is not asked about again.

## Replies and opt-outs

Instantly reports every campaign in the workspace to the Hub, Pennsylvania's built by hand included. The address is
`/api/growth/instantly`. It carries a key made from `HUB_GROWTH_SIGNING_KEY`, so it needs no secret of its own. The Hub
subscribes the webhook itself once `INSTANTLY_API_KEY` is set (`server/outreach/webhook.mjs`).

| Instantly reports | The Hub |
| --- | --- |
| "no thanks", "not interested", "remove me", an unsubscribe, or a lead Instantly marks not interested | Puts the address, its business's own domain and the facility on the do-not-contact list for good. That list also covers your own sequences and the Marketing Manager's cold email. |
| A bounce | Marks the facility bounced. Instantly stops the lead. |
| Any other reply to a launch's campaign, Pennsylvania's included | The AI team answers it (below). |
| An automatic reply (out of office, has left) | Nothing. Instantly keeps or stops the lead itself. |

### Opt-outs reach Instantly

Before a state's people go into Instantly, each is checked against the do-not-contact and suppression lists. After that, an
opt-out through any other Hub email (a growth email's unsubscribe link, one of your own sequences, a complaint, a bounce) used to
stay in the Hub: Instantly was never told and kept sending the campaign's remaining steps. Now, every five minutes, the Hub adds to
Instantly's blocklist:

- each address the Hub holds (a state launch's people, growth contacts, your own sequences' people) that is suppressed or on the
  do-not-contact list, or whose facility is on it;
- each business domain on the do-not-contact list;
- each address Instantly itself reported as opted out, so a "no thanks" in one campaign stops it in every other campaign too;
- each customer and trial user: the billing contact of every live subscription, and everyone who started an Intel trial. Their
  business domain goes on too, unless it is a mail service such as Gmail or an internet provider;
- the Hub's own organizations and test sign-ups, and their domains.

The same list (`private.outreach_exclusions()`) keeps a customer, a trial user or one of our own organizations out of a new state
launch and out of the Marketing Manager's cold email. A prospect who starts a trial halfway through a sequence stops getting it
within five minutes. Our own sending domains are never blocked: blocking them would disturb warmup. An address on one of our
sending domains, or on the owner's own address, counts as a test, never as demand.

Instantly checks its blocklist across ongoing campaigns, so a blocked address stops getting email even when it is already in a
sequence ([Instantly's help](https://help.instantly.ai/en/articles/7913412-how-to-stop-sending-to-specific-leads)). That covers
Pennsylvania's campaigns built by hand as well. No lead is deleted from Instantly, so its history stays in the Unibox. The sweep only
ever stops email.

It runs while **Settings → Customer growth → Tell Instantly about opt-outs** is on (on by default) and `INSTANTLY_API_KEY` is set,
whether or not the AI team runs. An entry Instantly refuses is tried again, waiting a little longer each time (at most a day); after the
third refusal you get an alert naming it, so you can add it in Instantly yourself (Settings → Blocklist). The **Ready to send?** list
on State launches says how many opt-outs Instantly has and whether any are stuck. The Hub keeps an address only as its hash once
Instantly has it; a block is audited (`growth.instantly_blocked`) without the address.

An address that is later taken off a Hub list stays on Instantly's blocklist; remove it there by hand if that is ever wanted.

### People on Microsoft are held

Your mailboxes land in Outlook's junk folder (Instantly's placement tests, December 8 to 11, 2026), and Instantly's "Do Not Send" rule
does not hold back a follow-up to someone a Google mailbox already wrote to. So, every five minutes, the Hub moves each person Instantly marks as on Microsoft (Outlook,
Microsoft 365, a security filter in front of it included) out of the state launch campaigns into one Instantly lead list, where nothing
is sent to them (your request on December 11, 2026: "Take the Microsoft users out of every campaign into a separate list"). The 709
people in the campaigns that day were moved by hand to the list "Microsoft recipients – held (Google senders land in Outlook junk)",
and the Hub keeps it so for the people added later (`server/outreach/microsoft-hold.mjs`).

- Only the campaigns the Hub built are read: every state launch's, Pennsylvania's included. HOLD, the TEST campaign and anything you
  made yourself in Instantly are not.
- A person moves only while they still have email to come and have never replied. Anyone who replied, finished the sequence, bounced
  or unsubscribed stays where they are, with their history.
- A moved person keeps their name, county, report link and every other detail, so they can go back into a campaign (in Instantly:
  the list's leads) once a placement test shows a mailbox reaching Outlook's inbox.
- Instantly needs a few minutes to tell which provider a new person is on. A campaign the Hub has just added people to is read again
  on the next run, and so is one with anyone Instantly has not placed yet; one found clear is read again half an hour later. A run
  stops after a minute or 500 people, and a campaign it did not finish goes on from where it stopped on the next run.
- The Hub never re-adds someone already in Instantly, so a person on the list is not put back into a campaign by a later launch.

It runs while **Settings → Customer growth → Hold Instantly recipients on Microsoft** is on (on by default) and
**Instantly list for recipients on Microsoft** names the list, whether or not the AI team runs. Each move is logged
(`instantly_microsoft_held`) with the campaign and how many moved. Off: people on Microsoft stay in the campaigns and are emailed from
Google mailboxes.

### Bounces pause an Instantly campaign

Every half hour, while **Settings → Customer growth → Pause cold email at this bounce rate** holds a number (5), the Hub reads the last
seven days of every sending campaign in the Instantly workspace, the hand-built ones included, and pauses one whose emails bounced past
it: two or more bounces, at least 20 sent, more than the percent (`server/outreach/guard.mjs`). You get an alert once a day per campaign
with its figures. Clean its list in Instantly, then resume it on State launches or in Instantly; while its last seven days stay over the
line it is paused again, unless you raise or clear the setting. It runs whether or not the AI team runs, and never sends anything.

### What the campaigns teach, on the Monday scorecard

Since December 10, 2026 the Monday scorecard shows every state and kind of organization with 20 or more people emailed, with Instantly's
replies, bounces and county report opens, best reply rate first, and the newest inbox placement test that has results
([Monday scorecard](MONDAY_SCORECARD.md#what-it-says)). The Hub reads placement tests and never runs one: start one in Instantly.

## The AI team answers the replies

Your decision on November 28, 2026: "I don't want to do that. My ai workforce should handle all of that". While **Settings →
Customer growth → Answer Instantly replies with the AI team** is on (it is by default), every reply goes to the Sales Executive
(`server/outreach/replies.mjs`):

1. It reads the thread in Instantly: the prospect's email, what you sent before it, and whether anyone answered since. An email
   already answered, an automatic reply, or a campaign no launch made is left alone.
2. It reads what they want, with your fact sheet and sales playbook, the same way it answers prospects in Communications.
3. "No thanks", "not interested" or "stop": the address goes on the do-not-contact list, and nothing is sent.
4. A request for the free county report: Intel emails the report for the lead's county, once per address and state, and the answer
   says it is on its way. The Hub asks through Intel's signed route (`POST /api/hub/county-report`, Intel's
   docs/HUB_MARKETING_FEED.md "County report"), which allows the Hub 120 reports an hour; the public form's endpoint, used before,
   allows each caller five an hour, so the sixth "yes" in an hour got no report. The public endpoint is used only when Intel's feed is
   not set up or Intel's release has no signed route yet. The report is for the county the launch wrote to, by its county code, so
   a Louisiana parish, an Alaska borough or a Virginia city gets its own; a county the prospect names is matched in the state the way
   the launch matched it. A bare "yes" goes before anything else reads the reply, also over a greeting, a sign-off and a signature
   ("Hi Kevin, yes please. Thanks, Jane Smith, Administrator"). Only what reads as a signature is set aside: a sign-off, a name, a
   title, credentials, the facility, a street address, a telephone number, a website or the sender's own email address. Anything
   else after the yes ("for our Altoona office", "Just Allegheny please", "Use jane@example.com", a county alone, a question) leaves
   it to be read first, and so does a one-word name with no sign-off above it.
5. Any other question: it writes an answer that must pass every check on a sales answer (no demo or call, no price that is not on
   the fact sheet, no promise, no named competitor, links only to CareMetric's own pages). Instantly sends it from the same mailbox,
   in the same thread, signed the way your campaign email was (without "Dr." for your local nursing homes).

The answers have their own step on the AI team page, **Cold email replies**. Like every new step it starts off, so each answer
waits for your approval until you choose **Automatic** next to it. From then on they go out without you, and **Keep approving**
takes them back. An answer that went out is a line in your end-of-day summary.

An answer you approve is checked again just before it is sent. It is not sent when someone has already answered the email, when the
prospect has written again since the email it answers (a "remove me" included), or when the address is suppressed or on the
do-not-contact list, by itself, by its domain or by its facility (`private.outreach_email_stopped`).

A reply is matched to a facility only within the launch whose campaign it came from, so a "yes" in a campaign built by hand never
sends the county report of a facility another launch holds at the same address. A report Intel could not send gives its claim back,
so the next "yes" asks again, and the Hub asks again by itself: 15 minutes, an hour and two hours later, four tries in about three
hours (a new Sales Executive reply task that owes the report, or, while the Hub answers replies without the AI team, the Marketing
Manager's `outreach.report` task). The report still goes if someone answered the email by hand in the meantime, and the answer follows
it as usual if nobody did. Only when the last try fails are you told, and told to send it from Intel. A report that can't go is not
asked for again, and you are told why at once without being sent to Intel: an address that bounced, complained or unsubscribed from
Intel's email, a county Intel has no data for, or a request Intel refused. An address put on the do-not-contact list between tries
gets nothing more, on any try (review of the free reports, December 15, 2026). **Find more people** keeps one person per business: a domain a launch has already put in a campaign
counts, as on the first pass. A facility on the do-not-contact list also stops the Marketing Manager's own cold email to its
organization.

You are emailed only when a reply needs you: a price or terms to negotiate, a contract, a security questionnaire, a complaint, a
question about an existing account, anything the fact sheet does not answer, possible patient or resident details, a draft the
checks refused, or a report Intel could not send after its last try or will not send. The email names the person and links the thread in Instantly.

It needs **Settings → AI team → Let agents send customer messages to the AI** on and the model key, like every Sales Executive
answer. With the setting off, the Hub goes back to telling you about each reply to answer in Instantly's Unibox: one email for each
reply, Pennsylvania's hand-built campaigns included, naming the person and the campaign and linking the thread, never quoting what
they wrote (an alert never quotes a message someone sent us, `server/agents/notify.mjs`). Only a launch the Hub built then sends the
county report for a "yes" itself; a hand-built campaign's "yes" is left to its own Instantly workflow, and you are told.

Pennsylvania's hand-built campaigns had their own Instantly workflows for the county report. Pause those three workflows in
Instantly once the Hub answers the replies, so a "yes" gets one report.

## Replies waiting for your answer

So that no reply waits forgotten, whoever answers it (your request on November 28, 2026: "make sure all emails and replies are
answered"), the Marketing Manager reads Instantly's Unibox every half hour (`server/outreach/unanswered.mjs`). With the AI team
answering, a reply still listed is one whose answer waits for your approval (Cold email replies, until you choose Automatic), one the
Sales Executive left to you, or one whose webhook never reached the Hub.

A reply waits for you when it is the newest email a lead sent in its thread in the last 14 days and it is not:

- an automatic reply (Instantly's own flag, or an out-of-office, a "no longer with the company" or a notice that the person retired or
  that you should update your contact);
- a "no thanks" (Instantly stops the lead and it goes on the do-not-contact list, so an answer would be one more email they asked not to
  get), in its words or by Instantly's own reading of the email as not interested. The email's own reading comes first, so a question a
  lead asks after saying no is still listed.

Since December 10, 2026: from December 7 two replies were listed twice a day that needed no answer, a polite "at this time, we are no
interested" the Sales Executive had already read and opted out, and a notice that the contact had retired.
- a short "yes" to the county report, which the report answers.

It is answered once its thread holds an email you sent, or scheduled, from the Unibox after it. A reply still waiting four hours after it
arrived is listed in one email to you, "A reply in Instantly is waiting for your answer", between 7:00 and 21:00 Eastern. It comes again
when a new reply joins the list, and each morning while any waits. Mail that reaches the mailboxes without a lead or a campaign (warm-up, notices) is never listed.

The Hub reads ten threads a run, oldest first, to stay inside Instantly's limit of 20 reads a minute. Nothing is written to Instantly and
nothing is sent to anyone but you. The task's result on the AI team page shows `replies`: threads checked, replies waiting, and whether
you were reminded. Why it was added: the [November 28 review](AI_WORKFORCE_REVIEW_2026-11-28_INSTANTLY.md).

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
| Migration and contract | `20261128100000_state_launches.sql` adds the settings, `private.state_launches`, `private.state_launch_targets`, the Hub server's functions and the owner's commands. `20261128100100_state_launches_contract.sql` declares `platform.agents.state-launches.v1`. `20261128200000_instantly_replies.sql` adds the answers: the `outreach.ai_replies` setting, the `outreach.reply` action kind with its own autonomy step (Cold email replies), and the county report claims. `20261128200100_instantly_replies_contract.sql` declares `platform.agents.instantly-replies.v1`. |
| Server | `server/outreach/`: `launch.mjs` runs each stage, handles the webhook, builds the page's board and runs the half-hourly reply check; `replies.mjs` is the Sales Executive's `outreach.reply` task and the action that sends its answer; `unanswered.mjs` finds the replies still without an answer. The other modules are `cms.mjs`, `segment.mjs`, `people.mjs`, `instantly.mjs`, `copy.mjs`, `webhook.mjs`, `readiness.mjs` and `store.mjs`. |
| Owner commands | The growth service's `launches`, `launch`, `launchRequest`, `launchApprove`, `launchMore`, `launchCancel` and `launchCampaign` (pause or resume) operations. |
| Controls | `20261128220000_state_launch_controls.sql` adds **Days a mailbox warms up before Launch** (`outreach.warmup_days`) and `hub.state_launch_campaign`, the owner's audited pause and resume. `20261128220100_state_launch_controls_contract.sql` declares `platform.agents.state-launch-controls.v1`; until then the page shows no Pause or Resume. |
| Readiness | `server/outreach/readiness.mjs` (mailboxes, the State checker's rules); Instantly's figures and warm-up come from `instantly.mjs` (`analytics`, `mailboxes`, read at most once a minute); Intel's verdict from its signed `POST /api/hub/state-readiness` (Intel's `docs/HUB_MARKETING_FEED.md`, "State readiness"), read by `server/growth/intel-feed.mjs` (`stateReadiness`) every ten minutes. |
| Opt-outs | `20261128230000_instantly_optouts.sql` adds **Tell Instantly about opt-outs** (`outreach.instantly_optouts`), `private.instantly_blocks` (what Instantly was told), `private.outreach_block_next`, `private.outreach_block_done` and `private.outreach_block_counts`, and makes `private.state_launch_event` queue an opted-out address. `20261128230100_instantly_optouts_contract.sql` declares `platform.agents.instantly-optouts.v1`. `server/outreach/optouts.mjs` runs the five-minute sweep from `server/main.mjs`; `instantly.mjs`'s `block()` adds one entry. |
| Next state on its own | `20261207010000_state_launch_next_states.sql` adds **Build the next state on its own** (`outreach.auto_next_state`), **States to build next** (`outreach.next_states`) and `private.state_launch_auto_request`, which queues the first listed, verified state that never had a launch (audited with `auto: true`). `launch.mjs` `autoQueue` calls it when `outreach.launch` finds nothing open, reading Intel's verdict from the same ten-minute copy as the page. Before the migration the call fails with 42883 and nothing is queued. |
| Assisted living | `20261207020000_state_launch_assisted_living.sql` widens the facilities' kinds (`assisted_living`, and `personal_care` for later) and campaigns (`residential`), takes each kind in turn in `private.state_launch_pending`, and adds `private.state_launch_covered` (the campaigns earlier launched launches of the state built). `segment.mjs` `residentialTargets` sorts the homes Intel's `company_directory` gives (`residentialMarkets`: assisted living only); `copy.mjs` has the sequence. Before the migration, `covered` answers nothing and a home is refused by the table's check, so apply it before the deploy. |
| Personal care homes and bed counts | `20261208080000_state_launch_personal_care.sql` adds the setting `outreach.residential_min_beds` and the campaign `personal_care`. `segment.mjs` `residentialTargets` leaves out a home under the fewest beds or with no bed count (`too_few_beds`, `beds_unknown`) and puts a personal care home in its own campaign; `launch.mjs` `segmentSettings` lets a state chosen again gather them. Before the migration, a personal care home is refused by the table's check, so apply it before the deploy. |
| Later batches on their own | `20261210110000_state_launch_auto_start.sql` adds `private.state_launch_owner_launched` (a launch of the state reached launched with an approver, or an audited `growth.state_launch_approved`), `private.state_launch_auto_candidate` (the open ready launch of such a state, with the state's started campaigns) and `private.state_launch_auto_start` (ready to launching, audited `growth.state_launch_auto_started` with no actor; or, given a reason, keeps it ready with `progress.autoWaiting`), and adds `autoStart`, `autoWaiting` and `waitingLeads` to `private.state_launch_picture` and `autoStart` to `hub.state_launches`. `20261210110100_state_launch_auto_start_contract.sql` declares `platform.agents.state-launch-auto-start.v1`. `launch.mjs` `startBlocked` makes the checks (`readiness.mjs` `autoStartClears` words them) and `autoStart` runs after a build and on each idle run; `activate` sends the one update. Before the contract every ready launch waits for Launch. |
| Page | `src/admin/StateLaunches.tsx`, the State launches page (`/admin/launches`). |
| County names | `places.mjs` `placeName` turns a Census name from Intel's `counties` into the place the emails name, and `placeFor` adds the fallback from the stored word and county code. `launch.mjs` `campaigns` reads the state's names once a build and gives each lead `place` (`instantly.mjs` `leadFor`) beside `county`; it waits (`intel_counties`, retried) only for an Alaska place it can't name. `copy.mjs` writes `{{place}}`; `legacyText` and `legacyCopy` turn it back into "{{county}} County" for the campaigns built before December 15, 2026, which the report link and county fact backfills still match. `report-offer.mjs` and `county-fact.mjs` read `place`, else "<county> County". No migration. |
