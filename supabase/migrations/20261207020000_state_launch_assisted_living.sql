-- Assisted living homes in state launches (owner, December 6, 2026: "this software is designed for home health, hospice, nursing homes,
-- personal care and assisted living. Make sure marketing to all entities - not just home health and hospice", then "We aren't sending
-- emails to pch's right now" and "You can do assisted living").
--
-- 1. A launch's facilities may be state-licensed homes (Intel's company directory), in their own campaign, "residential" ("Assisted
--    living" in Instantly). The server gathers only assisted living for now; personal_care is accepted here so adding personal care homes
--    later, once the owner says so, needs no migration. A licensed home has no CMS number: its launch id is "L" and nine letters or
--    digits made from Intel's directory key (server/outreach/segment.mjs residentialId), never six characters, so nothing that reads a
--    CMS number takes it for one.
-- 2. The facilities still to look up take each kind of organization in turn, so every kind gets its share of a state's Hunter searches
--    (before, every nursing home and agency came before any home, which a state's 400 searches never get past).
-- 3. private.state_launch_covered: the campaigns earlier launches of the same state built, so a state chosen again gathers only the kinds
--    none of them reached (Pennsylvania, built by hand before assisted living was in, gets just that).
set local lock_timeout = '10s';

alter table private.state_launch_targets drop constraint if exists state_launch_targets_setting_check;
alter table private.state_launch_targets add constraint state_launch_targets_setting_check
  check (setting in ('home_health', 'hospice', 'nursing_home', 'personal_care', 'assisted_living'));
alter table private.state_launch_targets drop constraint if exists state_launch_targets_segment_check;
alter table private.state_launch_targets add constraint state_launch_targets_segment_check
  check (segment in ('agency', 'snf', 'local', 'chain', 'regional', 'residential'));

-- The facilities still to look a person up for: chains and regional groups first, then the owner's local nursing homes, then the rest,
-- one of each kind of organization in turn, smaller ones first within a kind.
create or replace function private.state_launch_pending(p_id uuid, p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  if p_limit is null or p_limit not between 1 and 200 then raise exception 'Invalid limit' using errcode = '22023'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'ccn', t.ccn, 'setting', t.setting, 'name', t.name, 'city', t.city, 'zip', t.zip,
      'county', t.county, 'countyFips', t.county_fips, 'segment', t.segment, 'chainName', t.chain_name, 'chainSize', t.chain_size, 'size', t.size)
      order by t.tier, t.turn, t.setting, t.size nulls last, t.name), '[]'::jsonb)
    from (select x.*, w.tier,
            row_number() over (partition by w.tier, x.setting order by x.size nulls last, x.name, x.id) as turn
          from private.state_launch_targets x
          cross join lateral (select case x.segment when 'chain' then 0 when 'regional' then 1 when 'local' then 2 else 3 end as tier) w
          where x.launch_id = p_id and x.status = 'pending'
          order by w.tier, turn, x.setting, x.size nulls last, x.name limit p_limit) t);
end; $$;

-- The segments of the campaigns that earlier launched launches of the same state built ('["agency","snf",...]').
create or replace function private.state_launch_covered(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_state text;
begin
  perform private.require_hub_app_server();
  select l.state into v_state from private.state_launches l where l.id = p_id;
  if v_state is null then raise exception 'Unknown launch' using errcode = 'P0002'; end if;
  return (select coalesce(jsonb_agg(distinct k.segment order by k.segment), '[]'::jsonb)
    from private.state_launches l
    cross join lateral jsonb_object_keys(case when jsonb_typeof(l.campaigns) = 'object' then l.campaigns else '{}'::jsonb end) as k(segment)
    where l.state = v_state and l.id <> p_id and l.status = 'launched');
end; $$;

revoke all on function private.state_launch_pending(uuid, integer), private.state_launch_covered(uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.state_launch_pending(uuid, integer), private.state_launch_covered(uuid) to hub_app_server;
