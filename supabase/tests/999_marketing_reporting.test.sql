begin;
select plan(12);

insert into hub.tenants(id, slug, name, status)
values ('7aca0011-12a0-4658-8142-000000000001', 'marketing-reporting-fixture', 'Valley', 'active');
insert into private.billing_customers(tenant_id, stripe_customer_id, email, livemode, seen_at)
values ('7aca0011-12a0-4658-8142-000000000001', 'cus_reportingfixture1', 'director@valleyhospice.example', true, now());
insert into private.billing_subscriptions(stripe_subscription_id, tenant_id, stripe_customer_id, product_id, status,
  collection_method, livemode, stripe_created, seen_at, trial_start, trial_end)
select 'sub_reportingfixture1', '7aca0011-12a0-4658-8142-000000000001', 'cus_reportingfixture1', id, 'trialing',
  'charge_automatically', true, now(), now(), '2032-08-19 12:00Z', '2032-09-19 12:00Z'
from hub.products where slug = 'caremetric-intel';

select is((select quantity from private.marketing_acquisition_counts('2032-08-19','2032-08-20')
  where record_kind = 'Live billing trial' and category = 'External candidate'), 1::bigint, 'A known external billing contact is counted');
insert into private.growth_organizations(name, domain, tenant_id, internal)
values ('Valley', 'reporting-fixture.example', '7aca0011-12a0-4658-8142-000000000001', true)
on conflict (tenant_id) do update set internal = true;
select is((select quantity from private.marketing_acquisition_counts('2032-08-19','2032-08-20')
  where record_kind = 'Live billing trial' and category = 'Internal or QA'), 1::bigint, 'The internal organization designation overrides the contact email');
select is_empty($$select 1 from private.marketing_acquisition_counts('2032-08-19','2032-08-20')
  where record_kind = 'Live billing trial' and category = 'External candidate'$$, 'Internal trials are excluded from external acquisition');
-- December 19, 2026: an acceptance check's trial ("Financial acceptance final …", no billing address) was counted as an outside trial.
insert into hub.tenants(id, slug, name, status)
values ('7aca0011-12a0-4658-8142-000000000002', 'marketing-reporting-acceptance', 'Financial acceptance final 0000', 'active');
insert into private.billing_customers(tenant_id, stripe_customer_id, email, name, livemode, seen_at)
values ('7aca0011-12a0-4658-8142-000000000002', 'cus_reportingfixture2', '', 'Financial acceptance final 0000', true, now());
insert into private.billing_subscriptions(stripe_subscription_id, tenant_id, stripe_customer_id, product_id, status,
  collection_method, livemode, stripe_created, seen_at, trial_start, trial_end)
select 'sub_reportingfixture2', '7aca0011-12a0-4658-8142-000000000002', 'cus_reportingfixture2', id, 'canceled',
  'charge_automatically', true, now(), now(), '2032-08-21 12:00Z', '2032-09-21 12:00Z'
from hub.products where slug = 'caremetric-intel';
select is((select quantity from private.marketing_acquisition_counts('2032-08-21','2032-08-22')
  where record_kind = 'Live billing trial' and category = 'Internal or QA'), 1::bigint, 'An acceptance check''s trial is ours');
select is_empty($$select 1 from private.marketing_acquisition_counts('2032-08-21','2032-08-22')
  where record_kind = 'Live billing trial' and category <> 'Internal or QA'$$, 'and is neither an outside nor an unclassified trial');
select ok(has_table_privilege('hub_app_server','private.marketing_performance_archive','SELECT'), 'Hub reporting server can read saved performance history');
select ok(not has_table_privilege('hub_app_server','private.marketing_performance_archive','INSERT, UPDATE, DELETE'), 'The reporting server cannot change saved history');
select ok(not has_table_privilege('authenticated','private.marketing_performance_archive','SELECT') and
  not has_table_privilege('anon','private.marketing_performance_archive','SELECT'), 'Archive reads require the authorized server path');
-- A reporting day can be checked several times and late older receipts can arrive.
insert into private.marketing_reporting_runs(slot,attempt,report)
select 91234567891,attempt,jsonb_build_object('until','2095-01-28','reports','[]'::jsonb,
  'performance',jsonb_build_object('since','2095-01-01','until','2095-01-28','reports',
    jsonb_build_array(jsonb_build_object('rows',jsonb_build_array(jsonb_build_array(quantity))))))
from (values (2,19),(1,0)) as fixture(attempt,quantity);
select is((select attempt from private.marketing_performance_days where through_date='2095-01-28'),2,
  'An older receipt leaves the latest daily performance revision intact');
delete from private.marketing_reporting_runs where slot=91234567891;
select is((select performance#>>'{reports,0,rows,0,0}' from private.marketing_performance_days where through_date='2095-01-28'),
  '19','Performance history survives normal health receipt removal');
select ok(has_table_privilege('hub_app_server','private.marketing_performance_days','SELECT') and
  not has_table_privilege('hub_app_server','private.marketing_performance_days','INSERT,UPDATE,DELETE'),
  'The app can read retained days and cannot directly edit them');
select ok(not has_table_privilege('authenticated','private.marketing_performance_days','SELECT') and
  not has_table_privilege('anon','private.marketing_performance_days','SELECT'),'Retained days use owner-authorized reads');
select * from finish();
rollback;
