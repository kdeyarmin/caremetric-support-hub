-- Issue #368: LinkedIn company lists by market for CareMetric Intel's ads.
--
-- hub.growth_roster_companies() gave the owner one LinkedIn company list of every roster agency, home health and hospice together and
-- with or without a confirmed website. An ad made for one market could then reach another market's companies. The Growth screen now
-- builds one list a market (server/growth/linkedin-cohorts.mjs) from this read: every roster agency with its market, whether its own
-- website was confirmed, and whether its company is a customer, internal or disqualified, so the server leaves those out.
--
-- A customer is what the growth workflow already calls one (20261113170000_growth_trial_link.sql): an organization linked to a Hub
-- tenant, or one whose CareMetric Intel opportunity is in a trial or paid. Nothing here creates an audience or changes a campaign.
set local lock_timeout = '10s';

create or replace function hub.growth_linkedin_cohort_rows() returns jsonb
language plpgsql stable security definer set search_path = '' as $$ begin
  perform hub.authorize_app_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('ccn', t.ccn, 'name', t.name, 'setting', t.setting, 'city', t.city, 'state', t.state,
      'zip', t.zip, 'rank', t.rank, 'status', t.status, 'organizationId', o.id, 'organization', o.name, 'domain', o.domain,
      'internal', coalesce(o.internal, false),
      'customer', o.tenant_id is not null or coalesce(g.stage in ('trial', 'activated', 'paying', 'retained'), false),
      'disqualified', coalesce(g.stage = 'disqualified', false)) order by t.ccn)
    from private.growth_roster_targets t
    left join private.growth_organizations o on o.id = t.organization_id
    left join private.growth_opportunities g on g.organization_id = o.id and g.product = 'caremetric-intel'), '[]'::jsonb);
end; $$;

revoke all on function hub.growth_linkedin_cohort_rows() from public, anon, service_role;
grant execute on function hub.growth_linkedin_cohort_rows() to authenticated;

-- The mixed list is retired: the Growth screen offers only the lists by market. The function keeps its name and its owner check, because
-- the paid ads contract gate (20261113230100_ads_buildout_contract.sql), which server/backend-contract-integration.mjs replays, requires
-- both; it now refuses every call. Its grants are kept.
create or replace function hub.growth_roster_companies() returns jsonb
language plpgsql stable security definer set search_path = '' as $$ begin
  perform hub.authorize_app_admin();
  raise exception 'The mixed LinkedIn company list is retired; use hub.growth_linkedin_cohort_rows().' using errcode = '0A000';
end; $$;
