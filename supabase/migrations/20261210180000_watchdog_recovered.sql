-- The watchdog warns about failed work while it is still failing (2026-12-10). The end-of-day email's "Account Manager: 39 tasks failed
-- in the last seven days" and "Marketing Manager: 40 ..." were failures of December 5 and 6 that the same work has run cleanly after
-- every time since, and they would have stayed in the email until December 13 with nothing to do about them.
--
-- private.agent_watchdog_facts() also gives each agent 'failedOpen': its failed tasks of the last two days ('recent'), and the older
-- ones of the last seven days that no task of the same kind has finished cleanly after ('unrecovered'). The server
-- (server/agents/tasks/watchdog.mjs) words the warning from these when they are there, and from 'failed7d' before this migration.
-- This only changes reporting: no task, schedule or agent is changed.
set local lock_timeout = '10s';
do $$
declare
  d text := pg_get_functiondef('private.agent_watchdog_facts()'::regprocedure);
  before text := $old$'failed7d', (select count(*) from private.agent_tasks t where t.agent_key = g.key and t.status = 'failed' and t.finished_at >= now() - interval '7 days'),$old$;
  after text := $new$'failed7d', (select count(*) from private.agent_tasks t where t.agent_key = g.key and t.status = 'failed' and t.finished_at >= now() - interval '7 days'),
        -- Watchdog recovered (20261210180000_watchdog_recovered.sql): failures that still stand.
        'failedOpen', (select jsonb_build_object('recent', count(*) filter (where t.finished_at >= now() - interval '2 days'),
            'unrecovered', count(*) filter (where t.finished_at < now() - interval '2 days' and not exists (
              select 1 from private.agent_tasks u where u.agent_key = t.agent_key and u.kind = t.kind and u.status = 'done' and u.finished_at > t.finished_at)))
          from private.agent_tasks t where t.agent_key = g.key and t.status = 'failed' and t.finished_at >= now() - interval '7 days'),$new$;
begin
  if position('''failedOpen''' in d) > 0 then return; end if;
  if position(before in d) = 0 then
    raise exception 'Watchdog agent facts changed; review the failed-task count' using errcode = '55000';
  end if;
  execute replace(d, before, after);
end $$;
