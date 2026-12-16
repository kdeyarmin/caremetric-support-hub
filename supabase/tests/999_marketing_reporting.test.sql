begin;
select plan(6);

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
select ok(has_table_privilege('hub_app_server','private.marketing_performance_archive','SELECT'), 'Hub reporting server can read saved performance history');
select ok(not has_table_privilege('hub_app_server','private.marketing_performance_archive','INSERT, UPDATE, DELETE'), 'The reporting server cannot change saved history');
select ok(not has_table_privilege('authenticated','private.marketing_performance_archive','SELECT') and
  not has_table_privilege('anon','private.marketing_performance_archive','SELECT'), 'Archive reads require the authorized server path');
select * from finish();
rollback;
