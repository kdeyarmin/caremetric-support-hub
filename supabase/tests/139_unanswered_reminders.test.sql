begin;
select plan(6);

-- Reminders about unanswered conversations (20261129100000_unanswered_reminders.sql; review of 2026-11-28, U1).
select ok((hub.get_backend_contract() -> 'features') ? 'support.unanswered-reminders.v1', 'Reminders about unanswered conversations are declared');
select ok(exists (select 1 from private.hub_settings where key = 'support.unanswered_hours' and kind = 'number' and value is null),
  'Remind me about unanswered messages after exists and keeps its default until the owner sets it');
select ok(has_function_privilege('hub_app_server', 'private.communications_waiting(integer,integer)', 'execute')
  and not has_function_privilege('authenticated', 'private.communications_waiting(integer,integer)', 'execute')
  and not has_function_privilege('anon', 'private.communications_waiting(integer,integer)', 'execute')
  and not has_function_privilege('service_role', 'private.communications_waiting(integer,integer)', 'execute'), 'Only the Hub server reads the waiting conversations');
select throws_ok($$select private.communications_waiting(8, 10)$$, '42501', null, 'The list is read only on the Hub server''s connection');

-- What the list counts: a conversation waits while its newest message is the customer's, older than the hours given, with nothing after.
-- Supabase's test admin is not a superuser and cannot change session authorization (as in 136_instantly_replies).
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;
create temporary table waiting_before on commit drop as select (private.communications_waiting(8, 10) ->> 'count')::int as n;
insert into private.communications (channel, source_system, source_key, subject, status, contact_email)
values ('email', 'hub.email', 'u1-waiting', 'Waiting', 'new', 'waiting@example.org'),
       ('email', 'hub.email', 'u1-answered', 'Answered', 'open', 'answered@example.org'),
       ('email', 'hub.email', 'u1-noted', 'Noted', 'open', 'noted@example.org'),
       ('email', 'hub.email', 'u1-closed', 'Closed', 'closed', 'closed@example.org'),
       ('email', 'hub.email', 'u1-recent', 'Recent', 'new', 'recent@example.org');
insert into private.communication_messages (communication_id, direction, body, delivery, created_at)
select c.id, 'inbound', 'Hello', 'received', now() - case c.source_key when 'u1-recent' then interval '1 hour' else interval '20 hours' end
from private.communications c where c.source_key like 'u1-%';
insert into private.communication_messages (communication_id, direction, body, delivery, delivery_channel, created_at)
select id, 'outbound', 'Thanks, done.', 'sent', 'email', now() - interval '19 hours' from private.communications where source_key = 'u1-answered';
insert into private.communication_messages (communication_id, direction, body, delivery, created_at)
select id, 'note', 'Automatic mail, no answer needed.', 'recorded', now() - interval '19 hours' from private.communications where source_key = 'u1-noted';
select is((private.communications_waiting(8, 10) ->> 'count')::int, (select n from waiting_before) + 1,
  'An answered, noted, closed or recent conversation does not wait; one with the customer''s message unanswered for 8 hours does');
select ok((private.communications_waiting(8, 10) -> 'oldest' -> 0) ?& array['reference', 'channel', 'receivedAt']
  and not ((private.communications_waiting(8, 10) -> 'oldest' -> 0) ?| array['subject', 'contact_email', 'contact_name', 'body']),
  'The list names a conversation by reference, channel and time only');

select * from finish();
rollback;
