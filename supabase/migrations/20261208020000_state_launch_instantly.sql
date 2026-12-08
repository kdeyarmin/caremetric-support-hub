-- Instantly's people search for the facilities Hunter could not place (owner, December 8, 2026: after Pennsylvania's assisted living build
-- found one person of 57, "is there a way to find more email addresses? 10-20% is way too small of a sample", then "Ok" to adding
-- Instantly's people search to state launches with a monthly limit and running Pennsylvania's and Florida's assisted living homes through
-- it). Hunter is asked by a facility's name and knows few assisted living homes; Instantly's people search knows their operators' people
-- by their LinkedIn company (server/outreach/supersearch.mjs).
--
-- 1. Settings → Customer growth → "Most Instantly email lookups a month" (outreach.instantly_lookups_per_month; the server's default is 300).
--    A lookup is counted when Instantly was asked for a work address (an address found uses an Instantly credit): a facility found through
--    Instantly, or one Instantly had no checked address for (instantly_no_email, instantly_unconfirmed), looked up since the 1st, Eastern time.
-- 2. hub.state_launch_instantly: "Find people with Instantly" on a ready or launched launch. The facilities Hunter could not place go back
--    to "To look up" with Hunter's note, so the server asks Instantly about them without spending Hunter searches again; a launched launch
--    is built again (one open launch at a time) and goes back to launched once the people found are in its campaigns, which are already
--    sending. A campaign made for a kind it did not have waits for the owner's Launch click as before.
-- 3. private.state_launch_return_misses: a facility Hunter had missed that Instantly could not be asked about this time (the month's lookups
--    are used) goes back to "Not found" with Hunter's note, to be asked about next month.
-- 4. private.state_launch_save: a launch built again may go from building back to launched, keeping the day it was first launched.
-- 5. private.state_launch_pending gives each facility's note (only facilities put back by item 2 have one while to look up).
-- 6. A person found through Instantly is stored with the source instantly_search (the table took Hunter's two sources only).
set local lock_timeout = '10s';

insert into private.hub_settings (key, kind) values ('outreach.instantly_lookups_per_month', 'number') on conflict (key) do nothing;

alter table private.state_launch_targets drop constraint if exists state_launch_targets_email_source_check;
alter table private.state_launch_targets add constraint state_launch_targets_email_source_check
  check (email_source in ('hunter_domain', 'hunter_finder', 'instantly_search'));

-- The notes Hunter leaves on a facility it could not place (server/outreach/supersearch.mjs hunterMisses).
create or replace function private.state_launch_hunter_missed(p_note text) returns boolean
language sql immutable set search_path = '' as $$
  select p_note in ('no_domain', 'no_person', 'domain_mismatch', 'domain_elsewhere', 'site_unconfirmed', 'site_unreadable')
$$;

create or replace function private.state_launch_pending(p_id uuid, p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  if p_limit is null or p_limit not between 1 and 200 then raise exception 'Invalid limit' using errcode = '22023'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'ccn', t.ccn, 'setting', t.setting, 'name', t.name, 'city', t.city, 'zip', t.zip,
      'county', t.county, 'countyFips', t.county_fips, 'segment', t.segment, 'chainName', t.chain_name, 'chainSize', t.chain_size, 'size', t.size,
      'note', t.note)
      order by t.tier, t.turn, t.setting, t.size nulls last, t.name), '[]'::jsonb)
    from (select x.*, w.tier,
            row_number() over (partition by w.tier, x.setting order by x.size nulls last, x.name, x.id) as turn
          from private.state_launch_targets x
          cross join lateral (select case x.segment when 'chain' then 0 when 'regional' then 1 when 'local' then 2 else 3 end as tier) w
          where x.launch_id = p_id and x.status = 'pending'
          order by w.tier, turn, x.setting, x.size nulls last, x.name limit p_limit) t);
end; $$;

