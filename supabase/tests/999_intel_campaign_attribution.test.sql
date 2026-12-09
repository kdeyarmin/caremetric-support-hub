begin;
select plan(8);

select is((select kind from private.hub_settings where key = 'growth.county_report_views'), 'flag', 'County report attribution is a switch');
select ok((select relrowsecurity from pg_class where oid = 'private.outreach_link_refs'::regclass)
  and not has_table_privilege('hub_app_server', 'private.outreach_link_refs', 'select')
  and not has_table_privilege('authenticated', 'private.county_report_link_views', 'select'),
  'References and opens are closed to every role');
select ok(has_function_privilege('hub_app_server', 'private.outreach_link_ref_ensure(jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'private.outreach_link_ref_ensure(jsonb)', 'execute')
  and has_function_privilege('authenticated', 'hub.intel_campaign_attribution()', 'execute')
  and not has_function_privilege('anon', 'hub.intel_campaign_attribution()', 'execute'),
  'Only the server stores references, and only the owner reads the funnel');
select throws_ok($$select private.outreach_link_ref_ensure('[]'::jsonb)$$, '42501', null, 'Another session cannot mint a reference');

create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;

select private.outreach_link_ref_ensure(jsonb_build_array(jsonb_build_object(
  'leadId', '11111111-1111-4111-8111-111111111191', 'campaignId', 'f00275f1-631f-4b7f-94e2-c121f78014a8',
  'email', 'Ada@Hand.example', 'campaignName', 'PA owners')));
select private.outreach_link_ref_ensure(jsonb_build_array(jsonb_build_object(
  'leadId', '11111111-1111-4111-8111-111111111191', 'campaignId', 'f00275f1-631f-4b7f-94e2-c121f78014a8',
  'email', 'ada@hand.example', 'campaignName', 'PA owners renamed')));
select is((select count(*)::integer from private.outreach_link_refs where instantly_lead_id = '11111111-1111-4111-8111-111111111191'), 1,
  'The same Instantly lead keeps one reference');
select is((select state_code from private.outreach_link_refs where instantly_lead_id = '11111111-1111-4111-8111-111111111191'), 'PA',
  'A hand-built Pennsylvania campaign is labeled PA');

insert into private.outreach_link_refs (ref, instantly_lead_id, email, campaign_id, campaign_name, state_code, county_fips) values
  ('aaaaaaaaaaaaaaaaaaaaaa', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'owner@valley-attr.example', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'PA home health', 'PA', '42003'),
  ('bbbbbbbbbbbbbbbbbbbbbb', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'other@valley-attr.example', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'PA home health', 'PA', '42003'),
  ('cccccccccccccccccccccc', 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1', 'lee@shared-attr.example', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', 'OH hospice', 'OH', '39001'),
  ('dddddddddddddddddddddd', 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 'ann@shared-attr.example', 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3', 'OH agencies', 'OH', '39001');
insert into private.outreach_campaign_stats (campaign_id, campaign_name, emailed) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'PA home health', 8);
-- A county-report open the Hub recorded (not Instantly's email open tracking, which stays off). A second hit in the same hour is ignored.
select private.county_report_views_record(jsonb_build_array(jsonb_build_object(
  'id', 1, 'ref', 'aaaaaaaaaaaaaaaaaaaaaa', 'county_fips', '42003', 'viewed_at', now() - interval '2 hours')), 1);
select private.county_report_views_record(jsonb_build_array(jsonb_build_object(
  'id', 2, 'ref', 'aaaaaaaaaaaaaaaaaaaaaa', 'county_fips', '42003', 'viewed_at', now() - interval '2 hours')), 2);

insert into private.leads (source, kind, external_id, occurred_at, contact_email, test, utm_term) values
  ('intel', 'trial_signup', 'attr-ref', now(), 'buyer@paid-attr.example', false, 'aaaaaaaaaaaaaaaaaaaaaa'),
  ('intel', 'trial_signup', 'attr-email', now(), 'owner@valley-attr.example', false, null),
  ('intel', 'trial_signup', 'attr-email-2', now(), 'other@valley-attr.example', false, null),
  ('intel', 'trial_signup', 'attr-domain', now(), 'sam@shared-attr.example', false, null),
  ('intel', 'trial_signup', 'attr-none', now(), 'stranger@nomatch-attr.example', false, null),
  ('intel', 'trial_signup', 'attr-test', now(), 'buyer@paid-attr.example', true, 'aaaaaaaaaaaaaaaaaaaaaa'),
  ('carebase', 'trial_signup', 'attr-carebase', now(), 'buyer@paid-attr.example', false, 'aaaaaaaaaaaaaaaaaaaaaa');

insert into hub.tenants (id, slug, name) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99', 'attr-paid', 'Attribution Paid');
update private.billing_settings set livemode = true;
insert into private.billing_customers (tenant_id, stripe_customer_id, email, livemode, seen_at) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99', 'cus_attrpaid99', 'buyer@paid-attr.example', true, now());
insert into private.billing_subscriptions (stripe_subscription_id, tenant_id, stripe_customer_id, product_id, status, collection_method, livemode, stripe_created, seen_at)
select 'sub_attrpaid99', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99', 'cus_attrpaid99', p.id, 'active', 'charge_automatically', true, now(), now()
  from hub.products p where p.slug = 'caremetric-intel';

select is((select jsonb_path_query_first(private.intel_campaign_attribution(), '$.rows[*] ? (@.kind == "campaign" && @.campaign == "PA home health")')),
  '{"kind":"campaign","campaign":"PA home health","state":"PA","leads":2,"emailed":8,"opens":1,"trialsRef":1,"trialsEmail":2,"paid":1,"ambiguous":0}'::jsonb,
  'A reference trial, an email trial and a paid subscription land on the campaign');
select is((select jsonb_path_query_first(private.intel_campaign_attribution(), '$.rows[*] ? (@.kind == "unattributed")')),
  '{"kind":"unattributed","campaign":"Unattributed","state":null,"leads":0,"emailed":null,"opens":0,"trialsRef":0,"trialsEmail":2,"paid":0,"ambiguous":1}'::jsonb,
  'A domain used by two campaigns stays unattributed and is marked ambiguous');

select * from finish();
rollback;
