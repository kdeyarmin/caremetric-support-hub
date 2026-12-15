begin;
select plan(24);
create or replace function private.require_hub_app_server() returns void language plpgsql stable set search_path='' as $$ begin return; end; $$;
update private.agents set status='active',autonomy='act' where key='support_concierge';
update private.hub_settings set value=case key when 'agents.owner_email' then '"owner156@example.test"'::jsonb else 'true'::jsonb end
  where key in ('agents.enabled','agents.customer_text_to_ai','agents.owner_email');

-- 1 stranger (unverified), 2 the owner's own address, 3 someone a person wrote to before, 4 a send still pending, 5 another stranger,
-- 6 our own domain, 7 a backlog conversation already triaged, 8 one whose triage recorded a sort, 9 a closed one.
insert into private.communications(id,channel,source_system,source_key,subject,status,contact_email)
select ('a1560000-0000-4000-8000-00000000000'||n)::uuid,'email','hub.email','junk156-'||n,'Voice Message from Wireless Caller',
  case when n=9 then 'closed' when n=7 then 'waiting' else 'new' end,
  case n when 2 then 'Owner156@Example.test' when 3 then 'known156@example.test' when 6 then 'someone@caremetric.ai' else 'stranger'||n||'@spam156.example.test' end
from generate_series(1,9) n;
insert into private.communication_messages(id,communication_id,direction,body,delivery,sender_verified,created_at)
select ('a1561000-0000-4000-8000-00000000000'||n)::uuid,('a1560000-0000-4000-8000-00000000000'||n)::uuid,'inbound',
  'Voice Message Arrived. Duration 1m 85s.','received',false,now()-interval '1 day' from generate_series(1,9) n;
-- Someone a person at CareMetric wrote to, in an earlier conversation.
insert into private.communications(id,channel,source_system,source_key,subject,status,contact_email)
values ('a1560000-0000-4000-8000-000000000010','email','hub.email','junk156-10','Earlier question','closed','known156@example.test');
insert into private.communication_messages(communication_id,direction,body,delivery,delivery_channel)
values ('a1560000-0000-4000-8000-000000000010','outbound','A reply someone typed.','sent','email'),
  ('a1560000-0000-4000-8000-000000000004','outbound','Still sending.','pending','email');
insert into private.agent_tasks(id,agent_key,kind,request_key,status,payload,lease_until,attempts)
select ('a1562000-0000-4000-8000-00000000000'||n)::uuid,'support_concierge','concierge.communication','concierge:a1561000-0000-4000-8000-00000000000'||n,'running',
  jsonb_build_object('communicationId','a1560000-0000-4000-8000-00000000000'||n,'messageId','a1561000-0000-4000-8000-00000000000'||n),now()+interval '10 minutes',1
from generate_series(1,6) n;
insert into private.agent_tasks(id,agent_key,kind,request_key,status,payload,result,attempts)
values ('a1562000-0000-4000-8000-000000000007','support_concierge','concierge.communication','concierge:a1561000-0000-4000-8000-000000000007','done',
    '{"communicationId":"a1560000-0000-4000-8000-000000000007","messageId":"a1561000-0000-4000-8000-000000000007"}','{"outcome":"alerted","resolution":"exception"}',1),
  ('a1562000-0000-4000-8000-000000000008','support_concierge','concierge.communication','concierge:a1561000-0000-4000-8000-000000000008','done',
    '{"communicationId":"a1560000-0000-4000-8000-000000000008","messageId":"a1561000-0000-4000-8000-000000000008"}','{"outcome":"alerted","sort":"prospect"}',1),
  ('a1562000-0000-4000-8000-000000000009','support_concierge','concierge.communication','concierge:a1561000-0000-4000-8000-000000000009','done',
    '{"communicationId":"a1560000-0000-4000-8000-000000000009","messageId":"a1561000-0000-4000-8000-000000000009"}','{"outcome":"alerted"}',1);

select ok((hub.get_backend_contract()->'features') ? 'platform.agents.communications-junk.v1','feature declared');
select ok(not has_function_privilege('authenticated','private.agent_communication_junk_disposition(uuid,uuid,uuid,integer,text)','execute'),'closing is not browser accessible');
select ok(not has_function_privilege('authenticated','private.agent_concierge_sort_pending(integer)','execute'),'the backlog is not browser accessible');
select ok(not has_function_privilege('hub_app_server','private.communication_sender_known(text)','execute'),'the relationship test is internal');

