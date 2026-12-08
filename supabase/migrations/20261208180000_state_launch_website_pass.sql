-- Website pass for facilities already gathered (owner, 2026-12-08).
--
-- Texas stopped with facilities never opened, and Florida and California kept thousands whose company-name search found no website
-- of their own. Chain buildings gathered on December 7 were left out. This puts those facilities back, one launched state at a time,
-- with the note website_pass: the server searches the web first and asks Hunter only about a confirmed domain, up to Most Hunter
-- searches for one state. The first pass runs on its own while Look up websites for facilities already gathered is on and nothing
-- else is open. Look up websites on State launches runs it again, including a website saved after the Hunter number was used
-- (site_found). People found join the campaigns already sending. The Hunter number itself is not raised here.
set local lock_timeout = '10s';

insert into private.hub_settings (key, kind) values ('outreach.website_pass', 'flag') on conflict (key) do nothing;

-- The facilities still to look up, now with the domain saved when a website was confirmed after the cap was spent.
create or replace function private.state_launch_pending(p_id uuid, p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  if p_limit is null or p_limit not between 1 and 200 then raise exception 'Invalid limit' using errcode = '22023'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'ccn', t.ccn, 'setting', t.setting, 'name', t.name, 'city', t.city, 'zip', t.zip,
      'county', t.county, 'countyFips', t.county_fips, 'segment', t.segment, 'chainName', t.chain_name, 'chainSize', t.chain_size, 'size', t.size,
      'note', t.note, 'domain', t.domain)
      order by t.tier, t.turn, t.setting, t.size nulls last, t.name), '[]'::jsonb)
    from (select x.*, w.tier,
            row_number() over (partition by w.tier, x.setting order by x.size nulls last, x.name, x.id) as turn
          from private.state_launch_targets x
          cross join lateral (select case x.segment when 'chain' then 0 when 'regional' then 1 when 'local' then 2 else 3 end as tier) w
          where x.launch_id = p_id and x.status = 'pending'
          order by w.tier, turn, x.setting, x.size nulls last, x.name limit p_limit) t);
end; $$;

-- Puts the website-pass facilities back to "To look up". p_id null picks the oldest launched state that has not had this pass, and only
-- when nothing else is open. p_again also puts back a website saved after the Hunter number was used. Answers the launch, or null.
create or replace function private.state_launch_website_queue(p_id uuid, p_again boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l private.state_launches%rowtype; v_open text; v_n integer; v_pending integer;
begin
  if p_id is null then
    if exists (select 1 from private.state_launches where status in ('queued', 'building', 'ready', 'launching')) then return null; end if;
    select * into l from private.state_launches s
     where s.status = 'launched' and coalesce(s.progress ->> 'websitePass', '') <> 'done'
       and exists (select 1 from private.state_launch_targets t where t.launch_id = s.id and (
         t.status = 'pending'
         or (t.status = 'not_found' and t.note in ('no_domain', 'domain_mismatch', 'domain_elsewhere', 'site_unconfirmed', 'site_unreadable'))
         or (t.status = 'held' and t.note in ('same_chain', 'same_group'))))
     order by s.created_at limit 1 for update;
    if not found then return null; end if;
  else
    select * into l from private.state_launches where id = p_id for update;
    if not found or l.status not in ('ready', 'launched') then return null; end if;
    select x.state into v_open from private.state_launches x where x.id <> l.id and x.status in ('queued', 'building', 'ready', 'launching') limit 1;
    if v_open is not null then return null; end if;
  end if;
  update private.state_launch_targets t set status = 'pending',
    segment = case when t.status = 'held' and t.note in ('same_chain', 'same_group') then 'snf' else t.segment end,
    note = case when t.note = 'site_found' then 'site_found' else 'website_pass' end, updated_at = now()
  where t.launch_id = l.id and (
    (t.status = 'not_found' and t.note in ('no_domain', 'domain_mismatch', 'domain_elsewhere', 'site_unconfirmed', 'site_unreadable'))
    or (t.status = 'held' and t.note in ('same_chain', 'same_group'))
    or (t.status = 'pending' and t.note is distinct from 'website_pass' and t.note is distinct from 'site_found')
    or (p_again and t.status = 'not_found' and t.note = 'site_found'));
  get diagnostics v_n = row_count;
  select count(*)::integer into v_pending from private.state_launch_targets t where t.launch_id = l.id and t.status = 'pending';
  if v_pending = 0 then return null; end if;
  update private.state_launches set status = 'building', stage = 'contacts',
    progress = progress || jsonb_build_object('websitePass', 'done', 'passSearches', 0), updated_at = now()
  where id = l.id;
  return jsonb_build_object('id', l.id, 'state', l.state, 'facilities', v_pending, 'reopened', v_n);
end; $$;

create or replace function private.state_launch_website_open() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  return private.state_launch_website_queue(null, false);
end; $$;

-- Owner: Look up websites on a ready or launched state, including websites saved after the Hunter number was used.
create or replace function hub.state_launch_websites(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; v_result jsonb;
begin
  v_actor := (hub.authorize_app_command() ->> 'user_id')::uuid;
  if not exists (select 1 from private.state_launches where id = p_id and status in ('ready', 'launched')) then
    raise exception 'Only a ready or launched state can look up websites; refresh it' using errcode = '40001';
  end if;
  if exists (select 1 from private.state_launches x where x.id <> p_id and x.status in ('queued', 'building', 'ready', 'launching')) then
    raise exception 'Finish or cancel the open launch first: one state at a time' using errcode = '40001';
  end if;
  v_result := private.state_launch_website_queue(p_id, true);
  if v_result is null then raise exception 'Every facility of this launch already had its website looked up' using errcode = '22023'; end if;
  insert into private.audit_events(actor_id, action, entity_type, entity_id, metadata)
  values (v_actor, 'growth.state_launch_websites', 'state_launch', p_id, jsonb_build_object('state', v_result ->> 'state', 'facilities', v_result -> 'facilities'));
  return v_result;
end; $$;

revoke all on function private.state_launch_website_queue(uuid, boolean), private.state_launch_website_open(), hub.state_launch_websites(uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.state_launch_website_queue(uuid, boolean), private.state_launch_website_open() to hub_app_server;
grant execute on function hub.state_launch_websites(uuid) to authenticated, hub_app_server;
