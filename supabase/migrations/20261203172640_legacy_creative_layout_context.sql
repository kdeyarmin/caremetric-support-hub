-- The first legacy review omitted layout-generated supporting text from the vision prompt.
-- Retry only the resulting, still-unchanged system blocks whose sole hard defect was a figure
-- mismatch. Never reopen a human rejection, an unrelated blocked image, or a low-scoring image.
-- A new review must identify the corrected context and the exact original image bytes.
set local lock_timeout = '10s';

create function private.creative_legacy_context_matches(
  a private.creative_assets,x private.agent_actions,b private.creative_briefs,f private.creative_files
) returns boolean language sql stable set search_path = '' as $$
  select coalesce(a.status='blocked' and a.action_id is null and a.public_token is null
    and a.provider='internal' and a.kind='static' and a.content_type='image/png'
    and b.id=a.brief_id and b.source<>'upload'
    and a.compliance->>'version'='creative-compliance.5' and a.compliance->>'verdict'='block'
    and a.compliance->'review'->>'version'='creative-vision.2'
    and a.compliance->'review'->>'contextVersion' is null
    and case when a.compliance->'review'->>'score' ~ '^[1-5]$' then (a.compliance->'review'->>'score')::integer else 0 end
      >= coalesce((select case when s.value #>> '{}' ~ '^[1-5]$' then (s.value #>> '{}')::integer else 3 end
        from private.hub_settings s where s.key='creative.vision_min_score'),3)
    and jsonb_typeof(a.compliance->'reasons')='array'
    and exists(select 1 from jsonb_array_elements(case when jsonb_typeof(a.compliance->'reasons')='array'
      then a.compliance->'reasons' else '[]'::jsonb end) r where r->>'level'='block' and r->>'rule'='vision_defect')
    and not exists(select 1 from jsonb_array_elements(case when jsonb_typeof(a.compliance->'reasons')='array'
      then a.compliance->'reasons' else '[]'::jsonb end) r where coalesce(r->>'level','') not in ('block','note')
        or (r->>'level'='block' and r->>'rule' is distinct from 'vision_defect'))
    and jsonb_typeof(a.compliance->'review'->'defects')='array'
    and exists(select 1 from jsonb_array_elements(case when jsonb_typeof(a.compliance->'review'->'defects')='array'
      then a.compliance->'review'->'defects' else '[]'::jsonb end) d where d->>'kind'='figure_mismatch'
        and coalesce(d->>'element','other') in ('headline','kicker','body','stat','checklist','cta','other'))
    and not exists(select 1 from jsonb_array_elements(case when jsonb_typeof(a.compliance->'review'->'defects')='array'
      then a.compliance->'review'->'defects' else '[]'::jsonb end) d
      where d->>'kind' is distinct from 'figure_mismatch'
        or coalesce(d->>'element','other') not in ('headline','kicker','body','stat','checklist','cta','source','logo','site_address','background','other'))
    and x.agent_key='creative_director' and x.kind='creative.asset_review' and x.target_kind='creative_asset'
    and x.target_id=a.id::text and x.status='rejected' and x.decided_by is null and x.decided_at is null
    and x.expires_at>now() and x.updated_at=a.updated_at
    and x.result->>'superseded'='creative_legacy_recheck' and x.result->>'verdict'='block'
    and x.result->>'assetId'=a.id::text and x.result->>'fileSha256'=f.sha256
    and x.result->'previousCompliance'->>'version'='creative-compliance.4'
    and x.result->'previousCompliance'->>'verdict'='warn'
    and jsonb_typeof(x.result->'previousCompliance'->'reasons')='array'
    and jsonb_array_length(case when jsonb_typeof(x.result->'previousCompliance'->'reasons')='array'
      then x.result->'previousCompliance'->'reasons' else '[]'::jsonb end)>0
    and not exists(select 1 from jsonb_array_elements(case when jsonb_typeof(x.result->'previousCompliance'->'reasons')='array'
      then x.result->'previousCompliance'->'reasons' else '[]'::jsonb end) r where coalesce(r->>'level','') not in ('warn','note')
        or coalesce(r->>'rule','') not in ('platform','text_heavy','brand_deviation','vision_note'))
    and f.asset_id=a.id and f.kind='asset' and f.content_type='image/png'
    and octet_length(f.bytes) between 24 and 5242880 and a.file_bytes=octet_length(f.bytes)
    and substring(f.bytes from 1 for 8)='\x89504e470d0a1a0a'::bytea and f.sha256=encode(sha256(f.bytes),'hex')
    and exists(select 1 from private.audit_events e where e.action='creative.legacy_rechecked' and e.entity_id=a.id
      and e.actor_id is null and e.created_at=a.updated_at and e.metadata->>'actionId'=x.id::text
      and e.metadata->>'fileSha256'=f.sha256 and e.metadata->>'from'='proposed' and e.metadata->>'to'='blocked'
      and e.metadata->>'previousVersion'='creative-compliance.4' and e.metadata->>'version'='creative-compliance.5'
      and e.metadata->'reviewScore'=a.compliance->'review'->'score'
      and not exists(select 1 from private.audit_events later where later.entity_id=a.id
        and later.action in ('creative.legacy_rechecked','creative.legacy_context_rechecked') and later.id>e.id)),false);
