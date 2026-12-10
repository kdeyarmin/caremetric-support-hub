begin;
select plan(5);

create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path='' as $$ begin return; end; $$;

select ok((select bool_and(a ? 'failedOpen' and a ? 'failed7d') from jsonb_array_elements(private.agent_watchdog_facts()->'agents') a),
  'Every agent carries the failures that still stand beside the week''s count');

create temp table watchdog_before as
select (a->>'failed7d')::int as failed7d, (a->'failedOpen'->>'recent')::int as recent, (a->'failedOpen'->>'unrecovered')::int as unrecovered
  from jsonb_array_elements(private.agent_watchdog_facts()->'agents') a where a->>'key' = 'seo_analyst';

-- Kind a failed three times five days ago and ran cleanly four days ago; kind b failed twice four and a half days ago and never ran
-- cleanly after (kind a's clean run is not kind b's); kind c failed an hour ago and ran cleanly since.
insert into private.agent_tasks(agent_key, kind, request_key, source_kind, status, finished_at, last_error_code)
select 'seo_analyst', k, 'watchdog-recovered-' || k || '-' || n, 'schedule', s, now() - at, e
  from (values ('test.watchdog_a', 1, 'failed', interval '5 days', 'handler_error'),
               ('test.watchdog_a', 2, 'failed', interval '5 days', 'handler_error'),
               ('test.watchdog_a', 3, 'failed', interval '5 days', 'handler_error'),
               ('test.watchdog_a', 4, 'done', interval '4 days', null),
               ('test.watchdog_b', 1, 'failed', interval '4 days 12 hours', 'handler_error'),
               ('test.watchdog_b', 2, 'failed', interval '4 days 12 hours', 'handler_error'),
               ('test.watchdog_c', 1, 'failed', interval '1 hour', 'handler_error'),
               ('test.watchdog_c', 2, 'done', interval '30 minutes', null),
               ('test.watchdog_d', 1, 'failed', interval '9 days', 'handler_error')) v(k, n, s, at, e);

create temp table watchdog_after as
select (a->>'failed7d')::int as failed7d, (a->'failedOpen'->>'recent')::int as recent, (a->'failedOpen'->>'unrecovered')::int as unrecovered
  from jsonb_array_elements(private.agent_watchdog_facts()->'agents') a where a->>'key' = 'seo_analyst';

select is((select a.failed7d - b.failed7d from watchdog_after a, watchdog_before b), 6,
  'The week''s count still counts every failure of the last seven days, and none older');
select is((select a.unrecovered - b.unrecovered from watchdog_after a, watchdog_before b), 2,
  'An older failure stands only while the same kind of task has not run cleanly after it');
select is((select a.recent - b.recent from watchdog_after a, watchdog_before b), 1,
  'A failure of the last two days stands even when the work has run cleanly since');
select ok(has_function_privilege('hub_app_server', 'private.agent_watchdog_facts()', 'execute')
  and not has_function_privilege('authenticated', 'private.agent_watchdog_facts()', 'execute'),
  'The facts stay restricted to the Hub server');

select * from finish();
rollback;
