begin;
select plan(21);

-- The email that tells an Intel customer its introductory rate ends (20261130120000_intel_intro_renewal_notices.sql).
select ok((hub.get_backend_contract() -> 'features') ? 'billing.intel-intro-renewal-notices.v1', 'The Intel introductory rate notice is declared');
select ok((select relrowsecurity from pg_class where oid = 'private.intel_intro_renewal_notices'::regclass)
  and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role', 'hub_app_server']) x
                  where has_table_privilege(x, 'private.intel_intro_renewal_notices', 'SELECT,INSERT,UPDATE,DELETE')),
  'The send ledger has row level security and no role can touch it');
select ok(not exists (
    select 1 from unnest(array['private.intel_intro_renewal_due(integer,integer,timestamp with time zone,text)', 'private.intel_intro_renewal_begin(text,timestamp with time zone)',
      'private.intel_intro_renewal_finish(text,text,text,integer)']) fn
    where not has_function_privilege('hub_app_server', fn, 'execute') or has_function_privilege('anon', fn, 'execute')
      or has_function_privilege('authenticated', fn, 'execute') or has_function_privilege('service_role', fn, 'execute')),
  'Only the Hub server lists, records and settles the notices');
select throws_ok($$select private.intel_intro_renewal_due(40, 10, null, null)$$, '42501', null, 'The list is read only on the Hub server''s connection');

-- As the Hub server. Supabase's test admin is not a superuser and cannot change session authorization (as in 139).
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;

-- Fixtures: invented accounts. Due: began 340 days ago with the coupon. Not due: too recent, no coupon, test mode, set to end, another app.
update private.billing_settings set livemode = true;
insert into hub.tenants(id, slug, name, status) values
  ('97150000-0000-4000-8000-000000000001', 'renewal-due', 'Renewal Due', 'active'),
  ('97150000-0000-4000-8000-000000000002', 'renewal-recent', 'Renewal Recent', 'active'),
  ('97150000-0000-4000-8000-000000000003', 'renewal-plain', 'Renewal Plain', 'active'),
  ('97150000-0000-4000-8000-000000000004', 'renewal-test', 'Renewal Test Mode', 'active'),
  ('97150000-0000-4000-8000-000000000005', 'renewal-ending', 'Renewal Ending', 'active'),
  ('97150000-0000-4000-8000-000000000006', 'renewal-carebase', 'Renewal CareBase', 'active'),
  ('97150000-0000-4000-8000-000000000007', 'renewal-noaddress', 'Renewal No Address', 'active'),
  ('97150000-0000-4000-8000-000000000008', 'renewal-refused', 'Renewal Refused', 'active');
insert into private.billing_customers(tenant_id, stripe_customer_id, email, name, livemode, seen_at)
select ('97150000-0000-4000-8000-00000000000' || n)::uuid, 'cus_renewal' || n,
  case n when 7 then '' else 'billing' || n || '@example.test' end, 'Renewal ' || n, n <> 4, now()
from generate_series(1, 8) n;
insert into private.billing_subscriptions(stripe_subscription_id, tenant_id, stripe_customer_id, product_id, status, collection_method,
  cancel_at_period_end, trial_end, discounts, livemode, stripe_created, seen_at)
select 'sub_renewal' || n, ('97150000-0000-4000-8000-00000000000' || n)::uuid, 'cus_renewal' || n, p.id, 'active', 'charge_automatically',
  n = 5, now() - case n when 2 then interval '200 days' else interval '340 days' end,
  case n when 3 then '[]'::jsonb else '[{"id":"di_renewal","coupon":"cm_intel_intro_0123456789abcdef0123456789abcdef","promotion_code":null}]'::jsonb end,
  n <> 4, now() - interval '371 days', now()
from generate_series(1, 8) n
join hub.products p on p.slug = case n when 6 then 'carebase' else 'caremetric-intel' end;

select is((select array_agg(x ->> 'subscription' order by x ->> 'subscription') from jsonb_array_elements(private.intel_intro_renewal_due(40, 50, null, null)) x
           where x ->> 'subscription' like 'sub_renewal%'),
  array['sub_renewal1', 'sub_renewal7', 'sub_renewal8'],
  'Only live Intel subscriptions with the introductory coupon, about a year in and not set to end, are due');
