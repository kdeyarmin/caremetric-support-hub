# AI workforce review: the AI team and Instantly

Reviewed November 28, 2026, against Hub `main` at `c9e0391`, the production Hub (Railway and its database, read-only) and the Instantly
workspace (read-only).

**The owner's ask:** "comprehensive review of the ai workforce and how it works with Instantly and make sure all emails and replies are
answered and the complete workflow is built and working perfectly".

**Answer in one paragraph.**
- **No email or reply is waiting on anyone.** Instantly has sent nothing and received nothing: all six campaigns are drafts. The Hub's
  own cold email is off, and its three owner-sequence batches were stopped before any email went out. Nothing in Communications from a
  customer or prospect is waiting for an answer.
- **The path from choosing a state to Launch is built and idle as it should be.** Pennsylvania is ready, the webhook is subscribed and
  the Marketing Manager's task runs every five minutes without errors.
- **The path after Launch had a hole, now closed.** A reply to Pennsylvania's campaigns would have reached nobody but the Unibox, and
  nothing would have reminded the owner of a reply left unanswered. This change alerts on every reply in every campaign and reminds the
  owner every half hour until each one has an answer.
- **Do not click Launch yet.** The mailboxes started warming today.

## What production showed (November 28, about 17:30 UTC)

| Part | State | Reading |
| --- | --- | --- |
| Instantly campaigns | 6, all drafts: the five Pennsylvania campaigns (573 leads) and "HOLD – PA same-company extras (do not launch)" | Nothing has been sent |
| Instantly Unibox | 0 emails sent, 0 received, 0 unread | No reply exists yet |
| Instantly webhooks | 5 active (reply, unsubscribe, not interested, bounce, interested) to `https://help.caremetric.ai/api/growth/instantly`, made by the Hub at 06:37 UTC; 0 deliveries | Ready; untested by a real event |
| Instantly workflows | 3 active "County report on "yes" reply" workflows covering the five Pennsylvania campaigns, each run once as a test | A "yes" gets its report |
| Mailboxes | 8 Google mailboxes on 4 domains (and the Airmail Rocket inbox, left out), 30 a day each, **warm-up started November 28, score 0** | Not ready to send |
| State launches | Pennsylvania `ready` (built by hand); `outreach.launch` every 5 minutes, last result `idle`, no error | Waiting for the owner's Launch |
| Settings | Build state launches in Instantly: on; the 8 mailboxes listed; states, local counties and limits at their defaults | As documented |
| The Hub's own cold email | Growth email sending off (16:57 UTC); Send your own email sequences off; batches 1 to 3 stopped at 16:55 UTC, 51 emails cancelled, none sent | Instantly is the only sender now |
| Communications (45 days) | No customer or prospect waiting. "New" items are vendor notices, the D&B iResearch case 11285001 (four emails, the last on November 24 saying it was resolved), one of the Hub's own trial emails returned, and one inbound text on November 11 | The text and the D&B case are the owner's to look at |
| Agents | 11 active on Act | |

## What was wrong, and what this change does

1. **Replies to Pennsylvania's campaigns reached nobody.** The webhook looked each reply up among the facilities the Hub had built.
   Pennsylvania's were built by hand, so a question, a referral to a colleague or an "interested" in those five campaigns, the only ones
   that exist, recorded nothing and told no one. Now every reply that a person must answer alerts the owner at once, in any campaign. A
   "yes" there is left to that campaign's own Instantly workflow, which sends the report, and the owner is told.
2. **Each facility could alert only once.** The alert's key was the facility, so a second question in the same thread, asked after the
   owner's first answer, never alerted. The key is now each reply: the address, the campaign, the event's time and the reply's own
   words, because Instantly's payload carries no event id. A webhook delivered twice is still one alert.
3. **Nothing reminded the owner.** Replies are answered in Instantly's Unibox, and the Hub sent one alert. The Marketing Manager now
   reads the Unibox every half hour (`server/outreach/unanswered.mjs`). A reply from a lead that is not automatic, not a "no thanks" and not
   a "yes" to the report waits until the thread holds an answer sent or scheduled from the Unibox. After four hours it is on one
   reminder email, sent from 7:00 to 21:00 Eastern: again when a new reply joins the list, and each morning while any waits. See
   [State launches](STATE_LAUNCHES.md#replies-waiting-for-your-answer).
4. **The alert quoted the reply.** `server/agents/notify.mjs` says an alert never quotes what someone wrote to us. The alert now names
   the person, the facility and the campaign, and links Instantly's own thread (`unibox_url`, kept only when it is an `app.instantly.ai`
   address).
