-- Declares platform.agents.state-launch-auto-start.v1 once 20261210110000_state_launch_auto_start.sql is applied: a later batch in a
-- state the owner launched before starts on its own after the Launch button's checks (private.state_launch_auto_candidate,
-- private.state_launch_auto_start). Until it is declared the Hub server calls neither and every ready launch waits for the owner's
-- Launch click. Fails closed.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.state-launch-auto-start.v1';
  fn text;
begin
  if (contract @> '{"api_version":4,"features":["platform.agents.state-launches.v1","platform.agents.state-launch-instantly.v1"]}'::jsonb) is not true then
    raise exception 'Apply the state launch and state launch Instantly migrations first' using errcode = '55000';
  end if;
  foreach fn in array array['private.state_launch_auto_candidate()', 'private.state_launch_auto_start(uuid,text)'] loop
    if to_regprocedure(fn) is null or not (select prosecdef from pg_proc where oid = to_regprocedure(fn))
      or not has_function_privilege('hub_app_server', fn, 'execute')
      or has_function_privilege('anon', fn, 'execute') or has_function_privilege('authenticated', fn, 'execute') then
      raise exception 'Apply 20261210110000_state_launch_auto_start.sql first (%)', fn using errcode = '55000';
    end if;
  end loop;
  if to_regprocedure('private.state_launch_owner_launched(text)') is null
    or has_function_privilege('authenticated', 'private.state_launch_owner_launched(text)', 'execute')
    or position('autoWaiting' in pg_get_functiondef('private.state_launch_picture()'::regprocedure)) = 0
    or position('state_launch_owner_launched' in pg_get_functiondef('hub.state_launches()'::regprocedure)) = 0 then
    raise exception 'Apply 20261210110000_state_launch_auto_start.sql first' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
