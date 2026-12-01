-- #368: unclassified and sector-specific Intel videos never enter broad organic distribution.
set local lock_timeout = '10s';

alter table private.creative_assets add column intel_video_scope text, add column intel_video_sha256 text;
alter table private.creative_assets add constraint creative_intel_video_scope_check check (
  (intel_video_scope is null and intel_video_sha256 is null) or
  (product = 'caremetric-intel' and kind = 'video' and intel_video_scope is not null
    and intel_video_scope in ('all_markets','home_health','hospice','skilled_nursing','personal_care','assisted_living')
    and intel_video_sha256 is not null and intel_video_sha256 ~ '^[0-9a-f]{64}$')
);
create function private.intel_video_organic_allowed(p_asset uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists(select 1 from private.creative_assets a join private.creative_files f on f.asset_id = a.id
    where a.id = p_asset and a.product = 'caremetric-intel' and a.kind = 'video'
      and a.intel_video_scope = 'all_markets' and f.content_type = 'video/mp4'
      and a.intel_video_sha256 = f.sha256 and f.phi_free_attested);
$$;
revoke all on function private.intel_video_organic_allowed(uuid) from public, anon, authenticated, service_role, hub_app_server;

create function private.creative_video_store_scoped(p_actor uuid, p_placements text[], p_label text, p_bytes bytea,
  p_duration numeric, p_width integer, p_height integer, p_attested boolean, p_request_key uuid, p_scope text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
  v_hash text;
  v_brief uuid;
  v_count integer;
begin
  if p_scope is null or p_scope not in ('all_markets','home_health','hospice','skilled_nursing','personal_care','assisted_living') then
    raise exception 'Choose the verified intended market for this Intel video.' using errcode = '22023';
  end if;
  if p_request_key is null then raise exception 'Invalid request key.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('intel-video:' || p_request_key::text, 0));
  v_result := private.creative_video_store(p_actor, 'caremetric-intel', p_placements, p_label, p_bytes,
    p_duration, p_width, p_height, p_attested, p_request_key);
  v_brief := (v_result ->> 'briefId')::uuid;
  v_hash := encode(sha256(p_bytes), 'hex');
  if (v_result ->> 'already')::boolean is false then
    update private.creative_assets set intel_video_scope = p_scope, intel_video_sha256 = v_hash
      where brief_id = v_brief and product = 'caremetric-intel' and kind = 'video';
  end if;
  select count(*) into v_count from private.creative_assets a join private.creative_files f on f.asset_id = a.id
    where a.brief_id = v_brief and a.product = 'caremetric-intel' and a.kind = 'video'
      and a.intel_video_scope = p_scope and a.intel_video_sha256 = v_hash and f.sha256 = v_hash
      and a.placement = any(p_placements) and a.headline = btrim(p_label)
      and a.width = p_width and a.height = p_height and a.duration_seconds = round(p_duration,2)
      and f.phi_free_attested;
  if v_count <> cardinality(p_placements) or v_count <> (select count(*) from private.creative_assets where brief_id = v_brief) then
    raise exception 'This request key belongs to a different video or audience.' using errcode = '22023';
  end if;
  if (v_result ->> 'already')::boolean is false then
    insert into private.audit_events(actor_id, action, entity_type, metadata)
    values (p_actor, 'creative.video_scope', 'agent', jsonb_build_object('briefId', v_brief, 'scope', p_scope, 'sha256', v_hash));
  end if;
  return v_result;
end;
$$;
revoke all on function private.creative_video_store_scoped(uuid,text[],text,bytea,numeric,integer,integer,boolean,uuid,text)
  from public, anon, authenticated, service_role, hub_app_server;
create function hub.add_scoped_creative_video(p_placements text[], p_label text, p_bytes bytea, p_duration numeric,
  p_width integer, p_height integer, p_attested boolean, p_request_key uuid, p_scope text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_actor jsonb;
begin
  v_actor := hub.authorize_app_command();
  return private.creative_video_store_scoped((v_actor ->> 'user_id')::uuid,p_placements,p_label,p_bytes,p_duration,p_width,p_height,
    p_attested,p_request_key,p_scope);
end;
$$;
revoke all on function hub.add_scoped_creative_video(text[],text,bytea,numeric,integer,integer,boolean,uuid,text) from public, anon, service_role, hub_app_server;
grant execute on function hub.add_scoped_creative_video(text[],text,bytea,numeric,integer,integer,boolean,uuid,text) to authenticated;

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
          order by approved_at limit least(greatest(coalesce(p_limit, 5), 1), 20)) a), '[]'::jsonb);
end;
$$;

