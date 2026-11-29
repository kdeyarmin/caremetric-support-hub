-- A post, reply, new ad or campaign cut off mid-flight is never carried out again on its own (Phase 1 review, batch 4, November 29, 2026).
--
-- Why. private.agent_maintenance (20261102180000_agent_hardening.sql) hands every action left executing for ten minutes back to approved,
-- so the drain runs it again. That is safe for the paths with a send ledger (email, growth, lifecycle, external email): a replay finds
-- the message already sent. A social post, a reply, a new ad and a new campaign have no ledger. When the provider accepted the call and the
-- result could not be recorded (a deploy ending the pool, a kill, a database error), the replay published the post again or started a
-- second live campaign, past the month's limit for new campaigns.
--
-- What. Before the reset, those kinds are settled as failed with the code social_unconfirmed, the code the executor already uses when Meta
-- or LinkedIn doesn't confirm a call: it may or may not have happened, and the owner looks before approving it again. Housekeeping answers
-- them as unconfirmedActions, and the scheduler tells the owner (server/agents/scheduler.mjs). Every other kind is reset as before.
set local lock_timeout = '10s';

create or replace function private.agent_settle_unconfirmed() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_kinds constant text[] := array['social.post', 'social.founder_post', 'social.reply', 'social.ad_create', 'social.campaign_create', 'social.google_campaign'];
  v_action private.agent_actions%rowtype;
  v_settled jsonb := '[]'::jsonb;
begin
  perform private.require_hub_app_server();
  -- The task first, then its action: the lock order of every command that touches both (agent_maintenance).
  perform 1 from private.agent_tasks t
  where t.id in (select a.task_id from private.agent_actions a
                 where a.status = 'executing' and a.executing_at < now() - interval '10 minutes' and a.kind = any(v_kinds))
  order by t.id
  for update;
  for v_action in
    update private.agent_actions
    set status = 'failed', executed_at = now(), executing_at = null, updated_at = now(),
        result = jsonb_build_object('error', 'social_unconfirmed', 'unconfirmed', true)
    where status = 'executing' and executing_at < now() - interval '10 minutes' and kind = any(v_kinds)
    returning *
  loop
    insert into private.audit_events (actor_id, action, entity_type, entity_id, metadata)
    values ('a1a00000-a1a0-4000-8000-000000000001', 'agent.action.failed', 'agent_action', v_action.id,
            jsonb_build_object('agent', v_action.agent_key, 'kind', v_action.kind, 'auto', v_action.decided_by is null, 'code', 'social_unconfirmed'));
    perform private.agent_close_task_if_settled(v_action.task_id);
    v_settled := v_settled || jsonb_build_array(jsonb_build_object('id', v_action.id, 'kind', v_action.kind, 'agentKey', v_action.agent_key,
      'taskId', v_action.task_id, 'platform', left(coalesce(v_action.input ->> 'platform', ''), 20)));
  end loop;
  return v_settled;
end;
$$;
revoke all on function private.agent_settle_unconfirmed() from public, anon, authenticated, service_role;
grant execute on function private.agent_settle_unconfirmed() to hub_app_server;

-- Housekeeping settles them before it hands the rest back, and says which they were.
do $$
declare
  d text := pg_get_functiondef('private.agent_maintenance()'::regprocedure);
  declared constant text := $q$  v_reset integer;$q$;
  reset constant text := $q$  update private.agent_actions
  set status = case when decided_by is null then 'auto_approved' else 'approved' end, updated_at = now()
  where status = 'executing' and executing_at < now() - interval '10 minutes';$q$;
  answered constant text := $q$'unsettledNotifications', v_unsettled);$q$;
begin
  if position('agent_settle_unconfirmed' in d) > 0 then return; end if;
  if position(declared in d) = 0 or position(reset in d) = 0 or position(answered in d) = 0 then
    raise exception 'agent_maintenance changed; update this migration' using errcode = '55000';
  end if;
  d := replace(d, declared, declared || E'\n  v_unconfirmed jsonb;');
  d := replace(d, reset, E'  v_unconfirmed := private.agent_settle_unconfirmed();\n\n' || reset);
  d := replace(d, answered, $q$'unsettledNotifications', v_unsettled, 'unconfirmedActions', v_unconfirmed);$q$);
  execute d;
end $$;
