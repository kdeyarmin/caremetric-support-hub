-- Agency report opens from cold email (owner, 2026-12-13, "Do 1": send home health and hospice agencies their own report, not their
-- county's). A state launch's home health agency or hospice is now linked to its own market report on Intel (server/outreach/report-offer.mjs),
-- signed with the lead's hidden reference (`r`, private.outreach_link_refs) as its county report link is. Intel records such an open among
-- the agency report opens it already sends the Hub (POST /api/hub/report-views), whose recorder takes only an opportunity's id
-- (private.growth_report_views_record) and passes these by. They are kept here by the same reference, and the two readers of county report
-- opens (the campaign attribution and the Monday scorecard's report openers) count either kind of report open.
set local lock_timeout = '10s';

create table if not exists private.agency_report_link_views (
  id bigint primary key check (id >= 0),
  ref text not null check (ref ~ '^[A-Za-z0-9_-]{16,40}$'),
  ccn text check (ccn ~ '^[0-9A-Z]{6}$'),
  viewed_at timestamptz not null,
  viewed_hour timestamptz not null,
  unique (ref, viewed_hour)
);
create index if not exists agency_report_link_views_ref_idx on private.agency_report_link_views (ref);
alter table private.agency_report_link_views enable row level security;
revoke all on private.agency_report_link_views from public, anon, authenticated, service_role, hub_app_server;

-- A page of Intel's agency report opens, as server/growth/views.mjs reads it: only an open whose reference is a cold email lead's is kept
-- (an opportunity's is growth_report_views_record's, an owner sequence's the sequence's), one an hour for each lead, each open once.
create or replace function private.agency_report_link_views_record(p_views jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb; v_id bigint; v_at timestamptz; v_ref text; v_ccn text; v_recorded integer := 0; v_ignored integer := 0;
begin
  perform private.require_hub_app_server();
  if jsonb_typeof(p_views) is distinct from 'array' or jsonb_array_length(p_views) > 500 then
    raise exception 'Invalid page' using errcode = '22023';
  end if;
  for v in select value from jsonb_array_elements(p_views) loop
    begin
      v_id := (v ->> 'id')::bigint; v_at := (v ->> 'viewed_at')::timestamptz;
    exception when others then v_ignored := v_ignored + 1; continue;
    end;
    v_ref := coalesce(v ->> 'ref', '');
    v_ccn := nullif(v ->> 'ccn', '');
    if v_id is null or v_id < 0 or v_ref !~ '^[A-Za-z0-9_-]{16,40}$' or v_at is null or v_at > now() + interval '5 minutes'
      or (v_ccn is not null and v_ccn !~ '^[0-9A-Z]{6}$')
      or not exists (select 1 from private.outreach_link_refs r where r.ref = v_ref) then
      v_ignored := v_ignored + 1; continue;
    end if;
    insert into private.agency_report_link_views (id, ref, ccn, viewed_at, viewed_hour)
    values (v_id, v_ref, v_ccn, v_at, date_trunc('hour', v_at))
    on conflict do nothing;
    if found then v_recorded := v_recorded + 1; else v_ignored := v_ignored + 1; end if;
  end loop;
  return jsonb_build_object('recorded', v_recorded, 'ignored', v_ignored);
end; $$;
revoke all on function private.agency_report_link_views_record(jsonb) from public, anon, authenticated, service_role;
grant execute on function private.agency_report_link_views_record(jsonb) to hub_app_server;

-- Campaign attribution (20261209040000_intel_campaign_attribution.sql) as it was, a lead that opened either report counted as opened.
-- Replacing a function keeps its grants.
create or replace function private.intel_campaign_attribution() returns jsonb
language sql stable security definer set search_path = '' as $$
with refs as (
  select r.ref, r.campaign_id, r.campaign_name, r.state_code, r.email,
    split_part(r.email, '@', 2) as domain
  from private.outreach_link_refs r
), opened as (
  select ref from private.county_report_link_views
  union
  select ref from private.agency_report_link_views
), trials as (
  select l.id, l.contact_email, lower(l.contact_email) as email_key, split_part(lower(l.contact_email), '@', 2) as domain, l.utm_term
  from private.leads l
  where l.source = 'intel' and l.kind = 'trial_signup' and not l.test
    and l.contact_email is not null and not private.growth_internal_address(l.contact_email)
), email_campaign as (
  select email, count(distinct campaign_id) as campaigns, min(campaign_id) as campaign_id from refs group by email
), domain_campaign as (
  select domain, count(distinct campaign_id) as campaigns, min(campaign_id) as campaign_id
  from refs where not private.outreach_consumer_domain(domain) group by domain
), assigned as (
  select t.id, t.contact_email,
    case when by_ref.campaign_id is not null then 'ref'
      when by_email.campaigns = 1 then 'email'
      when by_domain.campaigns = 1 then 'domain'
      else 'unattributed' end as method,
    coalesce(by_ref.campaign_id,
      case when by_email.campaigns = 1 then by_email.campaign_id end,
      case when by_domain.campaigns = 1 then by_domain.campaign_id end) as campaign_id,
    (by_ref.campaign_id is null and by_email.campaigns is distinct from 1 and coalesce(by_domain.campaigns, 0) > 1)
      or (by_ref.campaign_id is null and by_email.campaigns is distinct from 1 and by_domain.campaigns = 1) as ambiguous
  from trials t
  left join refs by_ref on by_ref.ref = t.utm_term
  left join email_campaign by_email on by_email.email = t.email_key
  left join domain_campaign by_domain on by_domain.domain = t.domain
), paid as (
  select a.id from assigned a
  where exists (
    select 1 from private.billing_customers c
    join private.billing_subscriptions s on s.tenant_id = c.tenant_id and s.stripe_customer_id = c.stripe_customer_id
    join hub.products p on p.id = s.product_id and p.slug = 'caremetric-intel'
    where not c.deleted and c.livemode = coalesce((select livemode from private.billing_settings), false)
      and s.livemode = c.livemode and lower(c.email) = lower(a.contact_email)
      and (s.status = 'active' or exists (
        select 1 from private.billing_invoices i
        where i.stripe_subscription_id = s.stripe_subscription_id and i.livemode = s.livemode
          and i.status = 'paid' and i.amount_paid > 0)))
), campaign as (
  select r.campaign_id, max(r.campaign_name) as campaign, min(r.state_code) as state,
    count(*)::integer as leads,
    count(*) filter (where o.ref is not null)::integer as opens
  from refs r left join opened o on o.ref = r.ref
  group by r.campaign_id
), campaign_trials as (
  select a.campaign_id,
    count(*) filter (where a.method = 'ref')::integer as trials_ref,
    count(*) filter (where a.method in ('email', 'domain'))::integer as trials_email,
    count(*) filter (where a.method <> 'unattributed' and p.id is not null)::integer as paid,
    count(*) filter (where a.ambiguous and a.method = 'domain')::integer as ambiguous
  from assigned a left join paid p on p.id = a.id
  where a.campaign_id is not null group by a.campaign_id
), campaign_rows as (
  select 1 as ord, 'campaign'::text as kind, c.campaign, c.state, c.leads, s.emailed, c.opens,
    coalesce(t.trials_ref, 0) as "trialsRef", coalesce(t.trials_email, 0) as "trialsEmail",
    coalesce(t.paid, 0) as paid, coalesce(t.ambiguous, 0) as ambiguous
  from campaign c
  left join campaign_trials t on t.campaign_id = c.campaign_id
  left join private.outreach_campaign_stats s on s.campaign_id = c.campaign_id
), state_rows as (
  select 2 as ord, 'state'::text as kind, coalesce(state, 'State not recorded') as campaign, state,
    sum(leads)::integer as leads, sum(emailed)::integer as emailed, sum(opens)::integer as opens,
    sum("trialsRef")::integer as "trialsRef", sum("trialsEmail")::integer as "trialsEmail",
    sum(paid)::integer as paid, sum(ambiguous)::integer as ambiguous
  from campaign_rows group by state
), total_row as (
  select 3 as ord, 'total'::text as kind, 'All campaigns'::text as campaign, null::text as state,
    coalesce(sum(leads), 0)::integer as leads, sum(emailed)::integer as emailed, coalesce(sum(opens), 0)::integer as opens,
    coalesce(sum("trialsRef"), 0)::integer as "trialsRef", coalesce(sum("trialsEmail"), 0)::integer as "trialsEmail",
    coalesce(sum(paid), 0)::integer as paid, coalesce(sum(ambiguous), 0)::integer as ambiguous
  from campaign_rows
), unattributed as (
  select 4 as ord, 'unattributed'::text as kind, 'Unattributed'::text as campaign, null::text as state,
    0 as leads, null::integer as emailed, 0 as opens, 0 as "trialsRef",
    count(*)::integer as "trialsEmail",
    count(*) filter (where p.id is not null)::integer as paid,
    count(*) filter (where a.ambiguous)::integer as ambiguous
  from assigned a left join paid p on p.id = a.id
  where a.method = 'unattributed'
), rows as (
  select * from campaign_rows union all select * from state_rows union all select * from total_row union all select * from unattributed
)
select jsonb_build_object('rows', coalesce((
  select jsonb_agg(jsonb_build_object(
    'kind', kind, 'campaign', campaign, 'state', state, 'leads', leads, 'emailed', emailed, 'opens', opens,
    'trialsRef', "trialsRef", 'trialsEmail', "trialsEmail", 'paid', paid, 'ambiguous', ambiguous)
    order by ord, state nulls last, campaign)
  from rows), '[]'::jsonb));
$$;

-- The Monday scorecard's campaigns (20261210140000_instantly_learning.sql) as they were, an agency report open counted as a report opener.
create or replace function private.state_launch_campaign_map() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'state', c.state, 'segment', c.segment,
      'people', (select count(*)::integer from private.state_launch_targets t where t.campaign_id = c.id and t.status in ('added', 'replied', 'opted_out', 'bounced')),
      'bounced', (select count(*)::integer from private.state_launch_targets t where t.campaign_id = c.id and t.status = 'bounced'),
      'optedOut', (select count(*)::integer from private.state_launch_targets t where t.campaign_id = c.id and t.status = 'opted_out'),
      'reportOpeners', (select count(distinct r.ref)::integer from private.outreach_link_refs r
                         where r.campaign_id = c.id and (exists (select 1 from private.county_report_link_views v where v.ref = r.ref)
                           or exists (select 1 from private.agency_report_link_views v where v.ref = r.ref))))
      order by c.state, c.segment, c.id), '[]'::jsonb)
    from (select e.value ->> 'id' as id, min(s.state) as state, min(e.key) as segment
            from private.state_launches s
            cross join lateral jsonb_each(case when jsonb_typeof(s.campaigns) = 'object' then s.campaigns else '{}'::jsonb end) e
           where e.value ->> 'id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and e.key ~ '^[a-z_]{1,40}$'
           group by e.value ->> 'id'
           limit 400) c);
end; $$;
