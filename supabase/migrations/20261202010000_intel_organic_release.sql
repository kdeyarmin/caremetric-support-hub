-- Issue #368: exact owner-directed Intel feature series. No approval or policy change in this migration.
set local lock_timeout = '10s';

create table private.intel_organic_release_catalog (
  episode integer primary key check (episode between 1 and 8),
  sequence integer not null unique check (sequence between 1 and 8),
  sha256 text not null unique check (sha256 ~ '^[0-9a-f]{64}$'),
  title text not null, messages jsonb not null check (jsonb_typeof(messages) = 'object'),
  scheduled_for timestamptz
);
create table private.intel_organic_destination_proofs (
  id uuid primary key default gen_random_uuid(), actor_id uuid not null references auth.users(id),
  destinations jsonb not null, expires_at timestamptz not null default now() + interval '5 minutes', consumed_at timestamptz
);
create table private.intel_organic_release_items (
  episode integer not null references private.intel_organic_release_catalog(episode),
  platform text not null check (platform in ('facebook','instagram','linkedin')), destination_id text not null,
  asset_id uuid not null references private.creative_assets(id), sha256 text not null,
  action_id uuid not null unique references private.agent_actions(id), input_sha256 text not null,
  actor_id uuid not null references auth.users(id), proof_id uuid not null references private.intel_organic_destination_proofs(id),
  created_at timestamptz not null default now(),
  primary key (episode, platform, destination_id), unique (platform, destination_id, sha256)
);
alter table private.intel_organic_release_catalog enable row level security;
alter table private.intel_organic_destination_proofs enable row level security;
alter table private.intel_organic_release_items enable row level security;
revoke all on private.intel_organic_release_catalog, private.intel_organic_destination_proofs, private.intel_organic_release_items
  from public, anon, authenticated, service_role, hub_app_server;

