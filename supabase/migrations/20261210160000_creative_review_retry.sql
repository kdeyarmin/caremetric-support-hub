-- AI workforce review, 2026-12-09: an image the review could not look at because the budget was spent (the agent's day, or since
-- 20261210120000 the team's month) was blocked for good, though nothing was wrong with it: four images on December 5, 2026. The render now
-- puts such an image back in the queue instead (server/agents/creative/tasks.mjs). Those already blocked go back too, once:
--
-- private.creative_render_requeue: while the review is on, a static image blocked in the last 30 days whose only block is that the review
-- could not look at it for want of budget, blocked before today's budget day began, goes back to the render queue with a fresh count of
-- attempts. Rendering it again rewrites its compliance result, so it is never queued twice. The function's other two cases are unchanged.
set local lock_timeout = '10s';

create or replace function private.creative_render_requeue(p_vision boolean) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_count integer; v_budget integer;
begin
  perform private.require_hub_app_server();
  with eligible as (
    select a.id, coalesce(a.compliance -> 'review' ->> 'skipped' = 'budget_exhausted', false) as budget_skipped
      from private.creative_assets a
     where a.kind = 'static' and a.status = 'blocked' and a.updated_at >= now() - interval '30 days'
       and jsonb_typeof(a.compliance -> 'reasons') = 'array'
       and exists (select 1 from jsonb_array_elements(a.compliance -> 'reasons') r where r ->> 'level' = 'block')
       and ((coalesce(p_vision, false) and a.compliance -> 'review' ->> 'version' = 'creative-vision.1'
             and not exists (select 1 from jsonb_array_elements(a.compliance -> 'reasons') r where r ->> 'level' = 'block' and r ->> 'rule' <> 'vision_defect'))
         or (a.layout = 'stat' and a.compliance ->> 'version' = 'creative-compliance.2' and a.rendered_at is not null
             and exists (select 1 from private.creative_briefs b where b.id = a.brief_id and b.source = 'data.county')
             and not exists (select 1 from jsonb_array_elements(a.compliance -> 'reasons') r where r ->> 'level' = 'block' and r ->> 'rule' <> 'fact_sheet'))
         or (coalesce(p_vision, false) and a.compliance -> 'review' ->> 'skipped' = 'budget_exhausted'
             and a.updated_at < private.creative_today_start()
             and not exists (select 1 from jsonb_array_elements(a.compliance -> 'reasons') r where r ->> 'level' = 'block' and r ->> 'rule' <> 'vision_unreviewed')))
     for update of a skip locked
  ), requeued as (
    update private.creative_assets a set status = 'draft', render_attempts = 0, render_error = null, render_job = null, updated_at = now()
      from eligible where a.id = eligible.id
    returning eligible.budget_skipped
  )
  select count(*)::int, count(*) filter (where budget_skipped)::int into v_count, v_budget from requeued;
  if v_count > 0 then
    insert into private.audit_events (actor_id, action, entity_type, entity_id, metadata)
    values (null, 'creative.requeued', 'creative_asset', null,
      jsonb_build_object('assets', v_count, 'reviewBudget', v_budget, 'review', 'creative-vision.2', 'compliance', 'creative-compliance.5'));
  end if;
  return v_count;
end; $$;
revoke all on function private.creative_render_requeue(boolean) from public, anon, authenticated, service_role;
