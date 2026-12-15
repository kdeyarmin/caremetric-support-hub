-- The inbox sort's backlog pass (20261215120000_communications_junk.sql) read only the newest message of each thread. In three of
-- the December 15 junk conversations that message was ours (the owner's approved reply to two fake voicemails, the team's
-- acknowledgment of a search engine scam), so the pass read nothing and finished as skipped with reason no_message. Its request key,
-- concierge-sort:<message>, is used up, and agent_concierge_sort_pending never lists a message that has one.
--
-- server/agents/concierge/triage.mjs now reads back far enough to find the sender's own message. Here the sort tasks that read
-- nothing are kept under another key, concierge-sort-unread:<message>, so the sweep reads those messages once more. A sort that read
-- its message (closed, kept, or the model unavailable) keeps its key. Apply after the server that reads back is deployed.
set local lock_timeout = '10s';

update private.agent_tasks
set request_key = 'concierge-sort-unread:' || substr(request_key, char_length('concierge-sort:') + 1), updated_at = now()
where request_key like 'concierge-sort:%' and kind = 'concierge.communication' and status = 'done'
  and result ->> 'outcome' = 'skipped' and result ->> 'reason' = 'no_message';
