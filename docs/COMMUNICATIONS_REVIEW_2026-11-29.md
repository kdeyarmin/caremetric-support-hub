# Communications review (Phase 1, batch 3, November 29, 2026)

The third batch of the domain-by-domain audit in `APP_REVIEW_2026-11-28.md` covered communications (domain 17). One reviewer read:
- phone and text (Twilio), email in and out (SendGrid and SES), chat and the Communications queue;
- the lead desk and bulk email;
- the Support Concierge's handling of incoming messages, and the unanswered-conversation reminders.

Each finding below was checked against the code before it was fixed, and each fix carries a test.

## Fixed

| # | What went wrong | Fix |
| --- | --- | --- |
| 1 | Reminders counted only new and open conversations, and any outbound message as an answer. Recording a reply moves a conversation to waiting, so a conversation the Concierge acknowledged ("a member of our team will review it and reply here"), or whose reply the provider refused, left the list with the customer still unanswered. | A conversation waits while it is not closed and nothing after the customer's message answers it: a note, or a reply that was not refused, never the fixed acknowledgment (`20261129120000_unanswered_acknowledged.sql`). |
| 5 | A revoked key, an unverified sender or an SES AccessDenied made every bulk message come back refused. Each was recorded as final, and delivery kept claiming, so a whole campaign was marked failed within minutes. The tick returned normally, so nobody was told. | Ten refusals in a row with nothing sent stop the delivery. What it had claimed and not tried goes back in the queue (`private.release_email_recipients`, declared by `support.bulk-email-release.v1`). After a pause it tries one message at a time, the wait doubling from five minutes to two hours, and the owner is alerted while delivery is held. |
| 7 | The Instantly replies check read the ten oldest unanswered replies every run, so ten left unanswered hid every newer one for up to 14 days. | Each run reads the threads read longest ago, those never read first. A reply found waiting stays listed until a later read finds its answer. |

## Left for later, or for the owner

- **2. Forged inbound email can make the Hub write to any address.** The sender's verification (SPF/DKIM, `senderAuthenticated`)
  decides only threading. It is not stored, so the automatic acknowledgment, and support or sales answers when they are handed
  over, go to whatever From address a message claims. The fix is to store the verification on the inbound message, refuse an
  automatic reply to an unverified sender (an owner-approved reply instead), and cap automatic replies a day. It changes three
  migrations' functions and the Concierge's triage, so it is its own change.
- **3. Bounces and spam complaints outside growth email are not recorded.** Bulk, lifecycle and support email carry no tag the
  event webhooks read, and `email_suppressions` accepts only `unsubscribed`. Only the provider's own list protects those
  addresses, and it is lost when the owner switches email service. The fix is to tag every Hub email, record hard bounces and
  complaints as suppressions, and widen the reason check.
- **4. "Unsubscribe" emailed by someone who is not a growth contact is read as a question.** The bulk unsubscribe page tells
  people with a broken link to reply and ask. The fix is to apply the opt-out reading to every verified sender, and to add a
  Communications action that suppresses an address.
- **6. STOP, START and HELP texts are ordinary messages.** This is inert today: the Twilio number's webhook still points at
  Breathe. Before the Hub takes over texting, read Twilio's `OptOutType`, record opt-outs, and refuse a text reply to an
  opted-out number.
- **8. `HUB_TWILIO_ACCOUNT_SID` and the two SendGrid public verification keys are Railway variables.** `docs/SETTINGS.md` lists
  them as secrets, which contradicts the rule that only secrets are variables. Moving them to settings, or recording the
  exception in `CLAUDE.md`, is the owner's call.

## Checked and sound

- Twilio, SendGrid inbound, SendGrid event, SNS and lead signatures are verified over the right bytes.
- Every security-definer function sets `search_path`.
- No setting is read that is not in the catalog.
- The bulk claim step checks suppressions again, and bulk email carries one-click List-Unsubscribe on both services.
