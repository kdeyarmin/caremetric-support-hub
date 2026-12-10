-- The weekly accounts report leaves our own accounts out (December 10, 2026).
--
-- Why. Every account the weekly accounts report read on December 10, 2026 was ours: sixteen tenants with a billing record, thirteen
-- already known to be ours (an internal growth organization or our own billing address), two acceptance checks of December 3
-- ("Financial acceptance verification 20261203 …", Intel trials, canceled, no billing address) and CareBase's demo facility, on the
-- "Demo facility - free forever" coupon, which has not reported any use since the day it was made. So the Monday scorecard's
-- "1 customer account needs attention" sent the owner to Billing about one of our own tests, and the weekly report counted them as
-- customers, their trials as trial revenue.
--
-- What.
-- 1. private.agent_accounts_page_json (what the weekly report and the scorecard read) says of each account whether it is ours
--    (`internal`, private.growth_internal_tenant). The report leaves those out of everything it counts and says how many
--    (server/agents/accounts/report.mjs). The legacy snapshot (private.agent_accounts_json) is unchanged.
-- 2. The three accounts above are marked ours by their tenant ids (no name or address is written here): the two acceptance checks'
--    growth organizations become internal, and the demo facility gets an internal growth organization named after it, as
--    private.growth_ensure_customer names one. Audited as growth.marked_internal (reason reviewed_account). Unsent messages to the
--    two acceptance checks are cancelled, as when any account is marked ours.
--
-- Nothing here sends.
set local lock_timeout = '10s';

-- 1. -----------------------------------------------------------------------------------------------------------------------------
do $$
declare
  d text := pg_get_functiondef('private.agent_accounts_page_json(integer,integer)'::regprocedure);
  anchor constant text := $q$'activity',private.growth_account_activity(t.id),$q$;
begin
  if position('''internal''' in d) > 0 then
    return;
  end if;
  if position(anchor in d) = 0 then
    raise exception 'private.agent_accounts_page_json is not the definition this migration expects' using errcode = '55000';
  end if;
  execute replace(d, anchor, anchor || $q$
        -- Ours (20261210220000_accounts_ours.sql): the weekly report leaves such an account out of everything it counts.
        'internal', private.growth_internal_tenant(t.id),$q$);
end $$;

-- 2. -----------------------------------------------------------------------------------------------------------------------------
do $$
declare
  v_reviewed constant uuid[] := array[
    '6b5f3c8e-7abd-4372-bbb0-3a0538275319',  -- acceptance check, December 3
    'a52d66f2-d479-4845-b10d-91d4519505a1',  -- acceptance check, December 3
    'f785d989-c84d-429f-b84c-650547766c94'   -- CareBase's demo facility
  ]::uuid[];
  v_added uuid[];
  v_orgs uuid[];
begin
  with added as (
    insert into private.growth_organizations(name, domain, tenant_id, internal)
    select left(t.name, 200), 'customer-' || t.id::text || '.invalid', t.id, true
      from hub.tenants t
     where t.id = any(v_reviewed) and char_length(t.name) >= 1
       and not exists (select 1 from private.growth_organizations g where g.tenant_id = t.id)
    on conflict do nothing
    returning id)
  select array_agg(id) into v_added from added;

  with marked as (
    update private.growth_organizations g set internal = true
     where g.tenant_id = any(v_reviewed) and not g.internal
    returning g.id)
  select array_agg(id) into v_orgs from marked;

  if v_orgs is not null then
    update private.growth_messages m set status = 'cancelled'
      from private.growth_opportunities o
     where m.opportunity_id = o.id and o.organization_id = any(v_orgs) and m.status in ('draft', 'proposed');
  end if;

  insert into private.audit_events(action, entity_type, entity_id, tenant_id, metadata)
  select 'growth.marked_internal', 'growth_organization', g.id, g.tenant_id, jsonb_build_object('reason', 'reviewed_account', 'source', 'accounts_review')
    from private.growth_organizations g
   where g.id = any(coalesce(v_added, '{}'::uuid[]) || coalesce(v_orgs, '{}'::uuid[]));
end $$;
