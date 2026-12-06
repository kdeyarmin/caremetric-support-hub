-- Declares platform.agents.strategist-instantly.v1 once the strategist's notes accept the Instantly campaigns' figures to watch
-- (20261206120000_strategist_instantly.sql). Until it is declared the Hub reads no Instantly figures for the strategist and never names
-- one to watch. Fails closed.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.strategist-instantly.v1';
  watch text := coalesce((select pg_get_constraintdef(oid) from pg_constraint
                           where conrelid = 'private.agent_strategy_notes'::regclass and conname = 'agent_strategy_notes_watch_check'), '');
begin
  if (contract @> '{"api_version":4,"features":["platform.agents.strategist.v1","platform.agents.support-truth.v1"]}'::jsonb) is not true then
    raise exception 'Apply the strategist and support truth migrations first' using errcode = '55000';
  end if;
  if position('''instantlySent''' in watch) = 0 or position('''instantlyReplies''' in watch) = 0 or position('''instantlyBounceRate''' in watch) = 0
    or position('''paid''' in watch) = 0 or position('''bounceRate''' in watch) = 0 then
    raise exception 'The strategist''s notes must accept the Instantly campaigns'' figures to watch' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
