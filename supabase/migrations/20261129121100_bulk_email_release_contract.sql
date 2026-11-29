-- Declares support.bulk-email-release.v1 once private.release_email_recipients (20261129121000) is in place: the Hub server's alone,
-- requiring its connection, and putting back only messages still being sent.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'support.bulk-email-release.v1';
  fn constant text := 'private.release_email_recipients(uuid[])';
  d text;
begin
  if (contract @> '{"api_version":4}'::jsonb) is not true then
    raise exception 'The backend contract is not at api_version 4' using errcode = '55000';
  end if;
  d := pg_get_functiondef(fn::regprocedure);
  if exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) x where has_function_privilege(x, fn, 'execute'))
     or not has_function_privilege('hub_app_server', fn, 'execute')
     or position($q$session_user <> 'hub_app_server'$q$ in d) = 0 or position($q$status = 'sending'$q$ in d) = 0 then
    raise exception 'The bulk email release must be the Hub server''s alone and release only messages being sent' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
