-- Declares billing.intel-intro-renewal-notices.v1 once the notice that an Intel introductory rate ends (20261130120000) is in place:
-- its send ledger is closed to every role with row level security, and the three functions that list the subscriptions due, record
-- a send and settle it are the Hub server's alone, require its connection, read the billing mirror and audit each outcome.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'billing.intel-intro-renewal-notices.v1';
  fns constant text[] := array['private.intel_intro_renewal_due(integer,integer,timestamp with time zone,text)', 'private.intel_intro_renewal_begin(text,timestamp with time zone)',
    'private.intel_intro_renewal_finish(text,text,text,integer)'];
  fn text;
  d text;
begin
  if (contract @> '{"api_version":4}'::jsonb) is not true then
    raise exception 'The backend contract is not at api_version 4' using errcode = '55000';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'private.intel_intro_renewal_notices'::regclass)
     or exists (select 1 from unnest(array['anon', 'authenticated', 'service_role', 'hub_app_server']) x
                where has_table_privilege(x, 'private.intel_intro_renewal_notices', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')) then
    raise exception 'The renewal notice ledger must be closed to every role' using errcode = '55000';
  end if;
  foreach fn in array fns loop
    d := pg_get_functiondef(fn::regprocedure);
    if exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) x where has_function_privilege(x, fn, 'execute'))
       or not has_function_privilege('hub_app_server', fn, 'execute')
       or position('require_hub_app_server' in d) = 0 then
      raise exception 'The renewal notice function % must be the Hub server''s alone', fn using errcode = '55000';
    end if;
  end loop;
  if position('billing_subscriptions' in pg_get_functiondef(fns[1]::regprocedure)) = 0
     or position('billing_customers' in pg_get_functiondef(fns[2]::regprocedure)) = 0
     or position('billing_audit' in pg_get_functiondef(fns[3]::regprocedure)) = 0 then
    raise exception 'The renewal notice must read the billing mirror and audit each outcome' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
