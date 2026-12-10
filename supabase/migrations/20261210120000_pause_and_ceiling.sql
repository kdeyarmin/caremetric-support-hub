-- Pause means pause, and a monthly ceiling on the AI team's spend (AI workforce review, December 9, 2026).
--
-- 1. Pausing an agent now holds every action it was trusted to carry out on its own. Social, ads and Instantly replies already asked
--    `agent_action_trusted` before acting; customer emails, offers and support answers that were approved automatically still went
--    out after the owner pressed Pause, because `agent_actions_ready` and `agent_action_execution` never looked at the agent. An
--    action the owner decided by hand is unaffected. A held action stays approved and runs when the agent is resumed. (Moving an
--    agent off Act stops new automatic approvals; one approved before the move still runs, unless its kind re-checks the hand-over.)
-- 2. Settings -> AI team -> "Most the AI team may spend a month" (`agents.monthly_budget_cents`, default $300). Each agent's daily
--    budget still applies; the remaining money an agent is told about is the smaller of its day's and the team's month's, and the
--    database refuses a reservation that would take the month past the ceiling. The month is the calendar month, Eastern time, as
--    the day is.
-- 3. Review of November 29, 2026, R5: a task that timed out could still propose actions under its retry. Proposals now carry the
--    task's attempt (`agent_action_propose_current`) and one from a replaced attempt is refused.
-- 4. Old scheduled tasks that cost nothing and left nothing behind are removed after 45 days (the Monday scorecard reads at most 35).
--    Spend history (agent_runs with a cost) is never removed.

-- ---- The monthly ceiling -----------------------------------------------------------------------------------------------------------

insert into private.hub_settings (key, kind) values ('agents.monthly_budget_cents', 'number') on conflict (key) do nothing;

create index if not exists agent_runs_started on private.agent_runs (started_at);

-- The team's month starts at midnight Eastern on the 1st, as an agent's day starts at midnight Eastern.
create or replace function private.agent_month_start() returns timestamptz
language sql stable set search_path = '' as $$
  select date_trunc('month', now() at time zone 'America/New_York') at time zone 'America/New_York';
$$;

-- The ceiling in cents: the owner's amount from $10 to $10,000 (stored in whole cents, as the page stores money), else the catalog's
-- default of $300 (server/hub-settings.mjs; a value the page never stored reads as the default there too).
create or replace function private.agent_month_budget_cents() returns numeric
language sql stable set search_path = '' as $$
  select coalesce((
    select v from (
      select case when jsonb_typeof(s.value) = 'number' and (s.value #>> '{}') ~ '^[0-9]{1,7}$' then (s.value #>> '{}')::numeric end as v
      from private.hub_settings s where s.key = 'agents.monthly_budget_cents') x
    where v between 1000 and 1000000), 30000);
$$;

create or replace function private.agent_spent_month_cents() returns numeric
language sql stable set search_path = '' as $$
  select coalesce(sum(r.cost_cents), 0) from private.agent_runs r where r.started_at >= private.agent_month_start();
$$;

-- What an agent may still spend: the smaller of its own day's remainder and the team's month's. `limitedBy` says which one binds.
create or replace function private.agent_budget_json(p_agent_key text) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'budgetCents', a.daily_budget_cents,
    'spentCents', s.spent,
    'remainingCents', greatest(least(a.daily_budget_cents - s.spent, m.budget - m.spent), 0),
    'dayStart', private.agent_day_start(),
    'monthBudgetCents', m.budget,
    'monthSpentCents', m.spent,
    'monthStart', private.agent_month_start(),
    'limitedBy', case when m.budget - m.spent < a.daily_budget_cents - s.spent then 'month' else 'day' end)
  from private.agents a
  cross join lateral (select private.agent_spent_today_cents(a.key) as spent) s
  cross join lateral (select private.agent_month_budget_cents() as budget, private.agent_spent_month_cents() as spent) m
  where a.key = p_agent_key;
$$;

