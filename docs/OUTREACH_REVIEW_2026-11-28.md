# Growth and outreach review (Phase 1, batch 2, November 28, 2026)

The second batch of the domain-by-domain audit in `APP_REVIEW_2026-11-28.md` read growth and outreach (domain 20): state launches,
Instantly, opt-outs, reply handling, the county report flow and report links. A reviewer read `server/outreach/`, `server/growth/`
(report links, the Intel feed, the growth send path), the state launch, Instantly replies and opt-out migrations and the growth
settings. Each finding below was checked against the code before it was fixed, and each fix carries a test.

## Findings and fixes

| # | What went wrong | Fix |
| --- | --- | --- |
| 1 | An answer the owner approved after the prospect wrote again ("remove me" included) was sent: the executor checked only that nobody had answered, never the newer message, do-not-contact or suppression. | It is not sent when the prospect wrote again since, or when `private.outreach_email_stopped` finds the address suppressed or on do-not-contact by itself, its domain or its facility. Without that check deployed, no answer is sent. |
| 2 | The person search accepted a same-named business in another state: "Heritage Home Health" in Ohio took a Texas agency's domain, which would have had the Ohio facility's email and county report. | A facility's own search refuses a domain Hunter places in another state or country (`placeFits`). A chain's head office may be anywhere. |
| 3 | The "replies waiting" check read the ten oldest replies every run with no memory, so once they were answered newer ones were never read. | Replies found answered are remembered and not read again. |
| 4 | A "yes" got no county report whenever the AI path stopped early, and "Let agents send customer messages to the AI" is off by default, so every "yes" stopped. | A plain "yes" (the webhook's own check) gets its report before anything can leave the answer to the owner; the owner is told it went. Only a bare yes counts (`plainYes`, Codex on #333): "Yes, please send Franklin County instead" is read first, so the county it names is honoured. |
| 5 | The webhook matched an address to any launch's facility, so a "yes" in a campaign built by hand could send another state's report; a failed report kept its claim, so a later "yes" was dropped. | `state_launch_event` matches only within the campaign's launch; a failed report gives its claim back (`state_launch_report_release`). |
| 6 | A facility on do-not-contact did not stop the Marketing Manager's cold email (only domains did). | `growth_outreach_stopped` also reads the facility (CCN) entries. |
| 7 | A 429, a 5xx or a timeout from Intel's report link was kept as "no report" for an hour. | Only Intel's own answer (2xx, 404, 410) is kept; anything else is asked again on the next draft. |
| 8 | A failed Unibox read waited 30 minutes, and a failing webhook subscription was swallowed on every run. | The read is marked only once it succeeds; three failed subscriptions in a row alert the owner. |
| 9 | "Find more people" could add a second person at a business already emailed. | The domains a launch already put in a campaign count (`state_launch_used_domains`). |
| 11 | An Instantly outage counted as a refusal of the first opt-out of the round. | Round-stopping answers are not counted against the entry; three stopped rounds in a row alert the owner. |

Items 1, 5, 6 and 9 need `20261129110000_outreach_guards.sql` and its contract (`platform.agents.outreach-guards.v1`).

## Left for the owner

- **10. One-click unsubscribe in Instantly campaigns.** The campaigns' only opt-out is replying "no thanks" (CAN-SPAM is met), unlike
  the Hub's own growth and bulk email, which carry List-Unsubscribe. Instantly has a campaign option for an unsubscribe header; the
  copy is meant to match the Pennsylvania campaigns built by hand, so turning it on is the owner's call.
- **The "Ready to send?" list** does not name the "Let agents send customer messages to the AI" setting. With item 4, a "yes" no
  longer depends on it; only the AI's answers do.

## Not covered

`segment.mjs`, `cms.mjs`, `readiness.mjs` and `copy.mjs` beyond their opt-out lines; the growth unsubscribe route and the SendGrid
and SES event handlers; the growth send-claim SQL in full; `roster.mjs`, `agency-match.mjs`, `email-one.mjs`, `first-replies.mjs`.
