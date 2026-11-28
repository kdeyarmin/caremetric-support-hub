-- Declares platform.agents.state-launch-controls.v1 once the state launch controls (20261128200000) are in place: state launches are
-- declared, the warm-up setting exists, and the owner's pause and resume command requires the owner and is closed to every other role.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.state-launch-controls.v1';
  fn constant text := 'hub.state_launch_campaign(uuid,text,text)';
  d text;
begin
  if (contract @> '{"api_version":4,"features":["platform.agents.state-launches.v1"]}'::jsonb) is not true then
    raise exception 'Apply the state launches migrations first' using errcode = '55000';
  end if;
  if not exists (select 1 from private.hub_settings where key = 'outreach.warmup_days' and kind = 'number') then
    raise exception 'The warm-up setting is missing' using errcode = '55000';
  end if;
  d := pg_get_functiondef(fn::regprocedure);
  if has_function_privilege('anon', fn, 'execute') or has_function_privilege('service_role', fn, 'execute')
     or position('authorize_app_command' in d) = 0 or position('audit_events' in d) = 0 or position('''launched''' in d) = 0 then
    raise exception 'Pausing and resuming a campaign must require the owner, a launched state and an audit record' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
