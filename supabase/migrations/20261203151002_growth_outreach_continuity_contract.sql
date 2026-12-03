-- Advertise only after the restricted operation and its prerequisite are installed.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.growth-outreach-continuity.v1';
  fn constant text := 'private.growth_previous_outreach(uuid,uuid,integer,integer)';
begin
  if (contract @> '{"api_version":4,"features":["platform.agents.growth-recipient-role.v1"]}'::jsonb) is not true then
    raise exception 'Apply the recipient role contract first' using errcode='55000';
  end if;
  if to_regprocedure(fn) is null or not has_function_privilege('hub_app_server',fn,'execute')
    or exists(select 1 from unnest(array['anon','authenticated','service_role']) r where has_function_privilege(r,fn,'execute'))
    or position('private.require_hub_app_server()' in pg_get_functiondef(fn::regprocedure))=0
    or position('m.contact_version=c.version' in pg_get_functiondef(fn::regprocedure))=0
    or position('m.opportunity_id=o.id and m.contact_id=c.id' in pg_get_functiondef(fn::regprocedure))=0
    or has_table_privilege('hub_app_server','private.growth_messages','SELECT')
    or has_any_column_privilege('hub_app_server','private.growth_messages','SELECT') then
    raise exception 'Previous outreach must remain restricted to the exact recipient and Hub server' using errcode='55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract,'{features}',(contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
