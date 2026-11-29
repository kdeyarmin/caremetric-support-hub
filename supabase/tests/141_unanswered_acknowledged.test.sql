begin;
select plan(4);

-- Reminders count only a real answer (20261129120000_unanswered_acknowledged.sql; Phase 1 review, batch 3). Recording a reply moves a
-- conversation to waiting, and the list read only new and open ones, so an acknowledged conversation, or one whose reply was refused,
-- left it with the customer still unanswered.
-- Supabase's test admin is not a superuser and cannot change session authorization (as in 139_unanswered_reminders).
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;
create temporary table waiting_before on commit drop as select (private.communications_waiting(8, 10) ->> 'count')::int as n;

insert into private.communications (id, channel, source_system, source_key, subject, status, contact_email)
values ('a1410000-0000-4000-8000-000000000001', 'email', 'hub.email', 'u141-acknowledged', 'Acknowledged', 'waiting', 'ack@example.org'),
       ('a1410000-0000-4000-8000-000000000002', 'email', 'hub.email', 'u141-refused', 'Refused', 'waiting', 'refused@example.org'),
       ('a1410000-0000-4000-8000-000000000003', 'email', 'hub.email', 'u141-answered', 'Answered', 'waiting', 'answered@example.org'),
       ('a1410000-0000-4000-8000-000000000004', 'email', 'hub.email', 'u141-closed', 'Closed', 'closed', 'closed@example.org');
insert into private.communication_messages (communication_id, direction, body, delivery, created_at)
select c.id, 'inbound', 'Hello, a question.', 'received', now() - interval '20 hours'
from private.communications c where c.source_key like 'u141-%';

-- The Concierge's standard acknowledgment, sent: told by the action whose request key it carries.
insert into private.agent_actions (agent_key, kind, target_kind, target_id, preview, input, status, request_key)
values ('support_concierge', 'communication.acknowledge', 'communication', 'CM-141', 'Hello',
  jsonb_build_object('communicationId', 'a1410000-0000-4000-8000-000000000001', 'reference', 141, 'channel', 'email', 'route', 'email',
    'basedOnMessageId', 'a1410000-0000-4000-8000-0000000000aa', 'template', 'standard', 'classification', '{"category": "general", "phi": false}'::jsonb,
    'body', E'Hello,\n\nThank you for contacting CareMetric Support. We have your message and a member of our team will review it and reply here.'),
  'executed', 'a1410000-0000-4000-8000-0000000000a1');
insert into private.communication_messages (communication_id, direction, body, delivery, delivery_channel, request_key, created_at)
values ('a1410000-0000-4000-8000-000000000001', 'outbound',
  E'Hello,\n\nThank you for contacting CareMetric Support. We have your message and a member of our team will review it and reply here.',
  'sent', 'email', 'a1410000-0000-4000-8000-0000000000a1', now() - interval '19 hours'),
-- A reply the provider refused: the customer got nothing.
       ('a1410000-0000-4000-8000-000000000002', 'outbound', 'Here is the answer.', 'failed', 'email', null, now() - interval '19 hours'),
-- A real answer.
       ('a1410000-0000-4000-8000-000000000003', 'outbound', 'Here is the answer.', 'sent', 'email', null, now() - interval '19 hours');

select is((private.communications_waiting(8, 10) ->> 'count')::int, (select n from waiting_before) + 2,
  'An acknowledged conversation and one whose reply was refused still wait; an answered or closed one does not');
select ok((private.communications_waiting(8, 20) -> 'oldest') @> jsonb_build_array(
    jsonb_build_object('reference', (select reference from private.communications where source_key = 'u141-acknowledged'))),
  'The acknowledged conversation is listed, though it is waiting on the customer by its status');
select ok(not ((private.communications_waiting(8, 20) -> 'oldest') @> jsonb_build_array(
    jsonb_build_object('reference', (select reference from private.communications where source_key = 'u141-answered')))),
  'A conversation with a real answer is not');

-- A note after the customer's message still takes it off, as before.
insert into private.communication_messages (communication_id, direction, body, delivery, created_at)
values ('a1410000-0000-4000-8000-000000000002', 'note', 'Called them instead.', 'recorded', now() - interval '18 hours');
select is((private.communications_waiting(8, 10) ->> 'count')::int, (select n from waiting_before) + 1, 'A note answers it');

select * from finish();
rollback;
