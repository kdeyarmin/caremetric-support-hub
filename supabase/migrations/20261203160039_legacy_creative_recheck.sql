-- Recheck untouched internal PNGs left in the old warning queue after compliance .5.
-- The application reviews the existing bytes again. This operation never approves, publishes,
-- creates a public token, changes an owner's decision, or changes the artwork.
set local lock_timeout = '10s';

create function private.creative_legacy_review_matches(
  a private.creative_assets, x private.agent_actions, b private.creative_briefs, f private.creative_files
) returns boolean language sql stable set search_path = '' as $$
  select coalesce(a.status = 'proposed' and a.provider = 'internal' and a.kind = 'static'
    and a.content_type = 'image/png' and a.public_token is null and b.id = a.brief_id and b.source <> 'upload'
    and a.compliance ->> 'version' = 'creative-compliance.4' and a.compliance ->> 'verdict' = 'warn'
    and jsonb_typeof(a.compliance -> 'reasons') = 'array'
    and jsonb_array_length(case when jsonb_typeof(a.compliance -> 'reasons') = 'array'
      then a.compliance -> 'reasons' else '[]'::jsonb end) > 0
    and not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(a.compliance -> 'reasons') = 'array'
      then a.compliance -> 'reasons' else '[]'::jsonb end) r
      where coalesce(r ->> 'level', '') not in ('warn', 'note')
        or coalesce(r ->> 'rule', '') not in ('platform', 'text_heavy', 'brand_deviation', 'vision_note'))
    and x.id = a.action_id and x.agent_key = 'creative_director' and x.kind = 'creative.asset_review'
    and x.target_kind = 'creative_asset' and x.target_id = a.id::text and x.status = 'proposed'
    and x.decided_by is null and x.decided_at is null and x.expires_at > now()
    and f.asset_id = a.id and f.kind = 'asset' and f.content_type = 'image/png'
    and octet_length(f.bytes) between 24 and 5242880 and a.file_bytes = octet_length(f.bytes)
    and substring(f.bytes from 1 for 8) = '\x89504e470d0a1a0a'::bytea
    and f.sha256 = encode(sha256(f.bytes), 'hex'), false);
$$;
revoke all on function private.creative_legacy_review_matches(private.creative_assets,private.agent_actions,private.creative_briefs,private.creative_files)
  from public,anon,authenticated,service_role,hub_app_server;

