-- Declares platform.agents.growth-audience.v1 once the roster and paid ads features are declared; the audience's state, page saver,
-- picker and recorder are executable by the Hub server alone and require its connection; none of them names an outreach table (an
-- organization, opportunity, contact or message), so a website confirmed for the LinkedIn lists can never make anyone a prospect; the
-- three tables have row level security and are closed to every role; the owner's read authorizes an app admin; the seven settings have
-- rows; and the growth.audience schedule exists (owner decision 2026-12-05).
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.growth-audience.v1';
  server_fns constant text[] := array['private.growth_audience_state()', 'private.growth_audience_save_page(text,jsonb,jsonb)',
    'private.growth_audience_next(text,text[],integer,integer,integer)', 'private.growth_audience_resolved(text,jsonb)'];
  outreach constant text[] := array['growth_organizations', 'growth_opportunities', 'growth_contacts', 'growth_messages', 'growth_evidence',
    'growth_roster_resolved', 'growth_record_contact'];
  fn text;
  word text;
  tbl text;
begin
  if (contract @> '{"api_version":4,"features":["platform.settings.v1","platform.agents.growth-roster.v1","platform.agents.ads.v1"]}'::jsonb) is not true then
    raise exception 'Apply the settings, roster and paid ads migrations first' using errcode = '55000';
  end if;
  foreach fn in array server_fns loop
    if to_regprocedure(fn) is null or not has_function_privilege('hub_app_server', fn, 'execute')
      or exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, fn, 'execute'))
      or position('private.require_hub_app_server()' in pg_get_functiondef(fn::regprocedure)) = 0 then
      raise exception 'Only the Hub server may run %', fn using errcode = '55000';
    end if;
    foreach word in array outreach loop
      if position(word in pg_get_functiondef(fn::regprocedure)) > 0 then
        raise exception '% must not touch %: a website for the lists never makes a prospect', fn, word using errcode = '55000';
      end if;
    end loop;
  end loop;
  foreach tbl in array array['private.growth_audience_targets', 'private.growth_audience_sync', 'private.growth_audience_usage'] loop
    if to_regclass(tbl) is null or not (select relrowsecurity from pg_class where oid = tbl::regclass)
      or exists (select 1 from unnest(array['anon', 'authenticated', 'service_role', 'hub_app_server']) r
                  where has_table_privilege(r, tbl, 'select,insert,update,delete')) then
      raise exception '% must be closed to every role', tbl using errcode = '55000';
    end if;
  end loop;
  if to_regprocedure('hub.growth_linkedin_audience_rows()') is null
    or not has_function_privilege('authenticated', 'hub.growth_linkedin_audience_rows()', 'execute')
    or has_function_privilege('anon', 'hub.growth_linkedin_audience_rows()', 'execute')
    or position('hub.authorize_app_admin()' in pg_get_functiondef('hub.growth_linkedin_audience_rows()'::regprocedure)) = 0 then
    raise exception 'Only an app admin may read the audience''s websites' using errcode = '55000';
  end if;
  if (select count(*) from private.hub_settings where key in ('growth.audience', 'growth.audience_markets', 'growth.audience_states',
      'growth.audience_daily', 'growth.audience_monthly', 'growth.audience_hunter_monthly', 'growth.audience_keep_low_yield')) <> 7 then
    raise exception 'The seven audience settings must have rows' using errcode = '55000';
  end if;
  if not exists (select 1 from private.agent_schedules where agent_key = 'marketing_manager' and task_kind = 'growth.audience') then
    raise exception 'The audience look-ups must be scheduled' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
