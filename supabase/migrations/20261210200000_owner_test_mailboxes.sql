-- The owner's reviewed test mailboxes are his, and our own test accounts get no offer (December 10, 2026).
--
-- Why. Of the nine live Intel trials in production on December 10, 2026, every one is the owner's own test: five from addresses the
-- check already knew, and four from mailboxes it did not (two outside test services, his other work address, and a +tag of one of
-- them). The owner's review of December 6 had found each of those four mailboxes and marked its leads as tests by id
-- (20261206130000_owner_test_addresses.sql), expecting his other addresses to go into Settings → AI team → "Your other email
-- addresses", which stayed empty. So private.growth_internal_address never knew them, and:
--   - the Account Manager sent welcome emails on December 6 and 8 to two of them ("ZZ TEST Sprint1 Verify", "ZZ TEST SNF Verify"),
--   - the end-of-day email and the growth figures counted them as trials, two of them as activated customers,
--   - a trial sign-up of December 7 from a +tag of one of them was stored as a lead.
-- Separately, the Account Manager's offers never looked at whether an account is ours: on December 5, 7 and 8 it gave "14 more trial
-- days" to three test trials ("CareMetric Demo", "ZZ TEST E2E 2026-11-14 (delete)", "Three Rivers Health Partners (Demo)"), three of
-- the month's ten places under the cap.
--
-- What.
-- 1. The mailboxes of the test sign-ups that review marked (by lead id, as it did: no address is written here) and that the check does
--    not already know are added to "Your other email addresses" (agents.owner_other_emails), without their +tag, so every +tag of
--    them is the owner's too. The owner sees them on the Settings page and can remove any. Audited as the page audits a setting.
-- 2. private.growth_internal_tenant(p_tenant): an account is ours when its growth organization is internal or its live billing
--    contact's address is ours (private.growth_internal_address).
-- 3. The Account Manager's offers leave such an account out: private.agent_offer_candidates never proposes one, and
--    private.agent_offer_begin refuses one proposed before (not_eligible).
-- 4. What is already recorded follows: leads from those addresses become tests, and the growth organization of a customer whose live
--    billing contact's address is ours is marked internal and its unsent messages cancelled, as private.growth_ensure_customer does at
--    its next signal (audited growth.marked_internal, reason own_address). The sweep then cancels their open plans
--    (20261210170000_growth_internal_plans.sql).
--
-- Nothing here sends.
set local lock_timeout = '10s';

-- 1. -----------------------------------------------------------------------------------------------------------------------------
do $$
declare
  v_now jsonb;
  v_add text[];
  v_merged jsonb;
begin
  select coalesce(array_agg(m order by m), array[]::text[]) into v_add from (
    select distinct regexp_replace(lower(btrim(l.contact_email)), '\+[^@]*@', '@') as m
      from private.leads l
     where l.test and l.contact_email is not null and not private.growth_internal_address(l.contact_email)
       and l.id in (
         '05ca0ecc-bac1-47ae-80ba-68fed4e2d227', '233306dd-8005-4c3e-954f-3c33f7b1df2d', '95b58890-2f00-49c7-bc71-e570d007fde7',
         '72d986ab-9c53-4cdc-9734-2403f2933c3d', 'e754ca0d-37b6-4de0-8ac7-8367ca292446', 'a9c26c1e-5071-492e-86f7-c13e1c50b973',
         '6bbececf-9e6c-446c-adb3-cf65e19cb582', 'cd51593b-bece-4764-9b86-31f9168d2075')) x
   where m ~ '^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$' and char_length(m) <= 320;
  if cardinality(v_add) = 0 then
    return;
  end if;
  insert into private.hub_settings (key, kind) values ('agents.owner_other_emails', 'list') on conflict (key) do nothing;
  select value into v_now from private.hub_settings where key = 'agents.owner_other_emails' for update;
  v_now := case when jsonb_typeof(v_now) = 'array' then v_now else '[]'::jsonb end;
  -- What the owner saved stays first; the reviewed mailboxes follow, up to the setting's twenty addresses.
  select coalesce(jsonb_agg(e order by o), '[]'::jsonb) into v_merged from (
    select e, o from (
      select e, min(o) as o from (
        select v.value as e, v.ordinality as o from jsonb_array_elements_text(v_now) with ordinality as v(value, ordinality)
        union all
        select a.value, 1000 + a.ordinality from unnest(v_add) with ordinality as a(value, ordinality)
      ) u group by e
    ) d order by o limit 20) z;
  if v_merged = v_now then
    return;
  end if;
  update private.hub_settings set value = v_merged, changed_at = now(), changed_by = null where key = 'agents.owner_other_emails';
  insert into private.audit_events (actor_id, action, entity_type, metadata)
  values (null, 'hub.setting', 'settings', jsonb_build_object('key', 'agents.owner_other_emails', 'set', true,
    'added', jsonb_array_length(v_merged) - jsonb_array_length(v_now), 'reason', 'owner_test_review'));
end $$;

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
    select 'growth.marked_internal', 'growth_organization', g.id, g.tenant_id, jsonb_build_object('reason', 'own_address', 'source', 'owner_test_review')
      from private.growth_organizations g where g.id = any(v_orgs);
  end if;
end $$;
