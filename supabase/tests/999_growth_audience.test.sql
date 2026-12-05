begin;
select plan(8);

-- Websites for the LinkedIn company lists alone (20261205150000_growth_audience.sql): server-only functions that never name an outreach
-- table, closed tables, an owner-only read, the switch off, and the schedule.
select ok((select bool_and(has_function_privilege('hub_app_server', fn, 'execute')
    and not has_function_privilege('anon', fn, 'execute') and not has_function_privilege('authenticated', fn, 'execute')
    and not has_function_privilege('service_role', fn, 'execute')
    and position('private.require_hub_app_server()' in pg_get_functiondef(fn::regprocedure)) > 0)
  from unnest(array['private.growth_audience_state()', 'private.growth_audience_save_page(text,jsonb,jsonb)',
    'private.growth_audience_next(text,text[],integer,integer,integer)', 'private.growth_audience_resolved(text,jsonb)']) fn),
  'Only the Hub server runs the audience''s functions');
select ok((select not bool_or(position(word in pg_get_functiondef(fn::regprocedure)) > 0)
  from unnest(array['private.growth_audience_state()', 'private.growth_audience_save_page(text,jsonb,jsonb)',
    'private.growth_audience_next(text,text[],integer,integer,integer)', 'private.growth_audience_resolved(text,jsonb)']) fn,
  unnest(array['growth_organizations', 'growth_opportunities', 'growth_contacts', 'growth_messages', 'growth_evidence']) word),
  'A website confirmed for the lists never makes anyone a prospect');
select ok((select bool_and(c.relrowsecurity) and not bool_or(has_table_privilege(r, c.oid, 'select,insert,update,delete'))
  from pg_class c, unnest(array['anon', 'authenticated', 'service_role', 'hub_app_server']) r
  where c.oid in ('private.growth_audience_targets'::regclass, 'private.growth_audience_sync'::regclass, 'private.growth_audience_usage'::regclass)),
  'The audience''s tables are closed to every role');
select ok((select p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false) from pg_proc p
    where p.oid = 'hub.growth_linkedin_audience_rows()'::regprocedure)
  and position('hub.authorize_app_admin()' in pg_get_functiondef('hub.growth_linkedin_audience_rows()'::regprocedure)) > 0
  and has_function_privilege('authenticated', 'hub.growth_linkedin_audience_rows()', 'execute')
  and not has_function_privilege('anon', 'hub.growth_linkedin_audience_rows()', 'execute')
  and not has_function_privilege('service_role', 'hub.growth_linkedin_audience_rows()', 'execute'),
  'The confirmed websites are the owner''s read');
select throws_ok($$select hub.growth_linkedin_audience_rows()$$, '28000', null, 'A session that is not the owner''s is refused');
select is((select count(*)::int from private.hub_settings where key like 'growth.audience%' and value is null), 7,
  'The seven audience settings have rows and start at their defaults: the switch off');
select is((select every_seconds from private.agent_schedules where agent_key = 'marketing_manager' and task_kind = 'growth.audience'), 1800,
  'The audience look-ups are scheduled every 30 minutes');
select is((select array_agg(market order by market) from private.growth_audience_sync),
  array['assisted_living', 'home_health', 'hospice', 'personal_care', 'skilled_nursing'], 'Each market''s directory read has a place');

select * from finish();
rollback;