$$;
revoke all on function private.creative_legacy_context_matches(private.creative_assets,private.agent_actions,private.creative_briefs,private.creative_files)
  from public,anon,authenticated,service_role,hub_app_server;

-- Cool down only an unchanged deferred snapshot, while rotating retries behind untouched work.
create index audit_events_legacy_deferred on private.audit_events(entity_id,created_at desc)
  where action='creative.legacy_deferred';

create or replace function private.creative_legacy_reviews(p_limit integer,p_products text[]) returns jsonb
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
  return coalesce((select jsonb_agg(q.payload order by q.last_deferred_at nulls first,q.created_at,q.id) from (
    select a.id,a.created_at,d.last_deferred_at,private.creative_asset_json(a) || jsonb_build_object(
      'offerCode', b.offer_code, 'audience', b.audience, 'brandKit', private.creative_brand_kit_json(k),
      'fileBase64', encode(f.bytes, 'base64'), 'fileSha256', f.sha256, 'actionId',x.id,
      'legacyRecovery',a.status='blocked','previousCompliance',case when a.status='blocked' then x.result->'previousCompliance' end) as payload
    from private.creative_assets a join private.agent_actions x on x.id = a.action_id
      or (a.status='blocked' and x.target_id=a.id::text and x.kind='creative.asset_review' and x.status='rejected'
        and x.result->>'superseded'='creative_legacy_recheck')
    join private.creative_briefs b on b.id = a.brief_id join private.creative_files f on f.asset_id = a.id
    join private.brand_kits k on k.product = a.product
    left join lateral (select max(e.created_at) as last_deferred_at from private.audit_events e
      where e.action='creative.legacy_deferred' and e.entity_id=a.id and e.actor_id is null
        and e.metadata @> jsonb_build_object('actionId',x.id,'fileSha256',f.sha256,
          'assetUpdatedAtEpoch',extract(epoch from a.updated_at))) d on true
    where a.status in ('proposed','blocked') and a.product = any(coalesce(p_products,array[]::text[]))
      and exists (select 1 from private.marketing_products m where m.product = a.product and m.marketed)
      and (private.creative_legacy_review_matches(a,x,b,f) or private.creative_legacy_context_matches(a,x,b,f))
    and (d.last_deferred_at is null or d.last_deferred_at<=now()-interval '30 minutes')
    order by d.last_deferred_at nulls first,a.created_at,a.id limit p_limit
  ) q), '[]'::jsonb);
end;
$$;


