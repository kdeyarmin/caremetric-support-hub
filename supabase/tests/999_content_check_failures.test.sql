begin;
select plan(4);

-- December 10, 2026: the Content Marketer learns which topics' drafts the checks rejected, so it can write another one.
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path='' as $$ begin return; end; $$;

insert into private.agent_tasks(agent_key, kind, request_key, source_kind, status, finished_at, result)
values
  ('content_marketer', 'content.weekly', 'content-check-failures-1', 'schedule', 'done', now() - interval '12 days',
   '{"outcome": "rejected", "topic": "pgtap-stuck-topic", "reasons": ["guarantee"]}'),
  ('content_marketer', 'content.weekly', 'content-check-failures-2', 'schedule', 'done', now() - interval '2 days',
   '{"outcome": "rejected", "topic": "pgtap-stuck-topic", "reasons": ["too_long"], "firstReasons": ["guarantee"]}'),
  ('content_marketer', 'content.weekly', 'content-check-failures-3', 'schedule', 'done', now() - interval '1 day',
   '{"outcome": "proposed", "topic": "pgtap-written-topic"}'),
  ('content_marketer', 'content.weekly', 'content-check-failures-4', 'schedule', 'done', now() - interval '1 day',
   '{"skipped": "not_a_writing_day"}');

create temp table content_failures as
select f from jsonb_array_elements(private.agent_content_state(array[]::text[]) -> 'checkFailures') f;

select is((select count(*)::int from content_failures where f ->> 'topic' = 'pgtap-stuck-topic'), 1, 'A topic rejected twice is named once');
select ok((select (f ->> 'at')::timestamptz > now() - interval '3 days' from content_failures where f ->> 'topic' = 'pgtap-stuck-topic'),
  'with its latest rejection');
select ok(not exists (select 1 from content_failures where f ->> 'topic' = 'pgtap-written-topic'), 'A topic that was proposed is not named');
select ok(has_function_privilege('hub_app_server', 'private.agent_content_state(text[])', 'execute')
  and not has_function_privilege('authenticated', 'private.agent_content_state(text[])', 'execute'),
  'The state stays the Hub server''s');

select * from finish();
rollback;
