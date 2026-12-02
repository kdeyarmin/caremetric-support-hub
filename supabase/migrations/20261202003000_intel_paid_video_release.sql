-- Owner-reviewed preparation and activation of the one approved December Intel video.
-- The automatic/static executor remains blocked. No settings or provider objects change here.
set local lock_timeout = '10s';

create function private.intel_paid_release_template() returns jsonb
language sql immutable set search_path = '' as $$
select jsonb_build_object(
  'identity','561614589:147049306',
  'sha256','6fecde562eac35074c882c509c15c14251f4f22f3bf71c5cbda832cc4b73b3ee',
  'link','https://www.caremetricintel.com/?utm_source=linkedin&utm_medium=paid&utm_campaign=intel-all-markets-video-december-2026',
  'cta','SIGN_UP','title','Healthcare intelligence. Clearer next steps.',
  'message','Know your market. Focus your outreach. CareMetric Intel brings territory research, competitive intelligence, relationship management and recorded marketing results into one workspace for home health, hospice, skilled nursing, personal care homes and assisted living teams. Explore available data for your service line and start a free 30-day trial.');
$$;
revoke all on function private.intel_paid_release_template() from public,anon,authenticated,service_role,hub_app_server;

create function private.intel_paid_release_settings_ok() returns boolean
language sql stable set search_path = '' as $$
select coalesce(private.ads_setting_cents('ads.monthly_budget_cents')=10000
  and private.ads_setting_cents('ads.flight_days')=10
  and coalesce(private.ads_setting_cents('social.max_daily_budget_cents'),0) in (0,1000)
  and (select value #>> '{}' from private.hub_settings where key='ads.linkedin_intel_identity')='561614589:147049306'
  and (select value from private.hub_settings where key='growth.roster_states')='["PA"]'::jsonb
  and exists(select 1 from private.agents where key='social_manager' and status='active')
  and exists(select 1 from private.hub_settings where key='agents.enabled' and value='true'::jsonb)
  and exists(select 1 from private.marketing_products where product='caremetric-intel' and marketed),false);
$$;
revoke all on function private.intel_paid_release_settings_ok() from public,anon,authenticated,service_role,hub_app_server;

create function private.intel_paid_release_asset_ok(p_binding jsonb) returns boolean
language sql stable set search_path = '' as $$
select exists(select 1 from private.creative_assets a join private.creative_files f on f.asset_id=a.id
  where a.id=(p_binding->>'assetId')::uuid and a.product='caremetric-intel' and a.platform='linkedin'
    and a.kind='video' and a.placement='linkedin.video_landscape' and a.status in ('approved','live')
    and a.intel_video_scope='all_markets' and a.intel_video_sha256=p_binding->>'sha256'
    and f.sha256=a.intel_video_sha256 and f.content_type='video/mp4' and f.phi_free_attested
    and a.width=1920 and a.height=1080 and a.duration_seconds=133 and octet_length(f.bytes)=18663730);
$$;
revoke all on function private.intel_paid_release_asset_ok(jsonb) from public,anon,authenticated,service_role,hub_app_server;

do $$ declare kinds text[]; begin
  select array_agg(distinct m[1]) into kinds from pg_constraint c
    cross join lateral regexp_matches(pg_get_constraintdef(c.oid),'''([^'']+)''','g') m
    where c.conrelid='private.agent_actions'::regclass and c.conname='agent_actions_kind_check';
  if not kinds @> array['social.campaign_create'] or exists(select 1 from unnest(kinds) k where k!~'^[a-z][a-z0-9_.]{1,60}$') then
    raise exception 'Unexpected action registry';
  end if;
  execute format('alter table private.agent_actions drop constraint agent_actions_kind_check, add constraint agent_actions_kind_check check (kind in (%s))',
    (select string_agg(quote_literal(k),', ' order by k) from (select distinct unnest(kinds||array['social.intel_paid_video']) k) x));
end $$;
alter table private.agent_actions add constraint agent_actions_intel_paid_release_check check (
  kind<>'social.intel_paid_video' or coalesce(agent_key='social_manager' and target_kind='social_item'
    and target_id in ('linkedin:caremetric-intel:2026-12:prepare','linkedin:caremetric-intel:2026-12:activate')
    and status<>'auto_approved'
    and (status not in ('approved','executing','executed') or (decided_by is not null and decided_at is not null)),false));

create table private.intel_paid_video_releases (
  id uuid primary key default gen_random_uuid(),
  month text not null unique check (month='2026-12'),
  request_key uuid not null unique,
  binding jsonb not null,
  binding_hash text not null check (binding_hash=encode(sha256(convert_to(binding::text,'UTF8')),'hex')),
  prepare_action uuid not null references private.agent_actions(id) on delete restrict,
  activation_action uuid references private.agent_actions(id) on delete restrict,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  draft_receipt jsonb,
  launch_receipt jsonb
);
alter table private.intel_paid_video_releases enable row level security;
revoke all on private.intel_paid_video_releases from public,anon,authenticated,service_role,hub_app_server;

-- A failed preflight or an uncertain provider write keeps this flight's allocation.
-- Even the older generic reservation-release operation cannot free it for another flight.
create function private.intel_paid_release_keep_reservation() returns trigger
language plpgsql security definer set search_path='' as $$ begin
  if exists(select 1 from private.intel_paid_video_releases where prepare_action=old.action_id) then
    raise exception 'The owner-reviewed December flight retains its allocation.' using errcode='55000';
  end if;
  return old;
end $$;
revoke all on function private.intel_paid_release_keep_reservation() from public,anon,authenticated,service_role,hub_app_server;
create trigger intel_paid_release_keep_reservation before delete on private.ads_launch_reservations
  for each row execute function private.intel_paid_release_keep_reservation();

create function hub.request_intel_paid_video_release(p_binding jsonb,p_request_key uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor jsonb; r private.intel_paid_video_releases%rowtype; aid uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid(); h text; start_at timestamptz; end_at timestamptz;
begin
  actor:=hub.authorize_app_command();
  if p_request_key is null or jsonb_typeof(p_binding) is distinct from 'object'
    or p_binding-array['assetId','startAt','endAt'] is distinct from private.intel_paid_release_template()
    or coalesce(p_binding->>'assetId','')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Choose the exact approved all-markets flagship.' using errcode='22023';
  end if;
  start_at:=(p_binding->>'startAt')::timestamptz; end_at:=(p_binding->>'endAt')::timestamptz;
  if start_at is null or end_at is null or end_at-start_at<>interval '10 days'
    or start_at<'2026-12-01 05:00:00+00' or end_at>'2027-01-01 05:00:00+00'
    or not private.intel_paid_release_settings_ok() or not private.intel_paid_release_asset_ok(p_binding) then
    raise exception 'The approved video, December dates, identity or fixed budget has changed.' using errcode='55000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ads.launch',0));
  select * into r from private.intel_paid_video_releases where month='2026-12' for update;
  if found then
    if r.request_key=p_request_key and r.binding=p_binding then return jsonb_build_object('id',r.id,'actionId',r.prepare_action,'already',true); end if;
    raise exception 'The December flight already has a release. Review that release; do not create another.' using errcode='55000';
  end if;
  if start_at<now() or to_char(now() at time zone 'America/New_York','YYYY-MM')<>'2026-12'
    or exists(select 1 from private.ads_launch_reservations where month='2026-12') then
    raise exception 'The December allocation is unavailable or the start time has passed.' using errcode='55000';
  end if;
  h:=encode(sha256(convert_to(p_binding::text,'UTF8')),'hex');
  insert into private.agent_actions(id,agent_key,kind,target_kind,target_id,preview,input,status,expires_at)
  values(aid,'social_manager','social.intel_paid_video','social_item','linkedin:caremetric-intel:2026-12:prepare',
    'Prepare the approved 133-second Intel flagship as LinkedIn drafts. No ads activate in this step.'||E'\n\n'||
    'Page 147049306; account 561614589. Pennsylvania healthcare executives or marketing/business development. No expansion or offsite delivery.'||E'\n'||
    '$100 total, $10/day, exactly 10 days: '||(p_binding->>'startAt')||' to '||(p_binding->>'endAt')||E'\n\n'||
    (p_binding->>'title')||E'\n'||(p_binding->>'message')||E'\n'||(p_binding->>'link'),
    jsonb_build_object('releaseId',rid,'phase','prepare','bindingHash',h),'proposed',least(end_at,now()+interval '2 days'));
  insert into private.intel_paid_video_releases(id,month,request_key,binding,binding_hash,prepare_action,created_by)
    values(rid,'2026-12',p_request_key,p_binding,h,aid,(actor->>'user_id')::uuid);
  insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
    values((actor->>'user_id')::uuid,'ads.intel_video_requested','agent_action',aid,jsonb_build_object('releaseId',rid,'bindingHash',h));
  return jsonb_build_object('id',rid,'actionId',aid,'already',false);
