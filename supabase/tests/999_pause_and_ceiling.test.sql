begin;
select plan(24);

-- Pause means pause, the team's monthly ceiling, fenced proposals and old-task pruning (20261210120000_pause_and_ceiling.sql).
select ok(has_function_privilege('hub_app_server', 'private.agent_team_budget()', 'execute')
  and has_function_privilege('hub_app_server', 'private.agent_action_propose_current(uuid,integer,uuid,text,text,text,text,jsonb)', 'execute')
  and has_function_privilege('hub_app_server', 'private.agent_tasks_prune(integer)', 'execute')
  and not has_function_privilege('authenticated', 'private.agent_tasks_prune(integer)', 'execute')
  and not has_function_privilege('anon', 'private.agent_team_budget()', 'execute'),
  'Only the Hub server reads the month, proposes by attempt and prunes');
select ok(not has_function_privilege('hub_app_server', 'private.agent_action_may_run(uuid,text)', 'execute')
  and not has_function_privilege('hub_app_server', 'private.agent_month_budget_cents()', 'execute')
  and not has_function_privilege('authenticated', 'private.agent_spent_month_cents()', 'execute'),
  'The rules are read only inside the functions that use them');
select throws_ok($$select private.agent_team_budget()$$, '42501', null, 'The month is read only on the Hub server''s connection');

create or replace function private.require_hub_app_server() returns void language plpgsql stable set search_path = '' as $$ begin return; end; $$;

-- The ceiling: the owner's amount from $10 to $10,000, in cents, else $300.
update private.hub_settings set value = null where key = 'agents.monthly_budget_cents';
select is(private.agent_month_budget_cents(), 30000::numeric, 'A month the owner never set is $300');
update private.hub_settings set value = '1500.5'::jsonb where key = 'agents.monthly_budget_cents';
select is(private.agent_month_budget_cents(), 30000::numeric, 'A value that is not whole cents reads as $300');
update private.hub_settings set value = '500'::jsonb where key = 'agents.monthly_budget_cents';
select is(private.agent_month_budget_cents(), 30000::numeric, 'A value under $10 reads as $300');
update private.hub_settings set value = '1000'::jsonb where key = 'agents.monthly_budget_cents';
select is(private.agent_month_budget_cents(), 1000::numeric, 'The owner''s $10 is 1,000 cents');

-- Two agents with room in their own day; the team has spent $9.90 of its $10 this month, and $50 last month.
update private.agents set status = 'active', autonomy = 'act', daily_budget_cents = 300 where key in ('platform_engineer', 'support_concierge');
insert into private.agent_tasks (id, agent_key, kind, request_key, status, attempts, lease_until, source_kind)
values ('09990020-0000-4000-8000-000000000001', 'platform_engineer', 'probe.run', 'ceiling-test-1', 'running', 2, now() + interval '10 minutes', 'schedule');
insert into private.agent_runs (task_id, agent_key, model, prompt_version, started_at, cost_cents) values
  ('09990020-0000-4000-8000-000000000001', 'support_concierge', 'm', 'v', now(), 990),
  ('09990020-0000-4000-8000-000000000001', 'support_concierge', 'm', 'v', private.agent_month_start() - interval '1 hour', 5000);
select is(private.agent_spent_month_cents(), 990::numeric, 'Only this month''s runs count, from midnight Eastern on the 1st');
select is(private.agent_budget_json('platform_engineer') - 'dayStart' - 'monthStart',
  '{"budgetCents": 300, "spentCents": 0, "remainingCents": 10, "monthBudgetCents": 1000, "monthSpentCents": 990, "limitedBy": "month"}'::jsonb,
  'An agent with its whole day left is told what the month leaves');
select is(private.growth_budget_reserve('09990020-0000-4000-8000-000000000001', 20), null, 'A reservation past the month is refused');
select isnt(private.growth_budget_reserve('09990020-0000-4000-8000-000000000001', 6), null, 'One inside it is kept');
select is(private.growth_budget_reserve('09990020-0000-4000-8000-000000000001', 6), null, 'Reservations already held count against the month');
update private.hub_settings set value = '30000'::jsonb where key = 'agents.monthly_budget_cents';
select is(private.agent_budget_json('platform_engineer') ->> 'limitedBy', 'day', 'Under a roomy month the day binds, as before');
select is((private.agent_team_budget() - 'monthStart'), '{"budgetCents": 30000, "spentCents": 990}'::jsonb, 'The scheduler reads the month for its notices');

