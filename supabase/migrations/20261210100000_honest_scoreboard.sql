-- An honest scoreboard and a quiet end-of-day email (AI workforce review, 2026-12-09; owner decisions of the same day).
--
-- 1. Follow-up plans that are finished in fact are closed. "Overdue customer follow-ups" counted the Marketing Manager's open plans
--    (private.customer_success_plans), and nothing closed a research plan once the prospect was researched, or an outreach plan once
--    its email went out: on 2026-12-09, 446 research plans of researched prospects and 144 outreach plans already sent were still open.
--    private.growth_plans_settle closes them, cancels the plans of a prospect whose stage has left the pipeline, and cancels the cold
--    email plans of a business Instantly already emails from a launched state (state_launch_targets added to a campaign). It writes
--    an outcome on each plan and one audit row a call. The Marketing Manager's sweep calls it first (growth/worker.mjs).
-- 2. private.growth_brief_counts: "overdue" leaves out the Marketing Manager's research and outreach plans for prospects who never
--    wrote to us while Settings → Customer growth → Hub cold email to prospects is off (owner decision 2026-12-06: Instantly sends all
--    cold email). Those plans wait, unsent, until the setting is turned on, so they are not overdue work. "unmappedTenants" counts only
--    Intel's live, non-internal billing customers: an internal test account is never mapped (private.growth_ensure_customer skips
--    internal addresses), so it was counted for good, and CareBase is set aside (owner decision 2026-12-05).
-- 3. private.agent_scorecard_team: for each agent, a week's jobs done and failed, actions carried out and failed, AI runs and spend,
--    for the Monday scorecard's table of the team (scorecard/compose.mjs). Spend is agent_runs.cost_cents by started_at, the rule
--    private.agent_scorecard_facts uses for the team's total.
-- 4. Agent descriptions on the AI team page that still say "for you to approve" are brought in line with what each agent does now
--    (the owner approves nothing, 2026-12-02). Each changes only while it is the text the repository wrote.
-- 5. The Advisors and Breathe import schedules are switched off (owner decision 2026-12-09): they need the owner's signed-in session,
--    so each left a job "Waiting for you to sign in" in every end-of-day email. Their waiting jobs are cancelled. Nothing is deleted.
set local lock_timeout = '10s';

-- 1. -----------------------------------------------------------------------------------------------------------------------------
create function private.growth_plans_settle(p_limit integer default 500) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 500), 1), 2000);
  v_ended integer; v_researched integer; v_sent integer; v_moved integer; v_instantly integer;
