-- The end-of-day email's state launches, one line a state (2026-12-10). The email of December 9 listed Pennsylvania three times
-- ("is sending: 5 people", "is built and waiting", "is sending: 0 people in the campaigns") and Florida twice, one line for each batch,
-- and said every state "is sending" while every campaign was paused in Instantly (the owner paused them on December 9). The first
-- Pennsylvania batch (November 28, 573 people) read as 0 people: it was built before the team recorded each person it added.
--
-- private.state_launch_picture() also gives each launch the Instantly campaigns it started (campaignIds), so the summary can read their
-- status in Instantly, and whether the team recorded the people it added (tracked); it lists up to 40 launches, not 8, so a state's
-- older batches are still added into its line. The server (server/agents/tasks/outreach-picture.mjs) groups the launched batches of a
-- state into one line. Reporting only: no launch, campaign or person is changed.
set local lock_timeout = '10s';

create or replace function private.state_launch_picture() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  return (select coalesce(jsonb_agg(x.row order by x.created_at desc), '[]'::jsonb) from (
    select s.created_at, jsonb_build_object(
      'state', s.state, 'status', s.status,
      'leads', case when s.summary ->> 'leads' ~ '^[0-9]+$' then (s.summary ->> 'leads')::integer else 0 end,
      'found', case when s.progress ->> 'found' ~ '^[0-9]+$' then (s.progress ->> 'found')::integer else 0 end,
      'hunterCredits', case when coalesce(s.summary ->> 'hunterCredits', s.progress ->> 'hunterSearches') ~ '^[0-9]+$'
        then coalesce(s.summary ->> 'hunterCredits', s.progress ->> 'hunterSearches')::integer end,
      'creditsSaved', case when coalesce(s.summary ->> 'creditsSaved', s.progress ->> 'creditsSaved') ~ '^[0-9]+$'
        then coalesce(s.summary ->> 'creditsSaved', s.progress ->> 'creditsSaved')::integer else 0 end,
      'inCampaign', (select count(*)::integer from private.state_launch_targets t where t.launch_id = s.id and t.status in ('added', 'replied', 'bounced', 'opted_out')),
      'bounced', (select count(*)::integer from private.state_launch_targets t where t.launch_id = s.id and t.status = 'bounced'),
      'autoStart', s.status = 'ready' and private.state_launch_owner_launched(s.state),
      'autoWaiting', case when s.status = 'ready' then s.progress ->> 'autoWaiting' end,
      -- The people in the campaigns not started yet: a state built again after it was launched also counts the ones already sending.
      'waitingLeads', case when s.status = 'ready' then (select coalesce(sum(case when c.value ->> 'leads' ~ '^[0-9]+$' then (c.value ->> 'leads')::integer else 0 end), 0)::integer
        from jsonb_each(case when jsonb_typeof(s.campaigns) = 'object' then s.campaigns else '{}'::jsonb end) c
        where c.value ->> 'started' is distinct from 'true') end,
      -- State launch picture by state (20261210190000_state_launch_picture_states.sql): the Instantly campaigns this launch started,
      -- and whether the team recorded the people it added (a launch before that, Pennsylvania's of November 28, counts its summary).
      'campaignIds', (select coalesce(jsonb_agg(c.value ->> 'id' order by c.key), '[]'::jsonb)
        from jsonb_each(case when jsonb_typeof(s.campaigns) = 'object' then s.campaigns else '{}'::jsonb end) c
        where c.value ->> 'started' = 'true' and c.value ->> 'id' ~ '^[0-9a-f-]{36}$'),
      'tracked', exists (select 1 from private.state_launch_targets t where t.launch_id = s.id)
    ) as row
    from private.state_launches s
    where s.status in ('queued', 'building', 'ready', 'launching', 'launched', 'failed')
    order by s.created_at desc limit 40) x);
end; $$;
revoke all on function private.state_launch_picture() from public, anon, authenticated, service_role;
grant execute on function private.state_launch_picture() to hub_app_server;
