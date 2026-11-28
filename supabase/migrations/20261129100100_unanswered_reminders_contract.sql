-- Declares support.unanswered-reminders.v1 once the reminders about unanswered conversations (20261129100000) are in place: the
-- setting exists, and the list of waiting conversations is the Hub server's alone, requires its connection and reads the
-- conversations' own messages.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'support.unanswered-reminders.v1';
  fn constant text := 'private.communications_waiting(integer,integer)';
  d text;
begin
  if (contract @> '{"api_version":4}'::jsonb) is not true then
    raise exception 'The backend contract is not at api_version 4' using errcode = '55000';
  end if;
  if not exists (select 1 from private.hub_settings where key = 'support.unanswered_hours' and kind = 'number') then
    raise exception 'The unanswered reminder setting is missing' using errcode = '55000';
  end if;
  d := pg_get_functiondef(fn::regprocedure);
  if exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) x where has_function_privilege(x, fn, 'execute'))
     or not has_function_privilege('hub_app_server', fn, 'execute')
     or position('require_hub_app_server' in d) = 0 or position('communication_messages' in d) = 0 then
    raise exception 'The waiting conversations must be the Hub server''s alone and read the conversations'' messages' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
