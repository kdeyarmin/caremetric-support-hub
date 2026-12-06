-- The growth sweeps time out on the customer exclusions (incident of December 5, 2026).
--
-- Why. 20261205170000_outreach_customer_exclusions.sql added one more test to private.growth_outreach_stopped(p_org): whether the
-- organization's domain is on private.outreach_exclusions(). private.growth_snapshot calls growth_outreach_stopped once for every
-- prospect it returns, and outreach_exclusions() builds the whole list each time (about 140 ms in production on 2026-12-06, with 373
-- leads), so a page of 100 prospects took more than 10 seconds and the application server cancelled it (statement timeout). From
-- 2026-12-05 07:19 UTC every Marketing Manager pipeline sweep (growth.pipeline) and every Account Manager sweep (growth.success)
-- failed: 77 tasks in the first 19 hours, and no prospect was planned, drafted or followed up.
--
-- What. private.outreach_excluded_domain(p_domain) answers the same question for one domain, with lookups on the same sources and the
-- same rules (a live customer's billing contact, an Intel trial user, our own test leads and internal organizations; never a mail
-- service's domain; never a domain the Hub sends from), and growth_outreach_stopped asks it instead of reading the whole list. Checked
-- against production on 2026-12-06 before it was written: the same answer for all 788 domains of growth organizations, billing
-- customers and leads, in about 0.4 ms an organization instead of 140 ms. outreach_exclusions() itself is unchanged and still feeds
-- Instantly's blocklist and a state launch's build, which read it once a call.
--
-- Nothing is sent or stopped differently by this migration; it only makes the same check fast.
set local lock_timeout = '10s';

-- Whether private.outreach_exclusions() lists (kind 'domain', value lower(p_domain)), without building the list. Keep the two in step:
-- supabase/tests/999_outreach_excluded_domain.test.sql compares them.
create or replace function private.outreach_excluded_domain(p_domain text) returns boolean
language sql stable security definer set search_path = '' as $$
  with d as (select lower(p_domain) as domain)
  select coalesce(d.domain <> '' and char_length(d.domain) <= 253 and (
    -- One of our own organizations, by its own domain.
    exists (select 1 from private.growth_organizations g
             where g.internal and g.domain = d.domain and not private.outreach_personal_domain(g.domain))
    -- A business domain (never a mail service's, never one the Hub sends from) of a person cold email leaves alone.
    or (not private.outreach_personal_domain(d.domain) and not private.outreach_sender_domain(d.domain) and (
      -- The billing contact of a live subscription of any product.
      exists (select 1 from private.billing_customers b
               where b.livemode and not b.deleted and b.email <> ''
                 and split_part(lower(btrim(b.email)), '@', 2) = d.domain
                 and lower(btrim(b.email)) ~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' and char_length(lower(btrim(b.email))) <= 320
                 and exists (select 1 from private.billing_subscriptions s where s.stripe_customer_id = b.stripe_customer_id and s.livemode
                               and s.status in ('trialing', 'active', 'past_due', 'unpaid', 'paused')))
      -- Someone who started an Intel trial on the sign-up form.
      or exists (select 1 from private.leads l
                  where l.kind = 'trial_signup' and not l.test and l.contact_email is not null
                    and split_part(lower(btrim(l.contact_email)), '@', 2) = d.domain
                    and lower(btrim(l.contact_email)) ~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' and char_length(lower(btrim(l.contact_email))) <= 320)
      -- Our own tests, from one of our own addresses.
      or exists (select 1 from private.leads l
                  where l.test and l.contact_email is not null
                    and split_part(lower(btrim(l.contact_email)), '@', 2) = d.domain
                    and lower(btrim(l.contact_email)) ~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' and char_length(lower(btrim(l.contact_email))) <= 320
                    and private.growth_internal_address(l.contact_email))))
  ), false)
  from d;
$$;
revoke all on function private.outreach_excluded_domain(text) from public, anon, authenticated, service_role, hub_app_server;

-- growth_outreach_stopped's last test asks the one domain instead of reading the whole list (it has been extended in place since
-- 20261115230000_growth_colleagues.sql; 20261205170000 added the test this replaces).
do $$
declare d text := pg_get_functiondef('private.growth_outreach_stopped(uuid)'::regprocedure);
  old_test constant text := $q$exists (select 1 from private.growth_organizations g join private.outreach_exclusions() e on e.kind = 'domain' and e.value = lower(g.domain)
    where g.id = p_org)$q$;
  new_test constant text := $q$exists (select 1 from private.growth_organizations g where g.id = p_org and private.outreach_excluded_domain(g.domain))$q$;
begin
  if position(new_test in d) > 0 and position('private.outreach_exclusions()' in d) = 0 then return; end if;
  if position(old_test in d) = 0 then raise exception 'growth_outreach_stopped changed; update this migration' using errcode = '55000'; end if;
  execute replace(d, old_test, new_test);
end $$;