select ok(private.agent_communication_junk_eligible('a1560000-0000-4000-8000-000000000001','a1561000-0000-4000-8000-000000000001'),'a stranger may be read for junk');
select ok(not private.agent_communication_junk_eligible('a1560000-0000-4000-8000-000000000002','a1561000-0000-4000-8000-000000000002'),'the owner''s own address is never junk');
select ok(not private.agent_communication_junk_eligible('a1560000-0000-4000-8000-000000000003','a1561000-0000-4000-8000-000000000003'),'someone a person wrote to is never junk');
select ok(not private.agent_communication_junk_eligible('a1560000-0000-4000-8000-000000000004','a1561000-0000-4000-8000-000000000004'),'a send still pending keeps it open');
select ok(not private.agent_communication_junk_eligible('a1560000-0000-4000-8000-000000000006','a1561000-0000-4000-8000-000000000006'),'our own domain is never junk');
select ok(not private.agent_communication_junk_eligible('a1560000-0000-4000-8000-000000000001','a1561000-0000-4000-8000-000000000002'),'only the newest inbound message');

select ok(private.agent_communication_junk_disposition('a1560000-0000-4000-8000-000000000001','a1561000-0000-4000-8000-000000000001','a1562000-0000-4000-8000-000000000001',1,'spam') is null,'an unknown kind is refused');
select ok(private.agent_communication_junk_disposition('a1560000-0000-4000-8000-000000000001','a1561000-0000-4000-8000-000000000001','a1562000-0000-4000-8000-000000000002',1,'phishing') is null,'another message''s task cannot close');
select ok(private.agent_communication_junk_disposition('a1560000-0000-4000-8000-000000000001','a1561000-0000-4000-8000-000000000001','a1562000-0000-4000-8000-000000000001',2,'phishing') is null,'a stale attempt cannot close');
update private.hub_settings set value='false'::jsonb where key='agents.customer_text_to_ai';
select ok(private.agent_communication_junk_disposition('a1560000-0000-4000-8000-000000000001','a1561000-0000-4000-8000-000000000001','a1562000-0000-4000-8000-000000000001',1,'phishing') is null,'nothing closes while customer text may not go to the model');
update private.hub_settings set value='true'::jsonb where key='agents.customer_text_to_ai';
select ok(private.agent_communication_junk_disposition('a1560000-0000-4000-8000-000000000002','a1561000-0000-4000-8000-000000000002','a1562000-0000-4000-8000-000000000002',1,'cold_pitch') is null,'a known sender is never closed');

select is(private.agent_communication_junk_disposition('a1560000-0000-4000-8000-000000000001','a1561000-0000-4000-8000-000000000001','a1562000-0000-4000-8000-000000000001',1,'phishing'),'phishing','a stranger''s phishing is closed');
select is((select status from private.communications where id='a1560000-0000-4000-8000-000000000001'),'closed','the conversation is closed');
select is((select count(*) from private.communication_messages where communication_id='a1560000-0000-4000-8000-000000000001' and direction='note' and body like 'The AI team read this message and closed it as junk: a phishing attempt%'),1::bigint,'one internal note');
select is((select count(*) from private.communication_messages where communication_id='a1560000-0000-4000-8000-000000000001' and direction='outbound'),0::bigint,'no reply');
select is((select metadata->>'reason' from private.audit_events where entity_id='a1560000-0000-4000-8000-000000000001' and reason_code='ai_junk_disposition'),'phishing','one audit receipt');
select ok(private.agent_communication_junk_disposition('a1560000-0000-4000-8000-000000000001','a1561000-0000-4000-8000-000000000001','a1562000-0000-4000-8000-000000000001',1,'phishing') is null,'a retry cannot close again');

select is((select jsonb_agg(item->>'reference') from jsonb_array_elements(private.agent_concierge_sort_pending(10)) item),
  (select jsonb_agg(reference::text) from private.communications where id='a1560000-0000-4000-8000-000000000007'),'the backlog lists only the open, unsorted, triaged stranger');
insert into private.agent_tasks(id,agent_key,kind,request_key,status,payload,lease_until,attempts)
values ('a1562000-0000-4000-8000-000000000017','support_concierge','concierge.communication','concierge-sort:a1561000-0000-4000-8000-000000000007','running',
  '{"communicationId":"a1560000-0000-4000-8000-000000000007","messageId":"a1561000-0000-4000-8000-000000000007","sortOnly":true}',now()+interval '10 minutes',1);
select is(private.agent_concierge_sort_pending(10),'[]'::jsonb,'a message is offered to the backlog sort once');
select is(private.agent_communication_junk_disposition('a1560000-0000-4000-8000-000000000007','a1561000-0000-4000-8000-000000000007','a1562000-0000-4000-8000-000000000017',1,'cold_pitch'),'cold_pitch','the backlog sort closes an acknowledged pitch');
select * from finish();
rollback;