-- The same reservation as before (20261103150101_customer_growth.sql), and never past the month: every reservation of the month,
-- every agent's, counts with what the month has spent. One lock for the month, so two agents cannot both take its last dollars.
create or replace function private.growth_budget_reserve(p_task uuid, p_cents numeric) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a private.agents%rowtype; v_id uuid; v_held numeric; v_month_held numeric; begin
 perform private.require_hub_app_server();
 if p_cents is null or p_cents < 0 or p_cents > 100000 then raise exception 'Invalid reserve' using errcode = '22023'; end if;
 select a1.* into a from private.agents a1 join private.agent_tasks t on t.agent_key = a1.key
 where t.id = p_task and t.status = 'running' and t.lease_until > now() for update of a1;
 if not found or a.status <> 'active' then return null; end if;
 select coalesce(sum(cents), 0) into v_held from private.agent_budget_reservations where agent_key = a.key and day_start = private.agent_day_start();
 if private.agent_spent_today_cents(a.key) + v_held + p_cents > a.daily_budget_cents then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended('agents.month_budget', 0));
 select coalesce(sum(cents), 0) into v_month_held from private.agent_budget_reservations where day_start >= private.agent_month_start();
 if private.agent_spent_month_cents() + v_month_held + p_cents > private.agent_month_budget_cents() then return null; end if;
 insert into private.agent_budget_reservations(agent_key, task_id, day_start, cents) values (a.key, p_task, private.agent_day_start(), p_cents)
 returning id into v_id;
 return v_id;
end; $$;
revoke all on function private.growth_budget_reserve(uuid, numeric) from public, anon, authenticated, service_role;
grant execute on function private.growth_budget_reserve(uuid, numeric) to hub_app_server;

-- The team's month for the scheduler's notices at 80% and at the ceiling.
create or replace function private.agent_team_budget() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  return jsonb_build_object('budgetCents', private.agent_month_budget_cents(), 'spentCents', private.agent_spent_month_cents(),
    'monthStart', private.agent_month_start());
end; $$;

revoke all on function private.agent_month_start(), private.agent_month_budget_cents(), private.agent_spent_month_cents(),
  private.agent_team_budget() from public, anon, authenticated, service_role;
grant execute on function private.agent_team_budget() to hub_app_server;

-- ---- Pause means pause ---------------------------------------------------------------------------------------------------------------

-- True while an action may run: the owner decided it by hand, or its agent is not paused.
create or replace function private.agent_action_may_run(p_decided_by uuid, p_agent_key text) returns boolean
language sql stable set search_path = '' as $$
  select p_decided_by is not null
    or exists (select 1 from private.agents g where g.key = p_agent_key and g.status = 'active');
$$;
revoke all on function private.agent_action_may_run(uuid, text) from public, anon, authenticated, service_role;

-- 20261117190000_growth_priority.sql, and an action nobody decided by hand is listed only while its agent is not paused.
create or replace function private.agent_actions_ready(p_limit integer, p_kinds text[], p_exclude_kinds text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_priority boolean := private.growth_send_priority_on(); begin
 perform private.require_hub_app_server();
 if p_limit is null or p_limit<1 or p_limit>50 then raise exception 'List between 1 and 50 actions.' using errcode='22023'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'agentKey',x.agent_key) order by x.lane,x.score desc,x.created_at,x.id),'[]'::jsonb)
 from (select a.id,a.kind,a.agent_key,a.created_at,
     case when v_priority and a.kind='growth.message' then 1 else 0 end as lane,
     case when v_priority and a.kind='growth.message' then coalesce(private.growth_action_score(a.id),0) else 0 end as score
   from private.agent_actions a
   where a.status in ('approved','auto_approved') and (a.not_before is null or a.not_before<=now())
   and (p_kinds is null or a.kind=any(p_kinds)) and (p_exclude_kinds is null or a.kind<>all(p_exclude_kinds))
   and not exists(select 1 from private.agent_tasks t where t.id=a.task_id and t.status='cancelled')
   and private.agent_action_may_run(a.decided_by, a.agent_key)
   order by lane,score desc,a.created_at,a.id limit p_limit) x);
end; $$;
revoke all on function private.agent_actions_ready(integer, text[], text[]) from public, anon, authenticated, service_role;
grant execute on function private.agent_actions_ready(integer, text[], text[]) to hub_app_server;

