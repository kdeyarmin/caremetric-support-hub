-- Publish the capability only after the restricted server operation and its prerequisite exist.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.growth-recipient-role.v1';
  fn constant text := 'private.growth_recipient_role(uuid,uuid,integer,integer)';
begin
  if (contract @> '{"api_version":4,"features":["platform.agents.growth-people.v1"]}'::jsonb) is not true then
    raise exception 'Apply the growth people contract first' using errcode = '55000';
  end if;
  if to_regprocedure(fn) is null or not has_function_privilege('hub_app_server',fn,'execute')
    or exists(select 1 from unnest(array['anon','authenticated','service_role']) r where has_function_privilege(r,fn,'execute'))
    or position('private.require_hub_app_server()' in pg_get_functiondef(fn::regprocedure)) = 0
    or position('not private.growth_generic_address(c.email)' in lower(pg_get_functiondef(fn::regprocedure))) = 0
    or has_table_privilege('hub_app_server','private.growth_contacts','SELECT')
    or has_any_column_privilege('hub_app_server','private.growth_contacts','SELECT') then
    raise exception 'Recipient category must remain restricted to the Hub application server' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