insert into private.intel_organic_release_catalog(episode,sequence,sha256,title,messages,scheduled_for) values
(4,1,'f603c675c2b726f9a21c932e4f53b184a94828c38185090900a0795abc45d47b','Explore your healthcare market','{"facebook": "Explore your territory. Plan your next move.\n\nCareMetric Intel brings nationwide healthcare market intelligence into one workspace. Research your territory, explore competitors and identify potential referral partners. See the workflow in this short feature demonstration; the interface uses labelled sample records.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial: https://www.caremetricintel.com/", "linkedin": "Explore your territory. Plan your next move.\n\nCareMetric Intel brings nationwide healthcare market intelligence into one workspace. Research your territory, explore competitors and identify potential referral partners. See the workflow in this short feature demonstration; the interface uses labelled sample records.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial: https://www.caremetricintel.com/", "instagram": "Explore your territory. Plan your next move.\n\nCareMetric Intel brings nationwide healthcare market intelligence into one workspace. Research your territory, explore competitors and identify potential referral partners. See the workflow in this short feature demonstration; the interface uses labelled sample records.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial at the website shown in the video."}'::jsonb,null),
(1,2,'41ecc84ca205c3b52724b1339a54cfe9c683046a3b87b93eb9f73d79fc3a21af','Find your next referral partner','{"facebook": "Which healthcare providers should your marketing team research next?\n\nCareMetric Intel helps you research potential referral partners, build a focused list, and plan outreach. This feature demonstration uses labelled sample records, not customer results.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial: https://www.caremetricintel.com/", "linkedin": "Which healthcare providers should your marketing team research next?\n\nCareMetric Intel helps you research potential referral partners, build a focused list, and plan outreach. This feature demonstration uses labelled sample records, not customer results.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial: https://www.caremetricintel.com/", "instagram": "Which healthcare providers should your marketing team research next?\n\nCareMetric Intel helps you research potential referral partners, build a focused list, and plan outreach. This feature demonstration uses labelled sample records, not customer results.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial at the website shown in the video."}'::jsonb,'2026-12-03T15:00:00+00:00'::timestamptz),
(2,3,'9b3f964dd939547f423e7a91e6952c9391063d354b5a3e5fa7133a80692c8b43','Put competitive research in context','{"facebook": "Put competitive research in context.\n\nPennsylvania public-source example: Penn Home Health, Inc., Indiana County. This actual Intel report labels its Medicare estimates, measures and source periods. These estimates are not observed census, all-payer volume or referrals. CareMetric analytics are not CMS publications.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial: https://www.caremetricintel.com/", "linkedin": "Put competitive research in context.\n\nPennsylvania public-source example: Penn Home Health, Inc., Indiana County. This actual Intel report labels its Medicare estimates, measures and source periods. These estimates are not observed census, all-payer volume or referrals. CareMetric analytics are not CMS publications.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial: https://www.caremetricintel.com/", "instagram": "Put competitive research in context.\n\nPennsylvania public-source example: Penn Home Health, Inc., Indiana County. This actual Intel report labels its Medicare estimates, measures and source periods. These estimates are not observed census, all-payer volume or referrals. CareMetric analytics are not CMS publications.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial at the website shown in the video."}'::jsonb,'2026-12-07T15:00:00+00:00'::timestamptz),
(7,4,'e66b7f489f58cc531f393b0300716b2bb35afa888b93ae1e50f7b75e36a86d98','Keep referral relationships organized','{"facebook": "Keep relationship history with your team.\n\nCareMetric Intel''s Marketing Book keeps account notes, contacts, outreach and follow-ups organized in one workspace. This feature demonstration uses a fictional account, with the demonstration label retained.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial: https://www.caremetricintel.com/", "linkedin": "Keep relationship history with your team.\n\nCareMetric Intel''s Marketing Book keeps account notes, contacts, outreach and follow-ups organized in one workspace. This feature demonstration uses a fictional account, with the demonstration label retained.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial: https://www.caremetricintel.com/", "instagram": "Keep relationship history with your team.\n\nCareMetric Intel''s Marketing Book keeps account notes, contacts, outreach and follow-ups organized in one workspace. This feature demonstration uses a fictional account, with the demonstration label retained.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial at the website shown in the video."}'::jsonb,'2026-12-09T15:00:00+00:00'::timestamptz),
(3,5,'20d54e5211bc63d708c97b976da1328da98367da6256c5c1516dbbe8aeb4d931','Connect recorded activity and results','{"facebook": "Keep outreach and recorded results in the same conversation.\n\nCareMetric Intel helps your team record outreach, follow-ups, referrals and admissions, then review what is in your records and plan next steps. The figures in this video are demonstration data\u2014not measured customer results.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial: https://www.caremetricintel.com/", "linkedin": "Keep outreach and recorded results in the same conversation.\n\nCareMetric Intel helps your team record outreach, follow-ups, referrals and admissions, then review what is in your records and plan next steps. The figures in this video are demonstration data\u2014not measured customer results.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial: https://www.caremetricintel.com/", "instagram": "Keep outreach and recorded results in the same conversation.\n\nCareMetric Intel helps your team record outreach, follow-ups, referrals and admissions, then review what is in your records and plan next steps. The figures in this video are demonstration data\u2014not measured customer results.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial at the website shown in the video."}'::jsonb,'2026-12-11T15:00:00+00:00'::timestamptz),
(6,6,'aa5e48c7099dd9303262d42f384bcc5abe9fdb9d2e03e3031e80ca61d014c704','Give your marketing team a clear plan','{"facebook": "Give your marketing team a clear view of the week.\n\nReview recorded outreach, follow-ups and referrals in CareMetric Intel, then use that context to decide where to focus next. The team activity shown here is synthetic demonstration data.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial: https://www.caremetricintel.com/", "linkedin": "Give your marketing team a clear view of the week.\n\nReview recorded outreach, follow-ups and referrals in CareMetric Intel, then use that context to decide where to focus next. The team activity shown here is synthetic demonstration data.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial: https://www.caremetricintel.com/", "instagram": "Give your marketing team a clear view of the week.\n\nReview recorded outreach, follow-ups and referrals in CareMetric Intel, then use that context to decide where to focus next. The team activity shown here is synthetic demonstration data.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial at the website shown in the video."}'::jsonb,'2026-12-15T15:00:00+00:00'::timestamptz),
(5,7,'5c40f996c8d3614c0bccd0067b8e66326332908050658b385685324e0dadf76e','Bring context to performance reports','{"facebook": "Bring meaningful information to your next referral-partner conversation.\n\nPennsylvania public-source example: Penn Hospice, Inc., Cambria County (CCN 391776). See an actual Intel report with separately labelled family caregiver survey and Hospice Care Index measures. The HCI uses 2024\u20132025 claims; the survey window is not stated in this export. CareMetric analytics are not CMS publications or evidence of improved customer outcomes.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial: https://www.caremetricintel.com/", "linkedin": "Bring meaningful information to your next referral-partner conversation.\n\nPennsylvania public-source example: Penn Hospice, Inc., Cambria County (CCN 391776). See an actual Intel report with separately labelled family caregiver survey and Hospice Care Index measures. The HCI uses 2024\u20132025 claims; the survey window is not stated in this export. CareMetric analytics are not CMS publications or evidence of improved customer outcomes.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial: https://www.caremetricintel.com/", "instagram": "Bring meaningful information to your next referral-partner conversation.\n\nPennsylvania public-source example: Penn Hospice, Inc., Cambria County (CCN 391776). See an actual Intel report with separately labelled family caregiver survey and Hospice Care Index measures. The HCI uses 2024\u20132025 claims; the survey window is not stated in this export. CareMetric analytics are not CMS publications or evidence of improved customer outcomes.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial at the website shown in the video."}'::jsonb,'2026-12-17T15:00:00+00:00'::timestamptz),
(8,8,'9168b785f04ab1a333bb9216d8984f5f0311bd6f80dea5a3d8121d0fb4944c48','Research licensed senior care communities','{"facebook": "Add licensed senior care communities to your territory research.\n\nExplore available state licensing information, licensed bed capacity and potential professional referral partners in CareMetric Intel. Personal care homes and assisted living remain distinct. The examples shown are demonstration records; licensing coverage and available fields vary by source.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial: https://www.caremetricintel.com/", "linkedin": "Add licensed senior care communities to your territory research.\n\nExplore available state licensing information, licensed bed capacity and potential professional referral partners in CareMetric Intel. Personal care homes and assisted living remain distinct. The examples shown are demonstration records; licensing coverage and available fields vary by source.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial: https://www.caremetricintel.com/", "instagram": "Add licensed senior care communities to your territory research.\n\nExplore available state licensing information, licensed bed capacity and potential professional referral partners in CareMetric Intel. Personal care homes and assisted living remain distinct. The examples shown are demonstration records; licensing coverage and available fields vary by source.\n\nFor home health, hospice, skilled nursing, personal care homes, and assisted living teams nationwide.\n\nStart your free 30-day trial at the website shown in the video."}'::jsonb,'2026-12-21T15:00:00+00:00'::timestamptz);

