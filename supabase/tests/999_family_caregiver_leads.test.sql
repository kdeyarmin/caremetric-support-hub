begin;
select plan(10);

-- Intel's county report form, 2026-12-13 (20261213010000_family_caregiver_leads.sql): a family looking for care is not a sales lead.
select ok(position('family_caregiver' in pg_get_functiondef('private.growth_lead_capture(uuid)'::regprocedure)) > 0,
  'Capture knows a family''s county report request');
select ok(position('family_caregiver' in pg_get_functiondef('private.ads_conversion_candidates(text,integer)'::regprocedure)) > 0,
  'The ad conversions know it too');
select ok(has_function_privilege('hub_app_server', 'private.growth_lead_capture(uuid)', 'execute')
  and has_function_privilege('hub_app_server', 'private.ads_conversion_candidates(text,integer)', 'execute')
  and not has_function_privilege('authenticated', 'private.growth_lead_capture(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.ads_conversion_candidates(text,integer)', 'execute'),
  'Only the Hub server runs either, as before');

create temporary table family_lead_base (doc jsonb) on commit drop;
insert into family_lead_base select jsonb_build_object('version', 1, 'source', 'intel', 'kind', 'county_report', 'externalId', 'family-lead-test-1',
  'occurredAt', to_jsonb(now()), 'test', false, 'contact', jsonb_build_object('email', 'daughter@family-pgtap.example'),
  'details', jsonb_build_object('county', 'Cambria County', 'state', 'PA', 'organizationType', 'family_caregiver'),
  'attribution', jsonb_build_object('utmSource', 'google', 'utmMedium', 'cpc', 'gclid', 'Cj0KCQiA_family-pgtap-1', 'firstSeenAt', now() - interval '1 hour'));

select lives_ok($$select private.lead_record('intel', (select doc from family_lead_base))$$, 'A family''s county report request is recorded');
select is((select details ->> 'organizationType' from private.leads where source = 'intel' and external_id = 'family-lead-test-1'), 'family_caregiver',
  'with its answer');
select lives_ok($$select private.lead_record('intel', (select jsonb_set(jsonb_set(jsonb_set(doc, '{externalId}', '"family-lead-test-2"'),
  '{contact,email}', '"director@valleyhospital-pgtap.example"'), '{details,organizationType}', '"hospital"') from family_lead_base))$$,
  'A hospital''s request is recorded');

-- Supabase's test admin is not a superuser and cannot change session authorization (as in 999_owner_leads_internal);
-- the transaction-local stand-in is undone by the rollback.
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;

select is((select private.growth_lead_capture(id) ->> 'reason' from private.leads where source = 'intel' and external_id = 'family-lead-test-1'),
  'not_a_prospect', 'Capture refuses the family''s request');
select ok(not exists (select 1 from private.growth_contacts where email = 'daughter@family-pgtap.example'),
  'No prospect is made from it');
select is((select private.growth_lead_capture(id) ->> 'captured' from private.leads where source = 'intel' and external_id = 'family-lead-test-2'),
  'true', 'A hospital''s request is still followed up');
select is((select array_agg(c ->> 'email' order by c ->> 'email') from jsonb_array_elements(private.ads_conversion_candidates('google', 100)) c
  where c ->> 'email' like '%pgtap.example'), array['director@valleyhospital-pgtap.example'],
  'Only the hospital''s request is reported to the ads');

select * from finish();
rollback;
