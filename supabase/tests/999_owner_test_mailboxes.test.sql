begin;
select plan(11);

-- December 10, 2026: a mailbox a lead was marked a test from is ours, with any +tag, and our own test accounts get no offer.
select ok(exists (select 1 from pg_indexes where schemaname = 'private' and tablename = 'leads' and indexname = 'leads_test_mailbox_idx'),
  'Test leads'' mailboxes are indexed for the check');

insert into private.leads(source, kind, external_id, test, occurred_at, contact_email)
values ('intel', 'trial_signup', 'owner-mailbox-test-1', true, now(), 'qa.tester+snf@mailbox.example'),
       ('intel', 'county_report', 'owner-mailbox-test-2', false, now(), 'director@valleyhospice.example');

select ok(private.growth_internal_address(' QA.Tester+Sprint1@Mailbox.example '), 'A +tag of a mailbox a lead was marked a test from is ours');
select ok(private.growth_internal_address('qa.tester@mailbox.example'), 'and so is the mailbox itself');
select ok(not private.growth_internal_address('someone@mailbox.example'), 'Another mailbox on the same domain is not');
select ok(not private.growth_internal_address('director+x@valleyhospice.example'), 'A lead that is not a test makes no mailbox ours');

insert into private.leads(source, kind, external_id, test, occurred_at, contact_email)
values ('intel', 'trial_signup', 'owner-mailbox-test-3', false, now(), 'qa.tester+trial3@mailbox.example');
select is((select test from private.leads where source = 'intel' and external_id = 'owner-mailbox-test-3'), true,
  'A new sign-up from that mailbox is stored as a test');

insert into hub.tenants(id, slug, name, status)
values ('b7b7b7b7-0000-4000-8000-000000000001', 'pgtap-own-mailbox', 'ZZ TEST Own Mailbox', 'active'),
       ('b7b7b7b7-0000-4000-8000-000000000002', 'pgtap-valley-hospice', 'Valley Hospice', 'active');
insert into private.billing_customers(tenant_id, stripe_customer_id, email, name, delinquent, balance, livemode, seen_at)
values ('b7b7b7b7-0000-4000-8000-000000000001', 'cus_pgtap_own_mailbox', 'qa.tester+trial4@mailbox.example', 'Own', false, 0, true, now()),
       ('b7b7b7b7-0000-4000-8000-000000000002', 'cus_pgtap_valley', 'director@valleyhospice.example', 'Valley', false, 0, true, now());
select ok(private.growth_internal_tenant('b7b7b7b7-0000-4000-8000-000000000001'), 'An account signed up from one of our mailboxes is ours');
select ok(not private.growth_internal_tenant('b7b7b7b7-0000-4000-8000-000000000002'), 'A customer''s account is not');
insert into private.growth_organizations(name, domain, tenant_id, internal)
values ('Valley Hospice', 'customer-b7b7b7b7-0000-4000-8000-000000000002.invalid', 'b7b7b7b7-0000-4000-8000-000000000002', true);
select ok(private.growth_internal_tenant('b7b7b7b7-0000-4000-8000-000000000002'), 'An account whose growth organization is internal is ours');

select ok(position('private.growth_internal_tenant(t.id)' in pg_get_functiondef('private.agent_offer_candidates(integer)'::regprocedure)) > 0
  and position('private.growth_internal_tenant(v_tenant.id)' in pg_get_functiondef('private.agent_offer_begin(uuid,integer)'::regprocedure)) > 0,
  'The Account Manager''s offers leave our own accounts out, when proposed and when made');
select ok(not bool_or(has_function_privilege(r, 'private.growth_internal_tenant(uuid)', 'execute')
  or has_function_privilege(r, 'private.growth_internal_address(text)', 'execute')), 'Both checks stay closed to every role')
from unnest(array['anon', 'authenticated', 'service_role', 'hub_app_server']) r;

select * from finish();
rollback;
