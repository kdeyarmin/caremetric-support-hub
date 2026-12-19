-- Declares platform.ads.microsoft-connection.v1 once the Microsoft Advertising connection is private and only the owner can save it.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.ads.microsoft-connection.v1';
  signature text;
begin
  if not (select relrowsecurity from pg_class where oid = 'private.ad_connections'::regclass)
    or exists(select 1 from pg_policies where schemaname = 'private' and tablename = 'ad_connections')
    or exists(select 1 from unnest(array['anon','authenticated','service_role','hub_app_server']) role_name
      where has_table_privilege(role_name,'private.ad_connections','select,insert,update,delete,truncate')) then
    raise exception 'Ad connections must be private' using errcode = '55000';
  end if;
  foreach signature in array array['private.ad_connection_value(text)', 'private.save_ad_connection(text,text)', 'private.rotate_ad_connection(text,uuid,text)'] loop
    if not (select prosecdef and coalesce(proconfig @> array['search_path=""'],false) from pg_proc where oid = signature::regprocedure)
      or has_function_privilege('anon',signature,'execute') or has_function_privilege('authenticated',signature,'execute')
      or has_function_privilege('service_role',signature,'execute') or not has_function_privilege('hub_app_server',signature,'execute')
      or position('private.require_hub_app_server()' in pg_get_functiondef(signature::regprocedure)) = 0 then
      raise exception 'Ad credentials must be restricted to the application server' using errcode = '55000';
    end if;
  end loop;
  if position('hub.authorize_app_command()' in pg_get_functiondef('private.save_ad_connection(text,text)'::regprocedure)) = 0 then
    raise exception 'Saving ad credentials must require a current owner session' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then contract := jsonb_set(contract,'{features}',(contract -> 'features') || to_jsonb(array[feature])); end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L','select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
