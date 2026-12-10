-- Declares platform.agents.trial-next-step.v1 once the Account Manager's facts carry Intel's three trial milestones and every customer
-- email check accepts the step an Intel trial email names (20261210150000_trial_next_step.sql), with the facts' helper still
-- executable by no role.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.trial-next-step.v1';
  helper constant text := 'private.agent_lifecycle_json(integer,text,text,integer)';
  checked text := coalesce((select pg_get_constraintdef(oid) from pg_constraint
    where conrelid = 'private.agent_actions'::regclass and conname = 'agent_actions_email_send_check'), '');
  r text;
begin
  if (contract @> '{"api_version":4,"features":["platform.agents.trial-path.v1","platform.agents.intel-industry-sync.v1"]}'::jsonb) is not true then
    raise exception 'Apply the trial path and Intel industry migrations first' using errcode = '55000';
  end if;
  if position('''agencySaved''' in pg_get_functiondef(helper::regprocedure)) = 0
     or position('''activated''' in pg_get_functiondef(helper::regprocedure)) = 0
     or position('''countyChosen''' in pg_get_functiondef(helper::regprocedure)) = 0 then
    raise exception 'The customer facts must carry Intel''s three trial milestones' using errcode = '55000';
  end if;
  if position('intelStep' in checked) = 0 or position('''organization''' in checked) = 0 then
    raise exception 'The customer email check must accept the step an Intel trial email names' using errcode = '55000';
  end if;
  foreach r in array array['anon', 'authenticated', 'service_role', 'hub_app_server'] loop
    if has_function_privilege(r, helper, 'execute') then
      raise exception 'The customer email helper must stay internal to its operation' using errcode = '55000';
    end if;
  end loop;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
