begin;
select plan(23);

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
-- Isolate current queue state from unrelated seed data while testing summary composition and its
-- error handling. Both the stub and its state roll back with this test.
create temporary table summary_live_queue (counts jsonb, expected_hours integer, fail boolean) on commit drop;
insert into summary_live_queue values ('{"ownerCount":16,"workforceCount":0}', 8, false);
update private.hub_settings set value = '8'::jsonb where key = 'support.unanswered_hours';
create or replace function private.communications_resolution_waiting(p_hours integer, p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare fixture record;
begin
  select * into fixture from pg_temp.summary_live_queue;
  if fixture.fail then raise exception 'Queue read failed.' using errcode = '55000'; end if;
  if p_hours <> fixture.expected_hours or p_limit <> 1 then raise exception 'Unexpected queue read bounds.'; end if;
  return fixture.counts;
end $$;
create temporary table summary_snapshot_facts on commit drop as
select private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z') -> 'notifications' as notes;

select is((select (notes ->> 'heldCount')::int from summary_snapshot_facts), 4,
  'The count describes the grouped held notifications, not all historical snapshots');
select is((select count(*)::int from summary_snapshot_facts, jsonb_array_elements(notes -> 'held') n
  where n ->> 'subject' = 'Communications queue now: 16 awaiting your review; 0 in processing or recovery'), 1,
  'The current communications queue count appears once');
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

-- Closing the cases after an alert was held must not repeat a stale decision request.
update summary_live_queue set counts = '{"ownerCount":0,"workforceCount":0}';
select is((select n ->> 'subject'
  from jsonb_array_elements(private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z') -> 'notifications' -> 'held') n
  order by (n ->> 'at')::timestamptz desc limit 1),
  'Communications queue now: no overdue exceptions or processing (earlier alerts retained in history)',
  'A cleared live queue replaces the stale held decision request without erasing its history');
select is((select n ->> 'attention'
  from jsonb_array_elements(private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z') -> 'notifications' -> 'held') n
  order by (n ->> 'at')::timestamptz desc limit 1), 'update',
  'A cleared queue is informational rather than a decision request');
select is((select count(*)::int
  from jsonb_array_elements(private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z') -> 'notifications' -> 'held') n
  where n ->> 'agent' = 'support_concierge'), 2,
  'Refreshing the aggregate queue never removes distinct historical ticket alerts');
update summary_live_queue set counts = '{"ownerCount":1,"workforceCount":2}';
select is((select n ->> 'subject'
  from jsonb_array_elements(private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z') -> 'notifications' -> 'held') n
  order by (n ->> 'at')::timestamptz desc limit 1),
  'Communications queue now: 1 awaiting your review; 2 in processing or recovery',
  'Partial resolution reports current review and workforce counts');
update summary_live_queue set counts = '{"ownerCount":0,"workforceCount":2}';
select is((select n ->> 'attention'
  from jsonb_array_elements(private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z') -> 'notifications' -> 'held') n
  order by (n ->> 'at')::timestamptz desc limit 1), 'update',
  'Workforce processing alone does not ask for an owner decision');
update summary_live_queue set fail = true;
select throws_ok($$select private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z')$$,
  '55000', 'Queue read failed.', 'A failed current-state read fails the summary rather than claiming the queue is clear');
update summary_live_queue set fail = false, counts = '{}';
select throws_ok($$select private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z')$$,
  '55000', 'Communications queue counts are unavailable.', 'Missing current counts are not treated as zero');
update summary_live_queue set counts = '{"ownerCount":3,"workforceCount":0}', expected_hours = 12;
update private.hub_settings set value = '12'::jsonb where key = 'support.unanswered_hours';
select lives_ok($$select private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z')$$,
  'The live queue uses the current unanswered reminder threshold');
update summary_live_queue set expected_hours = 8;
update private.hub_settings set value = '8'::jsonb where key = 'support.unanswered_hours';

insert into private.owner_notifications (dedupe_key, channel, severity, subject, body, status, attention, created_at) values
  ('communications-waiting:2003-02-03:exceptions:cccccccccccccccccccccccc', 'email', 'warning', '3 communications exceptions need review', 'Body', 'held', 'decision', '2003-02-03T13:00:00Z');
select is((select n ->> 'subject'
  from jsonb_array_elements(private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z') -> 'notifications' -> 'held') n
  order by (n ->> 'at')::timestamptz desc limit 1), 'Communications queue now: 3 awaiting your review; 0 in processing or recovery',
  'A newer alert retains the lower current count');
update summary_live_queue set counts = '{"ownerCount":0,"workforceCount":1}';
insert into private.owner_notifications (dedupe_key, channel, severity, subject, body, status, attention, created_at) values
  ('communications-waiting:2003-02-03:workforce-update', 'email', 'info', 'AI workforce communications update', 'Body', 'held', 'update', '2003-02-03T14:00:00Z');
select is((select n ->> 'subject'
  from jsonb_array_elements(private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z') -> 'notifications' -> 'held') n
  order by (n ->> 'at')::timestamptz desc limit 1), 'Communications queue now: 0 awaiting your review; 1 in processing or recovery',
  'A workforce-only queue update replaces the old exception snapshot');

insert into private.owner_notifications (dedupe_key, channel, severity, subject, body, status, attention, created_at)
select 'pgtap:summary-snapshots:other:' || i, 'email', 'info', 'Other notification ' || i, 'Body', 'held', 'update',
  '2003-02-03T15:00:00Z'::timestamptz + i * interval '1 minute'
from generate_series(1, 28) i;
select is(jsonb_array_length(private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z') -> 'notifications' -> 'held'), 25,
  'The display remains capped at 25 grouped notifications');
select is((private.agent_summary_facts('2003-02-03T00:00:00Z', '2003-02-04T00:00:00Z') -> 'notifications' ->> 'heldCount')::int, 32,
  'The overflow count includes only distinct notifications omitted by the cap');

update summary_live_queue set counts = '{"ownerCount":8,"workforceCount":0}';
-- The summary's window crosses calendar days; the date inside the notification key is not another queue.
insert into private.owner_notifications (dedupe_key, channel, severity, subject, body, status, attention, agent_key, created_at) values
  ('communications-waiting:2003-02-03:exceptions:dddddddddddddddddddddddd', 'email', 'warning', '9 communications exceptions need review', 'Body', 'held', 'decision', null, '2003-02-03T23:00:00Z'),
  ('communications-waiting:2003-02-04:exceptions:eeeeeeeeeeeeeeeeeeeeeeee', 'email', 'warning', '8 communications exceptions need review', 'Body', 'held', 'decision', null, '2003-02-04T12:00:00Z'),
  ('communications-waiting:2003-02-04:exceptions:ffffffffffffffffffffffff', 'email', 'warning', 'Another agent uses a similar key', 'Body', 'held', 'decision', 'support_concierge', '2003-02-04T13:00:00Z');
select is((private.agent_summary_facts('2003-02-03T22:00:00Z', '2003-02-04T22:00:00Z') -> 'notifications' ->> 'heldCount')::int, 2,
  'Snapshots spanning midnight are still one queue, while another agent retains its own notification');
select is((select count(*)::int from jsonb_array_elements(private.agent_summary_facts('2003-02-03T22:00:00Z', '2003-02-04T22:00:00Z') -> 'notifications' -> 'held') n
  where n ->> 'subject' = 'Communications queue now: 8 awaiting your review; 0 in processing or recovery'), 1,
  'The queue is refreshed once across both calendar days');
select is((select count(*)::int from jsonb_array_elements(private.agent_summary_facts('2003-02-03T22:00:00Z', '2003-02-04T22:00:00Z') -> 'notifications' -> 'held') n
  where n ->> 'agent' = 'support_concierge'), 1,
  'The known producer must match both the key family and the unassigned agent');

select * from finish();
rollback;
