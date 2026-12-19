-- Acceptance-check trials are ours.
--
-- Why. The marketing report of December 19, 2026 counted one live Intel trial on December 14 as an outside sign-up ("Unclassified",
-- and the issue "Intel: live trial on 2026-12-14 without a same-day GA4 signup"). It was an acceptance check: "Financial acceptance
-- final …", no billing address, canceled 86 minutes after it started. The report's billing-name rule caught synthetic, smoke, QA
-- and test names, but not "acceptance" or "verification", the words both of December's acceptance checks use (the two of December 3,
-- "Financial acceptance verification 20261203 …", were marked ours by hand in 20261210220000_accounts_ours.sql). The owner was told
-- he might have his first trial.
--
-- What.
-- 1. private.marketing_acquisition_counts reads a billing name with "acceptance" or "verification" as Internal or QA, as its
--    lead rule already reads "verification".
-- 2. The December 14 check's tenant is marked ours as 20261210220000 marked December 3's (by tenant id; no name or address written
--    here), so the weekly accounts report leaves it out too. Audited as growth.marked_internal (reason reviewed_account).
--
-- Nothing here sends.
set local lock_timeout = '10s';

-- 1. -----------------------------------------------------------------------------------------------------------------------------
do $$
declare
  d text := pg_get_functiondef('private.marketing_acquisition_counts(date,date)'::regprocedure);
  before constant text := $q$concat_ws(' ',bc.name,bc.email) ~* '(deyarmin|caremetric|synthetic|smoke|\m(qa|test|e2e)\M)'$q$;
  after constant text := $q$concat_ws(' ',bc.name,bc.email) ~* '(deyarmin|caremetric|synthetic|smoke|acceptance|verification|\m(qa|test|e2e)\M)'$q$;
begin
  if position(after in d) > 0 then
    return;
  end if;
  if position(before in d) = 0 then
    raise exception 'private.marketing_acquisition_counts is not the definition this migration expects' using errcode = '55000';
  end if;
  execute replace(d, before, after);
end $$;

-- 2. -----------------------------------------------------------------------------------------------------------------------------
do $$
declare
  v_reviewed constant uuid[] := array[
    'de634409-2cd1-4564-8064-b80c6cd66cf5'   -- acceptance check, December 14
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
  select 'growth.marked_internal', 'growth_organization', g.id, g.tenant_id, jsonb_build_object('reason', 'reviewed_account', 'source', 'marketing_report_review')
    from private.growth_organizations g
   where g.id = any(coalesce(v_added, '{}'::uuid[]) || coalesce(v_orgs, '{}'::uuid[]));
end $$;