-- Pause: an action nobody decided by hand waits while its agent is paused; one the owner decided does not.
select ok(private.agent_action_may_run('00000000-0000-4000-8000-000000000001', 'platform_engineer')
  and private.agent_action_may_run(null, 'platform_engineer'), 'An active agent may run its actions');
insert into private.agent_actions (id, task_id, agent_key, kind, target_kind, target_id, preview, status)
values ('09990020-0000-4000-8000-0000000000a1', '09990020-0000-4000-8000-000000000001', 'platform_engineer', 'incident.open', 'probe_target', 'pause:1', 'Open it.', 'auto_approved');
update private.agents set status = 'paused' where key = 'platform_engineer';
select ok(private.agent_action_may_run('00000000-0000-4000-8000-000000000001', 'platform_engineer')
  and not private.agent_action_may_run(null, 'platform_engineer'), 'Paused: the owner''s own decisions still run, automatic ones wait');
select is((select count(*)::integer from jsonb_array_elements(private.agent_actions_ready(50, null, null)) x
  where x ->> 'id' = '09990020-0000-4000-8000-0000000000a1'), 0, 'A paused agent''s automatic action is not listed');
select is(private.agent_action_execution('09990020-0000-4000-8000-0000000000a1'), null, 'Nor started, if it was listed before the pause');
update private.agents set status = 'active' where key = 'platform_engineer';
select is((select count(*)::integer from jsonb_array_elements(private.agent_actions_ready(50, null, null)) x
  where x ->> 'id' = '09990020-0000-4000-8000-0000000000a1'), 1, 'Resumed, it is listed again');
select is(private.agent_action_execution('09990020-0000-4000-8000-0000000000a1') ->> 'autoApproved', 'true', 'And it starts');

-- R5: a replaced attempt proposes nothing.
select throws_ok($$select private.agent_action_propose_current('09990020-0000-4000-8000-000000000001', 1, null, 'incident.open', 'probe_target', 'stale:1', 'Open it.', '{}')$$,
  '55000', null, 'An attempt the task has moved past cannot propose');
select is(private.agent_action_propose_current('09990020-0000-4000-8000-000000000001', 2, null, 'incident.open', 'probe_target', 'current:1', 'Open it.', '{}') ->> 'created',
  'true', 'The current attempt proposes as before');

-- Pruning: only old scheduled work that cost nothing and left nothing behind.
insert into private.agent_tasks (id, agent_key, kind, request_key, status, attempts, source_kind, finished_at) values
  ('09990020-0000-4000-8000-000000000002', 'platform_engineer', 'probe.run', 'prune-free', 'done', 1, 'schedule', now() - interval '60 days'),
  ('09990020-0000-4000-8000-000000000003', 'platform_engineer', 'probe.run', 'prune-paid', 'done', 1, 'schedule', now() - interval '60 days'),
  ('09990020-0000-4000-8000-000000000004', 'platform_engineer', 'probe.run', 'prune-acted', 'done', 1, 'schedule', now() - interval '60 days'),
  ('09990020-0000-4000-8000-000000000005', 'platform_engineer', 'probe.run', 'prune-recent', 'done', 1, 'schedule', now() - interval '30 days'),
  ('09990020-0000-4000-8000-000000000006', 'platform_engineer', 'probe.run', 'prune-failed', 'failed', 1, 'schedule', now() - interval '60 days'),
  ('09990020-0000-4000-8000-000000000007', 'platform_engineer', 'probe.run', 'prune-owner', 'done', 1, 'owner', now() - interval '60 days');
insert into private.agent_runs (task_id, agent_key, model, prompt_version, started_at, cost_cents) values
  ('09990020-0000-4000-8000-000000000002', 'platform_engineer', 'm', 'v', now() - interval '60 days', 0),
  ('09990020-0000-4000-8000-000000000003', 'platform_engineer', 'm', 'v', now() - interval '60 days', 0.5);
insert into private.agent_actions (task_id, agent_key, kind, target_kind, target_id, preview, status)
values ('09990020-0000-4000-8000-000000000004', 'platform_engineer', 'incident.open', 'probe_target', 'pruned:1', 'Open it.', 'executed');
select is(private.agent_tasks_prune(100), 1, 'One task is old, scheduled, done, free and named by nothing');
select is((select array_agg(request_key order by request_key) from private.agent_tasks where id::text like '09990020-%'),
  array['ceiling-test-1', 'prune-acted', 'prune-failed', 'prune-owner', 'prune-paid', 'prune-recent'], 'Everything else is kept, spend history included');

select * from finish();
rollback;