create function private.creative_legacy_reviews(p_limit integer,p_products text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  if p_limit is null or p_limit not between 1 and 5 then
    raise exception 'Choose one to five legacy creative reviews.' using errcode = '22023';
  end if;
  if not exists (select 1 from private.agents g where g.key = 'creative_director'
      and g.status = 'active' and g.autonomy = 'act' and coalesce(g.config -> 'auto_approve_kinds', '[]'::jsonb) ? 'creative.asset')
    or not exists (select 1 from private.agent_autonomy_steps s where s.category = 'creative_assets' and s.status = 'automatic')
    or not exists (select 1 from private.hub_settings s where s.key = 'creative.enabled' and s.value = 'true'::jsonb)
    or not exists (select 1 from private.hub_settings s where s.key = 'creative.vision_review' and s.value = 'true'::jsonb) then
    return '[]'::jsonb;
  end if;
  return coalesce((select jsonb_agg(q.payload order by q.created_at, q.id) from (
    select a.id, a.created_at, private.creative_asset_json(a) || jsonb_build_object(
      'offerCode', b.offer_code, 'audience', b.audience, 'brandKit', private.creative_brand_kit_json(k),
      'fileBase64', encode(f.bytes, 'base64'), 'fileSha256', f.sha256) as payload
    from private.creative_assets a join private.agent_actions x on x.id = a.action_id
    join private.creative_briefs b on b.id = a.brief_id join private.creative_files f on f.asset_id = a.id
    join private.brand_kits k on k.product = a.product
    where a.status = 'proposed' and a.product = any(coalesce(p_products,array[]::text[]))
      and exists (select 1 from private.marketing_products m where m.product = a.product and m.marketed)
      and private.creative_legacy_review_matches(a,x,b,f)
    order by a.created_at,a.id limit p_limit
  ) q), '[]'::jsonb);
end;
$$;

create function private.creative_legacy_review_finish(
  p_asset uuid,p_action uuid,p_updated_at timestamptz,p_sha256 text,p_compliance jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a private.creative_assets%rowtype;
  x private.agent_actions%rowtype;
  b private.creative_briefs%rowtype;
  f private.creative_files%rowtype;
  g private.agents%rowtype;
  minimum integer := 3;
  next_status text;
begin
  perform private.require_hub_app_server();
  if p_asset is null or p_action is null or p_updated_at is null or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_compliance) is distinct from 'object' or pg_column_size(p_compliance) > 8192
    or p_compliance ->> 'version' is distinct from 'creative-compliance.5'
    or coalesce(p_compliance ->> 'verdict','') not in ('pass','block')
    or jsonb_typeof(p_compliance -> 'reasons') is distinct from 'array' then
    raise exception 'A current creative review and its original snapshot are required.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_compliance -> 'reasons') r
      where coalesce(r ->> 'level','') not in ('note','block') or coalesce(r ->> 'rule','') = '')
    or ((p_compliance ->> 'verdict' = 'block') is distinct from
      exists (select 1 from jsonb_array_elements(p_compliance -> 'reasons') r where r ->> 'level' = 'block')) then
    raise exception 'The review verdict must agree with its findings.' using errcode = '22023';
  end if;
  -- Same order as normal execution and owner decisions: action, then its asset.
  select * into x from private.agent_actions where id = p_action for update;
  select * into a from private.creative_assets where id = p_asset for update;
  if a.id is null or x.id is null or a.updated_at is distinct from p_updated_at or a.action_id is distinct from p_action then
    return jsonb_build_object('changed',false,'reason','changed');
  end if;
  select * into b from private.creative_briefs where id = a.brief_id for share;
  select * into f from private.creative_files where asset_id = a.id for share;
  if f.sha256 is distinct from p_sha256 or not private.creative_legacy_review_matches(a,x,b,f) then
    return jsonb_build_object('changed',false,'reason','changed');
  end if;
  select * into g from private.agents where key = 'creative_director' for share;
  if g.status is distinct from 'active' or g.autonomy is distinct from 'act'
    or not coalesce(g.config -> 'auto_approve_kinds', '[]'::jsonb) ? 'creative.asset'
    or not exists (select 1 from private.agent_autonomy_steps s where s.category = 'creative_assets' and s.status = 'automatic')
    or not exists (select 1 from private.hub_settings s where s.key = 'creative.enabled' and s.value = 'true'::jsonb)
    or not exists (select 1 from private.hub_settings s where s.key = 'creative.vision_review' and s.value = 'true'::jsonb)
    or not exists (select 1 from private.marketing_products m where m.product = a.product and m.marketed) then
    return jsonb_build_object('changed',false,'reason','automation_changed');
  end if;
  select case when s.value #>> '{}' ~ '^[1-5]$' then (s.value #>> '{}')::integer else 3 end into minimum
    from private.hub_settings s where s.key = 'creative.vision_min_score';
  minimum := coalesce(minimum,3);
  if p_compliance ->> 'verdict' = 'pass' and (
    p_compliance -> 'review' ->> 'version' is distinct from 'creative-vision.2'
    or coalesce(p_compliance -> 'review' ->> 'score','') !~ '^[1-5]$'
    or jsonb_typeof(p_compliance -> 'review' -> 'defects') is distinct from 'array') then
    raise exception 'Passing requires a fresh complete image review.' using errcode = '22023';
  end if;
  if p_compliance ->> 'verdict' = 'pass' and (p_compliance -> 'review' ->> 'score')::integer < minimum then
    return jsonb_build_object('changed',false,'reason','review_threshold_changed');
  end if;
  -- Apply vision.mjs's hard-defect rule independently before releasing a passing image.
  if p_compliance ->> 'verdict' = 'pass' and exists (
    select 1 from jsonb_array_elements(p_compliance -> 'review' -> 'defects') d
    where coalesce(d ->> 'element','other') not in ('logo','site_address','background')
      and (d ->> 'kind' in ('text_cut_off','text_overlap','garbled_text','broken_image')
        or (d ->> 'kind' in ('text_unreadable','figure_mismatch')
          and coalesce(d ->> 'element','other') in ('headline','kicker','body','stat','checklist','cta','other')))
  ) then
    raise exception 'An image with a hard visual defect cannot pass.' using errcode = '22023';
  end if;
  next_status := case when p_compliance ->> 'verdict' = 'pass' then 'ready' else 'blocked' end;
  update private.agent_actions set status = 'rejected', updated_at = now(),
    decision_note = 'Superseded by a fresh image and compliance review; no owner decision was recorded.',
    result = jsonb_build_object('superseded','creative_legacy_recheck','assetId',a.id,'fileSha256',p_sha256,
      'previousCompliance',a.compliance,'verdict',p_compliance ->> 'verdict')
    where id = x.id;
  -- The status trigger rejects the old asset alongside the old proposal. Reopen only this exact,
  -- newly reviewed snapshot; blocked images remain unavailable, and the normal proposer handles ready ones.
  update private.creative_assets set status = next_status, compliance = p_compliance, action_id = null, updated_at = now()
    where id = a.id;
  insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
  values(null,'creative.legacy_rechecked','agent',a.id,jsonb_build_object('actionId',x.id,'fileSha256',p_sha256,
    'previousVersion',a.compliance ->> 'version','version',p_compliance ->> 'version',
    'reviewScore',p_compliance -> 'review' -> 'score','from','proposed','to',next_status));
  return jsonb_build_object('changed',true,'status',next_status,'assetId',a.id);