begin
  perform private.require_hub_app_server();
  perform pg_advisory_xact_lock(hashtextextended('growth.workflow', 0));

  -- A prospect whose stage has left the pipeline: its research, cold email and reply plans have nothing left to do.
  with due as (
    select w.id from private.customer_success_plans w join private.growth_opportunities o on o.id = w.opportunity_id
     where w.status = 'open' and w.kind in ('research', 'outreach', 'reply') and o.stage in ('nurture', 'lost', 'churned', 'disqualified')
     order by w.id limit v_limit)
  update private.customer_success_plans w set status = 'cancelled', resolved_at = now(),
         outcome = 'The prospect left the pipeline (' || o.stage || ').'
    from due, private.growth_opportunities o
   where w.id = due.id and o.id = w.opportunity_id;
  get diagnostics v_ended = row_count;

  -- A research plan is done once the prospect is no longer only identified (private.growth_assess moves it on).
  with due as (
    select w.id from private.customer_success_plans w join private.growth_opportunities o on o.id = w.opportunity_id
     where w.status = 'open' and w.kind = 'research' and o.stage <> 'identified'
     order by w.id limit v_limit)
  update private.customer_success_plans w set status = 'resolved', resolved_at = now(),
         outcome = 'Researched: the prospect is now ' || o.stage || '.'
    from due, private.growth_opportunities o
   where w.id = due.id and o.id = w.opportunity_id;
  get diagnostics v_researched = row_count;

  -- An outreach plan is keyed by the touches made when it was planned (growth/policy.mjs, "outreach:N"): once more emails than that
  -- went out, its email was sent. Touches count as private.growth_snapshot counts them.
  with due as (
    select w.id from private.customer_success_plans w
     where w.status = 'open' and w.kind = 'outreach' and w.trigger_key ~ '^outreach:[0-9]{1,6}$'
       and (select count(*) from private.growth_messages m
             where m.opportunity_id = w.opportunity_id and m.purpose = 'marketing' and m.attempted_at is not null and m.primary_message_id is null)
           > split_part(w.trigger_key, ':', 2)::integer
     order by w.id limit v_limit)
  update private.customer_success_plans w set status = 'resolved', resolved_at = now(), outcome = 'Sent: the email for this step went out.'
    from due where w.id = due.id;
  get diagnostics v_sent = row_count;

  -- An outreach plan of a prospect who has since replied, booked a meeting or started a trial: cold email is over.
  with due as (
    select w.id from private.customer_success_plans w join private.growth_opportunities o on o.id = w.opportunity_id
     where w.status = 'open' and w.kind = 'outreach' and o.stage in ('engaged', 'demo', 'trial', 'activated', 'paying', 'retained')
     order by w.id limit v_limit)
  update private.customer_success_plans w set status = 'resolved', resolved_at = now(),
         outcome = 'The prospect moved on (' || o.stage || '); cold email is over.'
    from due, private.growth_opportunities o
   where w.id = due.id and o.id = w.opportunity_id;
  get diagnostics v_moved = row_count;

  -- A business Instantly already emails from a launched state: the Hub's own cold email to it would be a second sender.
  -- A website lead (memory.lead) keeps its follow-up.
  with due as (
    select w.id, min(l.state) as state from private.customer_success_plans w
      join private.growth_opportunities o on o.id = w.opportunity_id
      join private.growth_organizations g on g.id = o.organization_id
      join private.state_launch_targets t on t.domain = g.domain and t.status = 'added' and t.campaign_id is not null
      join private.state_launches l on l.id = t.launch_id and l.launched_at is not null
     where w.status = 'open' and w.owner_agent = 'marketing_manager' and w.kind in ('research', 'outreach')
       and jsonb_typeof(o.memory -> 'lead') is distinct from 'object' and g.domain is not null
     group by w.id order by w.id limit v_limit)
  update private.customer_success_plans w set status = 'cancelled', resolved_at = now(),
         outcome = 'Instantly emails this business from the ' || due.state || ' launch.'
    from due where w.id = due.id;
  get diagnostics v_instantly = row_count;

  if v_ended + v_researched + v_sent + v_moved + v_instantly > 0 then
    insert into private.audit_events (actor_id, action, entity_type, metadata)
    values (null, 'growth.plans_settled', 'customer_success_plan',
            jsonb_build_object('leftPipeline', v_ended, 'researched', v_researched, 'sent', v_sent, 'movedOn', v_moved, 'instantly', v_instantly));
  end if;
  return jsonb_build_object('leftPipeline', v_ended, 'researched', v_researched, 'sent', v_sent, 'movedOn', v_moved, 'instantly', v_instantly);
end;
$$;
revoke all on function private.growth_plans_settle(integer) from public, anon, authenticated, service_role;
grant execute on function private.growth_plans_settle(integer) to hub_app_server;

-- 2. -----------------------------------------------------------------------------------------------------------------------------
create or replace function private.growth_brief_counts() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  -- Settings → Customer growth → Hub cold email to prospects (default off).
  v_cold boolean := coalesce((select s.value = 'true'::jsonb from private.hub_settings s where s.key = 'growth.hub_cold_email'), false);
begin
 perform private.require_hub_app_server();
 return jsonb_build_object('overdue',(select count(*) from private.customer_success_plans w join private.growth_opportunities o on o.id=w.opportunity_id
   where w.status='open' and w.due_at<now()
     -- Held while Hub cold email is off: the Marketing Manager's research and cold email for prospects who never wrote to us.
     and (v_cold or not (w.owner_agent='marketing_manager' and w.kind in ('research','outreach') and jsonb_typeof(o.memory->'lead') is distinct from 'object'))),
 'prospects',(select count(*) from private.growth_opportunities where stage in ('identified','researched','qualified','contacted','engaged','demo')),
 'trials',(select count(*) from private.growth_opportunities where stage='trial'),
 'activated',(select count(*) from private.growth_opportunities where activated_at is not null),
 'paid',(select count(*) from private.growth_opportunities where paid_at is not null),
 'missingContact',(select count(*) from private.growth_opportunities where contact_id is null),
 -- Intel's live billing customers with no growth organization, test and internal accounts left out.
 'unmappedTenants',(select count(*) from hub.tenants t
   where exists(select 1 from private.billing_customers c where c.tenant_id=t.id and not c.deleted and c.livemode and not private.growth_internal_address(c.email))
     and exists(select 1 from private.billing_subscriptions s join hub.products p on p.id=s.product_id where s.tenant_id=t.id and p.slug='caremetric-intel')
     and not exists(select 1 from private.growth_organizations g where g.tenant_id=t.id)));
