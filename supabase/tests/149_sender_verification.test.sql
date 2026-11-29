begin;
select plan(7);

-- No automatic answer to an address nobody verified (20261129136000_sender_verification.sql; owner decision, November 29, 2026).
select has_column('private', 'communication_messages', 'sender_verified', 'Each inbound message records whether its sender was verified');
select ok(has_function_privilege('hub_app_server', 'private.record_inbound_sender(text,boolean)', 'execute')
  and not bool_or(has_function_privilege(role_name, 'private.record_inbound_sender(text,boolean)', 'execute')),
  'Only the Hub server records it')
from unnest(array['public', 'anon', 'authenticated', 'service_role']) role_name;

insert into private.communications(id, channel, source_system, source_key, status, subject, contact_email) values
  ('c1490000-0000-4000-8000-000000000001', 'email', 'hub.email', 'u149-verified', 'new', 'A question', 'pat-u149@example.org'),
  ('c1490000-0000-4000-8000-000000000002', 'email', 'hub.email', 'u149-forged', 'new', 'A question', 'lee-u149@example.org'),
  ('c1490000-0000-4000-8000-000000000003', 'web_form', 'carebase.web', 'u149-form', 'new', 'A form', 'kim-u149@example.org');
insert into private.communication_messages(communication_id, direction, body, delivery, sender_verified, created_at) values
  ('c1490000-0000-4000-8000-000000000001', 'inbound', 'First', 'received', true, now() - interval '1 minute'),
  ('c1490000-0000-4000-8000-000000000002', 'inbound', 'First', 'received', true, now() - interval '1 minute'),
  ('c1490000-0000-4000-8000-000000000002', 'inbound', 'Then a forged one', 'received', false, now()),
  ('c1490000-0000-4000-8000-000000000003', 'inbound', 'From the form', 'received', null, now());

select ok(private.communication_sender_verified('c1490000-0000-4000-8000-000000000001'), 'A Hub email whose latest message was verified may be answered on its own');
select ok(not private.communication_sender_verified('c1490000-0000-4000-8000-000000000002'), 'The latest message decides: a forged one after a verified one is not');
select ok(not private.communication_sender_verified('c1490000-0000-4000-8000-000000000003'), 'A website form''s typed address is never verified');
select ok(position('sender_unverified' in pg_get_functiondef('private.agent_answer_begin(uuid,integer,text[])'::regprocedure)) > 0
    and position('sender_unverified' in pg_get_functiondef('private.agent_acknowledge_begin(uuid,integer,text[])'::regprocedure)) > 0,
  'An automatic answer or acknowledgment by email checks the sender');
select ok(position('senderVerified' in pg_get_functiondef('private.agent_communication_snapshot(uuid,uuid,integer,integer)'::regprocedure)) > 0,
  'The agents are told whether the sender was verified');

select * from finish();
rollback;
