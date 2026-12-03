-- Advertise the retry writer only with the matching bounded, fair candidate reader.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.growth-contact-retry.v1';
  fn constant text := 'private.growth_record_contact_search(uuid,text,text,text)';
  reader text := pg_get_functiondef('private.growth_contact_candidates(integer)'::regprocedure);
begin
  if (contract @> '{"api_version":4,"features":["platform.agents.growth-autonomy.v1"]}'::jsonb) is not true then
    raise exception 'Apply the growth autonomy contract first' using errcode='55000';
  end if;
  if to_regprocedure(fn) is null or not has_function_privilege('hub_app_server',fn,'execute')
    or exists(select 1 from unnest(array['anon','authenticated','service_role']) r where has_function_privilege(r,fn,'execute'))
    or position('private.require_hub_app_server()' in pg_get_functiondef(fn::regprocedure))=0
    or position('contact_search_retry_at=null' in pg_get_functiondef('private.growth_record_contact(uuid,text,text)'::regprocedure))=0
    or position('contact_search_retry_at<=now()' in reader)=0
    or position('g.contact_searched_at nulls first' in reader)=0
    or has_table_privilege('hub_app_server','private.growth_organizations','UPDATE')
    or has_any_column_privilege('hub_app_server','private.growth_organizations','UPDATE') then
    raise exception 'Contact retries must stay restricted, bounded and fair' using errcode='55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract,'{features}',(contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon,authenticated;
