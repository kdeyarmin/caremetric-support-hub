# Communications ownership recovery — issue #346 (November 29, 2026)

Owner direction: **the AI workforce handles all messages unless the owner absolutely has to act.**

This review branch introduces the server-only communications-resolution contract, bounded recovery for old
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
5. Confirm specialist tasks: billing and cancellation to Account Manager, outage to Platform Engineer (with urgent
   alerts preserved), noncustomer business correspondence to Chief of Staff, and unauthorized SMS/phone routes
   to Concierge for a route review. The Account Manager can delegate an exact public invoice/payment-navigation
   question to the already authorized Concierge only when the published product guide is present. The Engineer
   checks only pinned health endpoints; this is not a claim that the reported case is fixed.
6. Confirm that an executed acknowledgment, with exactly one confirmed sent receipt and no later message,
   other action, staff note, or rejection, creates at most one follow-up under the original support or sales
   agent. Recheck the current thread before drafting; use the ordinary approval and delivery fences.
7. Remaining limitations: SMS/phone sending lacks authorized automatic routes, vendor actions and account-specific
   financial changes require verified authority, and failed/unknown deliveries require reconciliation instead of replay.
   Knowledge-base gaps may still require escalation. Historical unverified email is never treated as authenticated.
   A separate bounded reconciliation queue reviews prior rejected, expired, pending, failed, or uncertain actions,
   acknowledgment-only unverified threads, staff notes, and older unresolved conversations. Its receipt contains a
   fixed reason and recommended next step only. It cannot send, create proposals, or silently close the thread.
   Its results appear in the owner exception digest rather than a separate alert for every historical message.
8. Verify the owner only receives unavoidable authority/identity/delivery exceptions, with routine actions in the summary,
   and that no original outstanding conversation disappeared merely because it was acknowledged or noted.

This PR is an implementation candidate, not evidence of deployment or complete backlog resolution.
