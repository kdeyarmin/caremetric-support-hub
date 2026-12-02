-- One owner-reviewed provider start inside the original fixed December window.
-- The original binding, media checkpoint hashes and existing allocation remain unchanged.
set local lock_timeout = '10s';

create function private.intel_paid_schedule_hash(p_id uuid,p_start timestamptz,p_end timestamptz,p_original_hash text) returns text
language sql immutable set search_path='' as $$
select encode(sha256(convert_to(jsonb_build_object('id',p_id,
  'startAt',to_char(p_start at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'endAt',to_char(p_end at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'originalBindingHash',p_original_hash)::text,'UTF8')),'hex');
$$;
revoke all on function private.intel_paid_schedule_hash(uuid,timestamptz,timestamptz,text) from public,anon,authenticated,service_role,hub_app_server;

create table private.intel_paid_start_amendments (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null unique references private.intel_paid_video_releases(id) on delete restrict,
  source_action uuid not null references private.agent_actions(id) on delete restrict,
  source_execution integer not null check(source_execution=7),
  original_binding_hash text not null check(original_binding_hash~'^[0-9a-f]{64}$'),
  start_at timestamptz not null,
  end_at timestamptz not null check(end_at='2026-12-12 01:38:00+00'),
  schedule_hash text not null check(schedule_hash=private.intel_paid_schedule_hash(id,start_at,end_at,original_binding_hash)),
  source_snapshot jsonb not null,
  source_sha256 text not null check(source_sha256=encode(sha256(convert_to(source_snapshot::text,'UTF8')),'hex')),
  decision_history_id uuid not null references private.intel_paid_video_review_history(id) on delete restrict,
  inventory_proof jsonb not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  check(start_at>'2026-12-02 01:38:00+00' and start_at<end_at)
);
alter table private.intel_paid_start_amendments enable row level security;
revoke all on private.intel_paid_start_amendments from public,anon,authenticated,service_role,hub_app_server;
create function private.intel_paid_start_append_only() returns trigger
language plpgsql set search_path='' as $$ begin
  raise exception 'The approved provider schedule and source evidence cannot be replaced.' using errcode='55000';
end $$;
revoke all on function private.intel_paid_start_append_only() from public,anon,authenticated,service_role,hub_app_server;
create trigger intel_paid_start_append_only before update or delete on private.intel_paid_start_amendments
  for each row execute function private.intel_paid_start_append_only();

create function private.intel_paid_provider_schedule(p_release uuid) returns jsonb
language sql stable set search_path='' as $$
select jsonb_build_object('id',s.id,'hash',s.schedule_hash,
  'startAt',to_char(s.start_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'endAt',to_char(s.end_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'originalBindingHash',s.original_binding_hash)
from private.intel_paid_start_amendments s where s.release_id=p_release;
$$;
revoke all on function private.intel_paid_provider_schedule(uuid) from public,anon,authenticated,service_role,hub_app_server;

-- A bounded, server-observed negative inventory. Dates and arbitrary provider data are not accepted here.
create function private.intel_paid_start_inventory_ok(p_proof jsonb,p_video text,p_after timestamptz default null) returns boolean
language plpgsql stable set search_path='' as $$ declare checked timestamptz; k text; begin
  if jsonb_typeof(p_proof) is distinct from 'object'
    or p_proof-array['videoId','groupPages','campaignPages','checkedAt','inventorySha256'] is distinct from
      '{"verified":true,"identity":"561614589:147049306","accountType":"BUSINESS","videoAvailable":true,"baselineGroupId":"1262446994","inventoryScope":"all-documented-statuses-v1","complete":true,"groupCount":1,"campaignCount":0}'::jsonb
    or p_proof->>'videoId' is distinct from p_video
    or coalesce(p_video,'')!~'^urn:li:video:[A-Za-z0-9_-]{1,150}$'
    or coalesce(p_proof->>'inventorySha256','')!~'^[0-9a-f]{64}$'
    or coalesce(p_proof->>'checkedAt','')!~'^2026-12-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?Z$' then return false; end if;
  foreach k in array array['groupPages','campaignPages'] loop
    if jsonb_typeof(p_proof->k) is distinct from 'number' or (p_proof->>k)!~'^(10|[1-9])$' then return false; end if;
  end loop;
  checked:=(p_proof->>'checkedAt')::timestamptz;
  return checked>=now()-interval '2 minutes' and checked<=now()+interval '5 seconds' and (p_after is null or checked>=p_after);
exception when invalid_datetime_format or datetime_field_overflow then return false;
end $$;
revoke all on function private.intel_paid_start_inventory_ok(jsonb,text,timestamptz) from public,anon,authenticated,service_role,hub_app_server;

-- A creation intent may use only the frozen future start. Later readbacks do not use this gate.
create function private.intel_paid_start_dispatch_ok(p_start timestamptz,p_end timestamptz) returns boolean
language sql stable set search_path='' as $$
select coalesce(p_start>=now()+interval '60 seconds' and p_start<p_end
  and p_start>'2026-12-02 01:38:00+00' and p_end='2026-12-12 01:38:00+00',false);
$$;
revoke all on function private.intel_paid_start_dispatch_ok(timestamptz,timestamptz) from public,anon,authenticated,service_role,hub_app_server;

-- Only the known elapsed-start rejection qualifies. All source data remains private.
create function private.intel_paid_later_start_source(p_release uuid,p_action uuid) returns jsonb
language plpgsql stable set search_path='' as $$
declare r private.intel_paid_video_releases%rowtype; a private.agent_actions%rowtype;
  c private.intel_paid_video_checkpoints%rowtype; v text; snapshot jsonb;
begin
  select * into r from private.intel_paid_video_releases where id=p_release and prepare_action=p_action and month='2026-12';
  if not found or r.activation_action is not null or r.draft_receipt is not null or r.launch_receipt is not null
    or not private.intel_paid_release_settings_ok() or not private.intel_paid_release_asset_ok(r.binding)
    or r.binding-array['assetId','startAt','endAt'] is distinct from private.intel_paid_release_template()
    or (r.binding->>'startAt')::timestamptz<>'2026-12-02 01:38:00+00'
    or (r.binding->>'endAt')::timestamptz<>'2026-12-12 01:38:00+00'
    or (r.binding->>'startAt')::timestamptz>=now() or (r.binding->>'endAt')::timestamptz<=now()
    or to_char(now() at time zone 'America/New_York','YYYY-MM')<>'2026-12' then return null; end if;
  select * into a from private.agent_actions where id=p_action;
  if not found or a.kind<>'social.intel_paid_video' or a.agent_key<>'social_manager' or a.status<>'failed' or a.executions<>7
    or a.target_kind<>'social_item' or a.target_id<>'linkedin:caremetric-intel:2026-12:prepare'
    or a.decided_by is null or a.decided_at is null or a.executed_at is null
    or a.input is distinct from jsonb_build_object('releaseId',r.id,'phase','prepare','bindingHash',r.binding_hash)
    or not (a.result @> '{"error":"linkedin_invalid_request","linkedin":{"method":"POST","status":400,"resource":"adCampaignGroups","errorCode":"DATE_TOO_EARLY"}}'::jsonb)
    or a.result->'linkedin'->'fieldErrors' is distinct from '[{"code":"DATE_TOO_EARLY","fieldPath":"/CampaignGroup/runSchedule/start"}]'::jsonb then return null; end if;
  select * into c from private.intel_paid_video_checkpoints where action_id=a.id and stage='group_create_attempted';
  if not found or c.execution<>7 or c.provider_id is not null or c.binding_hash<>r.binding_hash
    or (select count(*) from private.intel_paid_video_checkpoints where action_id=a.id)<>5
    or exists(select 1 from private.intel_paid_video_checkpoints where action_id=a.id and (binding_hash<>r.binding_hash
      or stage<>all(array['video_upload_attempted','video_upload_initialized','video_finalize_attempted','video_finalized','group_create_attempted'])))
    then return null; end if;
  select provider_id into v from private.intel_paid_video_checkpoints where action_id=a.id and stage='video_upload_initialized';
  if coalesce(v,'')!~'^urn:li:video:[A-Za-z0-9_-]{1,150}$'
    or not exists(select 1 from private.intel_paid_video_checkpoints where action_id=a.id and stage='video_finalized' and provider_id=v)
    or (select count(*) from private.ads_launch_reservations where month='2026-12')<>1
    or not exists(select 1 from private.ads_launch_reservations where action_id=a.id and month='2026-12' and platform='linkedin'
      and daily_cents=1000 and days=10 and committed_cents=10000) then return null; end if;
  snapshot:=jsonb_build_object('action',to_jsonb(a),'intent',to_jsonb(c),'binding',r.binding);
  return jsonb_build_object('binding',r.binding,'bindingHash',r.binding_hash,'sourceExecution',7,'sourceSnapshot',snapshot,
    'sourceSha256',encode(sha256(convert_to(snapshot::text,'UTF8')),'hex'),'videoId',v);
end $$;
revoke all on function private.intel_paid_later_start_source(uuid,uuid) from public,anon,authenticated,service_role,hub_app_server;

create function hub.intel_paid_later_start_review_context(p_release uuid,p_action uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor jsonb; source jsonb; schedule jsonb; current_status text;
begin
  perform private.require_hub_app_server(); actor:=hub.authorize_app_command();
  perform pg_advisory_xact_lock(hashtextextended('ads.launch',0));
  if not exists(select 1 from private.intel_paid_video_releases where id=p_release and prepare_action=p_action) then
    raise exception 'Unknown release step.' using errcode='22023'; end if;
  schedule:=private.intel_paid_provider_schedule(p_release);
  if schedule is not null then
    select status into current_status from private.agent_actions where id=p_action;
    return jsonb_build_object('already',true,'id',p_action,'status',current_status,'providerSchedule',schedule);
  end if;
  source:=private.intel_paid_later_start_source(p_release,p_action);
  if source is null then raise exception 'Only the unchanged execution-7 elapsed-start rejection qualifies.' using errcode='55000'; end if;
  return (source-'sourceSnapshot')||jsonb_build_object('already',false,'reviewerId',actor->>'user_id');
end $$;
revoke all on function hub.intel_paid_later_start_review_context(uuid,uuid) from public,anon,service_role,hub_app_server;
grant execute on function hub.intel_paid_later_start_review_context(uuid,uuid) to authenticated;

create function hub.propose_intel_paid_later_start(p_release uuid,p_action uuid,p_source_sha256 text,p_reviewer uuid,p_proof jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor jsonb; source jsonb; r private.intel_paid_video_releases%rowtype; a private.agent_actions%rowtype;
  schedule jsonb; sid uuid:=gen_random_uuid(); history_id uuid; new_start timestamptz; original_end timestamptz; sh text;
begin
  perform private.require_hub_app_server(); actor:=hub.authorize_app_command();
  if (actor->>'user_id')::uuid is distinct from p_reviewer then raise exception 'The schedule reviewer changed.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ads.launch',0));
  select * into r from private.intel_paid_video_releases where id=p_release and prepare_action=p_action for update;
  if not found then raise exception 'Unknown release step.' using errcode='22023'; end if;
  select * into a from private.agent_actions where id=p_action for update;
  schedule:=private.intel_paid_provider_schedule(p_release);
  if schedule is not null then return jsonb_build_object('id',p_action,'status',a.status,'providerSchedule',schedule); end if;
  source:=private.intel_paid_later_start_source(p_release,p_action);
  if source is null or source->>'sourceSha256' is distinct from p_source_sha256
    or private.intel_paid_start_inventory_ok(p_proof,source->>'videoId',a.executed_at) is not true then
    raise exception 'The unchanged rejected request and fresh complete provider inventory must be verified first.' using errcode='55000'; end if;
  -- Engineering buffer chosen only on the deployed owner request, after read-only provider checks.
  new_start:=date_trunc('minute',now()+interval '10 minutes')+interval '1 minute';
  original_end:=(r.binding->>'endAt')::timestamptz;
  if new_start<=(r.binding->>'startAt')::timestamptz or new_start>=original_end then
    raise exception 'There is no future provider start left inside the original approved window.' using errcode='55000'; end if;
  sh:=private.intel_paid_schedule_hash(sid,new_start,original_end,r.binding_hash);
  insert into private.intel_paid_video_review_history(action_id,execution,decided_by,decided_at,decision_note)
    values(a.id,a.executions,a.decided_by,a.decided_at,a.decision_note) returning id into history_id;
  insert into private.intel_paid_start_amendments(id,release_id,source_action,source_execution,original_binding_hash,start_at,end_at,schedule_hash,
    source_snapshot,source_sha256,decision_history_id,inventory_proof,created_by)
    values(sid,r.id,a.id,7,r.binding_hash,new_start,original_end,sh,source->'sourceSnapshot',p_source_sha256,history_id,p_proof,p_reviewer);
  schedule:=private.intel_paid_provider_schedule(r.id);
  insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
    values(p_reviewer,'ads.intel_video_group_refusal_reconciled','agent_action',a.id,
      jsonb_build_object('releaseId',r.id,'decisionHistoryId',history_id,'providerResult',a.result,'checkpoint',source->'sourceSnapshot'->'intent',
        'previousApprover',a.decided_by,'previousApprovedAt',a.decided_at,'scheduleId',sid,'scheduleHash',sh,'sourceSha256',p_source_sha256));
  delete from private.intel_paid_video_checkpoints c where c.action_id=a.id and c.stage='group_create_attempted'
    and c.execution=7 and c.provider_id is null and c.binding_hash=r.binding_hash;
  if not found then raise exception 'The rejected source intent changed.' using errcode='55000'; end if;
  insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
    values(p_reviewer,'ads.intel_video_start_amendment_proposed','agent_action',a.id,
      jsonb_build_object('releaseId',r.id,'bindingHash',r.binding_hash,'providerSchedule',schedule,'sourceExecution',7,
        'sourceSha256',p_source_sha256,'decisionHistoryId',history_id,'inventorySha256',p_proof->>'inventorySha256',
        'originalStartAt',r.binding->>'startAt','originalEndAt',r.binding->>'endAt','totalCents',10000,'dailyCents',1000));
  update private.agent_actions set input=a.input||jsonb_build_object('scheduleHash',sh),
    preview='Prepare the same Intel video release within its original approved window. No activation occurs in this step.'||E'\n'||
      'Original authorized window: '||(r.binding->>'startAt')||' to '||(r.binding->>'endAt')||E'\n'||
      'Provider schedule: '||(schedule->>'startAt')||' to '||(schedule->>'endAt')||'; shorter than the original ten-day window.'||E'\n'||
      'Maximum $100 total; unchanged $10 daily setting and the existing allocation. No extension or catch-up budget.'||E'\n'||
      'Page 147049306 / account 561614589; Pennsylvania healthcare executives or marketing/business development; no expansion or offsite delivery.'||E'\n\n'||
      (r.binding->>'title')||E'\n'||(r.binding->>'message')||E'\n'||(r.binding->>'link'),
    status='proposed',decided_by=null,decided_at=null,decision_note=null,executing_at=null,executed_at=null,result=null,
    not_before=now(),expires_at=least(original_end,new_start-interval '60 seconds'),updated_at=now()
    where id=p_action;
  return jsonb_build_object('id',p_action,'status','proposed','providerSchedule',schedule);
end $$;
revoke all on function hub.propose_intel_paid_later_start(uuid,uuid,text,uuid,jsonb) from public,anon,service_role,hub_app_server;
grant execute on function hub.propose_intel_paid_later_start(uuid,uuid,text,uuid,jsonb) to authenticated;

create or replace function hub.get_intel_paid_video_release() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare release jsonb;
begin
  perform hub.authorize_app_admin();
  select jsonb_build_object('id',r.id,'binding',r.binding,'createdAt',r.created_at,'draftReceipt',r.draft_receipt,'launchReceipt',r.launch_receipt,
    'providerSchedule',private.intel_paid_provider_schedule(r.id),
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
end $$;
revoke all on function hub.get_intel_paid_video_release() from public,anon,service_role,hub_app_server;
grant execute on function hub.get_intel_paid_video_release() to authenticated;


create or replace function private.intel_paid_release_context(p_action uuid,p_execution integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a private.agent_actions%rowtype; r private.intel_paid_video_releases%rowtype; reservation private.ads_launch_reservations%rowtype; phase text; s private.intel_paid_start_amendments%rowtype; expected_input jsonb;
begin
  perform private.require_hub_app_server();
  perform pg_advisory_xact_lock(hashtextextended('ads.launch',0));
  select * into a from private.agent_actions where id=p_action for update;
  if not found or a.kind<>'social.intel_paid_video' or a.agent_key<>'social_manager' or a.status<>'executing'
    or a.executions is distinct from p_execution or a.decided_by is null or a.decided_at is null
    or a.expires_at<=now() or (a.not_before is not null and a.not_before>now())
    or private.agent_action_trusted(p_action,p_execution) is not true then return null; end if;
  -- Explicit owner approval does not override a later pause, marketing stop or expired review.
  if not exists(select 1 from private.agents where key='social_manager' and status='active')
    or not exists(select 1 from private.hub_settings where key='agents.enabled' and value='true'::jsonb)
    or not exists(select 1 from private.marketing_products where product='caremetric-intel' and marketed)
    then return null; end if;
  select * into r from private.intel_paid_video_releases where prepare_action=p_action or activation_action=p_action for update;
  if not found then return null; end if;
  phase:=case when r.prepare_action=p_action then 'prepare' else 'activate' end;
  select * into s from private.intel_paid_start_amendments where release_id=r.id;
  expected_input:=jsonb_build_object('releaseId',r.id,'phase',phase,'bindingHash',r.binding_hash);
  if s.id is not null then
    expected_input:=expected_input||jsonb_build_object('scheduleHash',s.schedule_hash);
    if s.original_binding_hash<>r.binding_hash or r.binding is distinct from s.source_snapshot->'binding'
      or (phase='prepare' and a.executions<=s.source_execution)
      or a.decided_at<s.created_at
      or not exists(select 1 from private.audit_events e where e.entity_id=a.id and e.action='ads.intel_paid_schedule_decided'
        and e.actor_id=a.decided_by and e.metadata->>'decision'='approve'
        and (e.metadata->>'approvedAt')::timestamptz=a.decided_at
        and e.metadata->>'bindingHash'=r.binding_hash and e.metadata->>'scheduleHash'=s.schedule_hash) then return null; end if;
  end if;
  if a.input is distinct from expected_input
    or a.target_id<>'linkedin:caremetric-intel:2026-12:'||phase
    or not private.intel_paid_release_settings_ok() or not private.intel_paid_release_asset_ok(r.binding)
    or r.binding-array['assetId','startAt','endAt'] is distinct from private.intel_paid_release_template()
    or to_char(now() at time zone 'America/New_York','YYYY-MM')<>'2026-12'
    or (r.binding->>'endAt')::timestamptz<=now()
    or exists(select 1 from private.intel_paid_video_checkpoints where action_id=r.prepare_action and binding_hash<>r.binding_hash)
    then return null; end if;
  if exists(select 1 from private.ads_launch_reservations where month='2026-12' and action_id<>r.prepare_action) then return null; end if;
  select * into reservation from private.ads_launch_reservations where action_id=r.prepare_action;
  if not found then
    if phase<>'prepare' or s.id is not null then return null; end if;
    insert into private.ads_launch_reservations(action_id,month,platform,daily_cents,days,committed_cents)
      values(r.prepare_action,'2026-12','linkedin',1000,10,10000);
    insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
      values(a.decided_by,'ads.intel_video_reserved','agent_action',r.prepare_action,
        jsonb_build_object('releaseId',r.id,'bindingHash',r.binding_hash,'approvedAt',a.decided_at,'totalCents',10000,'days',10));
  elsif reservation.month<>'2026-12' or reservation.platform<>'linkedin' or reservation.daily_cents<>1000
    or reservation.days<>10 or reservation.committed_cents<>10000 then return null; end if;
  return jsonb_build_object('id',r.id,'phase',phase,'binding',r.binding,'prepareActionId',r.prepare_action,
    'providerSchedule',private.intel_paid_provider_schedule(r.id),
    'receipts',coalesce((select jsonb_agg(jsonb_build_object('stage',stage,'execution',execution,'providerId',provider_id) order by created_at,stage)
      from private.intel_paid_video_checkpoints where action_id=r.prepare_action),'[]'::jsonb));
end $$;
revoke all on function private.intel_paid_release_context(uuid,integer) from public,anon,authenticated,service_role;
grant execute on function private.intel_paid_release_context(uuid,integer) to hub_app_server;


create or replace function private.intel_paid_release_checkpoint(p_action uuid,p_execution integer,p_event jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare context jsonb; r private.intel_paid_video_releases%rowtype; a private.agent_actions%rowtype; prior private.intel_paid_video_checkpoints%rowtype;
  s private.intel_paid_start_amendments%rowtype; expected_start text;
  stage text:=p_event->>'stage'; n integer; previous text; provider text; vid text; gid text; cid text; crid text;
  stages text[]:=array['video_upload_attempted','video_upload_initialized','video_finalize_attempted','video_finalized','group_create_attempted','group_created',
    'campaign_create_attempted','campaign_created','video_creative_create_attempted','video_creative_created','draft_verified',
    'creative_activate_attempted','creative_activated','group_activate_attempted','group_activated','campaign_activate_attempted','campaign_activated','launch_verified'];
begin
  context:=private.intel_paid_release_context(p_action,p_execution);
  if context is null or jsonb_typeof(p_event) is distinct from 'object' then return false; end if;
  select * into r from private.intel_paid_video_releases where id=(context->>'id')::uuid;
  select * into a from private.agent_actions where id=p_action;
  select * into s from private.intel_paid_start_amendments where release_id=r.id;
  expected_start:=case when s.id is null then r.binding->>'startAt' else context->'providerSchedule'->>'startAt' end;
  n:=array_position(stages,stage);
  if n is null or (context->>'phase'='prepare' and n>11) or (context->>'phase'='activate' and n<12)
    or p_event->>'identity' is distinct from r.binding->>'identity'
    or exists(select 1 from jsonb_object_keys(p_event) k where k<>all(array['stage','identity','sha256','startAt','endAt','videoId','campaignGroupId','campaignId','creativeId','link','cta','title','message','reconciled','scheduleHash','inventoryProof']))
    or exists(select 1 from unnest(array['identity','sha256','endAt','link','cta','title','message']) k
      where p_event?k and p_event->>k is distinct from r.binding->>k)
    then return false; end if;
  if (s.id is null and (p_event?'scheduleHash' or p_event?'inventoryProof'))
    or (s.id is not null and p_event->>'scheduleHash' is distinct from s.schedule_hash)
    or (p_event?'startAt' and p_event->>'startAt' is distinct from case when n<5 then r.binding->>'startAt' else expected_start end)
    or (p_event?'inventoryProof' and (s.id is null or n<>5)) then return false; end if;
  -- Creation dates must still be future; readback and later activation use the frozen date even after it passes.
  if s.id is not null and stage in ('group_create_attempted','campaign_create_attempted')
    and private.intel_paid_start_dispatch_ok(s.start_at,s.end_at) is not true then return false; end if;
  if s.id is not null and stage='group_create_attempted' then
    select provider_id into vid from private.intel_paid_video_checkpoints c where c.action_id=r.prepare_action and c.stage='video_upload_initialized';
    if private.intel_paid_start_inventory_ok(p_event->'inventoryProof',vid,greatest(s.created_at,a.decided_at,a.executing_at)) is not true
      or p_event->'inventoryProof'->>'inventorySha256' is distinct from s.inventory_proof->>'inventorySha256' then return false; end if;
  end if;
  -- Explicit variable qualification avoids a stage-column shadowing ambiguity.
  if exists(select 1 from private.intel_paid_video_checkpoints c where c.action_id=r.prepare_action and c.stage=p_event->>'stage') then return false; end if;
  if n>1 then
    previous:=stages[n-1];
    select * into prior from private.intel_paid_video_checkpoints c where c.action_id=r.prepare_action and c.stage=previous;
    if not found then return false; end if;
    if stage in ('video_upload_initialized','video_finalize_attempted','video_finalized','group_created','campaign_created','video_creative_created')
      and prior.execution<>p_execution then return false; end if;
    if stage in ('creative_activated','group_activated','campaign_activated') and prior.execution<>p_execution
      and p_event->>'reconciled' is distinct from 'true' then return false; end if;
  elsif exists(select 1 from private.intel_paid_video_checkpoints c where c.action_id=r.prepare_action) then return false;
  end if;
  select provider_id into vid from private.intel_paid_video_checkpoints c where c.action_id=r.prepare_action and c.stage='video_upload_initialized';
  select provider_id into gid from private.intel_paid_video_checkpoints c where c.action_id=r.prepare_action and c.stage='group_created';
  select provider_id into cid from private.intel_paid_video_checkpoints c where c.action_id=r.prepare_action and c.stage='campaign_created';
  select provider_id into crid from private.intel_paid_video_checkpoints c where c.action_id=r.prepare_action and c.stage='video_creative_created';
  if stage='video_upload_attempted' and p_event->>'sha256' is distinct from r.binding->>'sha256' then return false; end if;
  if stage='video_upload_initialized' then
    provider:=p_event->>'videoId'; if coalesce(provider,'')!~'^urn:li:video:[A-Za-z0-9_-]{1,150}$' then return false; end if;
  elsif stage in ('video_finalize_attempted','video_finalized') then
    if p_event->>'videoId' is distinct from vid then return false; end if; provider:=vid;
  elsif stage='group_created' then
    provider:=p_event->>'campaignGroupId'; if coalesce(provider,'')!~'^[0-9]{1,30}$' then return false; end if;
  elsif stage='campaign_created' then
    provider:=p_event->>'campaignId'; if coalesce(provider,'')!~'^[0-9]{1,30}$' or p_event->>'campaignGroupId' is distinct from gid then return false; end if;
  elsif stage='video_creative_created' then
    provider:=p_event->>'creativeId'; if coalesce(provider,'')!~'^[0-9]{1,30}$' then return false; end if;
  end if;
  if n between 5 and 10 and (p_event->>'startAt' is distinct from expected_start or p_event->>'endAt' is distinct from r.binding->>'endAt') then return false; end if;
  if n between 7 and 10 and p_event->>'campaignGroupId' is distinct from gid then return false; end if;
  if n in (9,10) and (p_event->>'campaignId' is distinct from cid or p_event->>'videoId' is distinct from vid
    or exists(select 1 from unnest(array['sha256','link','cta','title','message']) k where p_event->>k is distinct from r.binding->>k)) then return false; end if;
  if n>=11 and (p_event->>'videoId' is distinct from vid or p_event->>'campaignGroupId' is distinct from gid
    or p_event->>'campaignId' is distinct from cid or p_event->>'creativeId' is distinct from crid) then return false; end if;
  if n in (12,13) then provider:=crid; elsif n in (14,15) then provider:=gid; elsif n>=16 then provider:=cid; end if;
  insert into private.intel_paid_video_checkpoints(action_id,stage,execution,binding_hash,provider_id)
    values(r.prepare_action,p_event->>'stage',p_execution,r.binding_hash,provider);
  insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
    values(a.decided_by,'ads.intel_owner_video_checkpoint','agent_action',p_action,
      jsonb_build_object('releaseId',r.id,'bindingHash',r.binding_hash,'approvedAt',a.decided_at,'stage',p_event->>'stage','providerId',provider,'execution',p_execution,'scheduleHash',s.schedule_hash,
        'providerSchedule',context->'providerSchedule',
        'inventorySha256',case when stage='group_create_attempted' then p_event->'inventoryProof'->>'inventorySha256' else null end));
  return true;
end $$;
revoke all on function private.intel_paid_release_checkpoint(uuid,integer,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.intel_paid_release_checkpoint(uuid,integer,jsonb) to hub_app_server;


create or replace function private.intel_paid_release_finish(p_action uuid,p_execution integer,p_receipt jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare context jsonb; r private.intel_paid_video_releases%rowtype; aid uuid; expected text; k text; schedule jsonb; activation_input jsonb; schedule_preview text;
begin
  context:=private.intel_paid_release_context(p_action,p_execution);
  if context is null or jsonb_typeof(p_receipt) is distinct from 'object' then return null; end if;
  select * into r from private.intel_paid_video_releases where id=(context->>'id')::uuid for update;
  schedule:=context->'providerSchedule';
  if schedule='null'::jsonb then schedule:=null; end if;
  if (schedule is null and p_receipt?'scheduleHash') or (schedule is not null and p_receipt->>'scheduleHash' is distinct from schedule->>'hash') then return null; end if;
  if exists(select 1 from jsonb_object_keys(p_receipt) fields(name) where fields.name<>all(array['campaignGroupId','campaignId','creativeId','videoId','postId','prepared','launched','review','providerServing','deliveryObserved','checkedAt','scheduleHash']))
    or p_receipt->>'prepared' is distinct from 'true' or p_receipt->>'deliveryObserved' is distinct from 'false'
    or coalesce(p_receipt->>'postId','')!~'^urn:li:(share|ugcPost):[0-9]{1,30}$' then return null; end if;
  foreach k in array array['campaignGroupId','campaignId','creativeId','videoId'] loop
    select provider_id into expected from private.intel_paid_video_checkpoints c where c.action_id=r.prepare_action
      and c.stage=case k when 'campaignGroupId' then 'group_created' when 'campaignId' then 'campaign_created' when 'creativeId' then 'video_creative_created' else 'video_upload_initialized' end;
    if expected is null or p_receipt->>k is distinct from expected then return null; end if;
  end loop;
  if context->>'phase'='prepare' then
    if p_receipt->>'launched' is distinct from 'false' or p_receipt->>'providerServing' is distinct from 'false' or p_receipt->>'review' is not null
      or not exists(select 1 from private.intel_paid_video_checkpoints c where c.action_id=r.prepare_action and c.stage='draft_verified') then return null; end if;
    if r.activation_action is not null then return jsonb_build_object('activationActionId',r.activation_action,'already',true); end if;
    aid:=gen_random_uuid();
    activation_input:=jsonb_build_object('releaseId',r.id,'phase','activate','bindingHash',r.binding_hash);
    schedule_preview:='$10/day for ten days, $100 total: '||(r.binding->>'startAt')||' to '||(r.binding->>'endAt');
    if schedule is not null then
      activation_input:=activation_input||jsonb_build_object('scheduleHash',schedule->>'hash');
      schedule_preview:='Original approved window: '||(r.binding->>'startAt')||' to '||(r.binding->>'endAt')||E'\n'||
        'Frozen provider schedule: '||(schedule->>'startAt')||' to '||(schedule->>'endAt')||E'\n'||
        'Maximum $100 total; unchanged $10 daily setting. No extension or catch-up budget.';
    end if;
    insert into private.agent_actions(id,agent_key,kind,target_kind,target_id,preview,input,status,expires_at)
    values(aid,'social_manager','social.intel_paid_video','social_item','linkedin:caremetric-intel:2026-12:activate',
      'Activate the verified Intel video draft on LinkedIn. This is the final approval to spend the existing $100 December allocation.'||E'\n'||
      'Page 147049306 / account 561614589; Pennsylvania only; healthcare executives or marketing/business development; no expansion or offsite delivery.'||E'\n'||
      schedule_preview||E'\n\n'||
      (r.binding->>'title')||E'\n'||(r.binding->>'message')||E'\n'||(r.binding->>'link')||E'\n'||
      'Campaign '||(p_receipt->>'campaignId')||'; creative '||(p_receipt->>'creativeId')||'. LinkedIn review and delivery are verified separately after activation.',
      activation_input,'proposed',least((r.binding->>'endAt')::timestamptz,now()+interval '2 days'));
    update private.intel_paid_video_releases set activation_action=aid,draft_receipt=p_receipt,updated_at=now() where id=r.id;
    return jsonb_build_object('activationActionId',aid,'recorded',true);
  end if;
  if p_receipt->>'launched' is distinct from 'true' or coalesce(p_receipt->>'review','') not in ('PENDING','APPROVED','REJECTED')
    or jsonb_typeof(p_receipt->'providerServing') is distinct from 'boolean'
    or not exists(select 1 from private.intel_paid_video_checkpoints c where c.action_id=r.prepare_action and c.stage='launch_verified') then return null; end if;
  update private.intel_paid_video_releases set launch_receipt=p_receipt,updated_at=now() where id=r.id;
  return jsonb_build_object('recorded',true);
end $$;
revoke all on function private.intel_paid_release_finish(uuid,integer,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.intel_paid_release_finish(uuid,integer,jsonb) to hub_app_server;


-- Return an explicitly rejected campaign-group request to normal owner review.
-- LinkedIn documents HTTP 400 as request validation failure. Provider inventory is
-- checked again by the existing executor before its next creation attempt.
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
  if p_action=r.prepare_action and (
      a.result @> '{"error":"linkedin_invalid_request","linkedin":{"method":"POST","status":400,"resource":"adCampaignGroups","errorCode":"DATE_TOO_EARLY"}}'::jsonb
      or (last_stage='group_create_attempted' and exists(select 1 from private.intel_paid_start_amendments where release_id=r.id))) then
    raise exception 'The fixed-end provider schedule requires its dedicated reviewed path; it cannot be moved or repeated here.' using errcode='55000';
  end if;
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


-- An action ID alone cannot approve an amended schedule from a stale browser tab.
-- Only the owner wrapper below can establish the action/hash/actor-bound marker.
create function private.intel_paid_schedule_decision_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare r private.intel_paid_video_releases%rowtype; s private.intel_paid_start_amendments%rowtype;
  actor jsonb; marker jsonb; expected jsonb; decision text;
begin
  select * into r from private.intel_paid_video_releases where prepare_action=old.id or activation_action=old.id;
  if not found then return new; end if;
  select * into s from private.intel_paid_start_amendments where release_id=r.id;
  if not found then return new; end if;
  perform private.require_hub_app_server(); actor:=hub.authorize_app_command();
  begin marker:=nullif(current_setting('hub.intel_paid_schedule_decision',true),'')::jsonb;
  exception when invalid_text_representation then marker:=null; end;
  decision:=case new.status when 'approved' then 'approve' else 'reject' end;
  expected:=jsonb_build_object('actionId',old.id,'bindingHash',r.binding_hash,'scheduleHash',s.schedule_hash,
    'actorId',actor->>'user_id','decision',decision);
  if marker is distinct from expected or old.input->>'bindingHash' is distinct from r.binding_hash
    or old.input->>'scheduleHash' is distinct from s.schedule_hash
    or new.input is distinct from old.input or new.decided_by is distinct from (actor->>'user_id')::uuid or new.decided_at is null then
    raise exception 'Refresh and approve the exact displayed provider schedule in the paid release review.' using errcode='55000'; end if;
  insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
    values(new.decided_by,'ads.intel_paid_schedule_decided','agent_action',new.id,
      jsonb_build_object('releaseId',r.id,'bindingHash',r.binding_hash,'scheduleHash',s.schedule_hash,'decision',decision,
        'approvedAt',new.decided_at,'providerSchedule',private.intel_paid_provider_schedule(r.id)));
  return new;
end $$;
revoke all on function private.intel_paid_schedule_decision_guard() from public,anon,authenticated,service_role,hub_app_server;
create trigger intel_paid_schedule_decision_guard before update on private.agent_actions
  for each row when (new.kind='social.intel_paid_video' and old.status='proposed' and new.status in ('approved','rejected'))
  execute function private.intel_paid_schedule_decision_guard();

create function hub.decide_intel_paid_video_schedule(p_action uuid,p_decision text,p_note text,p_expected_binding_hash text,p_expected_schedule_hash text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor jsonb; r private.intel_paid_video_releases%rowtype; a private.agent_actions%rowtype;
  s private.intel_paid_start_amendments%rowtype; result jsonb; expected_input jsonb;
begin
  perform private.require_hub_app_server(); actor:=hub.authorize_app_command();
  if p_decision is null or p_decision not in ('approve','reject') then raise exception 'Choose approve or reject.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ads.launch',0));
  select * into r from private.intel_paid_video_releases where prepare_action=p_action or activation_action=p_action for update;
  if not found then raise exception 'Unknown paid release action.' using errcode='22023'; end if;
  select * into a from private.agent_actions where id=p_action for update;
  select * into s from private.intel_paid_start_amendments where release_id=r.id;
  expected_input:=jsonb_build_object('releaseId',r.id,'phase',case when r.prepare_action=p_action then 'prepare' else 'activate' end,
    'bindingHash',r.binding_hash,'scheduleHash',s.schedule_hash);
  if s.id is null or p_expected_binding_hash is distinct from r.binding_hash or p_expected_schedule_hash is distinct from s.schedule_hash
    or a.input is distinct from expected_input or s.original_binding_hash<>r.binding_hash
    or r.binding is distinct from s.source_snapshot->'binding' then
    raise exception 'The displayed provider schedule or original release has changed. Refresh before deciding.' using errcode='55000'; end if;
  perform set_config('hub.intel_paid_schedule_decision',jsonb_build_object('actionId',a.id,'bindingHash',r.binding_hash,
    'scheduleHash',s.schedule_hash,'actorId',actor->>'user_id','decision',p_decision)::text,true);
  result:=hub.decide_agent_action(p_action,p_decision,p_note);
  perform set_config('hub.intel_paid_schedule_decision','',true);
  return result;
exception when others then
  perform set_config('hub.intel_paid_schedule_decision','',true);
  raise;
end $$;
revoke all on function hub.decide_intel_paid_video_schedule(uuid,text,text,text,text) from public,anon,service_role,hub_app_server;
grant execute on function hub.decide_intel_paid_video_schedule(uuid,text,text,text,text) to authenticated;

-- Advertise the bounded-start capability
do $$ declare contract jsonb:=hub.get_backend_contract(); feature text:='platform.agents.intel-paid-start-amendment.v1'; begin
  if not contract->'features' @> '["platform.agents.intel-paid-video-release.v1"]'::jsonb then raise exception 'Apply the owner release first'; end if;
  if not contract->'features' @> to_jsonb(array[feature]) then contract:=jsonb_set(contract,'{features}',(contract->'features')||to_jsonb(array[feature])); end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L','select '||quote_literal(contract::text)||'::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon,authenticated;