end; $$;
revoke all on function private.growth_brief_counts() from public,anon,authenticated,service_role;
grant execute on function private.growth_brief_counts() to hub_app_server;

-- 3. -----------------------------------------------------------------------------------------------------------------------------
create function private.agent_scorecard_team(p_since timestamptz, p_until timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  if p_since is null or p_until is null or p_until <= p_since or p_until - p_since > interval '35 days' then
    raise exception 'Choose a period of at most 35 days.' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'agent', a.key, 'name', a.display_name, 'status', a.status,
             'tasksDone', coalesce(t.done, 0), 'tasksFailed', coalesce(t.failed, 0),
             'actionsExecuted', coalesce(x.executed, 0), 'actionsFailed', coalesce(x.failed, 0),
             'runs', coalesce(r.runs, 0), 'spentCents', coalesce(r.spent, 0))
           order by coalesce(r.spent, 0) desc, a.display_name)
      from private.agents a
      left join (select agent_key, count(*) filter (where status = 'done') as done, count(*) filter (where status = 'failed') as failed
                   from private.agent_tasks where finished_at >= p_since and finished_at < p_until and status in ('done', 'failed')
                  group by agent_key) t on t.agent_key = a.key
      left join (select agent_key, count(*) filter (where status = 'executed') as executed, count(*) filter (where status = 'failed') as failed
                   from private.agent_actions where coalesce(executed_at, updated_at) >= p_since and coalesce(executed_at, updated_at) < p_until
                    and status in ('executed', 'failed')
                  group by agent_key) x on x.agent_key = a.key
      left join (select agent_key, count(*) as runs, round(sum(cost_cents))::bigint as spent
                   from private.agent_runs where started_at >= p_since and started_at < p_until group by agent_key) r on r.agent_key = a.key),
    '[]'::jsonb);
end;
$$;
revoke all on function private.agent_scorecard_team(timestamptz, timestamptz) from public, anon, authenticated, service_role;
grant execute on function private.agent_scorecard_team(timestamptz, timestamptz) to hub_app_server;

