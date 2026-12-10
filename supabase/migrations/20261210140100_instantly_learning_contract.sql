-- Declares platform.agents.instantly-learning.v1 once 20261210140000_instantly_learning.sql is applied: the Monday scorecard reads
-- each state launch campaign's state and kind of organization (private.state_launch_campaign_map) and shows Instantly's replies by
-- them. Until it is declared the scorecard has no such table. Fails closed.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.instantly-learning.v1';
  fn constant text := 'private.state_launch_campaign_map()';
begin
  if (contract @> '{"api_version":4,"features":["platform.agents.scorecard.v1","platform.agents.state-launches.v1","platform.agents.honest-scoreboard.v1"]}'::jsonb) is not true then
    raise exception 'Apply the scorecard, state launch and honest scoreboard migrations first' using errcode = '55000';
  end if;
  if to_regclass('private.outreach_link_refs') is null or to_regclass('private.county_report_link_views') is null then
    raise exception 'Apply 20261209040000_intel_campaign_attribution.sql first' using errcode = '55000';
  end if;
  if to_regprocedure(fn) is null or not (select prosecdef from pg_proc where oid = to_regprocedure(fn))
    or not has_function_privilege('hub_app_server', fn, 'execute')
    or has_function_privilege('anon', fn, 'execute') or has_function_privilege('authenticated', fn, 'execute')
    or has_function_privilege('service_role', fn, 'execute') then
    raise exception 'Apply 20261210140000_instantly_learning.sql first' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