create or replace function private.state_launch_save(p_id uuid, p_patch jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_status text := p_patch ->> 'status'; v_stage text := p_patch ->> 'stage';
begin
  perform private.require_hub_app_server();
  if jsonb_typeof(p_patch) <> 'object' then raise exception 'Invalid patch' using errcode = '22023'; end if;
  if v_status is not null and v_status not in ('building', 'ready', 'launched', 'failed') then raise exception 'Invalid status' using errcode = '22023'; end if;
  if v_stage is not null and v_stage not in ('gather', 'contacts', 'campaigns', 'done') then raise exception 'Invalid stage' using errcode = '22023'; end if;
  update private.state_launches set
    status = coalesce(v_status, status),
    stage = coalesce(v_stage, stage),
    progress = case when jsonb_typeof(p_patch -> 'progress') = 'object' then p_patch -> 'progress' else progress end,
    summary = case when jsonb_typeof(p_patch -> 'summary') = 'object' then p_patch -> 'summary' else summary end,
    campaigns = case when jsonb_typeof(p_patch -> 'campaigns') = 'object' then p_patch -> 'campaigns' else campaigns end,
    error = case when v_status = 'failed' then left(coalesce(p_patch ->> 'error', 'failed'), 500) when v_status is not null then null else error end,
    ready_at = case when v_status = 'ready' then now() else ready_at end,
    launched_at = case when v_status = 'launched' then coalesce(launched_at, now()) else launched_at end,
    updated_at = now()
  where id = p_id and status in ('building', 'launching')
    and (v_status is null or v_status = 'failed' or (status = 'building' and v_status in ('building', 'ready'))
      or (status = 'launching' and v_status = 'launched')
      -- Built again after it was launched ("Find people with Instantly"): its campaigns are already sending.
      or (status = 'building' and v_status = 'launched' and launched_at is not null));
  return found;
end; $$;

-- The Instantly lookups since the 1st of this month, Eastern time.
create or replace function private.state_launch_instantly_used() returns integer
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  return (select count(*)::integer from private.state_launch_targets t
    where t.looked_up_at >= (date_trunc('month', now() at time zone 'America/New_York') at time zone 'America/New_York')
      and (t.email_source = 'instantly_search' or t.note in ('instantly_no_email', 'instantly_unconfirmed')));
end; $$;

-- Puts the facilities Hunter missed that are still to look up back to "Not found", with Hunter's note. Answers how many.
create or replace function private.state_launch_return_misses(p_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  perform private.require_hub_app_server();
  update private.state_launch_targets t set status = 'not_found', updated_at = now()
  from private.state_launches l
  where t.launch_id = p_id and l.id = t.launch_id and l.status = 'building' and t.status = 'pending' and private.state_launch_hunter_missed(t.note);
  get diagnostics v_count = row_count;
  return v_count;
end; $$;

-- "Find people with Instantly": the owner asks for the facilities Hunter could not place to be looked up in Instantly's people search.
create or replace function hub.state_launch_instantly(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; l private.state_launches%rowtype; v_open text; v_again integer; v_pending integer;
begin
  v_actor := (hub.authorize_app_command() ->> 'user_id')::uuid;
  select * into l from private.state_launches where id = p_id for update;
  if not found then raise exception 'Unknown launch' using errcode = 'P0002'; end if;
  if l.status not in ('ready', 'launched') then raise exception 'Only a ready or launched state can look for more people; refresh it' using errcode = '40001'; end if;
  select x.state into v_open from private.state_launches x where x.id <> l.id and x.status in ('queued', 'building', 'ready', 'launching') limit 1;
  if v_open is not null then
    raise exception 'Finish or cancel the open launch (%) first: one state at a time', v_open using errcode = '40001';
  end if;
  update private.state_launch_targets t set status = 'pending', updated_at = now()
  where t.launch_id = l.id and t.status = 'not_found' and private.state_launch_hunter_missed(t.note);
  get diagnostics v_again = row_count;
  select count(*)::integer into v_pending from private.state_launch_targets t where t.launch_id = l.id and t.status = 'pending';
  if v_pending = 0 then
    raise exception 'Every facility Hunter missed in this state was already looked up in Instantly' using errcode = '22023';
  end if;
  update private.state_launches set status = 'building', stage = 'contacts',
    progress = progress || jsonb_build_object('passSearches', 0, 'passInstantlyFound', 0), updated_at = now()
  where id = l.id;
  insert into private.audit_events(actor_id, action, entity_type, entity_id, metadata)
  values (v_actor, 'growth.state_launch_instantly', 'state_launch', l.id,
    jsonb_build_object('state', l.state, 'facilities', v_again, 'was', l.status));
  return jsonb_build_object('id', l.id, 'status', 'building', 'facilities', v_pending);
end; $$;

revoke all on function private.state_launch_hunter_missed(text), private.state_launch_pending(uuid, integer), private.state_launch_save(uuid, jsonb),
  private.state_launch_instantly_used(), private.state_launch_return_misses(uuid), hub.state_launch_instantly(uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.state_launch_pending(uuid, integer), private.state_launch_save(uuid, jsonb), private.state_launch_instantly_used(),
  private.state_launch_return_misses(uuid) to hub_app_server;
grant execute on function hub.state_launch_instantly(uuid) to authenticated, hub_app_server;

-- Declares platform.agents.state-launch-instantly.v1 once the above is in place: the setting exists, the server's functions are its alone
-- and require its connection, and the owner's command requires the owner.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.state-launch-instantly.v1';
  fn text;
begin
  if (contract -> 'features' @> to_jsonb(array['platform.agents.state-launches.v1'])) is not true then
    raise exception 'Apply the state launches migrations first' using errcode = '55000';
  end if;
  if not exists (select 1 from private.hub_settings where key = 'outreach.instantly_lookups_per_month' and kind = 'number') then
    raise exception 'The monthly Instantly lookup setting is missing' using errcode = '55000';
  end if;
  if position('instantly_search' in (select pg_get_constraintdef(c.oid) from pg_constraint c
      where c.conrelid = 'private.state_launch_targets'::regclass and c.conname = 'state_launch_targets_email_source_check')) is distinct from true then
    raise exception 'A person found through Instantly must be storable' using errcode = '55000';
  end if;
  foreach fn in array array['private.state_launch_instantly_used()', 'private.state_launch_return_misses(uuid)', 'private.state_launch_save(uuid,jsonb)',
      'private.state_launch_pending(uuid,integer)'] loop
    if exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) x where has_function_privilege(x, fn, 'execute'))
       or not has_function_privilege('hub_app_server', fn, 'execute')
       or position('require_hub_app_server' in pg_get_functiondef(fn::regprocedure)) = 0 then
      raise exception 'The state launch functions must be the Hub server''s alone and require its connection' using errcode = '55000';
    end if;
  end loop;
  if has_function_privilege('anon', 'hub.state_launch_instantly(uuid)', 'execute') or has_function_privilege('service_role', 'hub.state_launch_instantly(uuid)', 'execute')
     or position('authorize_app_command' in pg_get_functiondef('hub.state_launch_instantly(uuid)'::regprocedure)) = 0 then
    raise exception 'Find people with Instantly must require the owner' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
