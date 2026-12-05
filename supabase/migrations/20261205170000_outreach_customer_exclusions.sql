-- Cold email never reaches customers, trial users or our own organizations (Intel marketing review of December 5, 2026, finding 1).
--
-- Why. Instantly's blocklist (20261128230000_instantly_optouts.sql) was told only about opt-outs: suppressed addresses, the do-not-contact
-- list and opted-out growth contacts. The Pennsylvania launch's 573 leads were put into Instantly by hand on 2026-11-28, and the build's
-- own check (private.state_launch_leads) looks only at the same lists. So a paying customer, someone who started an Intel trial, or one of
-- our own organizations could get "try Intel free for 30 days", and a prospect who started a trial in the middle of a sequence kept
-- getting steps 2 and 3. The owner chose on 2026-12-05 to launch Pennsylvania once this is closed.
--
-- What.
-- 1. private.outreach_exclusions(): who cold email leaves alone, as (kind, value, reason):
--    - 'customer': the billing contact of every live subscription of any product (trialing, active, past due, unpaid, paused), and
--      everyone who started an Intel trial on the sign-up form (private.leads, kind trial_signup, not a test), whether or not the trial
--      is still running. Each address, and its business's own domain (never a mail service's: private.outreach_personal_domain), so a
--      trial user's colleagues are not cold emailed either.
--    - 'internal': the addresses of our own tests (leads marked test), the people of growth organizations marked internal, and their
--      business domains (CareMetric's own, never a mail service).
-- 2. Instantly's blocklist feed (private.outreach_block_next) adds them, so a lead already in a sequence stops the moment its address or
--    domain is there, in every campaign of the workspace, the hand-built Pennsylvania ones included. Reasons 'customer' and 'internal'.
-- 3. A state launch's build leaves them out (private.state_launch_leads: blocked 'customer' or 'internal').
-- 4. Our own addresses (private.growth_internal_address) include the Instantly mailboxes and the growth and support senders, read from
--    their settings (Settings → Customer growth → Instantly mailboxes; Settings → Email), so a test from a sending mailbox is a test
--    and never counted as demand. A mail service's domain is never treated as ours.
--
-- Nothing is sent by this migration; it only stops email.
set local lock_timeout = '10s';

-- A mail service or internet provider's domain (its users are not one business), or a domain that is not a real one.
create or replace function private.outreach_personal_domain(p_domain text) returns boolean
language sql immutable set search_path = '' as $$
  select private.growth_free_mail(lower(coalesce(p_domain, '')))
      or lower(coalesce(p_domain, '')) !~ '^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$'
      or lower(p_domain) ~ '\.(invalid|example|test|localhost)$'
      or lower(p_domain) in ('windstream.net', 'frontier.com', 'frontiernet.net', 'ptd.net', 'epix.net', 'atlanticbb.net', 'breezeline.net',
        'embarqmail.com', 'centurylink.net', 'q.com', 'earthlink.net', 'optonline.net', 'optimum.net', 'juno.com', 'netzero.net', 'netzero.com',
        'rocketmail.com', 'roadrunner.com', 'twc.com', 'spectrum.net', 'charter.com', 'cox.com', 'suddenlink.net', 'mediacombb.net', 'wowway.com',
        'rcn.com', 'zoominternet.net', 'consolidated.net', 'fairpoint.net', 'tds.net', 'duck.com', 'pm.me', 'tutanota.com', 'yandex.com',
        'mail.ru', 'qq.com', '163.com', '126.com', 'gmx.net', 'web.de', 'outlook.office365.com', 'hughes.net', 'blueyonder.co.uk')
      or lower(p_domain) ~ '(^|\.)(rr\.com|yahoo\.[a-z.]+|hotmail\.[a-z.]+|outlook\.[a-z.]+|live\.[a-z.]+|aol\.[a-z.]+|comcast\.[a-z.]+|verizon\.[a-z.]+|att\.[a-z.]+)$';
$$;
revoke all on function private.outreach_personal_domain(text) from public, anon, authenticated, service_role, hub_app_server;

-- Whether a domain is one the Hub sends from: an Instantly mailbox's, the growth sender's or the support sender's (from their settings).
-- Never a mail service's domain.
create or replace function private.outreach_sender_domain(p_domain text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(p_domain, '') <> '' and not private.outreach_personal_domain(p_domain) and lower(p_domain) in (
    select split_part(lower(btrim(x #>> '{}')), '@', 2)
      from private.hub_settings s, jsonb_array_elements(case when jsonb_typeof(s.value) = 'array' then s.value else '[]'::jsonb end) x
     where s.key = 'outreach.instantly_senders'
    union all
    select split_part(lower(btrim(s.value #>> '{}')), '@', 2)
      from private.hub_settings s where s.key in ('email.growth_from', 'email.support_from') and jsonb_typeof(s.value) = 'string');
$$;
revoke all on function private.outreach_sender_domain(text) from public, anon, authenticated, service_role, hub_app_server;

-- Our own addresses: the owner's, any CareMetric domain, and now the domains the Hub sends from.
create or replace function private.growth_internal_address(p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  with a as (select lower(btrim(coalesce(p_email, ''))) as email, split_part(lower(btrim(coalesce(p_email, ''))), '@', 2) as domain)
  select coalesce(a.email = (select lower(btrim(s.value #>> '{}')) from private.hub_settings s
                               where s.key = 'agents.owner_email' and jsonb_typeof(s.value) = 'string'), false)
      or a.domain ~ '(^|\.)(caremetric\.ai|caremetricai\.com|caremetricintel\.com|cmcarebase\.com|caremetricadvisors\.com|caremetrictrain\.com)$'
      or private.outreach_sender_domain(a.domain)
  from a;
$$;
revoke all on function private.growth_internal_address(text) from public, anon, authenticated, service_role, hub_app_server;

-- Leads already recorded from a sending domain are tests too, as 20261203190000_owner_leads_internal.sql did for the owner's own.
update private.leads set test = true where not test and contact_email is not null and private.growth_internal_address(contact_email);

-- Who cold email leaves alone (see the header): (kind 'email' with the plain address | 'domain', value, reason 'customer' | 'internal').
create or replace function private.outreach_exclusions() returns table (kind text, value text, reason text)
language sql stable security definer set search_path = '' as $$
  with people as (
    select lower(btrim(b.email)) as email, 'customer'::text as reason, true as whole_domain
      from private.billing_customers b
     where b.livemode and not b.deleted and b.email <> ''
       and exists (select 1 from private.billing_subscriptions s where s.stripe_customer_id = b.stripe_customer_id and s.livemode
                     and s.status in ('trialing', 'active', 'past_due', 'unpaid', 'paused'))
    union all
    select lower(btrim(l.contact_email)), 'customer', true from private.leads l
     where l.kind = 'trial_signup' and not l.test and l.contact_email is not null
    union all
    select lower(btrim(l.contact_email)), 'internal', private.growth_internal_address(l.contact_email) from private.leads l
     where l.test and l.contact_email is not null
    union all
    select c.email, 'internal', false from private.growth_contacts c join private.growth_organizations g on g.id = c.organization_id
     where g.internal
  ), valid as (
    select p.email, p.reason, p.whole_domain, split_part(p.email, '@', 2) as domain from people p
     where p.email ~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' and char_length(p.email) <= 320
  )
  select distinct on (x.kind, x.value) x.kind, x.value, x.reason from (
    select 'email'::text as kind, v.email as value, v.reason from valid v
    union all
    -- A sending mailbox's own domain stays off the blocklist: those addresses are never leads, and Instantly warms them up.
    select 'domain', v.domain, v.reason from valid v
     where v.whole_domain and not private.outreach_personal_domain(v.domain) and not private.outreach_sender_domain(v.domain)
    union all
    select 'domain', g.domain, 'internal' from private.growth_organizations g where g.internal and not private.outreach_personal_domain(g.domain)
  ) x
  where x.kind = 'email' or char_length(x.value) <= 253
  order by x.kind, x.value, case x.reason when 'customer' then 0 else 1 end;
$$;
revoke all on function private.outreach_exclusions() from public, anon, authenticated, service_role, hub_app_server;

-- Instantly's blocklist takes the two new reasons.
alter table private.instantly_blocks drop constraint if exists instantly_blocks_reason_check;
alter table private.instantly_blocks add constraint instantly_blocks_reason_check
  check (reason in ('suppressed', 'do_not_contact', 'opted_out', 'customer', 'internal'));

-- The blocklist feed, as in 20261128230000_instantly_optouts.sql, now with customers, trial users and our own organizations.
create or replace function private.outreach_block_next(p_limit integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  if p_limit is null or p_limit < 1 or p_limit > 200 then raise exception 'Invalid limit' using errcode = '22023'; end if;

  insert into private.instantly_blocks (kind, value, reason, pending)
  select 'domain', d.value, 'do_not_contact', d.value
  from private.outreach_do_not_contact d where d.kind = 'domain'
  on conflict (kind, value) do nothing;

  insert into private.instantly_blocks (kind, value, reason, pending)
  select distinct on (k.hash) 'email', k.hash, k.reason, k.email
  from (
    select a.email, private.email_hash(a.email) as hash,
      case
        when exists (select 1 from private.email_suppressions s where s.email_hash = private.email_hash(a.email)) then 'suppressed'
        when exists (select 1 from private.outreach_do_not_contact d where d.kind = 'email_hash' and d.value = private.email_hash(a.email))
          or (a.ccn is not null and exists (select 1 from private.outreach_do_not_contact d where d.kind = 'ccn' and d.value = a.ccn)) then 'do_not_contact'
        when a.opted_out then 'opted_out'
      end as reason
    from (
      select t.email, case when t.ccn ~ '^[0-9A-Z]{6}$' then t.ccn end as ccn, false as opted_out
        from private.state_launch_targets t where t.email is not null
      union all
      select lower(btrim(c.email)), null, c.eligibility = 'opted_out' from private.growth_contacts c where c.email is not null
      union all
      select lower(btrim(r.email)), case when r.ccn ~ '^[0-9A-Z]{6}$' then r.ccn end, false from private.owner_sequence_recipients r where r.email is not null
    ) a
    where a.email ~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' and char_length(a.email) <= 320
  ) k
  where k.reason is not null
  order by k.hash, case k.reason when 'suppressed' then 0 when 'do_not_contact' then 1 else 2 end
  on conflict (kind, value) do nothing;

  -- Customers, trial users and our own organizations (20261205170000_outreach_customer_exclusions.sql).
  insert into private.instantly_blocks (kind, value, reason, pending)
  select e.kind, case when e.kind = 'email' then private.email_hash(e.value) else e.value end, e.reason, e.value
  from private.outreach_exclusions() e
  where (e.kind = 'email' and char_length(e.value) <= 320)
     or (e.kind = 'domain' and e.value ~ '^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$' and char_length(e.value) between 3 and 253)
  on conflict (kind, value) do nothing;

  return (select coalesce(jsonb_agg(jsonb_build_object('kind', b.kind, 'value', b.pending, 'reason', b.reason, 'attempts', b.attempts)
      order by b.created_at), '[]'::jsonb)
    from (select * from private.instantly_blocks w
      where w.blocked_at is null and w.pending is not null
        and (w.tried_at is null or w.tried_at < now() - make_interval(hours => least(w.attempts, 24)))
      order by w.created_at limit p_limit) b);
end; $$;

-- A state launch's leads, as in 20261128100000_state_launches.sql, now also blocked for a customer, a trial user or our own organization.
create or replace function private.state_launch_leads(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  return (with ex as (select * from private.outreach_exclusions())
    select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'ccn', t.ccn, 'setting', t.setting, 'name', t.name, 'city', t.city,
      'county', t.county, 'countyFips', t.county_fips, 'segment', t.segment, 'chainName', t.chain_name, 'domain', t.domain,
      'personName', t.person_name, 'firstName', t.first_name, 'lastName', t.last_name, 'title', t.title, 'email', t.email,
      'blocked', coalesce(
        private.owner_sequence_check_people(jsonb_build_array(jsonb_build_object('ref', t.id::text, 'email', t.email, 'domain', t.domain,
          'ccn', case when t.ccn ~ '^[0-9A-Z]{6}$' then t.ccn end))) ->> t.id::text,
        case when exists (select 1 from private.growth_contacts c where c.email = t.email and c.eligibility = 'opted_out') then 'do_not_contact' end,
        (select e.reason from ex e
          where (e.kind = 'email' and e.value = t.email)
             or (e.kind = 'domain' and (e.value = split_part(t.email, '@', 2) or e.value = t.domain))
          order by case e.reason when 'customer' then 0 else 1 end limit 1)))
      order by case t.segment when 'chain' then 0 when 'regional' then 1 when 'local' then 2 else 3 end, t.size nulls last, t.name), '[]'::jsonb)
    from private.state_launch_targets t where t.launch_id = p_id and t.status = 'found');
end; $$;

-- The Marketing Manager's own cold email (growth email) stops for an organization on a customer's, a trial user's or our own domain too.
-- private.growth_outreach_stopped has been extended in place since 20261115230000_growth_colleagues.sql; its last test gains one more.
do $$
declare d text := pg_get_functiondef('private.growth_outreach_stopped(uuid)'::regprocedure);
  addition constant text := $q$
  or exists (select 1 from private.growth_organizations g join private.outreach_exclusions() e on e.kind = 'domain' and e.value = lower(g.domain)
    where g.id = p_org)$q$;
begin
  if position('private.outreach_exclusions()' in d) > 0 then return; end if;
  if d !~ ';\s*\$function\$\s*$' then raise exception 'growth_outreach_stopped changed; update this migration' using errcode = '55000'; end if;
  execute regexp_replace(d, ';\s*\$function\$\s*$', addition || E';\n$function$\n');
end $$;