end $$;
revoke all on function hub.request_intel_paid_video_release(jsonb,uuid) from public,anon,service_role,hub_app_server;
grant execute on function hub.request_intel_paid_video_release(jsonb,uuid) to authenticated;

create function hub.get_intel_paid_video_release() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare release jsonb;
begin
  perform hub.authorize_app_admin();
  select jsonb_build_object('id',r.id,'binding',r.binding,'createdAt',r.created_at,'draftReceipt',r.draft_receipt,'launchReceipt',r.launch_receipt,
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

-- Re-review the same immutable step after a definite preflight/readback failure.
-- This never approves work, changes dates, releases budget or clears a checkpoint.
create function hub.review_intel_paid_video_step(p_release uuid,p_action uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor jsonb; r private.intel_paid_video_releases%rowtype; a private.agent_actions%rowtype; last_stage text;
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
  if p_action=r.prepare_action and last_stage is not null and last_stage not in ('video_finalized','campaign_created','video_creative_created','draft_verified') then
    raise exception 'A partial provider creation needs inventory reconciliation; it will not be repeated.' using errcode='55000';
  end if;
  insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
    values((actor->>'user_id')::uuid,'ads.intel_video_review_again','agent_action',p_action,
      jsonb_build_object('releaseId',r.id,'bindingHash',r.binding_hash,'previousApprover',a.decided_by,'previousApprovedAt',a.decided_at,'previousResult',a.result));
  update private.agent_actions set status='proposed',decided_by=null,decided_at=null,decision_note=null,
    executing_at=null,executed_at=null,result=null,not_before=now(),expires_at=least((r.binding->>'endAt')::timestamptz,now()+interval '2 days'),updated_at=now()
    where id=p_action;
  return jsonb_build_object('id',p_action,'status','proposed');
end $$;
revoke all on function hub.review_intel_paid_video_step(uuid,uuid) from public,anon,service_role,hub_app_server;
grant execute on function hub.review_intel_paid_video_step(uuid,uuid) to authenticated;

-- This owner path has its own guard. The original automatic-only checkpoint functions are unchanged.
create function private.intel_paid_release_context(p_action uuid,p_execution integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a private.agent_actions%rowtype; r private.intel_paid_video_releases%rowtype; reservation private.ads_launch_reservations%rowtype; phase text;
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
  if a.input is distinct from jsonb_build_object('releaseId',r.id,'phase',phase,'bindingHash',r.binding_hash)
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
    if phase<>'prepare' then return null; end if;
    insert into private.ads_launch_reservations(action_id,month,platform,daily_cents,days,committed_cents)
      values(r.prepare_action,'2026-12','linkedin',1000,10,10000);
    insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
      values(a.decided_by,'ads.intel_video_reserved','agent_action',r.prepare_action,
        jsonb_build_object('releaseId',r.id,'bindingHash',r.binding_hash,'approvedAt',a.decided_at,'totalCents',10000,'days',10));
  elsif reservation.month<>'2026-12' or reservation.platform<>'linkedin' or reservation.daily_cents<>1000
    or reservation.days<>10 or reservation.committed_cents<>10000 then return null; end if;
  return jsonb_build_object('id',r.id,'phase',phase,'binding',r.binding,'prepareActionId',r.prepare_action,
    'receipts',coalesce((select jsonb_agg(jsonb_build_object('stage',stage,'execution',execution,'providerId',provider_id) order by created_at,stage)
      from private.intel_paid_video_checkpoints where action_id=r.prepare_action),'[]'::jsonb));
end $$;
revoke all on function private.intel_paid_release_context(uuid,integer) from public,anon,authenticated,service_role;
grant execute on function private.intel_paid_release_context(uuid,integer) to hub_app_server;

create function private.intel_paid_release_file(p_action uuid,p_execution integer) returns bytea
language plpgsql security definer set search_path = '' as $$
declare context jsonb; bytes bytea;
begin
  context:=private.intel_paid_release_context(p_action,p_execution);
  if context is null or context->>'phase'<>'prepare' then return null; end if;
  select f.bytes into bytes from private.creative_files f where f.asset_id=(context->'binding'->>'assetId')::uuid;
  return bytes;
end $$;
revoke all on function private.intel_paid_release_file(uuid,integer) from public,anon,authenticated,service_role;
grant execute on function private.intel_paid_release_file(uuid,integer) to hub_app_server;

alter table private.intel_paid_video_checkpoints drop constraint intel_paid_video_checkpoints_stage_check;
alter table private.intel_paid_video_checkpoints add constraint intel_paid_video_checkpoints_stage_check check(stage in (
  'video_upload_attempted','video_upload_initialized','video_finalize_attempted','video_finalized','group_create_attempted','group_created',
  'campaign_create_attempted','campaign_created','video_creative_create_attempted','video_creative_created','draft_verified',
  'creative_activate_attempted','creative_activated','group_activate_attempted','group_activated','campaign_activate_attempted','campaign_activated','launch_verified'));

create function private.intel_paid_release_checkpoint(p_action uuid,p_execution integer,p_event jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare context jsonb; r private.intel_paid_video_releases%rowtype; a private.agent_actions%rowtype; prior private.intel_paid_video_checkpoints%rowtype;
  stage text:=p_event->>'stage'; n integer; previous text; provider text; vid text; gid text; cid text; crid text;
  stages text[]:=array['video_upload_attempted','video_upload_initialized','video_finalize_attempted','video_finalized','group_create_attempted','group_created',
    'campaign_create_attempted','campaign_created','video_creative_create_attempted','video_creative_created','draft_verified',
    'creative_activate_attempted','creative_activated','group_activate_attempted','group_activated','campaign_activate_attempted','campaign_activated','launch_verified'];
begin
  context:=private.intel_paid_release_context(p_action,p_execution);
  if context is null or jsonb_typeof(p_event) is distinct from 'object' then return false; end if;
  select * into r from private.intel_paid_video_releases where id=(context->>'id')::uuid;
  select * into a from private.agent_actions where id=p_action;
  n:=array_position(stages,stage);
  if n is null or (context->>'phase'='prepare' and n>11) or (context->>'phase'='activate' and n<12)
    or p_event->>'identity' is distinct from r.binding->>'identity'
    or exists(select 1 from jsonb_object_keys(p_event) k where k<>all(array['stage','identity','sha256','startAt','endAt','videoId','campaignGroupId','campaignId','creativeId','link','cta','title','message','reconciled']))
    or exists(select 1 from unnest(array['identity','sha256','startAt','endAt','link','cta','title','message']) k
      where p_event?k and p_event->>k is distinct from r.binding->>k)
    then return false; end if;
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
  if n between 5 and 10 and (p_event->>'startAt' is distinct from r.binding->>'startAt' or p_event->>'endAt' is distinct from r.binding->>'endAt') then return false; end if;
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
      jsonb_build_object('releaseId',r.id,'bindingHash',r.binding_hash,'approvedAt',a.decided_at,'stage',p_event->>'stage','providerId',provider,'execution',p_execution));
  return true;
end $$;
revoke all on function private.intel_paid_release_checkpoint(uuid,integer,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.intel_paid_release_checkpoint(uuid,integer,jsonb) to hub_app_server;

create function private.intel_paid_release_finish(p_action uuid,p_execution integer,p_receipt jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare context jsonb; r private.intel_paid_video_releases%rowtype; aid uuid; expected text; k text;
begin
  context:=private.intel_paid_release_context(p_action,p_execution);
  if context is null or jsonb_typeof(p_receipt) is distinct from 'object' then return null; end if;
  select * into r from private.intel_paid_video_releases where id=(context->>'id')::uuid for update;
  if exists(select 1 from jsonb_object_keys(p_receipt) fields(name) where fields.name<>all(array['campaignGroupId','campaignId','creativeId','videoId','postId','prepared','launched','review','providerServing','deliveryObserved','checkedAt']))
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
    insert into private.agent_actions(id,agent_key,kind,target_kind,target_id,preview,input,status,expires_at)
    values(aid,'social_manager','social.intel_paid_video','social_item','linkedin:caremetric-intel:2026-12:activate',
      'Activate the verified Intel video draft on LinkedIn. This is the final approval to spend the existing $100 December allocation.'||E'\n'||
      'Page 147049306 / account 561614589; Pennsylvania only; healthcare executives or marketing/business development; no expansion or offsite delivery.'||E'\n'||
      '$10/day for ten days, $100 total: '||(r.binding->>'startAt')||' to '||(r.binding->>'endAt')||E'\n\n'||
      (r.binding->>'title')||E'\n'||(r.binding->>'message')||E'\n'||(r.binding->>'link')||E'\n'||
      'Campaign '||(p_receipt->>'campaignId')||'; creative '||(p_receipt->>'creativeId')||'. LinkedIn review and delivery are verified separately after activation.',
      jsonb_build_object('releaseId',r.id,'phase','activate','bindingHash',r.binding_hash),'proposed',least((r.binding->>'endAt')::timestamptz,now()+interval '2 days'));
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

create function private.intel_paid_release_defer(p_action uuid,p_execution integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare context jsonb;
begin
  context:=private.intel_paid_release_context(p_action,p_execution);
  if context is null or context->>'phase'<>'prepare' or p_execution>=12 or not exists(
    select 1 from private.intel_paid_video_checkpoints where action_id=(context->>'prepareActionId')::uuid and stage='video_finalized') then return false; end if;
  update private.agent_actions set status='approved',executing_at=null,
    not_before=now()+make_interval(mins=>least(10,power(2,least(p_execution-1,4))::integer)),updated_at=now()
    where id=p_action and status='executing' and executions=p_execution;
  return found;
end $$;
revoke all on function private.intel_paid_release_defer(uuid,integer) from public,anon,authenticated,service_role;
grant execute on function private.intel_paid_release_defer(uuid,integer) to hub_app_server;

-- Advertise the owner-reviewed release capability after every guarded operation exists.
do $$ declare contract jsonb:=hub.get_backend_contract(); feature text:='platform.agents.intel-paid-video-release.v1'; begin
  if not contract->'features' @> '["platform.agents.intel-paid-video-ledger.v1"]'::jsonb then raise exception 'Apply the video ledger first'; end if;
  if not contract->'features' @> to_jsonb(array[feature]) then
    contract:=jsonb_set(contract,'{features}',(contract->'features')||to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L','select '||quote_literal(contract::text)||'::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon,authenticated;
