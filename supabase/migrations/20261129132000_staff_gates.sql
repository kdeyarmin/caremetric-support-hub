-- Two staff gates that let too much through (SQL review of November 29, 2026; Phase 1 review, batch 4).
--
-- 1. hub.record_ai_resolution_response is the customer's answer to "Did this fix it?", and "Yes" resolves the case. It refused only staff
--    holding case.write, so a support viewer with case.read alone could resolve a customer's case through it. Any staff principal is now
--    refused: staff manage a case through the normal case controls (hub.update_support_case, which requires case.write).
-- 2. The lesson-media storage gates (private.can_upload_learning_object, private.can_read_learning_object) still accepted a portfolio-wide
--    content.write grant after the owner's rule of October 15, 2026 (20261015130000_course_creation_super_admin_only.sql) moved every
--    course editor surface, media registration included, to platform.admin. They now require platform.admin too. A learner's read of a
--    published course's media is unchanged.
set local lock_timeout = '10s';

do $$
declare
  d text := pg_get_functiondef('hub.record_ai_resolution_response(uuid,boolean,uuid)'::regprocedure);
  anchor constant text := $q$  if private.has_staff_permission('case.write', v_case.product_id) then$q$;
begin
  if position('private.is_staff_principal()' in d) > 0 then return; end if;
  if position(anchor in d) = 0 then raise exception 'record_ai_resolution_response changed; update this migration' using errcode = '55000'; end if;
  execute replace(d, anchor, $q$  if private.is_staff_principal() or private.has_staff_permission('case.write', v_case.product_id) then$q$);
end $$;

create or replace function private.can_upload_learning_object(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_staff_permission('platform.admin', null)
    and p_name ~ '^learning/[0-9a-f-]{36}/(video.mp4|captions.vtt|transcript.txt)$';
$$;

create or replace function private.can_read_learning_object(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.current_user_is_usable()
    and (not private.current_principal_requires_aal2() or private.current_session_is_verified())
    and (private.has_staff_permission('platform.admin', null) or exists(
      select 1 from private.learning_media m
      join private.learning_versions v on exists(
        select 1 from jsonb_array_elements(v.document->'units') u where u->>'mediaAssetId'=m.id::text and u->>'type'='video')
      join private.learning_enrollments e on e.version_id=v.id and e.user_id=auth.uid()
      join hub.content_items i on i.id=v.item_id and i.status='published'
      where p_name in (m.storage_key,m.caption_storage_key,m.transcript_storage_key)
        and private.can_view_content_item(v.item_id)
    ));
$$;
