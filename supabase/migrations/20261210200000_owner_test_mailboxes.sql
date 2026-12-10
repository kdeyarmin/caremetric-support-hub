-- The owner's test mailboxes are ours, and our own test accounts get no offer (December 10, 2026).
--
-- Why. Of the nine live Intel trials in production on December 10, 2026, every one is the owner's own test: five from addresses the
-- check already knew, and four from mailboxes it did not (two outside test services, his other work address, and a +tag of one of
-- them). Each of those four mailboxes had already been marked a test by the owner's review of December 6
-- (20261206130000_owner_test_addresses.sql marked the leads by id), but private.growth_internal_address reads only the owner's settings
-- and our domains, never those marks. So:
--   - the Account Manager sent welcome emails on December 6 and 8 to two of them ("ZZ TEST Sprint1 Verify", "ZZ TEST SNF Verify"),
--   - the end-of-day email and the growth figures counted them as trials, two of them as activated customers,
--   - a trial sign-up of December 7 from a +tag of a reviewed test mailbox was stored as a lead.
-- Separately, the Account Manager's offers never looked at whether an account is ours: on December 5, 7 and 8 it gave "14 more trial
-- days" to three test trials ("CareMetric Demo", "ZZ TEST E2E 2026-11-14 (delete)", "Three Rivers Health Partners (Demo)"), three of
-- the month's ten places under the cap.
--
-- What.
-- 1. private.growth_internal_address(p_email) also recognises a mailbox a lead was marked a test from, with any +tag (the same rule the
--    owner's own addresses follow). Intel sends a lead as a test only for its own probes; every other test mark is the owner's review
--    or one of our own addresses, so a test lead's mailbox is one of ours. A partial index keeps the lookup to one probe. Leads are
--    kept twelve months (private.lead_retention_batch), so a test mailbox is known for a year after its last test lead. Every reader of
--    the check follows, unchanged: customer emails (private.agent_lifecycle_json and the send check), the growth figures, the
--    strategist's facts, Intel's evidence, lead capture, the leads trigger and cold email's exclusions.
-- 2. private.growth_internal_tenant(p_tenant): an account is ours when its growth organization is internal or its live billing
--    contact's address is ours.
-- 3. The Account Manager's offers leave such an account out: private.agent_offer_candidates never proposes one, and
--    private.agent_offer_begin refuses one proposed before (not_eligible).
-- 4. What is already recorded follows: leads from such a mailbox become tests, and the growth organization of a customer whose live
--    billing contact's address is ours is marked internal and its unsent messages cancelled, as private.growth_ensure_customer does at
--    its next signal (audited growth.marked_internal, reason own_address). The sweep then cancels their open plans
--    (20261210170000_growth_internal_plans.sql).
--
-- Nothing here sends.
set local lock_timeout = '10s';

-- 1. -----------------------------------------------------------------------------------------------------------------------------
create index if not exists leads_test_mailbox_idx on private.leads ((regexp_replace(lower(btrim(contact_email)), '\+[^@]*@', '@')))
  where test and contact_email is not null;

create or replace function private.growth_internal_address(p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  with a as (select lower(btrim(coalesce(p_email, ''))) as email, split_part(lower(btrim(coalesce(p_email, ''))), '@', 2) as domain),
  -- The owner's addresses: the alerts address and "Your other email addresses".
  owner as (
    select lower(btrim(s.value #>> '{}')) as email from private.hub_settings s
     where s.key = 'agents.owner_email' and jsonb_typeof(s.value) = 'string'
    union all
    select lower(btrim(x.value)) from private.hub_settings s cross join lateral jsonb_array_elements_text(s.value) as x(value)
     where s.key = 'agents.owner_other_emails' and jsonb_typeof(s.value) = 'array'
  )
  select coalesce(a.email <> '' and exists (
           select 1 from owner o
            where o.email like '%_@_%'
              -- The address itself, or the same mailbox with a +tag (owner+trial3@… is owner@…).
              and (a.email = o.email or regexp_replace(a.email, '\+[^@]*@', '@') = regexp_replace(o.email, '\+[^@]*@', '@'))), false)
      or a.domain ~ '(^|\.)(caremetric\.ai|caremetricai\.com|caremetricintel\.com|cmcarebase\.com|caremetricadvisors\.com|caremetrictrain\.com)$'
      -- Amazon SES's mailbox simulator: never a person.
      or a.domain = 'simulator.amazonses.com'
      or private.outreach_sender_domain(a.domain)
      -- A mailbox a lead was marked a test from (our probes, and the owner's test sign-ups his reviews marked), with any +tag.
      or coalesce(a.email like '%_@_%' and exists (
           select 1 from private.leads l
            where l.test and l.contact_email is not null
              and regexp_replace(lower(btrim(l.contact_email)), '\+[^@]*@', '@') = regexp_replace(a.email, '\+[^@]*@', '@')), false)
  from a;
$$;
revoke all on function private.growth_internal_address(text) from public, anon, authenticated, service_role, hub_app_server;

-- 2. -----------------------------------------------------------------------------------------------------------------------------
create or replace function private.growth_internal_tenant(p_tenant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    exists (select 1 from private.growth_organizations g where g.tenant_id = p_tenant and g.internal)
    or exists (select 1 from private.billing_customers b
                where b.tenant_id = p_tenant and b.livemode and not b.deleted and private.growth_internal_address(b.email)), false);
$$;
revoke all on function private.growth_internal_tenant(uuid) from public, anon, authenticated, service_role, hub_app_server;

-- 3. -----------------------------------------------------------------------------------------------------------------------------
do $$
declare
  d text;
  before_candidates constant text := $q$      where o.remaining > 0
$q$;
  after_candidates constant text := $q$      where o.remaining > 0
        -- Our own test accounts get no offer (20261210200000_owner_test_mailboxes.sql).
        and not private.growth_internal_tenant(t.id)
$q$;
  before_begin constant text := $q$    return jsonb_build_object('state', 'refused', 'code', 'already_offered');
  end if;
$q$;
  after_begin constant text := $q$    return jsonb_build_object('state', 'refused', 'code', 'already_offered');
  end if;
  -- Our own test accounts get no offer, whenever it was proposed (20261210200000_owner_test_mailboxes.sql).
  if private.growth_internal_tenant(v_tenant.id) then
    return jsonb_build_object('state', 'refused', 'code', 'not_eligible');
  end if;
$q$;
begin
  d := pg_get_functiondef('private.agent_offer_candidates(integer)'::regprocedure);
  if position('private.growth_internal_tenant' in d) = 0 then
    if position(before_candidates in d) = 0 then
      raise exception 'private.agent_offer_candidates is not the definition this migration expects' using errcode = '55000';
    end if;
    execute replace(d, before_candidates, after_candidates);
  end if;
  d := pg_get_functiondef('private.agent_offer_begin(uuid,integer)'::regprocedure);
  if position('private.growth_internal_tenant' in d) = 0 then
    if position(before_begin in d) = 0 then
      raise exception 'private.agent_offer_begin is not the definition this migration expects' using errcode = '55000';
    end if;
    execute replace(d, before_begin, after_begin);
  end if;
end $$;

-- 4. -----------------------------------------------------------------------------------------------------------------------------
update private.leads set test = true where not test and contact_email is not null and private.growth_internal_address(contact_email);

do $$
declare v_orgs uuid[];
begin
  select array_agg(g.id) into v_orgs
    from private.growth_organizations g
   where not g.internal and g.tenant_id is not null
     and exists (select 1 from private.billing_customers b
                  where b.tenant_id = g.tenant_id and b.livemode and not b.deleted and private.growth_internal_address(b.email));
  if v_orgs is not null then
    update private.growth_organizations set internal = true where id = any(v_orgs);
    update private.growth_messages m set status = 'cancelled'
      from private.growth_opportunities o
     where m.opportunity_id = o.id and o.organization_id = any(v_orgs) and m.status in ('draft', 'proposed');
    insert into private.audit_events(action, entity_type, entity_id, tenant_id, metadata)
    select 'growth.marked_internal', 'growth_organization', g.id, g.tenant_id, jsonb_build_object('reason', 'own_address', 'source', 'test_mailbox')
      from private.growth_organizations g where g.id = any(v_orgs);
  end if;
end $$;
