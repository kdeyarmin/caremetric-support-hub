-- Settings → Customer growth → "Build the next state on its own" and "States to build next" (owner, December 6, 2026: "Send it to code
-- to build", after asking whether the Hub was still finding email addresses: Pennsylvania was launched and nothing else was open, so
-- nothing was looking anyone up). The switch is its own setting: a list setting cannot be stored empty (an emptied list is "not set",
-- which is the default order again), so emptying the list could never turn this off.
--
-- While the switch is on and no state is open on State launches, the Marketing Manager's `outreach.launch` task queues the first listed state that never had a
-- launch and that Intel has verified, as if the owner had chosen it (server/outreach/launch.mjs `autoQueue`). It is built like any other
-- state and waits for the owner's Launch click; nothing here starts sending. The rule of one state at a time is the owner's own (one open
-- launch, state_launches_one_open_idx), and a state that had a launch before (launched, cancelled or failed) is never queued again on its
-- own: the owner chooses it again on the page if he wants it.
set local lock_timeout = '10s';

insert into private.hub_settings (key, kind) values ('outreach.next_states', 'list'), ('outreach.auto_next_state', 'flag')
on conflict (key) do nothing;

-- Queues the first state of p_wanted (the owner's list, in order) that is also in p_verified (those Intel verified) and never had a launch.
-- Answers { id, state, left } for the state queued; { open } while a launch is open; { left } (how many listed states never had a launch)
-- when none can be queued; { off } while Settings → Customer growth → "Build state launches in Instantly" is off or "Build the next state
-- on its own" was turned off (not set is the server's default, on). Only the Hub server asks.
create or replace function private.state_launch_auto_request(p_wanted jsonb, p_verified jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_states text[] := array['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI',
    'MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY'];
  v_open text; v_state text; v_id uuid; v_left integer;
begin
  perform private.require_hub_app_server();
  if jsonb_typeof(p_wanted) is distinct from 'array' or jsonb_typeof(p_verified) is distinct from 'array'
    or jsonb_array_length(p_wanted) > 60 or jsonb_array_length(p_verified) > 60 then
    raise exception 'Invalid states' using errcode = '22023';
  end if;
  if not coalesce((select s.value = 'true'::jsonb from private.hub_settings s where s.key = 'outreach.instantly'), false)
    or coalesce((select s.value = 'false'::jsonb from private.hub_settings s where s.key = 'outreach.auto_next_state'), false) then
    return jsonb_build_object('off', true);
  end if;
  select l.state into v_open from private.state_launches l where l.status in ('queued', 'building', 'ready', 'launching') limit 1;
  if v_open is not null then return jsonb_build_object('open', v_open); end if;
  select count(distinct upper(w.code))::integer into v_left from jsonb_array_elements_text(p_wanted) w(code)
    where upper(w.code) = any (v_states) and not exists (select 1 from private.state_launches l where l.state = upper(w.code));
  select upper(w.code) into v_state from jsonb_array_elements_text(p_wanted) with ordinality w(code, n)
    where upper(w.code) = any (v_states)
      and exists (select 1 from jsonb_array_elements_text(p_verified) v(code) where upper(v.code) = upper(w.code))
      and not exists (select 1 from private.state_launches l where l.state = upper(w.code))
    order by w.n limit 1;
  if v_state is null then return jsonb_build_object('left', v_left); end if;
  -- A launch the owner opens in the same moment wins: the unique index on the open launch refuses this one (23505), and the server lets it be.
  insert into private.state_launches (state) values (v_state) returning id into v_id;
  insert into private.audit_events(actor_id, action, entity_type, entity_id, metadata)
  values (null, 'growth.state_launch_requested', 'state_launch', v_id,
    jsonb_build_object('state', v_state, 'auto', true, 'setting', 'outreach.next_states'));
  return jsonb_build_object('id', v_id, 'state', v_state, 'left', v_left - 1);
end; $$;

revoke all on function private.state_launch_auto_request(jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function private.state_launch_auto_request(jsonb, jsonb) to hub_app_server;
