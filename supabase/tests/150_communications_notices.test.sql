begin;
select plan(15);
create or replace function private.require_hub_app_server() returns void language plpgsql stable set search_path='' as $$ begin return; end; $$;
update private.agents set status='active',autonomy='act' where key='support_concierge';
update private.hub_settings set value='true'::jsonb where key='agents.enabled';
insert into private.communications(id,channel,source_system,source_key,subject,status,contact_email)
select ('a1500000-0000-4000-8000-00000000000'||n)::uuid,'email','hub.email','notice150-'||n,
  case when n=6 then 'Your Twilio account has been recharged' else 'Your G2 Bi-Weekly Digest - November, 2026' end,
  'new',case when n=6 then 'notice@twilio.com' when n=3 then 'notice@lookalike.example.test' else 'notice@g2.com' end from generate_series(1,7) n;
insert into private.communication_messages(id,communication_id,direction,body,delivery,sender_verified)
select ('a1501000-0000-4000-8000-00000000000'||n)::uuid,('a1500000-0000-4000-8000-00000000000'||n)::uuid,'inbound',
  case when n=4 then 'G2 Seller Digest. Your G2 Digest. Action required: account suspended.' when n=6 then 'Your account has been recharged.'
  else 'G2 Seller Digest. Your G2 Digest. Recommended profile improvements.' end,'received',case when n=2 then null else true end from generate_series(1,7) n;
insert into private.agent_tasks(id,agent_key,kind,request_key,status,payload,lease_until,attempts)
select ('a1502000-0000-4000-8000-00000000000'||n)::uuid,'support_concierge','concierge.communication','concierge:a1501000-0000-4000-8000-00000000000'||n,'running',
  jsonb_build_object('communicationId','a1500000-0000-4000-8000-00000000000'||n,'messageId','a1501000-0000-4000-8000-00000000000'||n),now()+interval '10 minutes',1 from generate_series(1,7) n;
insert into private.communication_messages(communication_id,direction,body,delivery,delivery_channel) values('a1500000-0000-4000-8000-000000000005','outbound','Unknown delivery','unknown','email');
select ok((hub.get_backend_contract()->'features') ? 'platform.agents.communications-notices.v1','feature declared');
select ok(not has_function_privilege('authenticated','private.agent_communication_notice_disposition(uuid,uuid,uuid,integer)','execute'),'not browser accessible');
select is(private.agent_communication_notice_disposition('a1500000-0000-4000-8000-000000000001','a1501000-0000-4000-8000-000000000001','a1502000-0000-4000-8000-000000000001',1),'marketing_digest','verified routine notice closed');
select is((select status from private.communications where id='a1500000-0000-4000-8000-000000000001'),'closed','actual inbox status changed');
select is((select count(*) from private.communication_messages where communication_id='a1500000-0000-4000-8000-000000000001' and direction='note'),1::bigint,'one internal note');
select is((select count(*) from private.audit_events where entity_id='a1500000-0000-4000-8000-000000000001' and reason_code='verified_notice_disposition'),1::bigint,'one audit receipt');
select ok(private.agent_communication_notice_disposition('a1500000-0000-4000-8000-000000000001','a1501000-0000-4000-8000-000000000001','a1502000-0000-4000-8000-000000000001',1) is null,'retry cannot close again');
select ok(private.agent_communication_notice_disposition('a1500000-0000-4000-8000-000000000002','a1501000-0000-4000-8000-000000000002','a1502000-0000-4000-8000-000000000002',1) is null,'unverified sender kept open');
select ok(private.agent_communication_notice_disposition('a1500000-0000-4000-8000-000000000003','a1501000-0000-4000-8000-000000000003','a1502000-0000-4000-8000-000000000003',1) is null,'lookalike sender kept open');
select ok(private.agent_communication_notice_disposition('a1500000-0000-4000-8000-000000000004','a1501000-0000-4000-8000-000000000004','a1502000-0000-4000-8000-000000000004',1) is null,'mandatory action kept open');
select ok(private.agent_communication_notice_disposition('a1500000-0000-4000-8000-000000000005','a1501000-0000-4000-8000-000000000005','a1502000-0000-4000-8000-000000000005',1) is null,'unknown delivery kept open');
select is(private.agent_communication_notice_disposition('a1500000-0000-4000-8000-000000000006','a1501000-0000-4000-8000-000000000006',null,null),'vendor_finance','finance classification');
select is((select status from private.communications where id='a1500000-0000-4000-8000-000000000006'),'new','finance notice not closed');
select ok(private.agent_communication_notice_disposition('a1500000-0000-4000-8000-000000000007','a1501000-0000-4000-8000-000000000007','a1502000-0000-4000-8000-000000000001',1) is null,'unrelated task cannot close');
select ok(private.agent_communication_notice_disposition('a1500000-0000-4000-8000-000000000007','a1501000-0000-4000-8000-000000000007','a1502000-0000-4000-8000-000000000007',0) is null,'stale task attempt cannot close');
select * from finish();
rollback;
