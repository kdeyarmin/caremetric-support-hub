begin;
select plan(22);
create or replace function private.require_hub_app_server() returns void language plpgsql stable set search_path='' as $$ begin return; end; $$;
update private.agents set status='active',autonomy='act' where key='support_concierge';
update private.hub_settings set value='true'::jsonb where key='agents.enabled';
create temporary table cases(n int primary key, email text, subject text, body text) on commit drop;
insert into cases values
  (1,'noreply@sendgrid.com','Your payment to SendGrid was successful (P-21562133)','Your payment to SendGrid was successful. A total of $19.95 was charged.'),
  (2,'help@twilio.com','Your Twilio account has been recharged','Your account has been recharged.'),
  (3,'mailer-daemon@us-east-2.amazonses.com','Delivery Status Notification (Failure)',E'An error occurred while trying to deliver the mail to the following recipients:\nzz-test-acceptance-1204-manager@caremetricintel.com'),
  (4,'mailer-daemon@us-east-2.amazonses.com','Delivery Status Notification (Failure)',E'An error occurred while trying to deliver the mail to the following recipients:\njane@valley199.example'),
  (5,'pitch199@mail.example','Re: pricing structure?','Hi, We can get your website on the front page of Google. I will be happy to send the Proposal and Pricing furthermore.'),
  (6,'known199@valley199.example','Re: pricing structure?','Hi, We can get your website on the front page of Google. I will be happy to send the Proposal and Pricing furthermore.'),
  (7,'owner199@agency199.example','Pricing for Intel','Can you send me your pricing? We also want better Google rankings and SEO for our agency.'),
  (8,'hello@mails.vendor199.example','You''re invited: our live webinar',repeat('Learn how teams grow with our platform every week. ',20)||E'\nVendor Inc, 1 Main St.\nUnsubscribe [https://vendor199.example/u/1]'),
  (9,'hello@mails.vendor199.example','Re: our live webinar',repeat('Learn how teams grow with our platform every week. ',20)||E'\nVendor Inc, 1 Main St.\nUnsubscribe [https://vendor199.example/u/1]'),
  (10,'hello@mails.vendor199.example','What''s new this month',repeat('Learn how teams grow with our platform every week. ',100)||E'\nVendor Inc, 1 Main St.\nUnsubscribe [https://vendor199.example/u/1]'),
  (11,'person199@agency199.example','Account settings',repeat('We need help with our account settings and reports. ',100)),
  (12,'no-reply@ads-service.vendor199.example','Verification help','Here is the code you requested. Enter it on the login page. 8DFDB2. Your verification code is valid for 10 minutes.'),
  (13,'hello@mails.vendor199.example','Your plan',repeat('Learn how teams grow with our platform every week. ',20)||E'\nAction required: confirm your plan.\nUnsubscribe [https://vendor199.example/u/1]'),
  (14,'news@caremetric.ai','Our news',repeat('Learn how teams grow with our platform every week. ',20)||E'\nUnsubscribe [https://help.caremetric.ai/u/1]');
insert into private.leads (source, kind, external_id, occurred_at, contact_email, test) values ('intel','trial_signup','pgtap-self-closing-1',now(),'known199@valley199.example',false);
insert into private.communications(id,channel,source_system,source_key,subject,status,contact_email)
select ('a1990000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'email','hub.email','self-closing-'||n,subject,'new',email from cases;
insert into private.communication_messages(id,communication_id,direction,body,delivery,sender_verified)
select ('a1991000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,('a1990000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'inbound',body,'received',true from cases;
insert into private.agent_tasks(id,agent_key,kind,request_key,status,payload,lease_until,attempts)
select ('a1992000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'support_concierge','concierge.communication','concierge:a1991000-0000-4000-8000-'||lpad(n::text,12,'0'),'running',
  jsonb_build_object('communicationId','a1990000-0000-4000-8000-'||lpad(n::text,12,'0'),'messageId','a1991000-0000-4000-8000-'||lpad(n::text,12,'0')),now()+interval '10 minutes',1 from cases;
create or replace function pg_temp.dispose(n int, with_task boolean default true) returns text language sql as $$
  select private.agent_communication_notice_disposition(('a1990000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,('a1991000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
    case when with_task then ('a1992000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid end,case when with_task then 1 end) $$;
create or replace function pg_temp.status(n int) returns text language sql as $$
  select status from private.communications where id=('a1990000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;

select ok(not has_function_privilege('authenticated','private.agent_communication_notice_disposition(uuid,uuid,uuid,integer)','execute'),'not browser accessible');
select is(pg_temp.dispose(2,false),'vendor_finance','a finance notice asked without a task stays the Account Manager''s');
select is(pg_temp.status(2),'new','and stays open');
select is(pg_temp.dispose(1),'vendor_receipt','a verified vendor receipt is closed');
select is(pg_temp.status(1),'closed','receipt conversation closed');
select is((select count(*) from private.communication_messages where communication_id='a1990000-0000-4000-8000-000000000001' and direction='note'),1::bigint,'one internal note');
select is((select count(*) from private.audit_events where entity_id='a1990000-0000-4000-8000-000000000001' and reason_code='verified_notice_disposition' and metadata->>'reason'='vendor_receipt'),1::bigint,'one audit receipt');
select is((select count(*) from private.communication_messages where communication_id='a1990000-0000-4000-8000-000000000001' and direction='outbound'),0::bigint,'nothing sent');
select is(pg_temp.dispose(3),'test_bounce','a bounce for an Intel acceptance-test address is closed');
select ok(pg_temp.dispose(4) is null,'a bounce for a real address stays open');
select is(pg_temp.dispose(5),'service_pitch','an unsolicited SEO pitch is closed');
select ok(pg_temp.dispose(6) is null,'the same words from a website lead stay open');
select ok(pg_temp.dispose(7) is null,'a prospect asking for pricing stays open');
select is(pg_temp.dispose(8),'bulk_promotion','marketing mail with an unsubscribe footer is closed');
select ok(pg_temp.dispose(9) is null,'a reply that quotes a footer stays open');
select is(pg_temp.dispose(10),'bulk_promotion','a long promotion is read whole and closed');
select ok(pg_temp.dispose(11) is null,'a long message that is not a promotion stays open');
select is(pg_temp.dispose(12),'sign_in_code','an expired one-time sign-in code is closed');
select ok(pg_temp.dispose(13) is null,'a promotion that says action required stays open');
select ok(pg_temp.dispose(14) is null,'mail from CareMetric''s own domain is never a promotion');
select ok(pg_temp.dispose(8) is null,'a closed conversation is not closed again');
select is((select count(*) from private.communications where id::text like 'a1990000-%' and status='closed'),6::bigint,'six of fourteen closed');
select * from finish();
rollback;
