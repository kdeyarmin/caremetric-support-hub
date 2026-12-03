-- The owner's own leads are tests (funnel review of December 3, 2026; owner direction: "enable the AI workforce to be better and handle
-- everything better"). From November 5 to December 2, six of the seven website leads the growth pipeline followed up were the owner's own
-- county report requests, from his own address and a CareMetric address, so the Marketing Manager emailed him sales follow-ups; and the
-- Monday scorecard and the daily launch email counted nine of ten Intel county reports and one trial that were his. Which addresses are
-- ours is already settled (private.growth_internal_address, 20261117180000_work_recovery.sql): Settings -> AI team -> "Your email for
-- alerts and the daily summary", and any CareMetric domain. Now:
--
-- 1. A lead from such an address is recorded as a test (private.leads_mark_internal, before insert). Every reader that leaves tests out
--    leaves it out: the scorecard, the launch email, the trial alert, the ad conversions reported to Google, Meta and LinkedIn, and the
--    growth pipeline's capture. A lead from anyone else is untouched. A demo or contact request from our address still opens its
--    conversation (intake decides that before the row is stored), so the owner can still try the inbox.
-- 2. The growth pipeline's capture refuses one even if it was recorded otherwise (reason 'internal').
-- 3. The leads of this kind already recorded become tests, and the growth organizations made from them are marked internal, so nothing more
--    is drafted to them (drafting already skips internal organizations) and nothing unsent to them goes out.
--
-- Nothing here sends.
set local lock_timeout = '10s';

create function private.leads_mark_internal() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not new.test and new.contact_email is not null and private.growth_internal_address(new.contact_email) then
    new.test := true;
  end if;
  return new;
end;
$$;
revoke all on function private.leads_mark_internal() from public, anon, authenticated, service_role, hub_app_server;

create trigger leads_mark_internal before insert on private.leads
  for each row execute function private.leads_mark_internal();

-- 2. Capture refuses our own addresses, whatever the lead was recorded as.
do $$
declare d text := pg_get_functiondef('private.growth_lead_capture(uuid)'::regprocedure);
  anchor constant text := $q$ if l.test or l.status = 'spam' then return jsonb_build_object('captured', false, 'reason', 'not_a_lead'); end if;$q$;
begin
  if position('private.growth_internal_address' in d) > 0 then return; end if;
  if position(anchor in d) = 0 then raise exception 'The lead capture function changed; update this migration' using errcode = '55000'; end if;
  execute replace(d, anchor, anchor || $q$
 -- Our own address (review 2026-12-03): the owner trying a form is never a prospect to follow up.
 if private.growth_internal_address(l.contact_email) then return jsonb_build_object('captured', false, 'reason', 'internal'); end if;$q$);
end $$;

-- 3. What was already recorded.
do $$
declare v_orgs uuid[];
begin
  select array_agg(distinct c.organization_id) into v_orgs
  from private.growth_contacts c join private.growth_organizations g on g.id = c.organization_id
  where c.source_kind = 'inbound' and private.growth_internal_address(c.email) and not g.internal and g.tenant_id is null;
  if v_orgs is not null then
    update private.growth_organizations set internal = true where id = any(v_orgs);
    update private.growth_messages set status = 'cancelled'
     where status in ('draft', 'proposed') and contact_id in (select id from private.growth_contacts where organization_id = any(v_orgs));
    insert into private.audit_events(action, entity_type, entity_id, metadata)
    select 'growth.marked_internal', 'growth_organization', id, jsonb_build_object('reason', 'own_address_lead') from unnest(v_orgs) id;
  end if;
  update private.leads set test = true where not test and contact_email is not null and private.growth_internal_address(contact_email);
end $$;
