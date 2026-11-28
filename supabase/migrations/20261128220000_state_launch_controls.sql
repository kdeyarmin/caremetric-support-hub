-- State launch controls (docs/STATE_LAUNCHES.md, "The State launches page"): the owner asked on 2026-11-28 to "make sure
-- the ui for me in the support hub is easy to run campaigns, run new states, a checker that tells me what states are completely ready to
-- be released".
--
-- 1. Setting (Settings → Customer growth): "Days a mailbox warms up before Launch" (outreach.warmup_days). State launches marks a
--    state ready to launch only once every sending mailbox has warmed that long in Instantly with a health score of 90 or more.
-- 2. The owner's command hub.state_launch_campaign: pause or resume one campaign of a launched state. It checks the owner, that the launch
--    is sending and that the campaign is one of its own, and records the decision; the Hub server then asks Instantly. A draft campaign is
--    never started here: Launch starts a state.
--
-- Nothing is sent by this migration. 20261128220100_state_launch_controls_contract.sql declares platform.agents.state-launch-controls.v1.
set local lock_timeout = '10s';

insert into private.hub_settings (key, kind) values ('outreach.warmup_days', 'number')
on conflict (key) do nothing;

create or replace function hub.state_launch_campaign(p_id uuid, p_campaign text, p_action text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; l private.state_launches%rowtype; v_campaign text := lower(btrim(p_campaign));
begin
  v_actor := (hub.authorize_app_command() ->> 'user_id')::uuid;
  if p_action is null or p_action not in ('pause', 'resume') then raise exception 'Choose pause or resume' using errcode = '22023'; end if;
  if v_campaign is null or v_campaign !~ '^[0-9a-f-]{36}$' then raise exception 'Choose one of the launch''s campaigns' using errcode = '22023'; end if;
  select * into l from private.state_launches where id = p_id for update;
  if not found then raise exception 'Unknown launch' using errcode = 'P0002'; end if;
  if l.status <> 'launched' then raise exception 'Only a launched state''s campaigns can be paused or resumed; launch it first' using errcode = '40001'; end if;
  if not exists (select 1 from jsonb_each(l.campaigns) c where lower(c.value ->> 'id') = v_campaign) then
    raise exception 'That campaign is not one of this launch''s' using errcode = '22023';
  end if;
  insert into private.audit_events(actor_id, action, entity_type, entity_id, metadata)
  values (v_actor, case p_action when 'pause' then 'growth.state_launch_campaign_paused' else 'growth.state_launch_campaign_resumed' end, 'state_launch', l.id,
    jsonb_build_object('state', l.state, 'campaign', v_campaign));
  return jsonb_build_object('id', l.id, 'state', l.state, 'campaign', v_campaign, 'action', p_action);
end; $$;

revoke all on function hub.state_launch_campaign(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function hub.state_launch_campaign(uuid, text, text) to authenticated, hub_app_server;
