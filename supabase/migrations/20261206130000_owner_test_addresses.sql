-- The owner's test sign-ups stop counting as leads (marketing review, December 6, 2026).
--
-- Why. private.growth_internal_address(p_email) recognised the owner's alerts address exactly, CareMetric's own domains and the Hub's
-- sending domains. The owner tests Intel's sign-up with a +tag on that address (owner+trial3@…), with his other work address, and with
-- the reserved test domain example.invalid, and none of those matched: every one of the eight trial sign-ups and county reports Intel
-- recorded from them since November 14, 2026 counted as a lead, and no real trial had started. The growth reports, the strategist's
-- trial starts and the lead follow-ups read them as prospects.
--
-- What. The check also recognises:
--   - the owner's alerts address with any +tag, and the same for each address in the new setting
--     Settings → AI team → "Your other email addresses" (agents.owner_other_emails, a list, empty until the owner fills it in);
--   - Amazon SES's mailbox simulator, which is never a person.
-- Leads already recorded from such an address are marked as tests. So are the eight the review found by hand: the three +tag sign-ups
-- the rule above now covers, and five from addresses no rule can know (the reserved example.invalid, his other work address until he
-- adds it to the setting, and three from two outside services he tested with). A reserved domain (.invalid, .example, .test) is not a
-- test by itself: the Hub's own fixtures use them for prospects. Nothing else changes: a lead from anyone else stays a lead.
-- The growth organization a county report from one of these addresses already made (one in production on 2026-12-06, with one
-- follow-up delivered) is marked internal and its unsent messages cancelled, as 20261203190000_owner_leads_internal.sql did, so the
-- Marketing Manager sends no more follow-ups to the owner's own tests.
set local lock_timeout = '10s';

insert into private.hub_settings (key, kind) values ('agents.owner_other_emails', 'list') on conflict (key) do nothing;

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
  from a;
$$;
revoke all on function private.growth_internal_address(text) from public, anon, authenticated, service_role, hub_app_server;

-- Leads already recorded from such an address are tests, as 20261203190000_owner_leads_internal.sql did for the owner's own.
update private.leads set test = true where not test and contact_email is not null and private.growth_internal_address(contact_email);
-- And the owner's test sign-ups the review found (2026-11-14 to 2026-12-06) that no rule above can know. Ids, not addresses: no
-- address is written here.
update private.leads set test = true where not test and id in (
  '05ca0ecc-bac1-47ae-80ba-68fed4e2d227', '233306dd-8005-4c3e-954f-3c33f7b1df2d', '95b58890-2f00-49c7-bc71-e570d007fde7',
  '72d986ab-9c53-4cdc-9734-2403f2933c3d', 'e754ca0d-37b6-4de0-8ac7-8367ca292446', 'a9c26c1e-5071-492e-86f7-c13e1c50b973',
  '6bbececf-9e6c-446c-adb3-cf65e19cb582', 'cd51593b-bece-4764-9b86-31f9168d2075');

-- The growth organizations those tests made: from an inbound contact at an address the check now recognises or of a test lead above,
-- not a customer's (no tenant), not already internal. Marked internal (drafting skips them, and nothing unsent goes out).
do $$
declare v_orgs uuid[];
begin
  select array_agg(distinct c.organization_id) into v_orgs
  from private.growth_contacts c join private.growth_organizations g on g.id = c.organization_id
  where c.source_kind = 'inbound' and not g.internal and g.tenant_id is null
    and (private.growth_internal_address(c.email)
         or lower(btrim(c.email)) in (select lower(btrim(l.contact_email)) from private.leads l
                                       where l.test and l.contact_email is not null and l.id in (
           '05ca0ecc-bac1-47ae-80ba-68fed4e2d227', '233306dd-8005-4c3e-954f-3c33f7b1df2d', '95b58890-2f00-49c7-bc71-e570d007fde7',
           '72d986ab-9c53-4cdc-9734-2403f2933c3d', 'e754ca0d-37b6-4de0-8ac7-8367ca292446', 'a9c26c1e-5071-492e-86f7-c13e1c50b973',
           '6bbececf-9e6c-446c-adb3-cf65e19cb582', 'cd51593b-bece-4764-9b86-31f9168d2075')));
  if v_orgs is not null then
    update private.growth_organizations set internal = true where id = any(v_orgs);
    update private.growth_messages set status = 'cancelled'
     where status in ('draft', 'proposed') and contact_id in (select id from private.growth_contacts where organization_id = any(v_orgs));
    insert into private.audit_events(action, entity_type, entity_id, metadata)
    select 'growth.marked_internal', 'growth_organization', id, jsonb_build_object('reason', 'owner_test_lead') from unnest(v_orgs) id;
  end if;
end $$;
