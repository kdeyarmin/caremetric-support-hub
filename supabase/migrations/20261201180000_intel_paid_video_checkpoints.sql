-- #368: durable one-shot receipts for the December Intel paid video.
-- No scheduler wiring or activation is enabled by this migration.
set local lock_timeout = '10s';

create table private.intel_paid_video_checkpoints (
  action_id uuid not null references private.ads_launch_reservations(action_id) on delete restrict,
  stage text not null,
  execution integer not null check (execution > 0),
  binding_hash text not null check (binding_hash ~ '^[0-9a-f]{64}$'),
  provider_id text,
  created_at timestamptz not null default now(),
  primary key (action_id, stage),
  check (stage in ('video_upload_attempted','video_upload_initialized','video_finalize_attempted','video_finalized',
    'group_create_attempted','group_created','campaign_create_attempted','campaign_created',
    'video_creative_create_attempted','video_creative_created'))
);
alter table private.intel_paid_video_checkpoints enable row level security;
revoke all on private.intel_paid_video_checkpoints from public, anon, authenticated, service_role, hub_app_server;

-- The stages are intentionally linear. Recovery must reconcile uncertain provider writes instead of replaying them.
create function private.intel_paid_video_previous(p_stage text) returns text
language sql immutable set search_path = '' as $$
  select case p_stage
    when 'video_upload_attempted' then 'new'
    when 'video_upload_initialized' then 'video_upload_attempted'
    when 'video_finalize_attempted' then 'video_upload_initialized'
    when 'video_finalized' then 'video_finalize_attempted'
    when 'group_create_attempted' then 'video_finalized'
    when 'group_created' then 'group_create_attempted'
    when 'campaign_create_attempted' then 'group_created'
    when 'campaign_created' then 'campaign_create_attempted'
    when 'video_creative_create_attempted' then 'campaign_created'
    when 'video_creative_created' then 'video_creative_create_attempted'
  end;
$$;
revoke all on function private.intel_paid_video_previous(text) from public, anon, authenticated, service_role, hub_app_server;

