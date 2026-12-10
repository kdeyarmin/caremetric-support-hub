begin;
select plan(4);

-- December 10, 2026: the weekly accounts report and the Monday scorecard leave our own accounts out. The page they read says of each
-- account whether it is ours (private.growth_internal_tenant): an internal growth organization, or our own billing address.
update private.billing_settings set livemode = true;
insert into hub.tenants(id, slug, name, status)
values ('c8c8c8c8-0000-4000-8000-000000000001', 'pgtap-ours-demo', 'Demo Facility', 'active'),
       ('c8c8c8c8-0000-4000-8000-000000000002', 'pgtap-ours-customer', 'Valley Hospice', 'active'),
       ('c8c8c8c8-0000-4000-8000-000000000003', 'pgtap-ours-address', 'Trial Probe', 'active');
insert into private.billing_customers(tenant_id, stripe_customer_id, email, name, delinquent, balance, livemode, seen_at)
values ('c8c8c8c8-0000-4000-8000-000000000001', 'cus_pgtapoursdemo', '', 'Demo', false, 0, true, now()),
       ('c8c8c8c8-0000-4000-8000-000000000002', 'cus_pgtapourscustomer', 'director@valleyhospice.example', 'Valley', false, 0, true, now()),
       ('c8c8c8c8-0000-4000-8000-000000000003', 'cus_pgtapoursaddress', 'trials@caremetric.ai', 'Probe', false, 0, true, now());
insert into private.growth_organizations(name, domain, tenant_id, internal)
values ('Demo Facility', 'customer-c8c8c8c8-0000-4000-8000-000000000001.invalid', 'c8c8c8c8-0000-4000-8000-000000000001', true);

create temporary table pgtap_ours_page on commit drop as
select a.value as account
  from jsonb_array_elements(private.agent_accounts_page_json(500, 0) -> 'accounts') a
 where a.value ->> 'slug' like 'pgtap-ours-%';

select is((select (account ->> 'internal')::boolean from pgtap_ours_page where account ->> 'slug' = 'pgtap-ours-demo'), true,
  'An account whose growth organization is internal is ours');
select is((select (account ->> 'internal')::boolean from pgtap_ours_page where account ->> 'slug' = 'pgtap-ours-address'), true,
  'So is one whose billing address is ours');
select is((select (account ->> 'internal')::boolean from pgtap_ours_page where account ->> 'slug' = 'pgtap-ours-customer'), false,
  'A customer''s account is not');
select ok(position('valleyhospice' in (select string_agg(account::text, '') from pgtap_ours_page)) = 0
  and position('caremetric.ai' in (select string_agg(account::text, '') from pgtap_ours_page)) = 0,
  'The page still carries no billing address');

select * from finish();
rollback;
