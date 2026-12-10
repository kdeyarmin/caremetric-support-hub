-- Declares platform.agents.pause-and-ceiling.v1 once paused agents hold their automatic actions, the monthly ceiling is in force,
-- proposals can be fenced by attempt and old tasks can be pruned, each only through the Hub server.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.pause-and-ceiling.v1';
  fn text;
begin
  if (contract @> '{"api_version":4,"features":["platform.settings.v1","platform.agents.hardening.v1","platform.agents.customer-growth.v1"]}'::jsonb) is not true then
    raise exception 'Apply the settings, hardening and customer growth migrations first' using errcode = '55000';
  end if;
  if not exists (select 1 from private.hub_settings where key = 'agents.monthly_budget_cents' and kind = 'number') then
    raise exception 'The monthly budget setting is missing' using errcode = '55000';
  end if;
  foreach fn in array array['private.agent_actions_ready(integer,text[],text[])', 'private.agent_action_execution(uuid)'] loop
    if position('agent_action_may_run' in pg_get_functiondef(fn::regprocedure)) = 0 then
      raise exception '% must hold a paused agent''s automatic actions', fn using errcode = '55000';
    end if;
  end loop;
  if position('agent_month_budget_cents' in pg_get_functiondef('private.agent_budget_json(text)'::regprocedure)) = 0
    or position('agent_month_budget_cents' in pg_get_functiondef('private.growth_budget_reserve(uuid,numeric)'::regprocedure)) = 0 then
    raise exception 'The budget and the reservation must count the month' using errcode = '55000';
  end if;
  foreach fn in array array['private.agent_team_budget()', 'private.agent_action_propose_current(uuid,integer,uuid,text,text,text,text,jsonb)',
    'private.agent_tasks_prune(integer)', 'private.growth_budget_reserve(uuid,numeric)'] loop
    if not (select p.prosecdef from pg_proc p where p.oid = fn::regprocedure)
      or not has_function_privilege('hub_app_server', fn, 'execute')
      or exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, fn, 'execute')) then
      raise exception 'Only the Hub server may call %', fn using errcode = '55000';
    end if;
  end loop;
  if exists (select 1 from unnest(array['anon', 'authenticated', 'service_role', 'hub_app_server']) r
      where has_function_privilege(r, 'private.agent_action_may_run(uuid,text)', 'execute')
         or has_function_privilege(r, 'private.agent_month_budget_cents()', 'execute')
         or has_function_privilege(r, 'private.agent_spent_month_cents()', 'execute')) then
    raise exception 'The ceiling''s helpers are internal' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