-- 4. -----------------------------------------------------------------------------------------------------------------------------
with described(key, before, after) as (values
  ('account_manager',
   'Reads the Hub''s own billing mirror, the applications'' usage reports and the support cases, scores how each account is doing, emails you every Monday who needs attention, and proposes short welcome, setup and check-in emails to customers for you to approve.',
   'Reads the Hub''s billing mirror, the products'' usage reports and the support cases, and scores how each account is doing. Sends customers short welcome, setup, trial and check-in emails and applies saved offers within its sending rules: on its own where you handed them over, otherwise after your approval. Every Monday it emails you who needs attention.'),
  ('chief_of_staff',
   'Writes the morning brief: what needs the owner today, what the team did, and what to watch.',
   'Sends you one end-of-day email: what needs you, what the team did, the day''s launch figures and the state launches. Writes the Monday scorecard and the week''s strategy note, and watches the team for work that has stopped.'),
  ('content_marketer',
   'Writes one help-center article a week from a curated list of topics, checked against the CareMetric fact sheet, for you to approve before it is published. Once a month it emails you directory listings and partnership pitches to send yourself.',
   'Writes one help-center article a week from a curated list of topics and checks it against the CareMetric fact sheet. It publishes the article once it passes, or waits for your approval if you have not handed publishing over. Once a month it emails you directory listings and partnership pitches to send yourself.'),
  ('creative_director',
   'Turns marketing plans into finished, on-brand, compliant ad creative (images and short videos) for your approval, hands what you approve to the Social Media Manager, and learns from how it performs. Nothing is published until you approve it.',
   'Turns marketing plans into finished, on-brand, compliant images and short videos. Each one''s words and picture are checked before it can be used, and it waits for your approval unless you handed that over. What is approved goes to the Social Media Manager. It learns from how its creative performs.'),
  ('growth_manager',
   'Makes sure no website lead waits: emails you each new trial at once, reminds you about any lead conversation nobody has answered, adds yesterday''s leads to the morning brief, and every Monday reports where leads came from with three suggestions. Sends nothing to customers.',
   'Makes sure no website lead waits: tells you about each new trial at once, reminds you about any lead conversation nobody has answered, puts the day''s leads in the end-of-day email, and every Monday reports where leads came from with three suggestions. Sends nothing to customers.'),
  ('marketing_manager',
   'Researches qualified CareBase and Intel prospects, drafts evidence-backed outreach and tracks every next step. Sending starts disabled.',
   'Runs CareMetric Intel''s cold email through Instantly, one state at a time: finds the agencies, homes and people, builds the campaigns and watches bounces. Follows up website leads and prospects who replied. The Hub''s own cold email is off unless you turn it on in Settings.'),
  ('sales_executive',
   'Answers CareBase and Intel prospects with fact-checked drafts, moves each one to a free trial and a paid plan, and reviews the pipeline every week. Every reply waits for your approval.',
   'Answers Intel and CareBase prospects, including replies to the Instantly campaigns, with fact-checked emails: on its own where you handed replies over, otherwise after your approval. Moves each one toward a free trial and a paid plan, and reviews the pipeline every week.'),
  ('social_manager',
   'Plans and drafts posts for Facebook, Instagram and LinkedIn, drafts replies to comments and messages, evaluates the ads every day and proposes changes, and reports weekly. Every post, reply and ad change waits for your approval until you hand it over.',
   'Plans posts for Facebook, Instagram and LinkedIn, answers comments and messages, evaluates the ads every day and changes them within the ad budget, and reports weekly. Each post, reply and ad change passes its checks, then goes out on its own where you handed it over or waits for your approval.'),
  ('support_concierge',
   'Notices every new conversation in the Communications inbox within minutes, screens it for patient information, alerts you (by text when it looks urgent) and offers a fixed acknowledgment for you to approve. With model drafting switched on it also drafts answers from the published guides.',
   'Notices every new conversation in the Communications inbox within minutes, screens it for patient information and alerts you (by text when it looks urgent). It sends a fixed acknowledgment and, with model drafting on, answers from the published guides: on its own where you handed that over, otherwise after your approval.')
)
update private.agents a set role_summary = d.after, updated_at = now()
  from described d where a.key = d.key and a.role_summary = d.before;

-- 5. -----------------------------------------------------------------------------------------------------------------------------
with paused as (
  update private.agent_schedules set enabled = false
   where agent_key = 'support_concierge' and task_kind in ('import.advisors', 'import.breathe') and enabled
  returning task_kind
), waiting as (
  update private.agent_tasks set status = 'cancelled', finished_at = now(), lease_until = null, updated_at = now()
   where agent_key = 'support_concierge' and kind in ('import.advisors', 'import.breathe') and status in ('queued', 'awaiting_session')
  returning id, kind
), withdrawn as (
  update private.agent_actions a set status = 'rejected', decided_at = now(), decision_note = 'The task was cancelled.', updated_at = now()
    from waiting w where a.task_id = w.id and a.status in ('proposed', 'approved', 'auto_approved')
  returning a.id
)
insert into private.audit_events (actor_id, action, entity_type, metadata)
select null, 'agent.schedules_paused', 'agent_schedule',
       jsonb_build_object('agent', 'support_concierge', 'schedules', (select coalesce(jsonb_agg(task_kind), '[]'::jsonb) from paused),
         'tasksCancelled', (select count(*) from waiting), 'actionsWithdrawn', (select count(*) from withdrawn),
         'reason', 'Owner decision 2026-12-09: the Advisors and Breathe imports need a signed-in session and are paused.')
 where exists (select 1 from paused) or exists (select 1 from waiting);
