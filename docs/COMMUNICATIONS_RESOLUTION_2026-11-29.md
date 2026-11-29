# Communications ownership recovery — issue #346 (November 29, 2026)

Owner direction: **the AI workforce handles all messages unless the owner absolutely has to act.**

This first review branch introduces the server-only communications-resolution contract, bounded recovery for old
untriaged or terminal no-action-attempt messages, resolution-first intake for acting agents, narrowly verified no-action
automatic replies, and separate reporting of pending AI work and owner exceptions. The normal new-message queue remains
first; recovery is limited to ten per sweep and one recovery key per inbound message. Neither historical null sender
verification nor any previous action is overridden. A proposed, rejected, expired, sent, failed or uncertain prior
reply is deliberately excluded from recovery until individually reconciled. No claim of delivery is made when an
answer is merely approved to send.

## Release and backlog checklist

1. Review the migration and contract; execute native isolated database tests and existing AI/communications tests.
2. Verify CI and rebase as needed. Deploy only after approved review; apply the migration and verify the new feature is
   declared. Verify the runtime uses the feature and existing sender verification is active.
3. Dry-run the recovery query on production (IDs, categories and counts only). Reconcile every outstanding item,
   including previously rejected/expired proposals and unknown deliveries. Never send to an unverified historical address.
4. Confirm the existing queue drains, all recovery keys remain unique, and verified no-action receipts do not generate
   owner reminders. Verify actual delivery and genuine exceptions individually.
5. Continue issue #346 until remaining workflows are implemented: durable internal vendor/administrative/billing and
   technical incident handoffs, safe SMS/phone follow-through, guide expansion, and substantive follow-up after acknowledgment
   or failed/unknown delivery. Current branch intentionally does not widen approval permissions or automate account changes.
   Historical machine mail with unknown sender verification remains a specific exception, not silently closed.
6. Verify the owner only receives unavoidable authority/identity/delivery exceptions, with routine actions in the summary,
   and that no original outstanding conversation disappeared merely because it was acknowledged or noted.

This PR is an initial implementation, not evidence of deployment or complete backlog resolution.
