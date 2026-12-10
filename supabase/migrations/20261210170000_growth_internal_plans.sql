-- Internal test accounts out of the follow-ups (December 10, 2026). The end-of-day email's "Overdue customer follow-ups" counted two
-- adoption plans, "Ask the champion about the stalled workflow", of the owner's own Intel test trials (Nov 23 and 24, 2026): their
-- growth organizations are internal, so the Account Manager never writes to them, and the plans stayed overdue for good.
--
-- 1. private.growth_plans_settle also cancels the open plans of an internal organization, with an outcome, and counts them (`internal`)
--    in its answer and its audit row. Its other cases are unchanged (20261210100000_honest_scoreboard.sql).
-- 2. private.growth_brief_counts leaves internal organizations out of every count: overdue follow-ups, prospects, trials, activated,
--    paid and missing contacts.
set local lock_timeout = '10s';

-- 1. -----------------------------------------------------------------------------------------------------------------------------
create or replace function private.growth_plans_settle(p_limit integer default 500) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 500), 1), 2000);
  v_ended integer; v_researched integer; v_sent integer; v_moved integer; v_instantly integer; v_internal integer;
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

  -- An internal test account (private.growth_organizations.internal): nobody is followed up, so none of its plans is anyone's work.
  with due as (
    select w.id from private.customer_success_plans w
      join private.growth_opportunities o on o.id = w.opportunity_id
      join private.growth_organizations g on g.id = o.organization_id and g.internal
     where w.status = 'open'
     order by w.id limit v_limit)
  update private.customer_success_plans w set status = 'cancelled', resolved_at = now(), outcome = 'An internal test account: nobody is followed up.'
    from due where w.id = due.id;
  get diagnostics v_internal = row_count;

  if v_ended + v_researched + v_sent + v_moved + v_instantly + v_internal > 0 then
    insert into private.audit_events (actor_id, action, entity_type, metadata)
    values (null, 'growth.plans_settled', 'customer_success_plan',
            jsonb_build_object('leftPipeline', v_ended, 'researched', v_researched, 'sent', v_sent, 'movedOn', v_moved, 'instantly', v_instantly,
              'internal', v_internal));
  end if;
  return jsonb_build_object('leftPipeline', v_ended, 'researched', v_researched, 'sent', v_sent, 'movedOn', v_moved, 'instantly', v_instantly,
    'internal', v_internal);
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
 return (with o as (
   -- Every count leaves out internal test accounts (private.growth_organizations.internal).
   select x.* from private.growth_opportunities x
    where not exists (select 1 from private.growth_organizations g where g.id = x.organization_id and g.internal))
 select jsonb_build_object('overdue',(select count(*) from private.customer_success_plans w join o on o.id=w.opportunity_id
   where w.status='open' and w.due_at<now()
     -- Held while Hub cold email is off: the Marketing Manager's research and cold email for prospects who never wrote to us.
     and (v_cold or not (w.owner_agent='marketing_manager' and w.kind in ('research','outreach') and jsonb_typeof(o.memory->'lead') is distinct from 'object'))),
 'prospects',(select count(*) from o where stage in ('identified','researched','qualified','contacted','engaged','demo')),
 'trials',(select count(*) from o where stage='trial'),
 'activated',(select count(*) from o where activated_at is not null),
 'paid',(select count(*) from o where paid_at is not null),
 'missingContact',(select count(*) from o where contact_id is null),
 -- Intel's live billing customers with no growth organization, test and internal accounts left out.
 'unmappedTenants',(select count(*) from hub.tenants t
   where exists(select 1 from private.billing_customers c where c.tenant_id=t.id and not c.deleted and c.livemode and not private.growth_internal_address(c.email))
     and exists(select 1 from private.billing_subscriptions s join hub.products p on p.id=s.product_id where s.tenant_id=t.id and p.slug='caremetric-intel')
     and not exists(select 1 from private.growth_organizations g where g.tenant_id=t.id))));
end; $$;
revoke all on function private.growth_brief_counts() from public,anon,authenticated,service_role;
grant execute on function private.growth_brief_counts() to hub_app_server;
