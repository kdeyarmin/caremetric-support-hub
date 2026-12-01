begin;
select plan(13);

-- Synthetic billing tenants; never use real contacts or send mail.
insert into hub.tenants (id, slug, name, industry) values
  ('15200000-0000-4000-8000-000000000001','onboarding-synthetic','Synthetic onboarding','Home health');
insert into private.billing_customers (tenant_id,stripe_customer_id,email,livemode,seen_at)
  values ('15200000-0000-4000-8000-000000000001','cus_onboarding152','billing@onboarding152.example',true,now());
insert into private.billing_subscriptions (stripe_subscription_id,tenant_id,stripe_customer_id,product_id,status,collection_method,livemode,stripe_created,seen_at,trial_start,trial_end)
  select 'sub_onboarding152','15200000-0000-4000-8000-000000000001','cus_onboarding152',p.id,'trialing','charge_automatically',true,now(),now(),now(),now()+interval '30 days'
  from hub.products p where p.slug='caremetric-intel';

select is(private.agent_lifecycle_json(10,'onboarding-synthetic','caremetric-intel',0) #>> '{accounts,0,industry}','home health','Home health industry');
update hub.tenants set industry='Hospice agency' where slug='onboarding-synthetic';
select is(private.agent_lifecycle_json(10,'onboarding-synthetic','caremetric-intel',0) #>> '{accounts,0,industry}','hospice','Hospice industry');
update hub.tenants set industry='Skilled_Nursing Facility' where slug='onboarding-synthetic';
select is(private.agent_lifecycle_json(10,'onboarding-synthetic','caremetric-intel',0) #>> '{accounts,0,industry}','skilled nursing','Skilled nursing industry');
update hub.tenants set industry='Personal care home' where slug='onboarding-synthetic';
select is(private.agent_lifecycle_json(10,'onboarding-synthetic','caremetric-intel',0) #>> '{accounts,0,industry}','personal care','Personal care industry');
update hub.tenants set industry='ALF' where slug='onboarding-synthetic';
select is(private.agent_lifecycle_json(10,'onboarding-synthetic','caremetric-intel',0) #>> '{accounts,0,industry}','assisted living','Assisted living industry');
update hub.tenants set industry='pch' where slug='onboarding-synthetic';
select is(private.agent_lifecycle_json(10,'onboarding-synthetic','caremetric-intel',0) #> '{accounts,0,industry}','null'::jsonb,'Ambiguous service line falls back');
update hub.tenants set industry='private-industry@example.invalid' where slug='onboarding-synthetic';
select is(private.agent_lifecycle_json(10,'onboarding-synthetic','caremetric-intel',0) #> '{accounts,0,industry}','null'::jsonb,'Free text is not exposed');
select ok(not has_function_privilege('hub_app_server','private.agent_lifecycle_json(integer,text,text,integer)','execute')
  and not has_function_privilege('authenticated','private.agent_lifecycle_json(integer,text,text,integer)','execute'),'No direct helper access');

create temporary table onboarding_input(input jsonb) on commit drop;
insert into onboarding_input values (jsonb_build_object('template','welcome','tenant','onboarding-synthetic','tenantName','Synthetic onboarding',
  'product','caremetric-intel','productName','CareMetric Intel','helpUrl','https://www.caremetricintel.com/Help','bookingUrl',null,
  'periodKey','account:welcome:onboarding-synthetic:caremetric-intel','textHash',repeat('a',64)));
select lives_ok($$insert into private.agent_actions(agent_key,kind,target_kind,target_id,preview,input,status)
  select 'account_manager','email.send','billing_account','onboarding-synthetic','Synthetic preview',input || '{"intelSegment":"hospice"}','rejected' from onboarding_input$$,'Valid segment accepted');
select throws_ok($$insert into private.agent_actions(agent_key,kind,target_kind,target_id,preview,input,status)
  select 'account_manager','email.send','billing_account','onboarding-synthetic','Synthetic preview',input || '{"intelSegment":"hospice"}','rejected' from onboarding_input$$,'23505',null,'Period key remains unique');
delete from private.agent_actions where target_id='onboarding-synthetic' and kind='email.send';
select throws_ok($$insert into private.agent_actions(agent_key,kind,target_kind,target_id,preview,input,status)
  select 'account_manager','email.send','billing_account','onboarding-synthetic','Synthetic preview',input || '{"intelSegment":"invalid"}','rejected' from onboarding_input$$,'23514',null,'Unknown segment rejected');
select throws_ok($$insert into private.agent_actions(agent_key,kind,target_kind,target_id,preview,input,status)
  select 'account_manager','email.send','billing_account','onboarding-synthetic','Synthetic preview',input || '{"intelSegment":"hospice","product":"carebase","periodKey":"account:welcome:onboarding-synthetic:carebase"}','rejected' from onboarding_input$$,'23514',null,'Intel segment not allowed for other products');
select lives_ok($$insert into private.agent_actions(agent_key,kind,target_kind,target_id,preview,input,status)
  select 'account_manager','email.send','billing_account','onboarding-synthetic','Synthetic preview',input,'rejected' from onboarding_input$$,'Historical action shape remains readable');
select * from finish();
rollback;