create or replace function private.creative_live_assets(p_products text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'briefId', a.brief_id, 'product', a.product, 'platform', a.platform, 'placement', a.placement,
      'token', a.public_token, 'primaryText', a.primary_text, 'description', a.description, 'cta', a.cta, 'landingUrl', a.landing_url,
      'kind', a.kind, 'layout', a.layout, 'hookType', a.hook_type, 'lengthKey', a.length_key, 'status', a.status, 'headline', a.headline,
      'variantLabel', a.variant_label, 'approvedAt', a.approved_at, 'liveAt', a.live_at, 'liveRef', a.live_ref, 'performance', a.performance,
      'altText', a.alt_text, 'overlay', a.overlay, 'videoScope', a.intel_video_scope, 'videoSha256', a.intel_video_sha256) order by a.approved_at)
    from private.creative_assets a where a.status in ('approved', 'live') and a.product = any(coalesce(p_products, array['carebase', 'caremetric-intel']))), '[]'::jsonb);
end;
$$;

create or replace function private.social_video_stage(p_action uuid, p_execution integer, p_phase text, p_provider_id text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a private.agent_actions%rowtype;
  asset private.creative_assets%rowtype;
  v private.social_video_publications%rowtype;
begin
  perform private.require_hub_app_server();
  if p_execution is null or p_execution < 1 or p_phase is null or p_phase not in ('read','uploading','processing','publishing','published') then
    raise exception 'Invalid video transition' using errcode = '22023';
  end if;
  select * into a from private.agent_actions where id = p_action for update;
  if not found or a.kind <> 'social.post' or a.agent_key <> 'social_manager' or a.status <> 'executing' or a.executions <> p_execution then
    raise exception 'Video execution changed' using errcode = '55000';
  end if;
  if coalesce(a.input ->> 'platform','') not in ('facebook','instagram','linkedin') or coalesce(a.input ->> 'creativeAssetId','') !~ '^[0-9a-f-]{36}$' then
    raise exception 'Video asset missing' using errcode = '22023';
  end if;
  select * into asset from private.creative_assets where id = (a.input ->> 'creativeAssetId')::uuid for share;
  if not found or asset.kind <> 'video' or asset.content_type is distinct from 'video/mp4' or asset.status not in ('approved','live')
    or asset.product is distinct from a.input ->> 'product' or asset.public_token is null
    or asset.platform is distinct from (case when a.input ->> 'platform' = 'linkedin' then 'linkedin' else 'meta' end)
    or right(coalesce(a.input ->> 'videoUrl',''), 84) <> '/api/creative/a/' || asset.public_token || '.mp4' then
    raise exception 'Video asset changed' using errcode = '55000';
  end if;
  if asset.product = 'caremetric-intel' and not private.intel_video_organic_allowed(asset.id) then
    raise exception 'Intel video not verified for all-markets organic distribution' using errcode = '55000';
  end if;
  select * into v from private.social_video_publications where action_id = p_action for update;
  if p_phase = 'read' then
    if not found then return jsonb_build_object('phase','new'); end if;
  elsif p_phase = 'uploading' then
    if found then raise exception 'Upload already attempted' using errcode = '55000'; end if;
    insert into private.social_video_publications(action_id,phase,mutation_execution) values(p_action,'uploading',p_execution) returning * into v;
  elsif p_phase = 'processing' then
    if not found or v.phase <> 'uploading' or v.mutation_execution <> p_execution
      or p_provider_id is null or char_length(p_provider_id) not between 1 and 200 then
      raise exception 'Upload cannot be recorded' using errcode = '55000';
    end if;
    update private.social_video_publications set phase = 'processing', provider_id = p_provider_id, updated_at = now() where action_id = p_action returning * into v;
  elsif p_phase = 'publishing' then
    if not found or v.phase <> 'processing' then raise exception 'Publish already attempted' using errcode = '55000'; end if;
    update private.social_video_publications set phase = 'publishing', mutation_execution = p_execution, updated_at = now() where action_id = p_action returning * into v;
  elsif p_phase = 'published' then
    if not found or v.phase <> 'publishing' or v.mutation_execution <> p_execution
      or p_provider_id is null or char_length(p_provider_id) not between 1 and 200 then
      raise exception 'Publish cannot be recorded' using errcode = '55000';
    end if;
    update private.social_video_publications set phase = 'published', published_id = p_provider_id, updated_at = now() where action_id = p_action returning * into v;
  end if;
  return jsonb_build_object('phase',v.phase,'providerId',v.provider_id,'publishedId',v.published_id,'createdAt',v.created_at);
end;
$$;
revoke all on function private.social_video_stage(uuid,integer,text,text) from public, anon, authenticated, service_role;
grant execute on function private.social_video_stage(uuid,integer,text,text) to hub_app_server;
