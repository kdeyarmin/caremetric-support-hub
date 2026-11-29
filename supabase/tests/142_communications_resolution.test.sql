begin;
select plan(36);
-- The test admin cannot set session authorization; replace only inside this rollback fixture.
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;
select ok((hub.get_backend_contract()->'features') ? 'platform.agents.communications-resolution.v1','resolution feature declared');
select ok(not has_function_privilege('authenticated','private.agent_concierge_recovery_pending(integer,text[])','execute'),'recovery is not browser accessible');

insert into private.communications(id,channel,source_system,source_key,subject,status,contact_email)
select ('a1420000-0000-4000-8000-00000000000'||n)::uuid,'email','hub.email','u142-'||n,'Synthetic example','new','example@example.test'
from generate_series(1,5) n;
insert into private.communication_messages(id,communication_id,direction,body,delivery,created_at,sender_verified)
select ('a1421000-0000-4000-8000-00000000000'||n)::uuid,('a1420000-0000-4000-8000-00000000000'||n)::uuid,
'inbound','A question.','received',now()-interval '5 days',null from generate_series(1,5) n;
-- #1 never triaged; #2 old completed attempt without an action; #3 rejected proposal; #4 recovery already queued; #5 unknown delivery.
insert into private.agent_tasks(id,agent_key,kind,request_key,status,result,created_at,updated_at)
select ('a1422000-0000-4000-8000-00000000000'||n)::uuid,'support_concierge','concierge.communication',
'concierge:'||'a1421000-0000-4000-8000-00000000000'||n,'done','{"reply":"owner_only"}'::jsonb,
now()-interval '4 days',now()-interval '4 days' from generate_series(2,5) n;
insert into private.agent_tasks(agent_key,kind,request_key,status)
values ('support_concierge','concierge.communication','concierge-recovery:a1421000-0000-4000-8000-000000000004','queued');
insert into private.agent_actions(task_id,agent_key,kind,target_kind,target_id,preview,input,status)
values ('a1422000-0000-4000-8000-000000000003','support_concierge','communication.reply','communication','CM-142','Synthetic',
jsonb_build_object('communicationId','a1420000-0000-4000-8000-000000000003'),'rejected');
insert into private.communication_messages(communication_id,direction,body,delivery,delivery_channel,created_at)
values ('a1420000-0000-4000-8000-000000000005','outbound','Synthetic','unknown','email',now()-interval '4 days');
create temp table recovery_142 on commit drop as select private.agent_concierge_recovery_pending(50,array['email']) as items;
select ok(items @> '[{"messageId":"a1421000-0000-4000-8000-000000000001","previouslyTriaged":false}]','old untriaged message eligible') from recovery_142;
select ok(items @> '[{"messageId":"a1421000-0000-4000-8000-000000000002","previouslyTriaged":true}]','completed attempt without action eligible once') from recovery_142;
select ok(not (items @> '[{"messageId":"a1421000-0000-4000-8000-000000000003"}]'),'rejected proposal never replayed') from recovery_142;
select ok(not (items @> '[{"messageId":"a1421000-0000-4000-8000-000000000004"}]'),'existing recovery key dedupes') from recovery_142;
select ok(not (items @> '[{"messageId":"a1421000-0000-4000-8000-000000000005"}]'),'uncertain delivery never replayed') from recovery_142;
select ok(jsonb_array_length(private.agent_concierge_recovery_pending(1,array['email'])) <= 1,'bounded recovery');
select ok(private.communications_resolution_waiting(8,20) ? 'ownerCount','owner exceptions separated from workforce work');
-- Confirmed acknowledgment: the existing thread head becomes the draft's basis, never the older inbound.
update private.agents set status='active',autonomy='act' where key='support_concierge';
insert into private.communications(id,channel,source_system,source_key,subject,status,contact_email)
values ('a1420000-0000-4000-8000-000000000006','email','hub.email','u142-6','Synthetic acknowledgment','waiting','ack@example.test');
insert into private.communication_messages(id,communication_id,direction,body,delivery,created_at,sender_verified)
values ('a1421000-0000-4000-8000-000000000006','a1420000-0000-4000-8000-000000000006','inbound','How do I get started?','received',now()-interval '3 hours',true);
insert into private.agent_actions(agent_key,kind,target_kind,target_id,preview,input,status,request_key)
values ('support_concierge','communication.acknowledge','communication','CM-142','Hello',
jsonb_build_object('communicationId','a1420000-0000-4000-8000-000000000006','reference',142,'channel','email','route','email',
'basedOnMessageId','a1421000-0000-4000-8000-000000000006','template','standard','classification','{"category":"general","phi":false}'::jsonb,
'body',E'Hello,\n\nThank you for contacting CareMetric Support. We have your message and a member of our team will review it and reply here.'),
'executed','a1423000-0000-4000-8000-000000000006');
insert into private.communication_messages(id,communication_id,direction,body,delivery,delivery_channel,request_key,created_at)
values ('a1424000-0000-4000-8000-000000000006','a1420000-0000-4000-8000-000000000006','outbound','Acknowledged','sent','email','a1423000-0000-4000-8000-000000000006',now()-interval '2 hours');
select ok(private.agent_concierge_ack_pending(50,array['email']) @> '[{"messageId":"a1421000-0000-4000-8000-000000000006","agentKey":"support_concierge"}]', 'confirmed acknowledgment creates follow-up work');
select is(private.agent_communication_followup_snapshot('a1420000-0000-4000-8000-000000000006','a1421000-0000-4000-8000-000000000006')->>'headMessageId',
'a1424000-0000-4000-8000-000000000006','second attempt binds to actual acknowledged head');
update private.communication_messages set sender_verified=null where id='a1421000-0000-4000-8000-000000000006';
select ok(private.agent_communication_followup_snapshot('a1420000-0000-4000-8000-000000000006','a1421000-0000-4000-8000-000000000006') is null,'unverified historical sender cannot follow up');
update private.communication_messages set sender_verified=true where id='a1421000-0000-4000-8000-000000000006';
update private.communication_messages set delivery='unknown' where id='a1424000-0000-4000-8000-000000000006';
select ok(private.agent_communication_followup_snapshot('a1420000-0000-4000-8000-000000000006','a1421000-0000-4000-8000-000000000006') is null,'unknown acknowledgment delivery cannot follow up');
update private.communication_messages set delivery='sent' where id='a1424000-0000-4000-8000-000000000006';
insert into private.agent_tasks(id,agent_key,kind,request_key,status,payload)
values ('a1422000-0000-4000-8000-000000000006','support_concierge','concierge.communication','communication-followup:a1421000-0000-4000-8000-000000000006','queued',
'{"communicationId":"a1420000-0000-4000-8000-000000000006","messageId":"a1421000-0000-4000-8000-000000000006","ackFollowup":true}');
insert into private.agent_actions(id,task_id,agent_key,kind,target_kind,target_id,preview,input,status)
values ('a1425000-0000-4000-8000-000000000006','a1422000-0000-4000-8000-000000000006','support_concierge','communication.answer','communication','CM-142','Synthetic draft',
'{"communicationId":"a1420000-0000-4000-8000-000000000006","basedOnMessageId":"a1424000-0000-4000-8000-000000000006","template":"drafted","reference":142,"channel":"email","route":"email","body":"Synthetic draft","classification":{"category":"general","drafted":true,"phi":false},"sources":["Synthetic guide"]}','proposed');
select is(private.agent_communication_followup_snapshot('a1420000-0000-4000-8000-000000000006','a1421000-0000-4000-8000-000000000006')#>>'{ackFollowup,approvalAlertTaskId}',
'a1422000-0000-4000-8000-000000000006','own pending draft permits notification-only continuation');
update private.agent_actions set status='rejected' where id='a1425000-0000-4000-8000-000000000006';
select ok(private.agent_communication_followup_snapshot('a1420000-0000-4000-8000-000000000006','a1421000-0000-4000-8000-000000000006') is null,'rejected own draft never resumes');
update private.agent_actions set status='failed' where id='a1425000-0000-4000-8000-000000000006';
select ok(private.agent_communication_followup_snapshot('a1420000-0000-4000-8000-000000000006','a1421000-0000-4000-8000-000000000006') is null,'failed own draft never resumes');
update private.agent_actions set status='proposed',input=jsonb_set(input,'{basedOnMessageId}','"a1421000-0000-4000-8000-000000000006"') where id='a1425000-0000-4000-8000-000000000006';
select ok(private.agent_communication_followup_snapshot('a1420000-0000-4000-8000-000000000006','a1421000-0000-4000-8000-000000000006') is null,'draft tied to wrong head never resumes');
update private.agent_actions set input=jsonb_set(input,'{basedOnMessageId}','"a1424000-0000-4000-8000-000000000006"') where id='a1425000-0000-4000-8000-000000000006';
update private.agent_tasks set payload=jsonb_set(payload,'{ackFollowup}','false') where id='a1422000-0000-4000-8000-000000000006';
select ok(private.agent_communication_followup_snapshot('a1420000-0000-4000-8000-000000000006','a1421000-0000-4000-8000-000000000006') is null,'unrelated task payload never resumes');
update private.agent_tasks set payload=jsonb_set(payload,'{ackFollowup}','true') where id='a1422000-0000-4000-8000-000000000006';
insert into private.agent_actions(id,agent_key,kind,target_kind,target_id,preview,input,status)
values ('a1426000-0000-4000-8000-000000000006','support_concierge','communication.reply','communication','CM-142','Unrelated draft',
'{"communicationId":"a1420000-0000-4000-8000-000000000006"}','proposed');
select ok(private.agent_communication_followup_snapshot('a1420000-0000-4000-8000-000000000006','a1421000-0000-4000-8000-000000000006') is null,'another proposal prevents notification continuation');
delete from private.agent_actions where id='a1426000-0000-4000-8000-000000000006';
select ok(not (private.agent_concierge_ack_pending(50,array['email']) @> '[{"messageId":"a1421000-0000-4000-8000-000000000006"}]'),'follow-up task queued at most once');
insert into private.communication_messages(communication_id,direction,body,delivery,created_at)
values ('a1420000-0000-4000-8000-000000000006','note','Staff intervened','recorded',now()-interval '1 hour');
select ok(private.agent_communication_followup_snapshot('a1420000-0000-4000-8000-000000000006','a1421000-0000-4000-8000-000000000006') is null,'staff intervention stops automatic follow-up');
select ok(not has_function_privilege('authenticated','private.agent_communication_followup_snapshot(uuid,uuid)','execute'),'follow-up snapshot is server only');
-- Specialist tasks are server-only, bound to the latest inbound and the acting specialist.
update private.agents set status='active',autonomy='act' where key='account_manager';
select ok(private.agent_communication_review_handoff('a1420000-0000-4000-8000-000000000001','a1421000-0000-4000-8000-000000000001','account_manager','billing'),'billing specialist receives work');
select ok(private.agent_communication_review_handoff('a1420000-0000-4000-8000-000000000001','a1421000-0000-4000-8000-000000000001','account_manager','billing'),'repeat handoff is idempotent');
select is((select count(*) from private.agent_tasks where request_key='communication-review:a1421000-0000-4000-8000-000000000001'),1::bigint,'one specialist task per inbound');
select ok(not private.agent_communication_review_handoff('a1420000-0000-4000-8000-000000000001','a1421000-0000-4000-8000-000000000001','account_manager','outage'),'wrong specialist rejected');
select ok(not private.agent_communication_review_handoff('a1420000-0000-4000-8000-000000000001','a1421000-0000-4000-8000-000000000002','account_manager','billing'),'cross-thread inbound rejected');
select ok(not has_function_privilege('authenticated','private.agent_communication_review_handoff(uuid,uuid,text,text)','execute'),'specialist handoff not browser accessible');
-- Reconciliation reviews excluded records without replaying a rejected action or an uncertain delivery.
select is(private.agent_communication_reconcile_snapshot('a1420000-0000-4000-8000-000000000003','a1421000-0000-4000-8000-000000000003')->>'reason','previously_rejected','rejected response receives read-only reconciliation');
select is(private.agent_communication_reconcile_snapshot('a1420000-0000-4000-8000-000000000005','a1421000-0000-4000-8000-000000000005')->>'reason','delivery_uncertain','uncertain send receives read-only reconciliation');
select ok(private.agent_communication_reconcile_pending(50) @> '[{"messageId":"a1421000-0000-4000-8000-000000000003"}]','rejected message queued for reconciliation only');
insert into private.agent_tasks(agent_key,kind,request_key,status)
values ('support_concierge','communication.reconcile','communication-reconcile:a1421000-0000-4000-8000-000000000003','queued');
select ok(not (private.agent_communication_reconcile_pending(50) @> '[{"messageId":"a1421000-0000-4000-8000-000000000003"}]'),'reconciliation queues once per inbound');
update private.communications set status='closed' where id='a1420000-0000-4000-8000-000000000005';
select ok(private.agent_communication_reconcile_snapshot('a1420000-0000-4000-8000-000000000005','a1421000-0000-4000-8000-000000000005') is null,'closed message not reconciled');
insert into private.communications(id,channel,source_system,source_key,subject,status,contact_email)
values ('a1420000-0000-4000-8000-000000000007','email','hub.email','u142-7','Old synthetic question','new','old@example.test');
insert into private.communication_messages(id,communication_id,direction,body,delivery,created_at)
values ('a1421000-0000-4000-8000-000000000007','a1420000-0000-4000-8000-000000000007','inbound','Old question','received',now()-interval '45 days');
select is(private.agent_communication_reconcile_snapshot('a1420000-0000-4000-8000-000000000007','a1421000-0000-4000-8000-000000000007')->>'reason','aged_backlog','older than 30 days remains eligible for internal review');
select ok(not (private.agent_concierge_recovery_pending(50,array['email']) @> '[{"messageId":"a1421000-0000-4000-8000-000000000007"}]'),'older than 30 days never enters automatic send recovery');
select ok(not has_function_privilege('authenticated','private.agent_communication_reconcile_snapshot(uuid,uuid)','execute'),'reconciliation snapshot is server only');
select * from finish();
rollback;
