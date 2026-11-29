begin;
select plan(9);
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
select * from finish();
rollback;