-- 20261103150101_customer_growth.sql, and an action nobody decided by hand starts only while its agent is not paused: one listed
-- before the owner pressed Pause is not started after it.
create or replace function private.agent_action_execution(p_action_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$ declare v_action private.agent_actions%rowtype; begin
 perform private.require_hub_app_server();
 update private.agent_actions a set status='executing',executing_at=now(),executions=a.executions+1,not_before=null,updated_at=now()
 where a.id=p_action_id and a.status in ('approved','auto_approved') and (a.not_before is null or a.not_before<=now())
 and not exists(select 1 from private.agent_tasks t where t.id=a.task_id and t.status='cancelled')
 and private.agent_action_may_run(a.decided_by, a.agent_key) returning a.* into v_action;
 if not found then return null; end if;
 return jsonb_build_object('id',v_action.id,'agentKey',v_action.agent_key,'taskId',v_action.task_id,'kind',v_action.kind,
   'targetKind',v_action.target_kind,'targetId',v_action.target_id,'input',v_action.input,'requestKey',v_action.request_key,
   'autoApproved',v_action.decided_by is null,'execution',v_action.executions);
end; $$;
revoke all on function private.agent_action_execution(uuid) from public, anon, authenticated, service_role;
grant execute on function private.agent_action_execution(uuid) to hub_app_server;

-- ---- R5: a replaced attempt proposes nothing ----------------------------------------------------------------------------------------

-- The task is locked first, as `agent_action_propose` locks it, and its attempt must still be the caller's: a handler that timed out
-- and kept running after its task was retried cannot add a proposal under the new attempt.
create or replace function private.agent_action_propose_current(
  p_task_id uuid, p_attempt integer, p_run_id uuid, p_kind text, p_target_kind text, p_target_id text, p_preview text, p_input jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_attempts integer; begin
  perform private.require_hub_app_server();
  if p_attempt is null or p_attempt < 1 then raise exception 'The task''s attempt is required.' using errcode = '22023'; end if;
  select attempts into v_attempts from private.agent_tasks where id = p_task_id for update;
  if not found then raise exception 'Unknown agent task.' using errcode = 'P0002'; end if;
  if v_attempts <> p_attempt then
    raise exception 'This attempt of the task was replaced, so it cannot propose an action.' using errcode = '55000';
  end if;
  return private.agent_action_propose(p_task_id, p_run_id, p_kind, p_target_kind, p_target_id, p_preview, coalesce(p_input, '{}'::jsonb));
end; $$;
revoke all on function private.agent_action_propose_current(uuid, integer, uuid, text, text, text, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function private.agent_action_propose_current(uuid, integer, uuid, text, text, text, text, jsonb) to hub_app_server;

-- ---- Old scheduled tasks -----------------------------------------------------------------------------------------------------------

-- Removes up to p_limit scheduled tasks that finished done over 45 days ago, cost nothing and left nothing that names them: no action,
-- reservation, notice or creative asset. Their runs (none with a cost) go with them. Returns how many were removed.
create or replace function private.agent_tasks_prune(p_limit integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_count integer; begin
  perform private.require_hub_app_server();
  if p_limit is null or p_limit < 1 or p_limit > 5000 then raise exception 'Prune between 1 and 5000 tasks.' using errcode = '22023'; end if;
  with doomed as (
    select t.id from private.agent_tasks t
    where t.status = 'done' and t.source_kind = 'schedule' and t.finished_at < now() - interval '45 days'
      and not exists (select 1 from private.agent_runs r where r.task_id = t.id and r.cost_cents > 0)
      and not exists (select 1 from private.agent_actions a where a.task_id = t.id)
      and not exists (select 1 from private.agent_budget_reservations b where b.task_id = t.id)
      and not exists (select 1 from private.owner_notifications n where n.task_id = t.id)
      and not exists (select 1 from private.creative_assets c where c.task_id = t.id)
    order by t.finished_at, t.id limit p_limit
    for update of t skip locked)
  delete from private.agent_tasks t using doomed d where t.id = d.id;
  get diagnostics v_count = row_count;
  if v_count > 0 then
    insert into private.audit_events (actor_id, action, entity_type, metadata)
    values (null, 'agent.tasks_pruned', 'agent', jsonb_build_object('tasks', v_count, 'olderThanDays', 45));
  end if;
  return v_count;
end; $$;
revoke all on function private.agent_tasks_prune(integer) from public, anon, authenticated, service_role;
grant execute on function private.agent_tasks_prune(integer) to hub_app_server;