end;
$$;
revoke all on function private.creative_legacy_reviews(integer,text[]),private.creative_legacy_review_finish(uuid,uuid,timestamptz,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function private.creative_legacy_reviews(integer,text[]),private.creative_legacy_review_finish(uuid,uuid,timestamptz,text,jsonb) to hub_app_server;

-- Advertise the bounded legacy creative recheck capability only after its guarded operations exist.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.creative-legacy-recheck.v1';
  fn text;
begin
  if not coalesce((contract -> 'features') ? 'platform.agents.creative.v1',false) then
    raise exception 'Apply the Creative Director contract first.' using errcode = '55000';
  end if;
  foreach fn in array array['private.creative_legacy_reviews(integer,text[])','private.creative_legacy_review_finish(uuid,uuid,timestamptz,text,jsonb)'] loop
    if to_regprocedure(fn) is null or not has_function_privilege('hub_app_server',fn,'execute')
      or exists (select 1 from unnest(array['anon','authenticated','service_role']) r where has_function_privilege(r,fn,'execute'))
      or position('private.require_hub_app_server()' in pg_get_functiondef(fn::regprocedure)) = 0
      or not exists (select 1 from pg_proc p where p.oid = fn::regprocedure and p.prosecdef and p.proconfig @> array['search_path=""']) then
      raise exception 'Legacy rechecks must remain server-only.' using errcode = '55000';
    end if;
  end loop;
  if position('a.updated_at is distinct from p_updated_at' in pg_get_functiondef('private.creative_legacy_review_finish(uuid,uuid,timestamptz,text,jsonb)'::regprocedure)) = 0
    or position('f.sha256 is distinct from p_sha256' in pg_get_functiondef('private.creative_legacy_review_finish(uuid,uuid,timestamptz,text,jsonb)'::regprocedure)) = 0
    or position('review_threshold_changed' in pg_get_functiondef('private.creative_legacy_review_finish(uuid,uuid,timestamptz,text,jsonb)'::regprocedure)) = 0 then
    raise exception 'Legacy rechecks require snapshot, file and live score guards.' using errcode = '55000';
  end if;
  if not (contract -> 'features') ? feature then
    contract := jsonb_set(contract,'{features}',(contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end;
$$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon,authenticated;