5. **"Interested" was a second email.** A lead marked interested, by Instantly after a reply or by the owner himself, alerted again. It is
   now recorded only.

Field names follow Instantly's documented webhook schema (`lead_email`, `reply_text`, `reply_text_snippet`, `timestamp`, `unibox_url`)
and email list (`email_type`, `min_timestamp_created`, `search` "thread:<id>", `ue_type` 1 sent from campaign, 2 received, 3 sent, 4
scheduled; 20 reads a minute). No real event has reached the Hub yet, so the first real reply is the first live check.

Tests: `server/outreach/launch.test.mjs` and `webhook.test.mjs` cover a reply to a hand-built campaign, one alert per reply, no quoted
words, a foreign link dropped, and the reminder: what it lists, what it leaves out (no thanks, yes, automatic replies, warm-up mail,
answered threads), the half-hour pace, the day's key and the quiet hours. `npm run check` passes.

## For the owner to decide (not changed here)

1. **Launch after the warm-up.** The eight mailboxes began warming on November 28 and score 0. Two to three weeks of warm-up before the
   first cold email is the usual practice, so not before about December 12 to 19. Watch the warm-up score in Instantly.
2. **Open tracking was on in the five Pennsylvania drafts; it is now off.** Each had `open_tracking: true` (the mailboxes carry custom
   tracking domains for it). The campaigns the Hub builds for the next states have it off, and your owner-sequence rules said no tracking
   pixel. At your request on November 28 it was turned off in all five drafts, nothing else changed; the HOLD campaign was already off.
3. **Daily limits.** The Pennsylvania drafts send at most 10 a day each, so 50 a day across 8 mailboxes. **Most emails a day from each
   Instantly mailbox** (30) is written to the campaign's own daily limit, which Instantly documents only as "the daily limit for sending
   emails". Check in Instantly whether that limit is per campaign. If it is, the setting's name says more than it does: the mailboxes'
   own limit of 30 still caps each one.
4. **Batch 1's six agencies were in no campaign that would send; they are now in the agency campaign.** Batches 2 and 3 have their
   eleven agencies in "PA home health & hospice – owners, wave 1". Batch 1's six were held out of Instantly because the Hub was to email
   them on December 1, and that is stopped. At your request on November 28 the three in HOLD were moved to the agency campaign and the
   three not in Instantly were added to it, after checking none is on the do-not-contact list or suppressed and no one else from their
   businesses is in the campaign. All Care Home Care has no first name and is greeted "Hi there", as batch 1 was. Two (Traditional Home
   Health Care and Lifesong Hospice) are on domains that accept every address, so they may bounce. The launch on State launches
   still counts 266 in the campaign; it holds 272.
5. **A test event.** Instantly's webhook page can send a test to the Hub. It goes to production and could put a test address on the
   do-not-contact list, so it was not sent from this review.
6. **The AI team now answers the replies.** [kdeyarmin/caremetric-support-hub#329](https://github.com/kdeyarmin/caremetric-support-hub/pull/329),
   merged the same day from your instruction "I don't want to do that. My ai workforce should handle all of that", makes every reply the
   Sales Executive's: a "no thanks" goes on the do-not-contact list, a "yes" gets the county report, and other replies get a checked
   answer in the same thread, waiting for your approval until you set **Cold email replies** to Automatic. This review's own alerts now
   apply only with Settings → Customer growth → **Answer Instantly replies with the AI team** off, and its half-hourly reminder covers
   both: a reply still without an answer after four hours is listed, whoever was to answer it.
7. **Pause the three "County report on "yes" reply" workflows in Instantly** once #329's migration is applied: from then on the Hub
   sends the report for a "yes" to Pennsylvania's campaigns too, and the workflows would send a second one.

## Seen in passing

- The Social Media Manager's founder post failed at 12:50 UTC today: LinkedIn refused the token (`linkedin_token_invalid`). Reconnect
  LinkedIn on Social connections.
- At 07:01 UTC the Intel Stripe product renames failed ("Billing audit carries states, amounts and identifiers only"), six products.
- `ZEROBOUNCE_API_KEY` is still set in Railway though no longer used; the Hub asks for it to be removed.
- The text message of November 11 (Communications CM-1021) has no reply.
