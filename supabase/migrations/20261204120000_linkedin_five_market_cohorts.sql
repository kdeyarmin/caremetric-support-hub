-- Issue #368, next stage: the LinkedIn company lists for all five of Intel's markets (server/growth/linkedin-cohorts.mjs).
--
-- 1. hub.growth_linkedin_cohort_rows() also says how each roster agency's website was confirmed (its CMS telephone number, its name and
--    place, or the owner's choice), so the lists can say which confirmation each company rests on.
-- 2. hub.growth_linkedin_customer_markers(): the customers' websites and names, so a customer is left off every list even when the
--    company the roster or Intel's directory found is not linked to it: the websites of organizations that are customers (a Hub tenant,
--    or a CareMetric Intel opportunity in a trial or paid), the business email domains of CareMetric Intel tenants' billing customers (never
--    a free mail domain), and the names of CareMetric Intel tenants. The names only ever leave a company out.
--
-- Owner reads only. Nothing here creates an audience, changes a campaign or sends anything.
set local lock_timeout = '10s';

create or replace function hub.growth_linkedin_cohort_rows() returns jsonb
language plpgsql stable security definer set search_path = '' as $$ begin
  perform hub.authorize_app_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('ccn', t.ccn, 'name', t.name, 'setting', t.setting, 'city', t.city, 'state', t.state,
      'zip', t.zip, 'rank', t.rank, 'status', t.status, 'organizationId', o.id, 'organization', o.name, 'domain', o.domain,
      'confirmation', t.confirmation, 'internal', coalesce(o.internal, false),
      'customer', o.tenant_id is not null or coalesce(g.stage in ('trial', 'activated', 'paying', 'retained'), false),
      'disqualified', coalesce(g.stage = 'disqualified', false)) order by t.ccn)
    from private.growth_roster_targets t
    left join private.growth_organizations o on o.id = t.organization_id
    left join private.growth_opportunities g on g.organization_id = o.id and g.product = 'caremetric-intel'), '[]'::jsonb);
end; $$;

revoke all on function hub.growth_linkedin_cohort_rows() from public, anon, service_role;
grant execute on function hub.growth_linkedin_cohort_rows() to authenticated;

create or replace function hub.growth_linkedin_customer_markers() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare free_mail constant text[] := array['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com',
  'ymail.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'comcast.net', 'verizon.net', 'att.net', 'sbcglobal.net', 'bellsouth.net', 'cox.net',
  'charter.net', 'protonmail.com', 'proton.me', 'mail.com', 'gmx.com', 'zoho.com', 'fastmail.com', 'hey.com'];
begin
  perform hub.authorize_app_admin();
  return jsonb_build_object(
    'domains', coalesce((select jsonb_agg(distinct x.domain order by x.domain) from (
        select lower(btrim(o.domain)) as domain
          from private.growth_organizations o
          left join private.growth_opportunities g on g.organization_id = o.id and g.product = 'caremetric-intel'
         where o.domain is not null and (o.tenant_id is not null or g.stage in ('trial', 'activated', 'paying', 'retained'))
        union
        select lower(btrim(split_part(c.email, '@', 2)))
          from private.billing_customers c
          join hub.tenant_products tp on tp.tenant_id = c.tenant_id
          join hub.products p on p.id = tp.product_id and p.slug = 'caremetric-intel'
         where not c.deleted and c.email like '%_@_%') x
      where x.domain ~ '^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$' and not (x.domain = any(free_mail))), '[]'::jsonb),
    'names', coalesce((select jsonb_agg(distinct t.name order by t.name)
        from hub.tenants t
        join hub.tenant_products tp on tp.tenant_id = t.id
        join hub.products p on p.id = tp.product_id and p.slug = 'caremetric-intel'), '[]'::jsonb));
end; $$;

revoke all on function hub.growth_linkedin_customer_markers() from public, anon, service_role;
grant execute on function hub.growth_linkedin_customer_markers() to authenticated;
