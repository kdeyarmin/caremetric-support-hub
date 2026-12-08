-- The end-of-day summary's picture of state launches (owner, 2026-12-08): one email says which states the team is
-- building or sending, and asks the owner only to click Launch, to start a stopped state over, or to hold off raising
-- Hunter searches when people already in the campaigns are bouncing. The Hub server reads it; the browser does not.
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
      'bounced', (select count(*)::integer from private.state_launch_targets t where t.launch_id = s.id and t.status = 'bounced')
    ) as row
    from private.state_launches s
    where s.status in ('queued', 'building', 'ready', 'launching', 'launched', 'failed')
    order by s.created_at desc limit 8) x);
end; $$;

revoke all on function private.state_launch_picture() from public, anon, authenticated, service_role;
grant execute on function private.state_launch_picture() to hub_app_server;