-- A successful read-only provider check is recorded only by the server role, never by browser RPC input.
create function private.intel_organic_destination_proof(p_actor uuid, p_destinations jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_row jsonb;
begin
  perform private.require_hub_app_server();
  if p_actor is null or jsonb_typeof(p_destinations) is distinct from 'array' or jsonb_array_length(p_destinations) not between 1 and 3 then
    raise exception 'Invalid destination verification.' using errcode = '22023';
  end if;
  for v_row in select value from jsonb_array_elements(p_destinations) loop
    if coalesce(v_row ->> 'platform','') not in ('facebook','instagram','linkedin') or v_row -> 'verified' is distinct from 'true'::jsonb
      or v_row ->> 'destinationId' is distinct from (case v_row ->> 'platform'
        when 'facebook' then '921764454357420' when 'instagram' then '17841480097789214' when 'linkedin' then '147049306' end) then
      raise exception 'Unverified Intel destination.' using errcode = '22023';
    end if;
  end loop;
  if (select count(distinct value ->> 'platform') from jsonb_array_elements(p_destinations)) <> jsonb_array_length(p_destinations) then
    raise exception 'Duplicate destinations.' using errcode = '22023';
  end if;
  delete from private.intel_organic_destination_proofs where consumed_at is null and expires_at < now() - interval '1 day';
  insert into private.intel_organic_destination_proofs(actor_id,destinations) values(p_actor,p_destinations) returning id into v_id;
  return v_id;
end; $$;
revoke all on function private.intel_organic_destination_proof(uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function private.intel_organic_destination_proof(uuid,jsonb) to hub_app_server;

create function hub.get_intel_organic_release() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform hub.authorize_app_admin();
  return jsonb_build_object(
    'agentStatus',(select status from private.agents where key = 'social_manager'),
    'assets', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'episode',c.episode,'platform',a.platform,
      'title',a.headline,'sha256',f.sha256,'scope',a.intel_video_scope,'status',a.status,'placement',a.placement) order by c.sequence,a.platform,a.id)
      from private.creative_assets a join private.creative_files f on f.asset_id=a.id
      join private.intel_organic_release_catalog c on c.sha256=f.sha256
      where a.status in ('approved','live') and private.intel_video_organic_allowed(a.id)
        and a.width=1080 and a.height=1920 and a.placement in ('meta.video_vertical','linkedin.video_vertical')), '[]'::jsonb),
    'actions', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'episode',r.episode,'platform',r.platform,
      'destinationId',r.destination_id,'assetId',r.asset_id,'sha256',r.sha256,'status',a.status,
      'message',a.input->>'message','scheduledFor',a.input->>'scheduledFor','expiresAt',a.expires_at,
      'result',a.result,'decidedAt',a.decided_at,'executedAt',a.executed_at) order by c.sequence,r.platform)
      from private.intel_organic_release_items r join private.agent_actions a on a.id=r.action_id
      join private.intel_organic_release_catalog c on c.episode=r.episode), '[]'::jsonb));
