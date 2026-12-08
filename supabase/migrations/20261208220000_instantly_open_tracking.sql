-- Track opens in Instantly campaigns (owner, 2026-12-08). Open tracking is on unless the owner turns the setting off.
-- Link tracking stays off. The Hub server reads the campaign ids it built, Pennsylvania's included, and sets open tracking
-- on each of them. Nothing else on a campaign is changed here.
set local lock_timeout = '10s';

insert into private.hub_settings (key, kind) values ('outreach.instantly_open_tracking', 'flag') on conflict (key) do nothing;

create or replace function private.state_launch_campaign_ids() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  return (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name, t.id), '[]'::jsonb)
    from (select distinct on (c.value ->> 'id') c.value ->> 'id' as id, left(coalesce(c.value ->> 'name', ''), 200) as name
          from private.state_launches s
          cross join lateral jsonb_each(case when jsonb_typeof(s.campaigns) = 'object' then s.campaigns else '{}'::jsonb end) c
          where c.value ->> 'id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          order by c.value ->> 'id', c.value ->> 'name') t);
end; $$;

revoke all on function private.state_launch_campaign_ids() from public, anon, authenticated, service_role;
grant execute on function private.state_launch_campaign_ids() to hub_app_server;
