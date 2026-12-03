begin;
select plan(10);

select ok(has_function_privilege('hub_app_server','private.agent_watchdog_facts()','execute')
  and not has_function_privilege('authenticated','private.agent_watchdog_facts()','execute'),
  'The watchdog remains restricted to the Hub server');
select throws_ok($$select private.agent_watchdog_facts()$$,'42501',null,'The caller check remains in place');
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path='' as $$ begin return; end; $$;

-- No seeded opportunity may enter this test's count. Everything rolls back.
update private.growth_opportunities set next_at=now()+interval '1 day';
update private.growth_policies set max_touches=3 where product='caremetric-intel';
insert into private.hub_settings(key,kind,value) values('growth.presend_check','text','"strict"') on conflict(key) do update set value=excluded.value;
insert into private.hub_settings(key,kind,value) values('growth.bounce_guard_percent','number','null') on conflict(key) do update set value=excluded.value;
insert into private.growth_organizations(id,name,domain) values
 ('fc100000-0000-4000-8000-000000000001','Cohort fixture','watchdog-cohort.example.org');
insert into private.growth_contacts(id,organization_id,email,eligibility,verified_at,source_kind,source_url,mailbox_result) values
 ('fc200000-0000-4000-8000-000000000001','fc100000-0000-4000-8000-000000000001','info@watchdog-cohort.example.org','permitted',now(),'role_address','https://watchdog-cohort.example.org/contact','catch_all');
insert into private.growth_opportunities(id,organization_id,product,contact_id,stage,next_at) values
 ('fc300000-0000-4000-8000-000000000001','fc100000-0000-4000-8000-000000000001','caremetric-intel','fc200000-0000-4000-8000-000000000001','qualified',now()-interval '2 days');
select is((private.agent_watchdog_facts()->'losses'->'held'->>'address_unconfirmed')::int,1,
 'A first email waiting for a real address check remains visible');
insert into private.growth_messages(opportunity_id,contact_id,purpose,subject,body,opportunity_version,contact_version,policy_version,status,unsubscribe_hash,created_at,attempted_at)
 select 'fc300000-0000-4000-8000-000000000001','fc200000-0000-4000-8000-000000000001','marketing','Synthetic','Synthetic',1,1,1,'delivered','cohort-'||i,now()-interval '4 days',now()-interval '4 days'
 from generate_series(1,2) i;
select is((private.agent_watchdog_facts()->'losses'->'held'->>'other')::int,1,
 'An overdue sequence below its three-touch limit still needs a draft');
insert into private.growth_messages(opportunity_id,contact_id,purpose,subject,body,opportunity_version,contact_version,policy_version,status,unsubscribe_hash,created_at,attempted_at)
 values('fc300000-0000-4000-8000-000000000001','fc200000-0000-4000-8000-000000000001','marketing','Synthetic','Synthetic',1,1,1,'delivered','cohort-3',now()-interval '4 days',now()-interval '4 days');
select is(private.agent_watchdog_facts()->'losses'->'held','{}'::jsonb,
 'A completed three-touch sequence does not claim a missing draft');
update private.growth_opportunities set memory=jsonb_build_object('reengagedAt',now()-interval '3 days','touchesBefore',3)
 where id='fc300000-0000-4000-8000-000000000001';
select is((private.agent_watchdog_facts()->'losses'->'held'->>'other')::int,1,
 'An authorized re-ask has one remaining touch after the original sequence');
-- Colleague copies must not consume that remaining primary touch.
insert into private.growth_messages(opportunity_id,contact_id,purpose,subject,body,opportunity_version,contact_version,policy_version,status,unsubscribe_hash,created_at,attempted_at,primary_message_id)
 select opportunity_id,contact_id,'marketing','Synthetic copy','Synthetic',1,1,1,'delivered','cohort-copy',now()-interval '4 days',now()-interval '4 days',id
 from private.growth_messages where unsubscribe_hash='cohort-3';
select is((private.agent_watchdog_facts()->'losses'->'held'->>'other')::int,1,
 'A colleague copy does not consume a primary touch');
insert into private.growth_messages(opportunity_id,contact_id,purpose,subject,body,opportunity_version,contact_version,policy_version,status,unsubscribe_hash,created_at,attempted_at)
 values('fc300000-0000-4000-8000-000000000001','fc200000-0000-4000-8000-000000000001','marketing','Synthetic re-ask','Synthetic',1,1,1,'delivered','cohort-reask',now()-interval '4 days',now()-interval '4 days');
select is(private.agent_watchdog_facts()->'losses'->'held','{}'::jsonb,
 'The one-message re-ask is no longer overdue once its touch was attempted');
update private.growth_opportunities set memory='{"reengagedAt":"not-a-date","touchesBefore":3}'::jsonb
 where id='fc300000-0000-4000-8000-000000000001';
select is(private.agent_watchdog_facts()->'losses'->'held','{}'::jsonb,
 'An invalid re-ask timestamp cannot reopen an exhausted sequence or break the watchdog');
-- Return to two primary touches, then stop the business through a recorded unsubscribe.
delete from private.growth_messages where unsubscribe_hash in ('cohort-copy','cohort-reask','cohort-3');
update private.growth_opportunities set memory='{}' where id='fc300000-0000-4000-8000-000000000001';
insert into private.growth_delivery_events(event_id,message_id,kind,occurred_at)
 select 'watchdog-cohort-stop',id,'unsubscribe',now() from private.growth_messages where unsubscribe_hash='cohort-1';
select is(private.agent_watchdog_facts()->'losses'->'held','{}'::jsonb,
 'An organization-wide outreach stop is not a missing draft');
select * from finish();
rollback;
