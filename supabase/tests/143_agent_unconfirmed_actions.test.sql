begin;
select plan(6);

-- A post, reply, new ad or campaign cut off mid-flight is never carried out again on its own (20261129130000_agent_unconfirmed_actions.sql;
-- Phase 1 review, batch 4). Housekeeping handed every action left executing for ten minutes back to approved; one with no send ledger was
-- then published again, or a second campaign started.
-- Supabase's test admin is not a superuser and cannot change session authorization (as in 139_unanswered_reminders).
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;

insert into private.agent_tasks (agent_key, kind, request_key, status)
values ('social_manager', 'social.plan', 'u143-social', 'awaiting_approval'),
       ('chief_of_staff', 'brief.daily', 'u143-note', 'awaiting_approval');
insert into private.agent_actions (task_id, agent_key, kind, target_kind, target_id, preview, input, status, executing_at)
select id, 'social_manager', 'social.post', 'social_post', 'u143:post', 'A post', '{"platform": "facebook"}'::jsonb, 'executing', now() - interval '11 minutes'
from private.agent_tasks where request_key = 'u143-social';
insert into private.agent_actions (task_id, agent_key, kind, target_kind, target_id, preview, status, executing_at)
select id, 'chief_of_staff', 'communication.note', 'communication', 'CM-143', 'A note', 'executing', now() - interval '11 minutes'
from private.agent_tasks where request_key = 'u143-note';
-- Still within its ten minutes: left alone.
insert into private.agent_actions (task_id, agent_key, kind, target_kind, target_id, preview, input, status, executing_at)
select id, 'social_manager', 'social.post', 'social_post', 'u143:recent', 'A post', '{"platform": "instagram"}'::jsonb, 'executing', now() - interval '2 minutes'
from private.agent_tasks where request_key = 'u143-social';

create temporary table u143_answer on commit drop as select private.agent_maintenance() as answer;

select is((select status from private.agent_actions where target_id = 'u143:post'), 'failed',
  'A post cut off mid-flight is settled as failed, never run again');
select is((select result ->> 'error' from private.agent_actions where target_id = 'u143:post'), 'social_unconfirmed',
  'with the code that says it may or may not have happened');
select ok((select answer -> 'unconfirmedActions' from u143_answer) @> jsonb_build_array(jsonb_build_object('kind', 'social.post', 'platform', 'facebook')),
  'Housekeeping says which, so the owner is told');
select is((select status from private.agent_actions where target_id = 'CM-143'), 'auto_approved',
  'A kind with no public effect of its own is handed back as before');
select is((select status from private.agent_actions where target_id = 'u143:recent'), 'executing',
  'One still within its ten minutes is left alone');
select is((select count(*)::int from private.audit_events where entity_type = 'agent_action'
             and entity_id::text = (select id::text from private.agent_actions where target_id = 'u143:post') and action = 'agent.action.failed'), 1,
  'The failure is audited');

select * from finish();
rollback;
