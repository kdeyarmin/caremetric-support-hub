BEGIN;
SELECT plan(15);
SELECT ok(hub.get_backend_contract()->'features' ? 'platform.agents.intel-industry-sync.v1','Industry feature declared');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='private.intel_industry_profiles'::regclass),'Industry table uses RLS');
SELECT ok(NOT bool_or(has_table_privilege(r,'private.intel_industry_profiles','select,insert,update,delete,truncate')),'No browser or server directly reads industry receipts') FROM unnest(ARRAY['anon','authenticated','service_role','hub_app_server']) r;
SELECT ok(has_function_privilege('hub_app_server','private.intel_industry_receive(text,jsonb)','execute'),'Server can call scoped receiver');
SELECT ok(NOT bool_or(has_function_privilege(r,'private.intel_industry_receive(text,jsonb)','execute')),'Browser roles cannot call receiver') FROM unnest(ARRAY['anon','authenticated','service_role']) r;
SELECT throws_ok($$SELECT private.intel_industry_receive(repeat('a',64),'{}')$$,'42501','Application server required.','Receiver requires actual server session');
INSERT INTO hub.tenants(id,slug,name) VALUES('15300000-0000-4000-8000-000000000001','industry-sync-test','Synthetic industry sync');
INSERT INTO private.federated_tenants(issuer_id,external_tenant_hash,hub_tenant_id)
 SELECT private.billing_issuer(id),private.support_identity_hash('000000000000000000000021'),'15300000-0000-4000-8000-000000000001' FROM hub.products WHERE slug='caremetric-intel';
SELECT is(private.intel_lifecycle_industry('15300000-0000-4000-8000-000000000001','Hospice'),'hospice','Manual source remains valid without native evidence');
INSERT INTO private.intel_industry_profiles(issuer_id,external_tenant_hash,tenant_id,segment,revision)
 SELECT issuer_id,external_tenant_hash,hub_tenant_id,'assisted_living',1 FROM private.federated_tenants WHERE hub_tenant_id='15300000-0000-4000-8000-000000000001';
SELECT is(private.intel_lifecycle_industry('15300000-0000-4000-8000-000000000001',NULL),'assisted living','Native profile personalizes a blank manual field');
SELECT is(private.intel_lifecycle_industry('15300000-0000-4000-8000-000000000001','Hospice'),NULL::text,'Conflicting known sources fall back');
SELECT is(private.intel_lifecycle_industry('15300000-0000-4000-8000-000000000001','pch'),NULL::text,'Ambiguous manual residential label does not disappear');
SELECT is(private.intel_lifecycle_industry('15300000-0000-4000-8000-000000000001','other'),NULL::text,'Unrecognized manual selection retains general fallback');
SELECT is(private.intel_lifecycle_industry('15300000-0000-4000-8000-000000000001','   '),'assisted living','Blank manual selection allows native evidence');
UPDATE private.intel_industry_profiles SET segment='unspecified' WHERE tenant_id='15300000-0000-4000-8000-000000000001';
SELECT is(private.intel_lifecycle_industry('15300000-0000-4000-8000-000000000001','Hospice'),'hospice','Missing native choice does not override manual evidence');
UPDATE private.intel_industry_profiles SET segment='general' WHERE tenant_id='15300000-0000-4000-8000-000000000001';
SELECT is(private.intel_lifecycle_industry('15300000-0000-4000-8000-000000000001','Hospice'),NULL::text,'Explicit ambiguity is not overwritten with manual specialization');
DELETE FROM private.federated_tenants WHERE hub_tenant_id='15300000-0000-4000-8000-000000000001';
SELECT is((SELECT count(*)::integer FROM private.intel_industry_profiles WHERE tenant_id='15300000-0000-4000-8000-000000000001'),0,'Removing canonical binding removes its receipt');
SELECT * FROM finish();
ROLLBACK;
