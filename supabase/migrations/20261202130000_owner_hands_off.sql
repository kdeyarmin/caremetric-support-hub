-- Owner direction, December 2, 2026: "I don't want to approve anything." (docs/AI_WORKFORCE_REVIEW_2026-12-02.md, "Nothing waits for
-- the owner"). Two kinds of work still waited for the owner with nothing on the AI team page that could hand them over:
--
-- 1. The Account Manager's cancellation and ended-trial check-ins (cancel_save, trial_ended). 20261113300000_lifecycle_save.sql kept
--    them out of every step's list. They join the Account emails step, beside the other seven account emails. The step is automatic in
--    production, so the Account Manager's list gains them now, through the step's own operation (private.agent_autonomy_change), as
--    20261117245000_trial_emails_auto_send.sql did for the trial path's three. They still go out only while Settings -> Customer growth
--    -> "Win-back and cancellation emails" is on, once per account and product, in their fixed, reviewed wording.
-- 2. The SEO Analyst's content briefs (growth.content). Approving one records it and publishes nothing (server/growth/worker.mjs,
--    growthExecutors), so a decision on it changed nothing but the queue. private.growth_propose_content put every brief back to
--    proposed even when its agent was trusted with the kind; it no longer does. A new step, "SEO content briefs", hands them over.
--    Like the four steps of 2026-11-15 (20261115200000_autonomy_handover.sql) it ships held, so a new database never starts
--    automatic; on production it is made automatic once this is applied, by the owner's decision above:
--      select private.agent_autonomy_apply('content_briefs', 'automatic', null, 'owner_decision_2026_12_02');
--
-- The rest of the team's work stops waiting in code shipped with this migration: creative passes or is blocked (a warning no longer
-- sends it to the owner), and a first email the reader scores under 3 is written again instead of held. Nothing here changes a budget,
-- a limit or a setting. Idempotent.
set local lock_timeout = '10s';

do $$
declare
  v_step private.agent_autonomy_steps;
  v_new constant text[] := array['cancel_save', 'trial_ended'];
begin
  if not coalesce((hub.get_backend_contract() -> 'features') ? 'platform.agents.lifecycle-save.v1', false) then
    raise exception 'Apply the lifecycle save migrations first' using errcode = '55000';
  end if;
  select * into v_step from private.agent_autonomy_steps where category = 'account_emails' for update;
  if not found then return; end if;
  update private.agent_autonomy_steps set changes = (
    select jsonb_agg(case when c ->> 'agent' = 'account_manager' and c ->> 'config_key' = 'auto_send_templates'
      then jsonb_set(c, '{values}', (c -> 'values') || coalesce((select jsonb_agg(t) from unnest(v_new) t where not (c -> 'values') ? t), '[]'::jsonb))
      else c end)
    from jsonb_array_elements(v_step.changes) c)
  where category = 'account_emails';
  if v_step.status = 'automatic' then
    perform private.agent_autonomy_change('account_emails',
      jsonb_build_object('agent', 'account_manager', 'config_key', 'auto_send_templates', 'values', to_jsonb(v_new)), true);
  end if;
end $$;

insert into private.agent_autonomy_steps (category, label, requires_feature, changes, status, min_reviewed) values
  ('content_briefs', 'SEO content briefs', 'platform.agents.autonomy-handover.v1',
   '[{"agent": "seo_analyst", "config_key": "auto_approve_kinds", "values": ["growth.content"]}]', 'held', 0)
on conflict (category) do nothing;

-- A brief is approved on its own while its agent is trusted with growth.content (the step above), like any other proposal
-- (private.agent_action_propose). Everything else is as 20261103150101_customer_growth.sql wrote it.
create or replace function private.growth_propose_content(p_task uuid,p_product text,p_data jsonb) returns jsonb language plpgsql security definer set search_path='' as $$ declare a jsonb; begin
 perform private.require_hub_app_server();
 if p_product not in ('carebase','caremetric-intel') or pg_column_size(p_data)>12000 then raise exception 'Invalid brief' using errcode='22023'; end if;
 a:=private.agent_action_propose(p_task,null,'growth.content','growth_content',p_product,p_data->>'title'||E'\n\n'||'Target question: '||(p_data->>'keyword')||E'\n'||(select string_agg(value,E'\n') from jsonb_array_elements_text(p_data->'outline'))||E'\n\nSources:\n'||(select string_agg(value,E'\n') from jsonb_array_elements_text(p_data->'citations'))||E'\n\nCampaign: '||(p_data->>'campaign'),p_data||jsonb_build_object('product',p_product));
 return a;
end; $$;
revoke all on function private.growth_propose_content(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.growth_propose_content(uuid,text,jsonb) to hub_app_server;
