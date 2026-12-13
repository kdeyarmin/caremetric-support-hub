-- Declares platform.agents.agency-report-lead-views.v1 once 20261213190000_agency_report_lead_views.sql is applied: the growth.views task
-- keeps a cold email lead's agency report opens (private.agency_report_link_views_record) before it moves Intel's cursor on, and the two
-- readers of report opens count them. Until it is declared those opens are passed by, as they were. Fails closed.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.agency-report-lead-views.v1';
  fn constant text := 'private.agency_report_link_views_record(jsonb)';
  r text;
begin
  if (contract @> '{"api_version":4,"features":["platform.agents.growth-report-views.v1","platform.agents.instantly-learning.v1"]}'::jsonb) is not true then
    raise exception 'Apply the report views and Instantly learning migrations first' using errcode = '55000';
  end if;
  if to_regclass('private.agency_report_link_views') is null or to_regprocedure(fn) is null
    or not (select prosecdef from pg_proc where oid = to_regprocedure(fn))
    or not has_function_privilege('hub_app_server', fn, 'execute')
    or position('agency_report_link_views' in pg_get_functiondef('private.intel_campaign_attribution()'::regprocedure)) = 0
    or position('agency_report_link_views' in pg_get_functiondef('private.state_launch_campaign_map()'::regprocedure)) = 0 then
    raise exception 'Apply 20261213190000_agency_report_lead_views.sql first' using errcode = '55000';
  end if;
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if has_function_privilege(r, fn, 'execute') then
      raise exception 'Only the Hub''s server may record report opens' using errcode = '55000';
    end if;
  end loop;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
