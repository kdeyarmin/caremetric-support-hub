-- Re-propose future dates after LinkedIn explicitly rejects an elapsed group start.
-- Reuse finalized media and the single reservation through a new owner decision.
create or replace function hub.review_intel_paid_video_step(p_release uuid,p_action uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor jsonb; r private.intel_paid_video_releases%rowtype; a private.agent_actions%rowtype; last_stage text;
  refused private.intel_paid_video_checkpoints%rowtype;
  history_id uuid;
  previous_binding jsonb; previous_hash text; new_start timestamptz; new_end timestamptz;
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
  -- An explicit permission or validation refusal from this POST records a rejected request.
  -- Move the refused intent into the permanent audit trail within this transaction.
  if p_action=r.prepare_action and last_stage='group_create_attempted'
     and (a.result @> '{"error":"linkedin_permission","linkedin":{"method":"POST","status":403,"resource":"adCampaignGroups"}}'::jsonb
       or a.result @> '{"error":"linkedin_invalid_request","linkedin":{"method":"POST","status":400,"resource":"adCampaignGroups"}}'::jsonb)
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
  if refused.action_id is not null and (r.binding->>'startAt')::timestamptz<now()
    and a.result @> '{"error":"linkedin_invalid_request","linkedin":{"method":"POST","status":400,"resource":"adCampaignGroups","errorCode":"DATE_TOO_EARLY","fieldErrors":[{"code":"DATE_TOO_EARLY","fieldPath":"/CampaignGroup/runSchedule/start"}]}}'::jsonb then
    new_start:=date_trunc('minute',now())+interval '30 minutes'; new_end:=new_start+interval '10 days';
    if new_end>'2027-01-01 05:00:00+00' then
      raise exception 'A new ten-day flight must fit within December.' using errcode='55000';
    end if;
    if (select count(*) from private.intel_paid_video_checkpoints c where c.action_id=a.id)<>4
      or exists(select 1 from private.intel_paid_video_checkpoints c where c.action_id=a.id
        and (c.binding_hash<>r.binding_hash or c.stage not in ('video_upload_attempted','video_upload_initialized','video_finalize_attempted','video_finalized'))) then
      raise exception 'Only the finalized video can carry forward to new dates.' using errcode='55000';
    end if;
    previous_binding:=r.binding; previous_hash:=r.binding_hash;
    r.binding:=r.binding||jsonb_build_object(
      'startAt',to_char(new_start at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'endAt',to_char(new_end at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
    r.binding_hash:=encode(sha256(convert_to(r.binding::text,'UTF8')),'hex');
    update private.intel_paid_video_releases set binding=r.binding,binding_hash=r.binding_hash where id=r.id;
    update private.intel_paid_video_checkpoints set binding_hash=r.binding_hash where action_id=a.id;
    a.input:=jsonb_set(a.input,'{bindingHash}',to_jsonb(r.binding_hash));
    a.preview:=replace(replace(a.preview,previous_binding->>'startAt',r.binding->>'startAt'),previous_binding->>'endAt',r.binding->>'endAt');
    insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
      values((actor->>'user_id')::uuid,'ads.intel_video_dates_reproposed','agent_action',a.id,
        jsonb_build_object('releaseId',r.id,'decisionHistoryId',history_id,'previousBindingHash',previous_hash,'bindingHash',r.binding_hash,
          'previousStartAt',previous_binding->>'startAt','previousEndAt',previous_binding->>'endAt',
          'startAt',r.binding->>'startAt','endAt',r.binding->>'endAt'));
  end if;
  insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
    values((actor->>'user_id')::uuid,'ads.intel_video_review_again','agent_action',p_action,
      jsonb_build_object('releaseId',r.id,'bindingHash',r.binding_hash,'decisionHistoryId',history_id,'previousApprover',a.decided_by,'previousApprovedAt',a.decided_at,'previousResult',a.result));
  update private.agent_actions set input=a.input,preview=a.preview,status='proposed',decided_by=null,decided_at=null,decision_note=null,
    executing_at=null,executed_at=null,result=null,not_before=now(),expires_at=least((r.binding->>'endAt')::timestamptz,now()+interval '2 days'),updated_at=now()
    where id=p_action;
  return jsonb_build_object('id',p_action,'status','proposed');
end $$;
revoke all on function hub.review_intel_paid_video_step(uuid,uuid) from public,anon,service_role,hub_app_server;
grant execute on function hub.review_intel_paid_video_step(uuid,uuid) to authenticated;

