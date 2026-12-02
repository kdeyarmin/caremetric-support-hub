-- Reconcile an explicit LinkedIn campaign group refusal during normal owner review.
-- The execution path rechecks the full provider inventory before its next write.
create table private.intel_paid_video_review_history (
  id uuid primary key default gen_random_uuid(),
  action_id uuid not null references private.agent_actions(id),
  execution integer not null,
  decided_by uuid not null,
  decided_at timestamptz not null,
  decision_note text,
  archived_at timestamptz not null default now()
);
alter table private.intel_paid_video_review_history enable row level security;
revoke all on private.intel_paid_video_review_history from public,anon,authenticated,service_role,hub_app_server;

create or replace function hub.review_intel_paid_video_step(p_release uuid,p_action uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor jsonb; r private.intel_paid_video_releases%rowtype; a private.agent_actions%rowtype; last_stage text;
  refused private.intel_paid_video_checkpoints%rowtype;
  history_id uuid;
begin
  actor:=hub.authorize_app_command();
  perform pg_advisory_xact_lock(hashtextextended('ads.launch',0));
  select * into r from private.intel_paid_video_releases where id=p_release for update;
  if not found or p_action not in (r.prepare_action,coalesce(r.activation_action,r.prepare_action)) then
    raise exception 'Unknown release step.' using errcode='22023';
  end if;
  select * into a from private.agent_actions where id=p_action for update;
  if a.status<>'failed' or a.decided_by is null or a.decided_at is null or not private.intel_paid_release_settings_ok()
    or not private.intel_paid_release_asset_ok(r.binding) or (r.binding->>'endAt')::timestamptz<=now()
    or to_char(now() at time zone 'America/New_York','YYYY-MM')<>'2026-12' then
    raise exception 'Only this unchanged failed step can return for review.' using errcode='55000';
  end if;
  select c.stage into last_stage from private.intel_paid_video_checkpoints c where c.action_id=r.prepare_action
    order by array_position(array['video_upload_attempted','video_upload_initialized','video_finalize_attempted','video_finalized',
      'group_create_attempted','group_created','campaign_create_attempted','campaign_created','video_creative_create_attempted','video_creative_created','draft_verified'],c.stage) desc nulls first limit 1;
  -- A failed review rolls this history entry back with the rest of the transaction.
  insert into private.intel_paid_video_review_history(action_id,execution,decided_by,decided_at,decision_note)
    values(a.id,a.executions,a.decided_by,a.decided_at,a.decision_note) returning id into history_id;
  -- A confirmed 403 from this exact POST is different from a timeout or a missing receipt.
  -- Move the refused intent into the permanent audit trail within this transaction.
  if p_action=r.prepare_action and last_stage='group_create_attempted'
     and a.result @> '{"error":"linkedin_permission","linkedin":{"method":"POST","status":403,"resource":"adCampaignGroups"}}'::jsonb
     and a.input->>'bindingHash'=r.binding_hash and r.draft_receipt is null and r.activation_action is null then
    delete from private.intel_paid_video_checkpoints c where c.action_id=a.id and c.stage='group_create_attempted'
      and c.binding_hash=r.binding_hash and c.execution=a.executions and c.provider_id is null
      and exists(select 1 from private.intel_paid_video_checkpoints v where v.action_id=a.id
        and v.stage='video_finalized' and v.binding_hash=r.binding_hash)
      returning c.* into refused;
    if found then
      insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
        values((actor->>'user_id')::uuid,'ads.intel_video_group_refusal_reconciled','agent_action',a.id,
          jsonb_build_object('releaseId',r.id,'decisionHistoryId',history_id,'providerResult',a.result,
            'checkpoint',jsonb_build_object('action_id',refused.action_id,'stage',refused.stage,'execution',refused.execution,
              'binding_hash',refused.binding_hash,'provider_id',refused.provider_id,'created_at',refused.created_at),
            'previousApprover',a.decided_by,'previousApprovedAt',a.decided_at));
      last_stage:='video_finalized';
    end if;
  end if;
  if p_action=r.prepare_action and last_stage is not null and last_stage not in ('video_finalized','campaign_created','video_creative_created','draft_verified') then
    raise exception 'A partial provider creation needs inventory reconciliation; it will not be repeated.' using errcode='55000';
  end if;
  insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
    values((actor->>'user_id')::uuid,'ads.intel_video_review_again','agent_action',p_action,
      jsonb_build_object('releaseId',r.id,'bindingHash',r.binding_hash,'decisionHistoryId',history_id,'previousApprover',a.decided_by,'previousApprovedAt',a.decided_at,'previousResult',a.result));
  update private.agent_actions set status='proposed',decided_by=null,decided_at=null,decision_note=null,
    executing_at=null,executed_at=null,result=null,not_before=now(),expires_at=least((r.binding->>'endAt')::timestamptz,now()+interval '2 days'),updated_at=now()
    where id=p_action;
  return jsonb_build_object('id',p_action,'status','proposed');
end $$;
revoke all on function hub.review_intel_paid_video_step(uuid,uuid) from public,anon,service_role,hub_app_server;
grant execute on function hub.review_intel_paid_video_step(uuid,uuid) to authenticated;

