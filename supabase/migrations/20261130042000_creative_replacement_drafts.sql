-- Owner-attested, externally rendered Intel replacement drafts. No approval, publication, retirement, or provider side effects.
-- The existing Creative Director picks up 'ready' assets and proposes a mandatory creative.asset_review for warnings.
set local lock_timeout = '10s';

create function private.creative_stage_replacements(p_actor uuid, p_rows jsonb, p_attested boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  old_asset private.creative_assets%rowtype;
  new_brief uuid;
  new_asset uuid;
  old_id uuid;
  file_data bytea;
  key text;
  result jsonb := '[]'::jsonb;
  is_video boolean;
  digest text;
  dest text;
  seen uuid[] := array[]::uuid[];
  total bigint := 0;
  existing_hash text;
  existing_status text;
begin
  if p_actor is null or p_attested is not true or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Owner attestation and a replacement package are required.' using errcode='22023';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 7 or pg_column_size(p_rows) > 8000000 then
    raise exception 'Choose up to seven replacements.' using errcode='22023';
  end if;
  -- Consistent lock order prevents concurrent imports of the same originals from duplicating records.
  for r in select value from jsonb_array_elements(p_rows) order by value->>'originalAssetId' loop
    old_id := (r->>'originalAssetId')::uuid;
    if old_id is null or old_id = any(seen) then raise exception 'Duplicate original asset.' using errcode='22023'; end if;
    seen := array_append(seen,old_id);
    select * into old_asset from private.creative_assets where id=old_id for update;
    if not found or old_asset.product <> 'caremetric-intel' or old_asset.platform <> 'meta'
       or old_asset.placement not in ('meta.feed_square','meta.feed_portrait','meta.story','meta.video_portrait')
       or old_asset.placement is distinct from r->>'placement'
       or old_asset.width is distinct from (r->>'width')::integer
       or old_asset.height is distinct from (r->>'height')::integer then
      raise exception 'Replacement does not match its original placement.' using errcode='22023';
    end if;
    is_video := old_asset.kind='video';
    if (r->>'contentType') is distinct from (case when is_video then 'video/mp4' else 'image/png' end)
      or r->>'sha256' is null or r->>'sha256' !~ '^[a-f0-9]{64}$'
      or r->>'data' is null or char_length(r->>'data') > 7000000 then
      raise exception 'Invalid replacement file.' using errcode='22023';
    end if;
    file_data := decode(r->>'data','base64');
    total := total + octet_length(file_data);
    digest := encode(sha256(file_data),'hex');
    if total > 5000000 or octet_length(file_data) < 45 or digest is distinct from r->>'sha256' then
      raise exception 'Replacement checksum or size does not match.' using errcode='22023';
    end if;
    if is_video then
      if substring(file_data from 5 for 4) <> '\x66747970'::bytea or coalesce((r->>'durationSeconds')::numeric,0) not between 13.9 and 15.1
        or coalesce(r->>'captions','') !~ '^WEBVTT[[:space:]]' then raise exception 'Invalid captioned 15-second MP4.' using errcode='22023'; end if;
    else
      if substring(file_data from 1 for 16) <> '\x89504e470d0a1a0a0000000d49484452'::bytea
        or (get_byte(file_data,16)::bigint*16777216+get_byte(file_data,17)*65536+get_byte(file_data,18)*256+get_byte(file_data,19)) <> old_asset.width
        or (get_byte(file_data,20)::bigint*16777216+get_byte(file_data,21)*65536+get_byte(file_data,22)*256+get_byte(file_data,23)) <> old_asset.height
        or coalesce(r->>'captions','') <> '' then raise exception 'Invalid PNG or dimensions.' using errcode='22023'; end if;
    end if;
    dest := r->>'destination';
    if (r->>'cta' = 'Get county report' and dest='https://www.caremetricintel.com/county-report'
         or r->>'cta' = 'Start free trial' and dest='https://www.caremetricintel.com/') is not true
      or coalesce(char_length(btrim(r->>'headline')),0) not between 1 and 255
      or coalesce(char_length(btrim(r->>'primaryText')),0) not between 1 and 2200
      or coalesce(char_length(r->>'description'),0)>255
      or coalesce(char_length(btrim(r->>'altText')),0) not between 1 and 500
      or coalesce(char_length(r->>'captions'),0)>20000
      or coalesce(r->'compliance'->>'verdict','') not in ('pass','warn') then
      raise exception 'Invalid replacement copy or destination.' using errcode='22023';
    end if;
    -- This is deliberately a review warning even when the server copy checks pass. SQL never trusts a supplied passing verdict for auto-approval.
    -- Idempotency includes copy and bytes, excludes ephemeral compliance output; changing a draft requires review, not overwrite.
    key := 'replacement:' || old_id::text || ':' || encode(sha256(convert_to((r-'compliance')::text,'UTF8')),'hex');
    select b.id,a.id,f.sha256,a.status into new_brief,new_asset,existing_hash,existing_status
      from private.creative_briefs b join private.creative_assets a on a.brief_id=b.id
      join private.creative_files f on f.asset_id=a.id where b.request_key=key;
    if found then
      if existing_hash is distinct from digest then raise exception 'Existing replacement file changed.' using errcode='55000'; end if;
      result := result || jsonb_build_object('originalAssetId',old_id,'id',new_asset,'already',true,'status',existing_status);
      continue;
    end if;
    if exists(select 1 from private.creative_briefs b join private.creative_assets a on a.brief_id=b.id
      where b.parent_asset_id=old_id and a.status not in ('rejected','retired','expired','failed','blocked')) then
      raise exception 'A newer replacement already exists. Review it before importing another.' using errcode='55000';
    end if;
    insert into private.creative_briefs(product,goal,audience,offer_code,platforms,formats,video_lengths,angle,source,status,request_key,parent_asset_id,created_by,result)
    values('caremetric-intel','Review an externally rendered advertising replacement','Healthcare executives, administrators and marketing leaders in home health, hospice, skilled nursing, personal care and assisted living',
      null,array['meta'],array[old_asset.kind],case when is_video then array['15s'] else array[]::text[] end,'Owner-supplied artwork; do not regenerate','upload','done',key,old_id,p_actor,
      jsonb_build_object('source','owner_replacement','sha256',digest)) returning id into new_brief;
    new_asset := gen_random_uuid();
    insert into private.creative_assets(id,brief_id,product,platform,placement,kind,layout,width,height,duration_seconds,length_key,variant_label,hook_type,concept,headline,primary_text,description,cta,landing_url,alt_text,captions,provider,status,compliance,content_type,file_bytes,rendered_at)
    values(new_asset,new_brief,'caremetric-intel','meta',old_asset.placement,old_asset.kind,'screenshot',old_asset.width,old_asset.height,
      case when is_video then (r->>'durationSeconds')::numeric else null end,case when is_video then '15s' else null end,
      'Owner replacement','proof','Owner-supplied finished advertising artwork',btrim(r->>'headline'),btrim(r->>'primaryText'),coalesce(r->>'description',''),r->>'cta',
      private.creative_landing(dest,'meta',new_brief,new_asset),r->>'altText',coalesce(r->>'captions',''),'owner','ready',
      jsonb_build_object('verdict','warn','version','creative-compliance.4','reasons',jsonb_build_array(jsonb_build_object('rule','external_artwork_review','level','warn',
      'message','Owner-supplied artwork: manually inspect every rendered word, review labels, safe zones, claims and destination/tracking before approval. No automated approval.'))),
      r->>'contentType',octet_length(file_data),now());
    insert into private.creative_files(product,kind,asset_id,content_type,bytes,sha256,label,phi_free_attested,created_by)
    values('caremetric-intel','asset',new_asset,r->>'contentType',file_data,digest,left(r->>'headline',120),true,p_actor);
    insert into private.audit_events(actor_id,action,entity_type,metadata)
    values(p_actor,'creative.replacement_stage','agent',jsonb_build_object('originalAssetId',old_id,'assetId',new_asset,'sha256',digest,'status','ready','attested',true));
    result := result || jsonb_build_object('originalAssetId',old_id,'id',new_asset,'already',false,'status','ready');
  end loop;
  return jsonb_build_object('assets',result);
end;
$$;
create function hub.stage_creative_replacements(p_rows jsonb,p_attested boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor jsonb;
begin
  actor := hub.authorize_app_command();
  return private.creative_stage_replacements((actor->>'user_id')::uuid,p_rows,p_attested);
end;
$$;
revoke all on function private.creative_stage_replacements(uuid,jsonb,boolean) from public,anon,authenticated,service_role,hub_app_server;
revoke all on function hub.stage_creative_replacements(jsonb,boolean) from public,anon,service_role,hub_app_server;
grant execute on function hub.stage_creative_replacements(jsonb,boolean) to authenticated;
