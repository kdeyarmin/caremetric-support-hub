begin;
select plan(6);

-- Issue #368: the LinkedIn company lists by market are built from an owner-only read of the roster.
select ok((select p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false) from pg_proc p
    where p.oid = 'hub.growth_linkedin_cohort_rows()'::regprocedure)
  and position('hub.authorize_app_admin()' in pg_get_functiondef('hub.growth_linkedin_cohort_rows()'::regprocedure)) > 0
  and has_function_privilege('authenticated', 'hub.growth_linkedin_cohort_rows()', 'execute')
  and not has_function_privilege('anon', 'hub.growth_linkedin_cohort_rows()', 'execute')
  and not has_function_privilege('service_role', 'hub.growth_linkedin_cohort_rows()', 'execute'),
  'The roster for the company lists is the owner''s read');
select throws_ok($$select hub.growth_linkedin_cohort_rows()$$, '28000', null, 'A session that is not the owner''s is refused');

-- Stand in for the owner's session; the rollback undoes it.
create or replace function hub.authorize_app_admin() returns jsonb
language sql stable set search_path = '' as $$select '{"user_id":"03680000-0000-4000-8000-000000000001"}'::jsonb$$;
select throws_ok($$select hub.growth_roster_companies()$$, '0A000', null, 'The mixed company list of every market is retired, even for the owner');

insert into hub.tenants (id, slug, name, status) values ('03680000-0000-4000-8000-0000000000aa', 'pgtap-368-customer', 'pgTAP 368 customer tenant', 'active');
insert into private.growth_organizations (id, name, domain, internal, tenant_id) values
  ('03680000-0000-4000-8000-000000000011', 'Lakeview Home Health', 'lakeview368.example', false, null),
  ('03680000-0000-4000-8000-000000000012', 'Ridgeway Hospice', 'ridgeway368.example', false, null),
  ('03680000-0000-4000-8000-000000000013', 'Tenant Home Health', 'tenant368.example', false, '03680000-0000-4000-8000-0000000000aa'),
  ('03680000-0000-4000-8000-000000000014', 'Trial Hospice', 'trial368.example', false, null),
  ('03680000-0000-4000-8000-000000000015', 'Ours', 'internal368.example', true, null);
insert into private.growth_opportunities (organization_id, product, stage) values
  ('03680000-0000-4000-8000-000000000014', 'caremetric-intel', 'trial'),
  ('03680000-0000-4000-8000-000000000012', 'caremetric-intel', 'disqualified'),
  ('03680000-0000-4000-8000-000000000011', 'carebase', 'paying');
insert into private.growth_roster_targets (ccn, name, setting, city, state, zip, period, claim, rank, status, organization_id, confirmation) values
  ('Z36801', 'LAKEVIEW HOME HEALTH', 'home_health', 'Erie', 'PA', '16501', '2026Q3', 'A Medicare-certified home health agency.', 70, 'graduated', '03680000-0000-4000-8000-000000000011', 'phone'),
  ('Z36802', 'RIDGEWAY HOSPICE', 'hospice', 'Erie', 'PA', '16501', '2026Q3', 'A Medicare-certified hospice.', 60, 'graduated', '03680000-0000-4000-8000-000000000012', 'name'),
  ('Z36803', 'TENANT HOME HEALTH', 'home_health', 'Erie', 'PA', '16501', '2026Q3', 'A Medicare-certified home health agency.', 50, 'graduated', '03680000-0000-4000-8000-000000000013', 'phone'),
  ('Z36804', 'TRIAL HOSPICE', 'hospice', 'Erie', 'PA', '16501', '2026Q3', 'A Medicare-certified hospice.', 40, 'graduated', '03680000-0000-4000-8000-000000000014', 'phone'),
  ('Z36805', 'OURS HOME HEALTH', 'home_health', 'Erie', 'PA', '16501', '2026Q3', 'A Medicare-certified home health agency.', 30, 'graduated', '03680000-0000-4000-8000-000000000015', 'phone'),
  ('Z36806', 'UNCONFIRMED HOSPICE', 'hospice', null, 'OH', null, '2026Q3', 'A Medicare-certified hospice.', 20, 'unresolved', null, null);

create temporary table cohort_rows_368 on commit drop as
  select value as row from jsonb_array_elements(hub.growth_linkedin_cohort_rows()) where value ->> 'ccn' like 'Z368%';
select is((select jsonb_agg(row order by row ->> 'ccn') from cohort_rows_368),
  '[{"ccn": "Z36801", "name": "LAKEVIEW HOME HEALTH", "setting": "home_health", "city": "Erie", "state": "PA", "zip": "16501", "rank": 70, "status": "graduated",
     "organizationId": "03680000-0000-4000-8000-000000000011", "organization": "Lakeview Home Health", "domain": "lakeview368.example", "internal": false, "customer": false, "disqualified": false},
    {"ccn": "Z36802", "name": "RIDGEWAY HOSPICE", "setting": "hospice", "city": "Erie", "state": "PA", "zip": "16501", "rank": 60, "status": "graduated",
     "organizationId": "03680000-0000-4000-8000-000000000012", "organization": "Ridgeway Hospice", "domain": "ridgeway368.example", "internal": false, "customer": false, "disqualified": true},
    {"ccn": "Z36803", "name": "TENANT HOME HEALTH", "setting": "home_health", "city": "Erie", "state": "PA", "zip": "16501", "rank": 50, "status": "graduated",
     "organizationId": "03680000-0000-4000-8000-000000000013", "organization": "Tenant Home Health", "domain": "tenant368.example", "internal": false, "customer": true, "disqualified": false},
    {"ccn": "Z36804", "name": "TRIAL HOSPICE", "setting": "hospice", "city": "Erie", "state": "PA", "zip": "16501", "rank": 40, "status": "graduated",
     "organizationId": "03680000-0000-4000-8000-000000000014", "organization": "Trial Hospice", "domain": "trial368.example", "internal": false, "customer": true, "disqualified": false},
    {"ccn": "Z36805", "name": "OURS HOME HEALTH", "setting": "home_health", "city": "Erie", "state": "PA", "zip": "16501", "rank": 30, "status": "graduated",
     "organizationId": "03680000-0000-4000-8000-000000000015", "organization": "Ours", "domain": "internal368.example", "internal": true, "customer": false, "disqualified": false},
    {"ccn": "Z36806", "name": "UNCONFIRMED HOSPICE", "setting": "hospice", "city": null, "state": "OH", "zip": null, "rank": 20, "status": "unresolved",
     "organizationId": null, "organization": null, "domain": null, "internal": false, "customer": false, "disqualified": false}]'::jsonb,
  'Each roster agency comes with its market, its confirmed website and whether its company is a customer, internal or disqualified');
select ok(not exists (select 1 from cohort_rows_368 where row ->> 'ccn' = 'Z36801' and (row ->> 'customer')::boolean),
  'A CareBase opportunity does not make a company a CareMetric Intel customer');
select is((select count(*) from cohort_rows_368)::integer, 6, 'Each agency is read once');

select * from finish();
rollback;
