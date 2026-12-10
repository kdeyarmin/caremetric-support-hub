-- A topic whose drafts fail the checks steps aside (December 10, 2026).
--
-- Why. The Content Marketer picks the next article's topic from what private.agent_content_state tells it: the latest content.publish
-- action per topic, so a topic the owner rejected waits 90 days. A draft that fails the code checks twice (the first draft and its
-- rewrite) is never proposed, so it leaves no action and the topic stays first in line. "outreach-records-in-one-place" was drafted
-- on every writing day from November 27 to December 8 (four days, eight drafts, each run rejected for guarantee, too_long or
-- description_length), and no article has been offered since November 24.
--
-- What. private.agent_content_state also answers `checkFailures`: for each topic, when a weekly run last ended with its drafts
-- rejected by the checks (the task's own result, which names the topic and the checks, never the draft), over the last 90 days. The
-- Content Marketer leaves such a topic for four weeks and writes the next one (server/agents/content/topics.mjs). Read through the
-- agent's own index (agent_tasks_agent): a few rows a day.
set local lock_timeout = '10s';

do $$
declare
  d text := pg_get_functiondef('private.agent_content_state(text[])'::regprocedure);
  anchor constant text := $q$    'outreachMonths', coalesce((
$q$;
  addition constant text := $q$    -- The latest weekly run per topic whose drafts the checks rejected (20261210210000_content_check_failures.sql).
    'checkFailures', coalesce((
      select jsonb_agg(jsonb_build_object('topic', f.topic, 'at', f.at) order by f.at desc, f.topic)
      from (
        select t.result ->> 'topic' as topic, max(coalesce(t.finished_at, t.created_at)) as at
        from private.agent_tasks t
        where t.agent_key = 'content_marketer' and t.created_at >= now() - interval '90 days'
          and t.kind = 'content.weekly' and t.status = 'done' and t.result ->> 'outcome' = 'rejected'
          and t.result ->> 'topic' ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
        group by 1
      ) f), '[]'::jsonb),
$q$;
begin
  if position('''checkFailures''' in d) > 0 then
    return;
  end if;
  if position(anchor in d) = 0 then
    raise exception 'private.agent_content_state is not the definition this migration expects' using errcode = '55000';
  end if;
  execute replace(d, anchor, addition || anchor);
end $$;