-- The caller must separately verify destination approval, actual provider inventory, audience and media readiness.
-- The executing action carries the approved immutable paidVideo object. Only a full existing $100
-- reservation qualifies. Every provider receipt is bound to that action, asset and execution; no credentials,
-- URLs from the upload response, ETags, or provider response bodies enter this ledger.
create function private.intel_paid_video_checkpoint(p_action uuid, p_execution integer, p_event jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  a private.agent_actions%rowtype;
  r private.ads_launch_reservations%rowtype;
  v_binding jsonb;
  v_hash text;
  v_stage text := p_event ->> 'stage';
  v_previous text;
  v_prior private.intel_paid_video_checkpoints%rowtype;
  v_asset uuid;
  v_video text;
  v_group text;
  v_campaign text;
  v_provider text;
  v_allowed text[];
begin
  perform private.require_hub_app_server();
  if p_execution is null or p_execution < 1 or jsonb_typeof(p_event) is distinct from 'object' then return false; end if;
  v_previous := private.intel_paid_video_previous(v_stage);
  if v_previous is null then return false; end if;
  -- Same lock order as the existing reservation functions.
  perform pg_advisory_xact_lock(hashtextextended('ads.launch', 0));
  select * into a from private.agent_actions where id = p_action for update;
  if not found or a.agent_key <> 'social_manager' or a.kind <> 'social.campaign_create'
    or a.target_id <> 'linkedin:caremetric-intel:2026-12' or a.status <> 'executing'
    or a.executions is distinct from p_execution or a.decided_by is not null
    or private.agent_action_trusted(p_action, p_execution) is not true
    or to_char(now() at time zone 'America/New_York','YYYY-MM') <> '2026-12' then return false; end if;
  select * into r from private.ads_launch_reservations where action_id = p_action for share;
  if not found or r.month <> '2026-12' or r.platform <> 'linkedin' or r.daily_cents <> 1000
    or r.days <> 10 or r.committed_cents <> 10000
    or private.ads_setting_cents('ads.monthly_budget_cents') is distinct from 10000
    or exists (select 1 from private.ads_launch_reservations where month = r.month and action_id <> p_action)
    then return false; end if;
  v_binding := a.input -> 'paidVideo';
  if jsonb_typeof(v_binding) is distinct from 'object'
    or a.input ->> 'platform' is distinct from 'linkedin'
    or a.input ->> 'product' is distinct from 'caremetric-intel'
    or a.input ->> 'linkedinAudience' is distinct from 'pa-healthcare-executive-marketing-v1'
    or v_binding ->> 'identity' is distinct from '561614589:147049306'
    or p_event ->> 'identity' is distinct from v_binding ->> 'identity'
    or coalesce(v_binding ->> 'assetId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or coalesce(v_binding ->> 'sha256','') !~ '^[0-9a-f]{64}$'
    or coalesce(v_binding ->> 'link','') !~ '^https://(www\.)?caremetricintel\.com/'
    or coalesce(v_binding ->> 'cta','') not in ('SIGN_UP','LEARN_MORE')
    or char_length(coalesce(v_binding ->> 'title','')) not between 1 and 200
    or char_length(coalesce(v_binding ->> 'message','')) not between 1 and 600
    or coalesce(v_binding ->> 'startAt','') = '' or coalesce(v_binding ->> 'endAt','') = ''
    then return false; end if;
  v_asset := (v_binding ->> 'assetId')::uuid;
  -- Scope and immutable file hash must still be valid, including on later receipts.
  if not exists (select 1 from private.creative_assets ca join private.creative_files cf on cf.asset_id=ca.id
    where ca.id=v_asset and ca.product='caremetric-intel' and ca.platform='linkedin' and ca.kind='video'
      and ca.status='approved' and ca.intel_video_scope='all_markets'
      and ca.intel_video_sha256=v_binding ->> 'sha256' and cf.sha256=ca.intel_video_sha256
      and cf.content_type='video/mp4' and cf.phi_free_attested) then return false; end if;
  v_hash := encode(sha256(convert_to(a.input::text,'UTF8')),'hex');
  if exists (select 1 from private.intel_paid_video_checkpoints where action_id=p_action
    and (stage=v_stage or binding_hash<>v_hash)) then return false; end if;
  if v_previous='new' then
    if exists (select 1 from private.intel_paid_video_checkpoints where action_id=p_action) then return false; end if;
  else
    select * into v_prior from private.intel_paid_video_checkpoints where action_id=p_action and stage=v_previous;
    if not found then return false; end if;
    -- Upload parts/finalization cannot be resumed blindly after an interrupted execution. Receipts
    -- for provider mutations must be recorded by the same execution which recorded their intent.
    if v_stage in ('video_upload_initialized','video_finalize_attempted','video_finalized','group_created','campaign_created','video_creative_created')
      and v_prior.execution <> p_execution then return false; end if;
  end if;
  select provider_id into v_video from private.intel_paid_video_checkpoints where action_id=p_action and stage='video_upload_initialized';
  select provider_id into v_group from private.intel_paid_video_checkpoints where action_id=p_action and stage='group_created';
  select provider_id into v_campaign from private.intel_paid_video_checkpoints where action_id=p_action and stage='campaign_created';
  if v_stage in ('video_upload_attempted','video_upload_initialized','video_finalize_attempted','video_finalized') then
    v_allowed := array['stage','identity','sha256'];
    if p_event ->> 'sha256' is distinct from v_binding ->> 'sha256' then return false; end if;
    if v_stage <> 'video_upload_attempted' then
      v_allowed := v_allowed || 'videoId'::text;
      v_provider := p_event ->> 'videoId';
      if coalesce(v_provider,'') !~ '^urn:li:video:[A-Za-z0-9_-]{1,150}$'
        or (v_stage <> 'video_upload_initialized' and v_provider is distinct from v_video) then return false; end if;
    end if;
  else
    v_allowed := array['stage','identity','startAt','endAt'];
    if p_event ->> 'startAt' is distinct from v_binding ->> 'startAt'
      or p_event ->> 'endAt' is distinct from v_binding ->> 'endAt' then return false; end if;
    if v_stage <> 'group_create_attempted' then
      v_allowed := v_allowed || 'campaignGroupId'::text;
      if coalesce(p_event ->> 'campaignGroupId','') !~ '^[0-9]{1,30}$'
        or (v_stage <> 'group_created' and p_event ->> 'campaignGroupId' is distinct from v_group) then return false; end if;
      if v_stage='group_created' then v_provider:=p_event ->> 'campaignGroupId'; end if;
    end if;
    if v_stage in ('campaign_created','video_creative_create_attempted','video_creative_created') then
      v_allowed := v_allowed || 'campaignId'::text;
      if coalesce(p_event ->> 'campaignId','') !~ '^[0-9]{1,30}$'
        or (v_stage <> 'campaign_created' and p_event ->> 'campaignId' is distinct from v_campaign) then return false; end if;
      if v_stage='campaign_created' then v_provider:=p_event ->> 'campaignId'; end if;
    end if;
    if v_stage in ('video_creative_create_attempted','video_creative_created') then
      v_allowed := v_allowed || array['videoId','sha256','link','cta','title','message'];
      if p_event ->> 'videoId' is distinct from v_video
        or exists(select 1 from unnest(array['sha256','link','cta','title','message']) k
          where p_event ->> k is distinct from v_binding ->> k) then return false; end if;
      if v_stage='video_creative_created' then
        v_allowed := v_allowed || 'creativeId'::text;
        v_provider := p_event ->> 'creativeId';
        if coalesce(v_provider,'') !~ '^[0-9]{1,30}$' then return false; end if;
      end if;
    end if;
  end if;
  if exists(select 1 from jsonb_object_keys(p_event) k where not(k=any(v_allowed))) then return false; end if;
  insert into private.intel_paid_video_checkpoints(action_id,stage,execution,binding_hash,provider_id)
    values(p_action,v_stage,p_execution,v_hash,v_provider);
  insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
    values(null,'ads.intel_video_checkpoint','agent_action',p_action,
      jsonb_build_object('stage',v_stage,'execution',p_execution,'providerId',v_provider));
  return true;
end;
$$;
revoke all on function private.intel_paid_video_checkpoint(uuid,integer,jsonb) from public, anon, authenticated, service_role;
grant execute on function private.intel_paid_video_checkpoint(uuid,integer,jsonb) to hub_app_server;

-- A runtime can inspect existing receipts before any recovery decision. A null response
-- is a refusal, not an empty ledger. No provider mutation or replay is authorized here.
create function private.intel_paid_video_receipts(p_action uuid, p_execution integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a private.agent_actions%rowtype;
  r private.ads_launch_reservations%rowtype;
  v_hash text;
begin
  perform private.require_hub_app_server();
  if p_execution is null or p_execution < 1 then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('ads.launch', 0));
  select * into a from private.agent_actions where id=p_action for update;
  if not found or a.agent_key <> 'social_manager' or a.kind <> 'social.campaign_create'
    or a.target_id <> 'linkedin:caremetric-intel:2026-12' or a.status <> 'executing'
    or a.executions is distinct from p_execution or a.decided_by is not null
    or private.agent_action_trusted(p_action,p_execution) is not true
    or a.input -> 'paidVideo' ->> 'identity' is distinct from '561614589:147049306'
    then return null; end if;
  select * into r from private.ads_launch_reservations where action_id=p_action for share;
  if not found or r.month <> '2026-12' or r.platform <> 'linkedin' or r.daily_cents <> 1000
    or r.days <> 10 or r.committed_cents <> 10000 then return null; end if;
  v_hash := encode(sha256(convert_to(a.input::text,'UTF8')),'hex');
  if exists (select 1 from private.intel_paid_video_checkpoints where action_id=p_action and binding_hash<>v_hash)
    then return null; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('stage',stage,'execution',execution,'providerId',provider_id)
    order by array_position(array['video_upload_attempted','video_upload_initialized','video_finalize_attempted','video_finalized',
      'group_create_attempted','group_created','campaign_create_attempted','campaign_created',
      'video_creative_create_attempted','video_creative_created'],stage))
    from private.intel_paid_video_checkpoints where action_id=p_action),'[]'::jsonb);
end;
$$;
revoke all on function private.intel_paid_video_receipts(uuid,integer) from public, anon, authenticated, service_role;
grant execute on function private.intel_paid_video_receipts(uuid,integer) to hub_app_server;

-- Advertise only the ledger capability; this does not advertise an executable paid-video workflow.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.intel-paid-video-ledger.v1';
begin
  if not (contract -> 'features' @> '["platform.agents.hardening.v1","platform.agents.ads.v1"]'::jsonb) then
    raise exception 'Apply advertising and execution fencing first' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract,'{features}',(contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L','select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
