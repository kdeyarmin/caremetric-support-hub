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


-- Match the proposal shown in either owner UI while holding the action row lock.
CREATE OR REPLACE FUNCTION hub.decide_agent_action(p_action_id uuid, p_decision text, p_note text, p_expected_binding_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor jsonb;
  v_action private.agent_actions%rowtype;
  v_decided boolean := false;
begin
  v_actor := hub.authorize_app_command();
  if p_decision is null or p_decision not in ('approve', 'reject') then
    raise exception 'Choose approve or reject.' using errcode = '22023';
  end if;
  if p_note is not null and char_length(p_note) > 1000 then
    raise exception 'Keep the note under 1,000 characters.' using errcode = '22023';
  end if;
  perform 1 from private.agent_tasks t where t.id = (select a.task_id from private.agent_actions a where a.id = p_action_id) for update;
  select * into v_action from private.agent_actions where id = p_action_id for update;
  if not found then
    raise exception 'Unknown agent action.' using errcode = 'P0002';
  end if;
  if v_action.status = 'proposed' and v_action.expires_at <= now() then
    update private.agent_actions set status = 'expired', updated_at = now()
    where id = p_action_id returning * into v_action;
    perform private.agent_close_task_if_settled(v_action.task_id);
  elsif v_action.status = 'proposed' then
    if v_action.kind='social.intel_paid_video' and
      (p_expected_binding_hash is null or p_expected_binding_hash!~'^[0-9a-f]{64}    update private.agent_actions
    set status = case p_decision when 'approve' then 'approved' else 'rejected' end,
        decided_by = (v_actor ->> 'user_id')::uuid, decided_at = now(),
        decision_note = nullif(btrim(p_note), ''), updated_at = now()
    where id = p_action_id returning * into v_action;
    v_decided := true;
    insert into private.audit_events (actor_id, action, entity_type, entity_id, metadata)
    values ((v_actor ->> 'user_id')::uuid, 'agent.action.decided', 'agent_action', v_action.id,
            jsonb_build_object('agent', v_action.agent_key, 'kind', v_action.kind, 'decision', p_decision)
              ||case when v_action.kind='social.intel_paid_video' then jsonb_build_object('bindingHash',p_expected_binding_hash) else '{}'::jsonb end);
    if p_decision = 'reject' then
      perform private.agent_close_task_if_settled(v_action.task_id);
    end if;
  end if;
  return jsonb_build_object(
    'id', v_action.id, 'status', v_action.status, 'decided', v_decided, 'kind', v_action.kind,
    'targetKind', v_action.target_kind, 'targetId', v_action.target_id, 'agentKey', v_action.agent_key,
    'taskId', v_action.task_id, 'requestKey', v_action.request_key);
end;
$function$

       or p_expected_binding_hash is distinct from v_action.input->>'bindingHash') then
      raise exception 'Refresh this paid video proposal and review its current dates before deciding.' using errcode='40001';
    end if;
    update private.agent_actions
    set status = case p_decision when 'approve' then 'approved' else 'rejected' end,
        decided_by = (v_actor ->> 'user_id')::uuid, decided_at = now(),
        decision_note = nullif(btrim(p_note), ''), updated_at = now()
    where id = p_action_id returning * into v_action;
    v_decided := true;
    insert into private.audit_events (actor_id, action, entity_type, entity_id, metadata)
    values ((v_actor ->> 'user_id')::uuid, 'agent.action.decided', 'agent_action', v_action.id,
            jsonb_build_object('agent', v_action.agent_key, 'kind', v_action.kind, 'decision', p_decision));
    if p_decision = 'reject' then
      perform private.agent_close_task_if_settled(v_action.task_id);
    end if;
  end if;
  return jsonb_build_object(
    'id', v_action.id, 'status', v_action.status, 'decided', v_decided, 'kind', v_action.kind,
    'targetKind', v_action.target_kind, 'targetId', v_action.target_id, 'agentKey', v_action.agent_key,
    'taskId', v_action.task_id, 'requestKey', v_action.request_key);
end;
$function$

revoke all on function hub.decide_agent_action(uuid,text,text,text) from public,anon,service_role,hub_app_server;
grant execute on function hub.decide_agent_action(uuid,text,text,text) to authenticated;
create or replace function hub.decide_agent_action(p_action_id uuid,p_decision text,p_note text default null) returns jsonb
language sql security definer set search_path='' as $$
  select hub.decide_agent_action(p_action_id,p_decision,p_note,null);
$$;
CREATE OR REPLACE FUNCTION hub.get_intel_paid_video_release()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare release jsonb;
begin
  perform hub.authorize_app_admin();
  select jsonb_build_object('id',r.id,'binding',r.binding,'bindingHash',r.binding_hash,'createdAt',r.created_at,'draftReceipt',r.draft_receipt,'launchReceipt',r.launch_receipt,
    'prepare',jsonb_build_object('id',p.id,'status',p.status,'result',p.result,'decidedAt',p.decided_at),
    'activation',case when a.id is null then null else jsonb_build_object('id',a.id,'status',a.status,'result',a.result,'decidedAt',a.decided_at) end)
    into release from private.intel_paid_video_releases r join private.agent_actions p on p.id=r.prepare_action
    left join private.agent_actions a on a.id=r.activation_action where r.month='2026-12';
  return jsonb_build_object('template',private.intel_paid_release_template(),'settingsReady',private.intel_paid_release_settings_ok(),
    'assets',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'label',a.headline,'sha256',a.intel_video_sha256,
      'durationSeconds',a.duration_seconds,'url','/api/creative/a/'||a.public_token||'.mp4'))
      from private.creative_assets a where a.intel_video_sha256=private.intel_paid_release_template()->>'sha256'
      and private.intel_paid_release_asset_ok(private.intel_paid_release_template()||jsonb_build_object('assetId',a.id))), '[]'::jsonb),
    'release',release);
end $function$
CREATE OR REPLACE FUNCTION hub.get_agent_team()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform hub.authorize_app_admin();
  return jsonb_build_object(
    'loadedAt', now(),
    'dayStart', private.agent_day_start(),
    'agents', (
      select coalesce(jsonb_agg(private.agent_summary_json(a.key) order by a.display_name), '[]'::jsonb)
      from private.agents a),
    'approvals', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', x.id, 'agentKey', x.agent_key, 'agentName', x.agent_name, 'taskId', x.task_id,
        'kind', x.kind, 'targetKind', x.target_kind, 'targetId', x.target_id, 'preview', x.preview,
        'bindingHash',x.binding_hash,'createdAt', x.created_at, 'expiresAt', x.expires_at) order by x.created_at), '[]'::jsonb)
      from (
        select ac.id, ac.agent_key, ag.display_name as agent_name, ac.task_id, ac.kind, ac.target_kind,
               ac.target_id, ac.preview, ac.created_at, ac.expires_at,
               case when ac.kind='social.intel_paid_video' then ac.input->>'bindingHash' else null end as binding_hash
        from private.agent_actions ac
        join private.agents ag on ag.key = ac.agent_key
        where ac.status = 'proposed' and ac.expires_at > now()
        order by ac.created_at
        limit 200
      ) x),
    'approvalCount', (select count(*) from private.agent_actions ac where ac.status = 'proposed' and ac.expires_at > now()),
    'awaitingSessionCount', (select count(*) from private.agent_tasks t where t.status = 'awaiting_session'));
end;
$function$
