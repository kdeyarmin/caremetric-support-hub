begin;
select plan(7);

-- December 10, 2026: our own test accounts get no offer. An account is ours when its growth organization is internal or its live
-- billing contact's address is ours (the owner's addresses, "Your other email addresses" with any +tag, our domains).
insert into private.hub_settings (key, kind) values ('agents.owner_other_emails', 'list') on conflict (key) do nothing;
update private.hub_settings set value = '["qa.tester@mailbox.example"]'::jsonb where key = 'agents.owner_other_emails';

insert into hub.tenants(id, slug, name, status)
values ('b7b7b7b7-0000-4000-8000-000000000001', 'pgtap-own-mailbox', 'ZZ TEST Own Mailbox', 'active'),
       ('b7b7b7b7-0000-4000-8000-000000000002', 'pgtap-valley-hospice', 'Valley Hospice', 'active'),
       ('b7b7b7b7-0000-4000-8000-000000000003', 'pgtap-own-domain', 'CareMetric Demo', 'active');
insert into private.billing_customers(tenant_id, stripe_customer_id, email, name, delinquent, balance, livemode, seen_at)
values ('b7b7b7b7-0000-4000-8000-000000000001', 'cus_pgtapownmailbox', 'qa.tester+trial4@mailbox.example', 'Own', false, 0, true, now()),
       ('b7b7b7b7-0000-4000-8000-000000000002', 'cus_pgtapvalley', 'director@valleyhospice.example', 'Valley', false, 0, true, now()),
       ('b7b7b7b7-0000-4000-8000-000000000003', 'cus_pgtapowndomain', 'demo@caremetric.ai', 'Demo', false, 0, true, now());

select ok(private.growth_internal_tenant('b7b7b7b7-0000-4000-8000-000000000001'), 'An account signed up from a +tag of one of the owner''s other addresses is ours');
select ok(private.growth_internal_tenant('b7b7b7b7-0000-4000-8000-000000000003'), 'So is one signed up from a CareMetric address');
select ok(not private.growth_internal_tenant('b7b7b7b7-0000-4000-8000-000000000002'), 'A customer''s account is not');
insert into private.growth_organizations(name, domain, tenant_id, internal)
values ('Valley Hospice', 'customer-b7b7b7b7-0000-4000-8000-000000000002.invalid', 'b7b7b7b7-0000-4000-8000-000000000002', true);
select ok(private.growth_internal_tenant('b7b7b7b7-0000-4000-8000-000000000002'), 'An account whose growth organization is internal is ours');
select ok(not private.growth_internal_tenant(gen_random_uuid()), 'An unknown account is not');

select ok(position('private.growth_internal_tenant(t.id)' in pg_get_functiondef('private.agent_offer_candidates(integer)'::regprocedure)) > 0
  and position('private.growth_internal_tenant(v_tenant.id)' in pg_get_functiondef('private.agent_offer_begin(uuid,integer)'::regprocedure)) > 0,
  'The Account Manager''s offers leave our own accounts out, when proposed and when made');
select ok(not bool_or(has_function_privilege(r, 'private.growth_internal_tenant(uuid)', 'execute')), 'The check stays closed to every role')
from unnest(array['anon', 'authenticated', 'service_role', 'hub_app_server']) r;

select * from finish();
rollback;