end; $$;
revoke all on function hub.get_intel_organic_release() from public, anon, service_role, hub_app_server;
grant execute on function hub.get_intel_organic_release() to authenticated;

create function hub.prepare_intel_organic_release(p_assets jsonb, p_proof uuid, p_origin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor jsonb; v_proof private.intel_organic_destination_proofs%rowtype;
  v_row jsonb; v_catalog private.intel_organic_release_catalog%rowtype; v_asset private.creative_assets%rowtype;
  v_existing private.intel_organic_release_items%rowtype; v_platform text; v_destination text; v_at timestamptz;
  v_input jsonb; v_action uuid; v_created integer := 0;
begin
  v_actor := hub.authorize_app_command();
  if p_origin is null or p_origin not in ('https://help.caremetric.ai','https://support-hub-web-production.up.railway.app')
    or jsonb_typeof(p_assets) is distinct from 'array' or jsonb_array_length(p_assets) not in (8,16,24) then
    raise exception 'Select the eight release videos for each destination.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('intel-organic-release:2026-12',0));
  select * into v_proof from private.intel_organic_destination_proofs where id=p_proof for update;
  if not found or v_proof.actor_id is distinct from (v_actor->>'user_id')::uuid or v_proof.expires_at <= now() or v_proof.consumed_at is not null then
    raise exception 'Refresh destination verification before preparing this release.' using errcode='55000';
  end if;
  if jsonb_array_length(p_assets) <> 8 * jsonb_array_length(v_proof.destinations)
    or (select count(distinct (value->>'episode',value->>'platform')) from jsonb_array_elements(p_assets)) <> jsonb_array_length(p_assets) then
    raise exception 'Each episode needs one exact video per verified destination.' using errcode='22023';
  end if;
  if not exists(select 1 from private.agents where key='social_manager' and status='active') then
    raise exception 'Resume the Social Media Manager before preparing this release.' using errcode='55000';
  end if;
  for v_row in select value from jsonb_array_elements(p_assets) loop
    if jsonb_typeof(v_row) is distinct from 'object' or (select count(*) from jsonb_object_keys(v_row)) <> 3
      or not (v_row ?& array['episode','platform','assetId']) or coalesce(v_row->>'episode','') !~ '^[1-8]$'
      or coalesce(v_row->>'assetId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid release selection.' using errcode='22023';
    end if;
    v_platform := v_row->>'platform';
    select d->>'destinationId' into v_destination from jsonb_array_elements(v_proof.destinations) d where d->>'platform'=v_platform;
    if v_destination is null then raise exception 'Unverified destination.' using errcode='22023'; end if;
    select * into strict v_catalog from private.intel_organic_release_catalog where episode=(v_row->>'episode')::integer;
    select * into v_asset from private.creative_assets where id=(v_row->>'assetId')::uuid for share;
    if not found or v_asset.product <> 'caremetric-intel' or v_asset.kind <> 'video' or v_asset.status not in ('approved','live')
      or v_asset.public_token is null or v_asset.width <> 1080 or v_asset.height <> 1920
      or v_asset.platform is distinct from (case when v_platform='linkedin' then 'linkedin' else 'meta' end)
      or v_asset.placement is distinct from (case when v_platform='linkedin' then 'linkedin.video_vertical' else 'meta.video_vertical' end)
      or not private.intel_video_organic_allowed(v_asset.id)
      or v_asset.intel_video_sha256 is distinct from v_catalog.sha256
      or not exists(select 1 from private.creative_files f where f.asset_id=v_asset.id and f.sha256=v_catalog.sha256
        and f.sha256=encode(sha256(f.bytes),'hex') and f.content_type='video/mp4' and f.phi_free_attested) then
      raise exception 'A selected video does not match the approved all-markets release file.' using errcode='55000';
    end if;
    select * into v_existing from private.intel_organic_release_items
      where episode=v_catalog.episode and platform=v_platform and destination_id=v_destination;
    if found then
      if v_existing.asset_id is distinct from v_asset.id or v_existing.sha256 is distinct from v_catalog.sha256 then
        raise exception 'This release slot already belongs to another exact asset.' using errcode='40001';
      end if;
      continue;
    end if;
    -- An older or uncertain attempt with these same bytes is not reposted through a new action.
    if exists(select 1 from private.agent_actions a join private.creative_files f on f.asset_id::text=a.input->>'creativeAssetId'
      where a.kind='social.post' and a.input->>'platform'=v_platform and f.sha256=v_catalog.sha256
        and a.status not in ('rejected','expired')) then
      raise exception 'This video already has a post or an unresolved publishing attempt on that platform. Review its existing action.' using errcode='55000';
    end if;
    v_at := coalesce(v_catalog.scheduled_for,now());
    if v_at < now()-interval '5 minutes' or v_at > now()+interval '30 days' then
      raise exception 'The release date needs review. No past episode is moved into an immediate batch.' using errcode='55000';
    end if;
    v_input := jsonb_build_object('platform',v_platform,'product','caremetric-intel','pillar','capability',
      'message',v_catalog.messages->>v_platform,'link',null,'imageUrl',null,'scheduledFor',v_at,
      'videoUrl',p_origin||'/api/creative/a/'||v_asset.public_token||'.mp4','creativeAssetId',v_asset.id,
      'videoScope','all_markets','creativeSha256',v_catalog.sha256,'destinationId',v_destination,
      'organicRelease','intel-features-2026-12','releaseEpisode',v_catalog.episode);
    insert into private.agent_actions(agent_key,kind,target_kind,target_id,preview,input,status,not_before,expires_at)
    values('social_manager','social.post','social_post','intel-features-2026-12:'||v_platform||':'||v_destination||':'||v_catalog.episode,
      v_catalog.title||E'\nDestination: '||v_platform||' '||v_destination||E'\nAll five Intel markets. Publish: '||v_at::text
      ||E'\nVideo SHA256: '||v_catalog.sha256||E'\n\n'||(v_catalog.messages->>v_platform),v_input,'proposed',v_at,v_at+interval '2 days') returning id into v_action;
    insert into private.intel_organic_release_items(episode,platform,destination_id,asset_id,sha256,action_id,input_sha256,actor_id,proof_id)
    values(v_catalog.episode,v_platform,v_destination,v_asset.id,v_catalog.sha256,v_action,
      encode(sha256(convert_to(v_input::text,'UTF8')),'hex'),(v_actor->>'user_id')::uuid,p_proof);
    insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
    values((v_actor->>'user_id')::uuid,'social.release.proposed','agent_action',v_action,
      jsonb_build_object('release','intel-features-2026-12','episode',v_catalog.episode,'platform',v_platform,'destinationId',v_destination,
        'assetId',v_asset.id,'sha256',v_catalog.sha256,'scope','all_markets','scheduledFor',v_at));
    v_created := v_created+1;
  end loop;
  update private.intel_organic_destination_proofs set consumed_at=now() where id=p_proof;
  return jsonb_build_object('created',v_created,'actions',hub.get_intel_organic_release()->'actions');
end; $$;
revoke all on function hub.prepare_intel_organic_release(jsonb,uuid,text) from public, anon, service_role, hub_app_server;
grant execute on function hub.prepare_intel_organic_release(jsonb,uuid,text) to authenticated;

-- Re-read the immutable ledger, actual file bytes, decision, time and agent state immediately before publishing.
create function private.intel_organic_release_check(p_action uuid,p_execution integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare a private.agent_actions%rowtype; r private.intel_organic_release_items%rowtype;
begin
  perform private.require_hub_app_server();
  select * into a from private.agent_actions where id=p_action;
  select * into r from private.intel_organic_release_items where action_id=p_action;
  if not found or a.kind is distinct from 'social.post' or a.agent_key is distinct from 'social_manager'
    or a.status is distinct from 'executing' or a.executions is distinct from p_execution or a.decided_by is null
    or a.expires_at <= now() or (a.input->>'scheduledFor')::timestamptz > now()
    or r.input_sha256 is distinct from encode(sha256(convert_to(a.input::text,'UTF8')),'hex')
    or not private.intel_video_organic_allowed(r.asset_id)
    or not exists(select 1 from private.creative_assets ca join private.creative_files f on f.asset_id=ca.id
      where ca.id=r.asset_id and ca.status in ('approved','live') and ca.intel_video_sha256=r.sha256
        and f.sha256=r.sha256 and f.sha256=encode(sha256(f.bytes),'hex')) then
    raise exception 'The approved release, file or publishing window changed.' using errcode='55000';
  end if;
  return jsonb_build_object('ready',exists(select 1 from private.agents where key='social_manager' and status='active'),
    'destinationId',r.destination_id,'platform',r.platform,'sha256',r.sha256);
end; $$;
revoke all on function private.intel_organic_release_check(uuid,integer) from public, anon, authenticated, service_role;
grant execute on function private.intel_organic_release_check(uuid,integer) to hub_app_server;

-- Reserve these eight files for their exact owner release, including before preparation.
create or replace function private.creative_approved(p_product text, p_platform text, p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'token', a.public_token, 'product', a.product, 'platform', a.platform,
      'placement', a.placement, 'kind', a.kind, 'width', a.width, 'height', a.height, 'contentType', a.content_type, 'headline', a.headline,
      'primaryText', a.primary_text, 'description', a.description, 'cta', a.cta, 'landingUrl', a.landing_url, 'altText', a.alt_text,
      'hookType', a.hook_type, 'layout', a.layout, 'overlay', a.overlay, 'videoScope', a.intel_video_scope) order by a.approved_at)
    from (select * from private.creative_assets where status = 'approved' and product = p_product and platform = p_platform
          and (product <> 'caremetric-intel' or kind <> 'video' or private.intel_video_organic_allowed(id))
          and not exists(select 1 from private.intel_organic_release_catalog c where c.sha256=creative_assets.intel_video_sha256)
          -- The imported website master is reserved for website and the separately reviewed fixed paid flight.
          and intel_video_sha256 is distinct from '6fecde562eac35074c882c509c15c14251f4f22f3bf71c5cbda832cc4b73b3ee'
          order by approved_at limit least(greatest(coalesce(p_limit, 5), 1), 20)) a), '[]'::jsonb);
