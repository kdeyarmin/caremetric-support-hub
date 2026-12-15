-- Declares platform.agents.communications-junk.v1 once 20261215120000_communications_junk.sql is applied: the Support Concierge has
-- its model read email from senders with no CareMetric relationship and closes junk with a note, never a reply. Until it is declared
-- the Concierge handles every email as before. Fails closed.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.communications-junk.v1';
  fns constant text[] := array['private.agent_communication_junk_eligible(uuid,uuid)', 'private.agent_communication_junk_disposition(uuid,uuid,uuid,integer,text)',
    'private.agent_concierge_sort_pending(integer)'];
  fn text;
  r text;
begin
  if (contract @> '{"api_version":4,"features":["platform.agents.communications-resolution.v1","platform.agents.communications-notices.v1"]}'::jsonb) is not true then
    raise exception 'Apply the communications resolution and notices migrations first' using errcode = '55000';
  end if;
  if to_regprocedure('private.communication_sender_known(text)') is null or to_regprocedure('private.communication_junk_candidate(uuid,uuid)') is null then
    raise exception 'Apply 20261215120000_communications_junk.sql first' using errcode = '55000';
  end if;
  foreach fn in array fns loop
    if to_regprocedure(fn) is null or not (select prosecdef from pg_proc where oid = to_regprocedure(fn))
      or not has_function_privilege('hub_app_server', fn, 'execute') then
      raise exception 'Apply 20261215120000_communications_junk.sql first' using errcode = '55000';
    end if;
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if has_function_privilege(r, fn, 'execute') then
        raise exception 'Only the Hub''s server may read or close junk' using errcode = '55000';
      end if;
    end loop;
  end loop;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
