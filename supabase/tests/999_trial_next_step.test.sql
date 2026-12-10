begin;
select plan(12);

-- Synthetic billing tenant; never a real contact, and nothing is sent.
insert into hub.tenants (id, slug, name, industry) values
  ('99910000-0000-4000-8000-000000000001', 'next-step-synthetic', 'Synthetic next step', 'Home health');
insert into private.billing_customers (tenant_id, stripe_customer_id, email, livemode, seen_at)
  values ('99910000-0000-4000-8000-000000000001', 'cus_nextstep999', 'billing@nextstep999.example', true, now());
insert into private.billing_subscriptions (stripe_subscription_id, tenant_id, stripe_customer_id, product_id, status, collection_method, livemode,
  stripe_created, seen_at, trial_start, trial_end)
  select 'sub_nextstep999', '99910000-0000-4000-8000-000000000001', 'cus_nextstep999', p.id, 'trialing', 'charge_automatically', true,
    now(), now(), now(), now() + interval '30 days'
  from hub.products p where p.slug = 'caremetric-intel';
insert into private.growth_organizations (name, domain, tenant_id)
  select 'Synthetic next step', 'pgtap-999-next-step.example.org', '99910000-0000-4000-8000-000000000001'
  where not exists (select 1 from private.growth_organizations where tenant_id = '99910000-0000-4000-8000-000000000001');

create function pg_temp.facts() returns jsonb language sql as $$
  select private.agent_lifecycle_json(10, 'next-step-synthetic', 'caremetric-intel', 0) #> '{accounts,0}' $$;
create function pg_temp.milestone(p_metric text) returns void language sql as $$
  insert into private.customer_activity_events (product, organization_id, event_key, kind, occurred_at, facts)
  select 'caremetric-intel', g.id, 'pgtap-999-' || p_metric, 'active', now(), jsonb_build_object('metric', p_metric)
  from private.growth_organizations g where g.tenant_id = '99910000-0000-4000-8000-000000000001' $$;

-- 1. The snapshot carries all three milestones, false until Intel reports each.
select is((select jsonb_build_object('c', f -> 'countyChosen', 'a', f -> 'agencySaved', 'v', f -> 'activated') from pg_temp.facts() f),
  '{"c":false,"a":false,"v":false}'::jsonb, 'A new trial has reached no milestone');
select pg_temp.milestone('county_chosen');
select is(pg_temp.facts() -> 'countyChosen', 'true'::jsonb, 'A chosen county is reported');
select is(pg_temp.facts() -> 'agencySaved', 'false'::jsonb, 'and the organization is not yet saved');
select pg_temp.milestone('agency_saved');
select is(pg_temp.facts() -> 'agencySaved', 'true'::jsonb, 'A saved provider of its own is reported');
select is(pg_temp.facts() -> 'activated', 'false'::jsonb, 'and activation is not');
select pg_temp.milestone('activated');
select is(pg_temp.facts() -> 'activated', 'true'::jsonb, 'Intel''s own activation is reported');
select ok(not has_function_privilege('hub_app_server', 'private.agent_lifecycle_json(integer,text,text,integer)', 'execute')
  and not has_function_privilege('authenticated', 'private.agent_lifecycle_json(integer,text,text,integer)', 'execute'),
  'The facts helper stays internal');

-- 2. The email check accepts the step an Intel welcome, setup offer or mid-trial email names, and nothing else.
create temporary table next_step_input(input jsonb) on commit drop;
insert into next_step_input values (jsonb_build_object('template', 'welcome', 'tenant', 'next-step-synthetic', 'tenantName', 'Synthetic next step',
  'product', 'caremetric-intel', 'productName', 'CareMetric Intel', 'helpUrl', 'https://www.caremetricintel.com/Help', 'bookingUrl', null,
  'periodKey', 'account:welcome:next-step-synthetic:caremetric-intel', 'textHash', repeat('a', 64), 'intelSegment', 'home_health'));
select lives_ok($$insert into private.agent_actions(agent_key, kind, target_kind, target_id, preview, input, status)
  select 'account_manager', 'email.send', 'billing_account', 'next-step-synthetic', 'Synthetic preview', input || '{"intelStep":"organization"}', 'rejected'
  from next_step_input$$, 'A named step is accepted');
delete from private.agent_actions where target_id = 'next-step-synthetic' and kind = 'email.send';
select throws_ok($$insert into private.agent_actions(agent_key, kind, target_kind, target_id, preview, input, status)
  select 'account_manager', 'email.send', 'billing_account', 'next-step-synthetic', 'Synthetic preview', input || '{"intelStep":"celebrate"}', 'rejected'
  from next_step_input$$, '23514', null, 'An unknown step is refused');
select throws_ok($$insert into private.agent_actions(agent_key, kind, target_kind, target_id, preview, input, status)
  select 'account_manager', 'email.send', 'billing_account', 'next-step-synthetic', 'Synthetic preview', (input - 'intelSegment') || '{"intelStep":"setup"}', 'rejected'
  from next_step_input$$, '23514', null, 'A step needs the Intel segment beside it');
select throws_ok($$insert into private.agent_actions(agent_key, kind, target_kind, target_id, preview, input, status)
  select 'account_manager', 'email.send', 'billing_account', 'next-step-synthetic', 'Synthetic preview',
    input || '{"intelStep":"setup","template":"trial_checkin","periodKey":"account:trial_checkin:next-step-synthetic:caremetric-intel"}', 'rejected'
  from next_step_input$$, '23514', null, 'Only the welcome, setup offer and mid-trial email name a step');
select lives_ok($$insert into private.agent_actions(agent_key, kind, target_kind, target_id, preview, input, status)
  select 'account_manager', 'email.send', 'billing_account', 'next-step-synthetic', 'Synthetic preview', input, 'rejected' from next_step_input$$,
  'An email without a step stays valid');
select * from finish();
rollback;
