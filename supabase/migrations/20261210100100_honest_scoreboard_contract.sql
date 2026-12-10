-- Declares platform.agents.honest-scoreboard.v1 once 20261210100000_honest_scoreboard.sql is applied: the Marketing Manager's sweep
-- closes finished follow-up plans (private.growth_plans_settle), the end-of-day email's counts leave out cold email held while Hub
-- cold email is off, and the Monday scorecard reads each agent's week (private.agent_scorecard_team). Until it is declared the Hub
-- calls neither function and the scorecard has no team table. Fails closed.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.honest-scoreboard.v1';
  brief text := pg_get_functiondef('private.growth_brief_counts()'::regprocedure);
  fn text;
begin
  if (contract @> '{"api_version":4,"features":["platform.agents.customer-growth.v1","platform.agents.scorecard.v1","platform.agents.state-launches.v1"]}'::jsonb) is not true then
    raise exception 'Apply the customer growth, scorecard and state launch migrations first' using errcode = '55000';
  end if;
  foreach fn in array array['private.growth_plans_settle(integer)', 'private.agent_scorecard_team(timestamp with time zone,timestamp with time zone)'] loop
    if to_regprocedure(fn) is null or not (select prosecdef from pg_proc where oid = to_regprocedure(fn))
      or not has_function_privilege('hub_app_server', fn, 'execute')
      or has_function_privilege('anon', fn, 'execute') or has_function_privilege('authenticated', fn, 'execute') then
      raise exception 'Apply 20261210100000_honest_scoreboard.sql first (%)', fn using errcode = '55000';
    end if;
  end loop;
  if position('growth.hub_cold_email' in brief) = 0 or position('caremetric-intel' in brief) = 0 then
    raise exception 'The end-of-day counts must leave out held cold email and count only Intel''s unmapped customers' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
