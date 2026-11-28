-- Declares platform.agents.outreach-guards.v1 once the outreach guards (20261129110000) are in place: the check an approved answer asks
-- before it is sent, the webhook event matched to its campaign's launch, the report claim given back, the domains a launch used, each
-- the Hub server's alone on its connection, and the Marketing Manager's cold email stopping for a facility on do-not-contact.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.outreach-guards.v1';
  fn constant text := 'private.outreach_email_stopped(text)';
  d text;
begin
  if (contract @> '{"api_version":4}'::jsonb) is not true then
    raise exception 'The backend contract is not at api_version 4' using errcode = '55000';
  end if;
  d := pg_get_functiondef(fn::regprocedure);
  if exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) x where has_function_privilege(x, fn, 'execute'))
     or not has_function_privilege('hub_app_server', fn, 'execute')
     or position('require_hub_app_server' in d) = 0 or position('email_suppressions' in d) = 0 or position('outreach_do_not_contact' in d) = 0 then
    raise exception 'The reply guard must be the Hub server''s alone and read the suppression and do-not-contact lists' using errcode = '55000';
  end if;
  if exists (select 1 from unnest(array['private.state_launch_event(text,text,text)', 'private.state_launch_report_release(uuid)',
        'private.state_launch_used_domains(uuid)']) f
      where not has_function_privilege('hub_app_server', f, 'execute') or has_function_privilege('authenticated', f, 'execute')
        or position('require_hub_app_server' in pg_get_functiondef(f::regprocedure)) = 0)
     or position('x.campaign_id = p_campaign' in pg_get_functiondef('private.state_launch_event(text,text,text)'::regprocedure)) = 0
     or position($q$n.kind = 'ccn'$q$ in pg_get_functiondef('private.growth_outreach_stopped(uuid)'::regprocedure)) = 0 then
    raise exception 'The outreach guards are not all in place' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