end;
$$;


-- Capability declaration only after the owner and server operations exist.
do $$
declare contract jsonb := hub.get_backend_contract(); feature constant text := 'platform.agents.intel-organic-release.v1'; operation text; actor text; relation text;
begin
  foreach relation in array array['private.intel_organic_release_catalog','private.intel_organic_destination_proofs','private.intel_organic_release_items'] loop
    if not (select relrowsecurity from pg_class where oid=relation::regclass)
      or exists(select 1 from pg_policies where schemaname='private' and tablename=split_part(relation,'.',2)) then
      raise exception 'Organic release records must remain private.' using errcode='55000';
    end if;
    foreach actor in array array['anon','authenticated','service_role','hub_app_server'] loop
      if has_table_privilege(actor,relation,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') then
        raise exception 'Organic release tables are not directly accessible.' using errcode='55000';
      end if;
    end loop;
  end loop;
  foreach operation in array array['private.intel_organic_destination_proof(uuid,jsonb)','private.intel_organic_release_check(uuid,integer)'] loop
    if not (select prosecdef and coalesce(proconfig @> array['search_path=""'],false) from pg_proc where oid=operation::regprocedure)
      or not has_function_privilege('hub_app_server',operation,'EXECUTE')
      or position('private.require_hub_app_server()' in pg_get_functiondef(operation::regprocedure))=0 then
      raise exception 'Organic verification must use the fenced server boundary.' using errcode='55000';
    end if;
    foreach actor in array array['anon','authenticated','service_role'] loop
      if has_function_privilege(actor,operation,'EXECUTE') then raise exception 'Organic verification is server-only.' using errcode='55000'; end if;
    end loop;
  end loop;
  if position('hub.authorize_app_command()' in pg_get_functiondef('hub.prepare_intel_organic_release(jsonb,uuid,text)'::regprocedure))=0
    or position('hub.authorize_app_admin()' in pg_get_functiondef('hub.get_intel_organic_release()'::regprocedure))=0 then
    raise exception 'Owner release operations must authorize the current session.' using errcode='55000';
  end if;
  if not (contract->'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract,'{features}',(contract->'features')||to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select '||quote_literal(contract::text)||'::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
