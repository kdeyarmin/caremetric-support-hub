begin;
select plan(8);

-- The Google ad behind each lead, for the owner's dashboard (20261210230000_lead_ad_clicks.sql). What the Hub server reads and saves
-- is exercised as hub_app_server in server/leads-integration.mjs; this checks the boundary and the owner's view.
select lives_ok($$select private.lead_record('intel', jsonb_build_object('version', 1, 'source', 'intel', 'kind', 'county_report',
  'externalId', 'pgtap-lead-ad-click-1', 'occurredAt', now(), 'contact', jsonb_build_object('email', 'pat@agency-pgtap.example.org'),
  'details', jsonb_build_object('state', 'NC', 'county', 'Alamance County'),
  'attribution', jsonb_build_object('utmSource', 'google', 'utmMedium', 'cpc', 'gclid', 'Cj0KCQiA_pgtap-ad-click-1', 'firstSeenAt', now() - interval '1 minute')))$$,
  'A lead from a Google ad click is accepted');
select is((select private.lead_json(id) -> 'clickIds' from private.leads where source = 'intel' and external_id = 'pgtap-lead-ad-click-1'),
  '["gclid"]'::jsonb, 'The owner''s view says which click ids a lead carries');
select ok((select position('pgtap-ad-click-1' in private.lead_json(id)::text) = 0 from private.leads where source = 'intel' and external_id = 'pgtap-lead-ad-click-1'),
  'and never the ids themselves');
select is((select private.lead_json(id) -> 'adClick' from private.leads where source = 'intel' and external_id = 'pgtap-lead-ad-click-1'),
  'null'::jsonb, 'Nothing is known of the ad until Google Ads is read');
select throws_ok($$update private.leads set ad_click = '[]'::jsonb where source = 'intel' and external_id = 'pgtap-lead-ad-click-1'$$,
  '23514', null, 'What Google Ads reported is an object');

select ok(bool_and(p.prosecdef and p.proconfig @> array['search_path=""']
    and position('private.require_hub_app_server()' in pg_get_functiondef(p.oid)) > 0) and count(*) = 2,
  'Reading the clicks due and saving an answer are the Hub server''s, with a pinned search path')
from pg_proc p where p.oid in ('private.lead_ad_clicks_due(integer)'::regprocedure, 'private.lead_ad_click_save(uuid,jsonb)'::regprocedure);
select ok(bool_and(has_function_privilege('hub_app_server', f, 'execute')
    and not has_function_privilege('anon', f, 'execute') and not has_function_privilege('authenticated', f, 'execute')
    and not has_function_privilege('service_role', f, 'execute')),
  'Only the Hub server may run them')
from unnest(array['private.lead_ad_clicks_due(integer)', 'private.lead_ad_click_save(uuid,jsonb)']) f;
select ok(position('not l.test' in pg_get_functiondef('private.lead_ad_clicks_due(integer)'::regprocedure)) > 0
  and position('not test' in pg_get_functiondef('private.lead_ad_click_save(uuid,jsonb)'::regprocedure)) > 0,
  'A test lead is never looked up or written');

select * from finish();
rollback;