create or replace function private.creative_legacy_review_finish(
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
  recovering boolean := false;
  source_audit bigint;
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
  -- A stale worker cannot persist a pass or a vision-only verdict from the old contextless prompt.
  -- Coded failures may still block safely without a vision call; they can never enter this recovery.
  if (p_compliance->>'verdict'='pass' or not exists(select 1 from jsonb_array_elements(p_compliance->'reasons') r
      where r->>'level'='block' and r->>'rule' not in ('vision_defect','vision_weak')))
    and (p_compliance->'review'->>'contextVersion' is distinct from 'legacy-drawn.1'
      or p_compliance->'review'->>'fileSha256' is distinct from p_sha256) then
    return jsonb_build_object('changed',false,'reason','review_context_required');
  end if;
  -- Same order as normal execution and owner decisions: action, then its asset.
  select * into x from private.agent_actions where id = p_action for update;
  select * into a from private.creative_assets where id = p_asset for update;
  if a.id is null or x.id is null or a.updated_at is distinct from p_updated_at then
    return jsonb_build_object('changed',false,'reason','changed');
  end if;
  select * into b from private.creative_briefs where id = a.brief_id for share;
  select * into f from private.creative_files where asset_id = a.id for share;
  recovering := private.creative_legacy_context_matches(a,x,b,f);
  if f.sha256 is distinct from p_sha256 or not (private.creative_legacy_review_matches(a,x,b,f) or recovering) then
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
  if not recovering then
  update private.agent_actions set status = 'rejected', updated_at = now(),
    decision_note = 'Superseded by a fresh image and compliance review; no owner decision was recorded.',
    result = jsonb_build_object('superseded','creative_legacy_recheck','assetId',a.id,'fileSha256',p_sha256,
      'previousCompliance',a.compliance,'verdict',p_compliance ->> 'verdict')
    where id = x.id;
  end if;
  -- The status trigger rejects the old asset alongside the old proposal. Reopen only this exact,
  -- newly reviewed snapshot; blocked images remain unavailable, and the normal proposer handles ready ones.
  update private.creative_assets set status = next_status, compliance = p_compliance, action_id = null, updated_at = now()
    where id = a.id;
  if recovering then
    select e.id into source_audit from private.audit_events e where e.entity_id=a.id
      and e.action='creative.legacy_rechecked' and e.created_at=a.updated_at
      and e.metadata->>'actionId'=x.id::text order by e.id desc limit 1;
    -- Preserve the original system decision and audit. Record only structured review metadata,
    -- with a hash of the complete prior review, not its free-text model commentary.
    insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
    values(null,'creative.legacy_context_rechecked','agent',a.id,jsonb_build_object('actionId',x.id,'sourceAuditId',source_audit,
      'fileSha256',p_sha256,'contextVersion',p_compliance->'review'->>'contextVersion',
      'previousComplianceSha256',encode(sha256(convert_to(a.compliance::text,'UTF8')),'hex'),
      'previousCompliance',jsonb_build_object('version',a.compliance->>'version','verdict',a.compliance->>'verdict',
        'reasons',(select jsonb_agg(jsonb_build_object('rule',r->>'rule','level',r->>'level')) from jsonb_array_elements(a.compliance->'reasons') r),
        'review',jsonb_build_object('score',a.compliance->'review'->'score',
          'defects',(select jsonb_agg(jsonb_build_object('kind',d->>'kind','element',d->>'element'))
            from jsonb_array_elements(a.compliance->'review'->'defects') d))),
      'version',p_compliance->>'version','reviewScore',p_compliance->'review'->'score','from','blocked','to',next_status));
  else
    insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
    values(null,'creative.legacy_rechecked','agent',a.id,jsonb_build_object('actionId',x.id,'fileSha256',p_sha256,
      'previousVersion',a.compliance ->> 'version','version',p_compliance ->> 'version',
      'reviewScore',p_compliance -> 'review' -> 'score','contextVersion',p_compliance->'review'->>'contextVersion','from','proposed','to',next_status));
  end if;
  return jsonb_build_object('changed',true,'status',next_status,'assetId',a.id);
end;
$$;
-- Deferral records a bounded retry, never a creative decision or a change to its source evidence.
create function private.creative_legacy_review_defer(
  p_asset uuid,p_action uuid,p_updated_at timestamptz,p_sha256 text,p_reason text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a private.creative_assets%rowtype;
  x private.agent_actions%rowtype;
  b private.creative_briefs%rowtype;
  f private.creative_files%rowtype;
  g private.agents%rowtype;
  last_deferred_at timestamptz;
begin
  perform private.require_hub_app_server();
  if p_asset is null or p_action is null or p_updated_at is null or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$'
    or coalesce(p_reason,'') not in ('not_legacy_review','file_unavailable','file_changed','layout_context_changed','layout_context_unavailable','image_too_large') then
    raise exception 'An unchanged legacy creative snapshot and an asset-specific retry reason are required.' using errcode='22023';
  end if;
  -- Serializes duplicate deferrals with owner decisions and fresh review completion.
  select * into x from private.agent_actions where id=p_action for update;
  select * into a from private.creative_assets where id=p_asset for update;
  if a.id is null or x.id is null or a.updated_at is distinct from p_updated_at then
    return jsonb_build_object('deferred',false,'reason','changed');
  end if;
  select * into b from private.creative_briefs where id=a.brief_id for share;
  select * into f from private.creative_files where asset_id=a.id for share;
  if f.sha256 is distinct from p_sha256
    or not (private.creative_legacy_review_matches(a,x,b,f) or private.creative_legacy_context_matches(a,x,b,f)) then
    return jsonb_build_object('deferred',false,'reason','changed');
  end if;
  select * into g from private.agents where key='creative_director' for share;
  if g.status is distinct from 'active' or g.autonomy is distinct from 'act'
    or not coalesce(g.config->'auto_approve_kinds','[]'::jsonb) ? 'creative.asset'
    or not exists(select 1 from private.agent_autonomy_steps t where t.category='creative_assets' and t.status='automatic')
    or not exists(select 1 from private.hub_settings t where t.key='creative.enabled' and t.value='true'::jsonb)
    or not exists(select 1 from private.hub_settings t where t.key='creative.vision_review' and t.value='true'::jsonb)
    or not exists(select 1 from private.marketing_products m where m.product=a.product and m.marketed) then
    return jsonb_build_object('deferred',false,'reason','automation_changed');
  end if;
  select max(e.created_at) into last_deferred_at from private.audit_events e
    where e.action='creative.legacy_deferred' and e.entity_id=a.id and e.actor_id is null
      and e.metadata @> jsonb_build_object('actionId',x.id,'fileSha256',f.sha256,
        'assetUpdatedAtEpoch',extract(epoch from a.updated_at));
  if last_deferred_at>now()-interval '30 minutes' then
    return jsonb_build_object('deferred',true,'alreadyDeferred',true,'retryAt',last_deferred_at+interval '30 minutes');
  end if;
  insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
    values(null,'creative.legacy_deferred','agent',a.id,jsonb_build_object('actionId',x.id,'fileSha256',f.sha256,
      'assetUpdatedAtEpoch',extract(epoch from a.updated_at),'reason',p_reason));
  return jsonb_build_object('deferred',true,'alreadyDeferred',false,'retryAt',now()+interval '30 minutes');
end;
$$;
revoke all on function private.creative_legacy_reviews(integer,text[]),private.creative_legacy_review_finish(uuid,uuid,timestamptz,text,jsonb),
  private.creative_legacy_review_defer(uuid,uuid,timestamptz,text,text)
  from public,anon,authenticated,service_role;
grant execute on function private.creative_legacy_reviews(integer,text[]),private.creative_legacy_review_finish(uuid,uuid,timestamptz,text,jsonb),
  private.creative_legacy_review_defer(uuid,uuid,timestamptz,text,text) to hub_app_server;

-- Advertise the corrected layout-context review capability only after its guarded operations exist.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.creative-legacy-recheck.v2';
  fn text;
begin
  if not coalesce((contract -> 'features') ? 'platform.agents.creative-legacy-recheck.v1',false) then
    raise exception 'Apply the Creative Director contract first.' using errcode = '55000';
  end if;
  foreach fn in array array['private.creative_legacy_reviews(integer,text[])','private.creative_legacy_review_finish(uuid,uuid,timestamptz,text,jsonb)',
    'private.creative_legacy_review_defer(uuid,uuid,timestamptz,text,text)'] loop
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
  if to_regprocedure('private.creative_legacy_context_matches(private.creative_assets,private.agent_actions,private.creative_briefs,private.creative_files)') is null
    or position('review_context_required' in pg_get_functiondef('private.creative_legacy_review_finish(uuid,uuid,timestamptz,text,jsonb)'::regprocedure))=0
    or position('creative.legacy_context_rechecked' in pg_get_functiondef('private.creative_legacy_review_finish(uuid,uuid,timestamptz,text,jsonb)'::regprocedure))=0
    or position('legacy-drawn.1' in pg_get_functiondef('private.creative_legacy_review_finish(uuid,uuid,timestamptz,text,jsonb)'::regprocedure))=0
    or position('private.creative_legacy_context_matches' in pg_get_functiondef('private.creative_legacy_reviews(integer,text[])'::regprocedure))=0 then
    raise exception 'Legacy context recovery requires exact provenance and a fresh image review.' using errcode='55000';
  end if;
  if position('creative.legacy_deferred' in pg_get_functiondef('private.creative_legacy_reviews(integer,text[])'::regprocedure))=0
    or position('d.last_deferred_at nulls first' in pg_get_functiondef('private.creative_legacy_reviews(integer,text[])'::regprocedure))=0
    or position('30 minutes' in pg_get_functiondef('private.creative_legacy_reviews(integer,text[])'::regprocedure))=0
    or position('assetUpdatedAtEpoch' in pg_get_functiondef('private.creative_legacy_reviews(integer,text[])'::regprocedure))=0
    or position('a.updated_at is distinct from p_updated_at' in pg_get_functiondef('private.creative_legacy_review_defer(uuid,uuid,timestamptz,text,text)'::regprocedure))=0
    or position('f.sha256 is distinct from p_sha256' in pg_get_functiondef('private.creative_legacy_review_defer(uuid,uuid,timestamptz,text,text)'::regprocedure))=0
    or position('private.creative_legacy_context_matches' in pg_get_functiondef('private.creative_legacy_review_defer(uuid,uuid,timestamptz,text,text)'::regprocedure))=0
    or position('automation_changed' in pg_get_functiondef('private.creative_legacy_review_defer(uuid,uuid,timestamptz,text,text)'::regprocedure))=0
    or position('alreadyDeferred' in pg_get_functiondef('private.creative_legacy_review_defer(uuid,uuid,timestamptz,text,text)'::regprocedure))=0 then
    raise exception 'Legacy retries require bounded, fair and snapshot-specific deferrals.' using errcode='55000';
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
