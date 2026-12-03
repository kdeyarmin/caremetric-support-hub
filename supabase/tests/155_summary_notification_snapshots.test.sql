begin;
select plan(15);

select ok(has_function_privilege('hub_app_server', 'private.agent_summary_facts(timestamptz,timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'private.agent_summary_facts(timestamptz,timestamptz)', 'execute')
  and not has_function_privilege('anon', 'private.agent_summary_facts(timestamptz,timestamptz)', 'execute')
  and not has_function_privilege('service_role', 'private.agent_summary_facts(timestamptz,timestamptz)', 'execute'),
  'Only the Hub server reads summary facts');
select throws_ok($$select private.agent_summary_facts('2003-02-03', '2003-02-04')$$, '42501', null,
  'The caller check remains in place');

-- The test login cannot change session authorization; stub only the guard inside this rolled-back
-- transaction after checking the real boundary, as in the other summary/communications tests.
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;

-- More queue snapshots than the display cap must not crowd out two older, distinct ticket alerts.
insert into private.owner_notifications (dedupe_key, channel, severity, subject, body, status, attention, created_at)
select 'communications-waiting:2003-02-03:exceptions:' || lpad(to_hex(i), 24, '0'),
  'email', 'warning', case when i = 30 then '16 communications exceptions need review' else '15 communications exceptions need review' end,
  'Body', 'held', 'decision', '2003-02-03T12:00:00Z'::timestamptz + i * interval '1 minute'
from generate_series(1, 30) i;
insert into private.owner_notifications (dedupe_key, channel, severity, subject, body, status, attention, agent_key, created_at) values
  ('pgtap:summary-snapshots:ticket1', 'email', 'warning', 'CM-1070: AI workforce needs a decision', 'Body', 'held', 'decision', 'support_concierge', '2003-02-03T11:00:00Z'),
  ('pgtap:summary-snapshots:ticket2', 'email', 'info', 'New email: CM-1071', 'Body', 'held', 'update', 'support_concierge', '2003-02-03T11:01:00Z'),
  ('pgtap:summary-snapshots:lookalike', 'email', 'warning', '15 communications exceptions need review', 'Body', 'held', 'decision', null, '2003-02-03T11:02:00Z');
insert into private.owner_notifications (dedupe_key, channel, severity, subject, body, status, created_at) values
  ('communications-waiting:2003-02-03:exceptions:aaaaaaaaaaaaaaaaaaaaaaaa', 'email', 'warning', 'Sent snapshot one', 'Body', 'sent', '2003-02-03T12:00:00Z'),
  ('communications-waiting:2003-02-03:exceptions:bbbbbbbbbbbbbbbbbbbbbbbb', 'email', 'warning', 'Sent snapshot two', 'Body', 'sent', '2003-02-03T12:01:00Z');
create temporary table summary_snapshot_facts on commit drop as
select private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z') -> 'notifications' as notes;

select is((select (notes ->> 'heldCount')::int from summary_snapshot_facts), 4,
  'The count describes the grouped held notifications, not all historical snapshots');
select is((select count(*)::int from summary_snapshot_facts, jsonb_array_elements(notes -> 'held') n
  where n ->> 'subject' = '16 communications exceptions need review'), 1,
  'The latest communications exception count appears once');
select is((select count(*)::int from summary_snapshot_facts, jsonb_array_elements(notes -> 'held') n
  where n ->> 'agent' = 'support_concierge'), 2,
  'Distinct CM-1070 and CM-1071 alerts survive grouping before the display cap');
select is((select count(*)::int from summary_snapshot_facts, jsonb_array_elements(notes -> 'held') n
  where n ->> 'subject' = '15 communications exceptions need review'), 1,
  'A matching subject with an unrelated durable key is preserved');
select is((select count(*)::int from private.owner_notifications
  where status = 'held' and created_at >= '2003-02-03T00:00:00Z' and created_at < '2003-02-04T00:00:00Z'), 33,
  'Grouping never removes ledger history');
select is((select (notes ->> 'sentCount')::int from summary_snapshot_facts), 2,
  'Already sent snapshots remain separate records of the emails actually sent');

insert into private.owner_notifications (dedupe_key, channel, severity, subject, body, status, attention, created_at) values
  ('communications-waiting:2003-02-03:exceptions:cccccccccccccccccccccccc', 'email', 'warning', '3 communications exceptions need review', 'Body', 'held', 'decision', '2003-02-03T13:00:00Z');
select is((select n ->> 'subject'
  from jsonb_array_elements(private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z') -> 'notifications' -> 'held') n
  order by (n ->> 'at')::timestamptz desc limit 1), '3 communications exceptions need review',
  'A newer lower count replaces the larger stale count');
insert into private.owner_notifications (dedupe_key, channel, severity, subject, body, status, attention, created_at) values
  ('communications-waiting:2003-02-03:workforce-update', 'email', 'info', 'AI workforce communications update', 'Body', 'held', 'update', '2003-02-03T14:00:00Z');
select is((select n ->> 'subject'
  from jsonb_array_elements(private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z') -> 'notifications' -> 'held') n
  order by (n ->> 'at')::timestamptz desc limit 1), 'AI workforce communications update',
  'A newer workforce-only update replaces the old exception snapshot');

insert into private.owner_notifications (dedupe_key, channel, severity, subject, body, status, attention, created_at)
select 'pgtap:summary-snapshots:other:' || i, 'email', 'info', 'Other notification ' || i, 'Body', 'held', 'update',
  '2003-02-03T15:00:00Z'::timestamptz + i * interval '1 minute'
from generate_series(1, 28) i;
select is(jsonb_array_length(private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z') -> 'notifications' -> 'held'), 25,
  'The display remains capped at 25 grouped notifications');
select is((private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z') -> 'notifications' ->> 'heldCount')::int, 32,
  'The overflow count includes only distinct notifications omitted by the cap');

-- The summary's window crosses calendar days; the date inside the notification key is not another queue.
insert into private.owner_notifications (dedupe_key, channel, severity, subject, body, status, attention, agent_key, created_at) values
  ('communications-waiting:2003-02-03:exceptions:dddddddddddddddddddddddd', 'email', 'warning', '9 communications exceptions need review', 'Body', 'held', 'decision', null, '2003-02-03T23:00:00Z'),
  ('communications-waiting:2003-02-04:exceptions:eeeeeeeeeeeeeeeeeeeeeeee', 'email', 'warning', '8 communications exceptions need review', 'Body', 'held', 'decision', null, '2003-02-04T12:00:00Z'),
  ('communications-waiting:2003-02-04:exceptions:ffffffffffffffffffffffff', 'email', 'warning', 'Another agent uses a similar key', 'Body', 'held', 'decision', 'support_concierge', '2003-02-04T13:00:00Z');
select is((private.agent_summary_facts('2003-02-03T22:00:00Z', '2003-02-04T22:00:00Z') -> 'notifications' ->> 'heldCount')::int, 2,
  'Snapshots spanning midnight are still one queue, while another agent retains its own notification');
select is((select count(*)::int from jsonb_array_elements(private.agent_summary_facts('2003-02-03T22:00:00Z', '2003-02-04T22:00:00Z') -> 'notifications' -> 'held') n
  where n ->> 'subject' = '8 communications exceptions need review'), 1,
  'The newer day supplies the held snapshot');
select is((select count(*)::int from jsonb_array_elements(private.agent_summary_facts('2003-02-03T22:00:00Z', '2003-02-04T22:00:00Z') -> 'notifications' -> 'held') n
  where n ->> 'agent' = 'support_concierge'), 1,
  'The known producer must match both the key family and the unassigned agent');

select * from finish();
rollback;
