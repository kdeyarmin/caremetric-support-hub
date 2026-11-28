-- Declares platform.agents.instantly-replies.v1 once drafted answers to Instantly replies (20261128210000) are in place: state launches and
-- the Sales Executive are declared, the action kind is admitted, an answer can never be approved on its own or come from another agent,
-- and the do-not-contact read is the Hub server's alone.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.instantly-replies.v1';
  fn constant text := 'private.instantly_reply_blocked(text)';
  d text;
begin
  if (contract @> '{"api_version":4,"features":["platform.agents.state-launches.v1","platform.agents.sales-executive.v1"]}'::jsonb) is not true then
    raise exception 'Apply the state launches and Sales Executive migrations first' using errcode = '55000';
  end if;
  if position('''instantly.reply''' in coalesce((select pg_get_constraintdef(oid) from pg_constraint
      where conrelid = 'private.agent_actions'::regclass and conname = 'agent_actions_kind_check'), '')) = 0
     or position('''instantly_email''' in coalesce((select pg_get_constraintdef(oid) from pg_constraint
      where conrelid = 'private.agent_actions'::regclass and conname = 'agent_actions_target_kind_check'), '')) = 0 then
    raise exception 'The Instantly answer is not an admitted action' using errcode = '55000';
  end if;
  d := coalesce((select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'private.agent_actions'::regclass
    and conname = 'agent_actions_instantly_reply_check'), '');
  if position('auto_approved' in d) = 0 or position('sales_executive' in d) = 0 then
    raise exception 'An Instantly answer must never be approved on its own' using errcode = '55000';
  end if;
  if exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) x where has_function_privilege(x, fn, 'execute'))
     or not has_function_privilege('hub_app_server', fn, 'execute')
     or position('require_hub_app_server' in pg_get_functiondef(fn::regprocedure)) = 0
     or position('owner_sequence_blocked' in pg_get_functiondef(fn::regprocedure)) = 0 then
    raise exception 'The do-not-contact read must be the Hub server''s alone and read the list' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