select throws_ok($$select private.intel_intro_renewal_due(10, 50, null, null)$$, '22023', null, 'The window is 30 to 60 days');
-- A page starts after the (began, subscription) it is given, so a round reads past the ones held for review (Codex review of #358).
select is((select array_agg(x ->> 'subscription' order by x ->> 'subscription') from jsonb_array_elements(
    private.intel_intro_renewal_due(40, 50, (select coalesce(trial_end, stripe_created) from private.billing_subscriptions where stripe_subscription_id = 'sub_renewal1'), 'sub_renewal1')) x
  where x ->> 'subscription' like 'sub_renewal%'),
  array['sub_renewal7', 'sub_renewal8'], 'The next page starts after the subscription it is given');
select throws_ok($$select private.intel_intro_renewal_begin('sub_renewal1', now() + interval '90 days')$$, '22023', null,
  'A notice is recorded only when the regular rate starts within 61 days');

-- Recording a send: once, to the billing contact, the address kept only as its hash.
select is(private.intel_intro_renewal_begin('sub_renewal1', now() + interval '35 days'),
  jsonb_build_object('state', 'ready', 'to', 'billing1@example.test', 'tenant', '97150000-0000-4000-8000-000000000001'),
  'The first send for a subscription goes to its billing contact');
select is(private.intel_intro_renewal_begin('sub_renewal1', now() + interval '35 days') ->> 'state', 'recorded',
  'A second round finds the send under way and sends nothing');
select ok((select email_hash = private.email_hash('billing1@example.test') and status = 'sending'
  from private.intel_intro_renewal_notices where stripe_subscription_id = 'sub_renewal1'), 'The ledger keeps the address only as its hash');
select is(private.intel_intro_renewal_begin('sub_renewal7', now() + interval '35 days') ->> 'state', 'no_address',
  'A billing contact without an email address records nothing');
select is(private.intel_intro_renewal_begin('sub_renewal4', now() + interval '35 days') ->> 'state', 'not_found',
  'A test-mode subscription is never emailed');

-- Settling it: audited with the day the regular rate applies and the days of notice, then no longer due.
select ok(private.intel_intro_renewal_finish('sub_renewal1', 'sent', 'msg-1', 35), 'The provider''s answer settles the send');
select ok(exists (select 1 from private.audit_events where action = 'billing.intel.intro_renewal_notice'
    and tenant_id = '97150000-0000-4000-8000-000000000001' and metadata ->> 'state' = 'sent' and (metadata ->> 'days_before')::int = 35
    and metadata ->> 'subscription' = 'sub_renewal1' and not (metadata::text like '%example.test%')),
  'Each outcome is audited, without the address');
select ok(not exists (select 1 from jsonb_array_elements(private.intel_intro_renewal_due(40, 50, null, null)) x where x ->> 'subscription' = 'sub_renewal1'),
  'A sent notice is not due again');

-- A refused send is tried again on a later round, counting its attempts; after five it gives up.
do $$ begin
  perform private.intel_intro_renewal_begin('sub_renewal8', now() + interval '35 days');
  perform private.intel_intro_renewal_finish('sub_renewal8', 'failed', null, 35);
end $$;
select is(private.intel_intro_renewal_begin('sub_renewal8', now() + interval '34 days') ->> 'state', 'ready', 'A refused send is tried again');
update private.intel_intro_renewal_notices set status = 'failed', attempts = 5, finished_at = now() where stripe_subscription_id = 'sub_renewal8';
select is(private.intel_intro_renewal_begin('sub_renewal8', now() + interval '33 days') ->> 'state', 'gave_up', 'After five refused attempts to one address it stops');
-- It stays on the shortlist, so each round reports it for review instead of an empty round clearing the failure (Codex review of #358).
select ok(exists (select 1 from jsonb_array_elements(private.intel_intro_renewal_due(40, 50, null, null)) x where x ->> 'subscription' = 'sub_renewal8'),
  'A subscription that gave up stays on the shortlist');
update private.billing_customers set email = 'corrected8@example.test' where stripe_customer_id = 'cus_renewal8';
select is(private.intel_intro_renewal_begin('sub_renewal8', now() + interval '33 days') ->> 'state', 'ready',
  'A corrected billing address is tried again');
select ok((select attempts = 1 and email_hash = private.email_hash('corrected8@example.test') from private.intel_intro_renewal_notices
  where stripe_subscription_id = 'sub_renewal8'), 'and its attempts start again');

select * from finish();
rollback;
