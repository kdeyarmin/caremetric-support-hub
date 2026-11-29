-- Issue #334: register one precisely reviewed editorial correction.
-- Installing the command makes no article or production-data change.
-- Only a confirmed, authenticated administrator can publish a new immutable
-- revision. The canonical publication and its original timestamp are preserved.
create function hub.review_article_correction(
  p_key text, p_publish boolean, p_expected_revision integer default null,
  p_expected_body_sha256 text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid;
  v_key constant text := 'home-health-referral-marketing-focused-outreach-plan';
  v_old_sha constant text := 'f09ecf90e52d10be95c1652eab2ac1f9d12f7d9471a51d05526af4a554b2176c';
  v_new_sha constant text := '16e800cabf7bd657d75bc9b68f9a34debe0bdf4ba7b4065be613d8bacd203719';
  v_title constant text := $title$Home health referral marketing: a focused outreach plan$title$;
  v_summary constant text := $summary$A practical sequence for home health referral marketing, from territory research to recorded referrals, and what Medicare data can and cannot tell you.$summary$;
  v_old_sentence constant text := $copy$To see your own market first, request the free market report for your agency, or start the 30-day free trial.$copy$;
  v_new_sentence constant text := $copy$Request a free county market report to research the healthcare market in your selected county. No account is required for the report. You can also start a 30-day free trial.$copy$;
  v_old_link constant text := $copy$[Free market report for your agency (CareMetric Intel)](https://www.caremetricintel.com/market-review?utm_source=help_center&utm_medium=article&utm_campaign=content-intel)$copy$;
  v_new_link constant text := $copy$[Free county market report (CareMetric Intel)](https://www.caremetricintel.com/county-report?utm_source=help_center&utm_medium=article&utm_campaign=content-intel)$copy$;
  v_original_time constant timestamptz := '2026-11-17 20:31:15.730473+00';
  v_item hub.content_items%rowtype;
  v_product hub.products%rowtype;
  v_publication hub.content_publications%rowtype;
  v_revision hub.content_revisions%rowtype;
  v_prior hub.content_revisions%rowtype;
  v_new_id uuid;
  v_count bigint;
  v_max integer;
  v_sha text;
  v_body text;
  v_metadata jsonb;
  v_receipt jsonb;
begin
  if p_publish is true then
    v_actor := (hub.authorize_app_command() ->> 'user_id')::uuid;
  else
    v_actor := (hub.authorize_app_admin() ->> 'user_id')::uuid;
  end if;
  if p_publish is null or p_key is distinct from v_key then
    raise exception 'Unknown reviewed article correction.' using errcode = '22023';
  end if;
  if p_publish and (p_expected_revision is distinct from 2 or p_expected_body_sha256 is distinct from v_old_sha) then
    raise exception 'Review the exact current article correction before publishing.' using errcode = 'P4090';
  end if;
  if not p_publish and (p_expected_revision is not null or p_expected_body_sha256 is not null) then
    raise exception 'Preview does not accept publication confirmation.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('content:' || v_key, 0));
  select * into v_product from hub.products where slug = 'caremetric-intel'
    and status <> 'retired' and support_enabled for share;
  if not found then raise exception 'Intel is not available for this correction.' using errcode = 'P4090'; end if;
  select * into v_item from hub.content_items where content_key = v_key for update;
  if not found then raise exception 'The reviewed article was not found.' using errcode = 'P4040'; end if;
  if v_item.kind <> 'article' or v_item.status <> 'published' or v_item.access_level <> 'public'
    or v_item.retired_at is not null or v_item.source_system <> 'support_hub'
    or v_item.owner_product_id is distinct from v_product.id
    or v_item.owner_team <> 'CareMetric Marketing' or v_item.default_locale <> 'en-US' then
    raise exception 'The article identity or scope changed; obtain a new editorial review.' using errcode = 'P4090';
  end if;
  select * into v_publication from hub.content_publications where item_id = v_item.id and product_id = v_product.id for update;
  if not found then raise exception 'The Intel publication is unavailable.' using errcode = 'P4090'; end if;
  if (select count(*) from hub.content_publications where item_id = v_item.id) <> 1
    or v_publication.audience is distinct from array['all']::text[]
    or v_publication.published_at is distinct from v_original_time
    or v_publication.published_at > now() or v_publication.expires_at is not null
    or v_publication.route_pattern is not null or v_publication.app_version_min is not null or v_publication.app_version_max is not null then
    raise exception 'The reviewed publication placement changed; obtain a new editorial review.' using errcode = 'P4090';
  end if;
  select * into strict v_revision from hub.content_revisions where id = v_publication.revision_id and item_id = v_item.id for share;
  select count(*), max(revision_no) into v_count, v_max from hub.content_revisions where item_id = v_item.id;
  v_sha := encode(sha256(convert_to(v_revision.body_markdown, 'UTF8')), 'hex');
  if v_revision.locale <> 'en-US' or v_revision.product_overlay_id is not null
    or v_revision.review_state <> 'approved' or v_revision.approved_at is null
    or v_revision.title is distinct from v_title or v_revision.summary is distinct from v_summary
    or v_revision.variables ->> 'author' is distinct from 'content_marketer'
    or v_revision.variables ->> 'kind' is distinct from 'marketing'
    or v_revision.body_text is not null then
    raise exception 'The reviewed article metadata changed; obtain a new editorial review.' using errcode = 'P4090';
  end if;
  -- Replay after a lost response must match the exact approved successor,
  -- original source revision and audit event. No duplicate revision or audit.
  if v_revision.revision_no = 3 and v_count = 3 and v_max = 3 and v_sha = v_new_sha
    and v_revision.source_hash = v_new_sha and v_revision.source_version = 'editorial:hub-334'
    and v_revision.variables #>> '{editorialCorrection,issue}' = '334' then
    select * into v_prior from hub.content_revisions where item_id = v_item.id and revision_no = 2
      and locale = 'en-US' and product_overlay_id is null for share;
    if not found or v_prior.review_state <> 'approved'
      or encode(sha256(convert_to(v_prior.body_markdown,'UTF8')),'hex') is distinct from v_old_sha
      or v_revision.variables #>> '{editorialCorrection,previousRevisionId}' is distinct from v_prior.id::text
      or not exists (select 1 from private.audit_events a where a.entity_id = v_item.id and a.action = 'content.revision_published'
        and a.metadata ->> 'revisionId' = v_revision.id::text and a.metadata ->> 'issue' = '334') then
      raise exception 'The correction receipt no longer matches its reviewed history.' using errcode = 'P4090';
    end if;
    return jsonb_build_object('status','already_published','key',v_key,'title',v_title,
      'revision',3,'revisionId',v_revision.id,'publishedAt',v_publication.published_at,
      'approvedAt',v_revision.approved_at,'bodySha256',v_new_sha);
  end if;
  if v_revision.revision_no <> 2 or v_count <> 2 or v_max <> 2
    or v_sha is distinct from v_old_sha or v_revision.source_version is distinct from 'agent:content.4'
    or (length(v_revision.body_markdown) - length(replace(v_revision.body_markdown,v_old_sentence,''))) <> length(v_old_sentence)
    or (length(v_revision.body_markdown) - length(replace(v_revision.body_markdown,v_old_link,''))) <> length(v_old_link) then
    raise exception 'The published source has changed or another revision exists; obtain a new editorial review.' using errcode = 'P4090';
  end if;
  v_body := replace(replace(v_revision.body_markdown,v_old_sentence,v_new_sentence),v_old_link,v_new_link);
  if encode(sha256(convert_to(v_body,'UTF8')),'hex') is distinct from v_new_sha
    or position('/market-review' in v_body) <> 0 then
    raise exception 'The proposed correction does not match the reviewed text.' using errcode = 'P4090';
  end if;
  if not p_publish then
    return jsonb_build_object('status','ready','key',v_key,'title',v_title,'revision',2,'targetRevision',3,
      'publishedAt',v_publication.published_at,'expectedBodySha256',v_old_sha,'bodySha256',v_new_sha,
      'oldSentence',v_old_sentence,'newSentence',v_new_sentence,'oldLink',v_old_link,'newLink',v_new_link,
      'correctedMarkdown',v_body);
  end if;
  if (hub.authorize_app_command() ->> 'user_id')::uuid is distinct from v_actor then
    raise exception 'The administrator session changed during review.' using errcode = '28000';
  end if;
  v_metadata := (v_revision.variables - 'action' - 'approval' - 'approvedBy' - 'edit' - 'editedVia' - 'previousRevision')
    || jsonb_build_object('approval','owner','approvedBy',v_actor,'previousRevision',2,
      'editorialCorrection',jsonb_build_object('issue','334','previousRevisionId',v_revision.id,
        'previousSourceVersion',v_revision.source_version,'sourceAction',v_revision.variables -> 'action',
        'previousBodySha256',v_old_sha,'bodySha256',v_new_sha));
  insert into hub.content_revisions(item_id,revision_no,locale,product_overlay_id,title,summary,
    body_markdown,body_text,variables,source_hash,source_version,review_state,created_by,approved_by,approved_at)
  values(v_item.id,3,v_revision.locale,null,v_revision.title,v_revision.summary,
    v_body,null,v_metadata,v_new_sha,'editorial:hub-334','approved',v_actor,v_actor,clock_timestamp())
  returning id into v_new_id;
  update hub.content_publications set revision_id = v_new_id
    where id = v_publication.id and revision_id = v_revision.id;
  if not found then raise exception 'The publication changed during review.' using errcode = 'P4090'; end if;
  insert into private.audit_events(actor_id,action,entity_type,entity_id,product_id,reason_code,metadata)
  values(v_actor,'content.revision_published','content_item',v_item.id,v_product.id,'reviewed_editorial_correction',
    jsonb_build_object('issue','334','slug',v_key,'previousRevision',2,'revision',3,
      'previousRevisionId',v_revision.id,'revisionId',v_new_id,'bodySha256',v_new_sha));
  select jsonb_build_object('status','published','key',v_key,'title',v_title,'revision',3,
    'revisionId',v_new_id,'publishedAt',v_publication.published_at,'approvedAt',r.approved_at,'bodySha256',v_new_sha)
    into v_receipt from hub.content_revisions r where r.id = v_new_id;
  return v_receipt;
end;
$$;
revoke all on function hub.review_article_correction(text,boolean,integer,text) from public,anon,authenticated,service_role,hub_app_server;
grant execute on function hub.review_article_correction(text,boolean,integer,text) to authenticated;
