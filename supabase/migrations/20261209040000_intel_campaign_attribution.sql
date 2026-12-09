-- County-report attribution for CareMetric Intel cold email (owner, 2026-12-09).
--
-- A signed county-report link names a county, not a person. This adds a hidden reference per Instantly lead, stored here and later
-- placed in the token's optional claim `r` when links are re-minted. Intel records a human open of a link that carries `r` and the Hub
-- reads those opens (POST /api/hub/county-report-views), the same 15-minute read as agency report opens. A trial is the reference on
-- the signup (utm_term), else the same email, else the business's email domain. A domain used by more than one campaign is not credited
-- to a campaign. Paid is an Intel subscription the Hub already mirrors from Stripe.
--
-- Nothing here changes an Instantly campaign, re-mints a link, or turns email open tracking on or off.
set local lock_timeout = '10s';

insert into private.hub_settings (key, kind) values ('growth.county_report_views', 'flag') on conflict (key) do nothing;

-- The reference is 16 random bytes, base64url, with the padding removed (22 characters). It is stable: the same Instantly lead keeps it.
create table if not exists private.outreach_link_refs (
  ref text primary key check (ref ~ '^[A-Za-z0-9_-]{16,40}$'),
  instantly_lead_id text not null unique check (instantly_lead_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  email text not null check (email = lower(email) and char_length(email) <= 320 and email ~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$'),
  campaign_id text not null check (campaign_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  campaign_name text not null default '' check (char_length(campaign_name) <= 200),
  state_launch_id uuid references private.state_launches(id) on delete set null,
  state_code text check (state_code ~ '^[A-Z]{2}$'),
  county_fips text check (county_fips ~ '^\d{5}$'),
  created_at timestamptz not null default now()
);
create index if not exists outreach_link_refs_campaign_idx on private.outreach_link_refs (campaign_id);
create index if not exists outreach_link_refs_email_idx on private.outreach_link_refs (email);
create index if not exists outreach_link_refs_domain_idx on private.outreach_link_refs (split_part(email, '@', 2));

-- How far the read-only walk of Instantly's leads has got. A null campaign starts again at the first campaign.
create table if not exists private.outreach_link_ref_sync (
  id boolean primary key default true check (id),
  campaign_id text check (campaign_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  after_lead text check (char_length(after_lead) <= 200),
  synced_at timestamptz
);
insert into private.outreach_link_ref_sync (id) values (true) on conflict (id) do nothing;

-- Instantly's count of people a campaign has emailed (its contacted count). Read, never written back to Instantly.
create table if not exists private.outreach_campaign_stats (
  campaign_id text primary key check (campaign_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  campaign_name text not null default '' check (char_length(campaign_name) <= 200),
  emailed integer check (emailed >= 0),
  synced_at timestamptz not null default now()
);

-- One human open Intel recorded. Intel already skips link scanners and keeps one row per reference per hour.
create table if not exists private.county_report_link_views (
  id bigint primary key check (id >= 0),
  ref text not null check (ref ~ '^[A-Za-z0-9_-]{16,40}$'),
  county_fips text check (county_fips ~ '^\d{5}$'),
  viewed_at timestamptz not null,
  viewed_hour timestamptz not null,
  unique (ref, viewed_hour)
);
create index if not exists county_report_link_views_ref_idx on private.county_report_link_views (ref);

create table if not exists private.county_report_view_sync (
  id boolean primary key default true check (id),
  after_id bigint not null default 0 check (after_id >= 0),
  synced_at timestamptz
);
insert into private.county_report_view_sync (id) values (true) on conflict (id) do nothing;

alter table private.outreach_link_refs enable row level security;
alter table private.outreach_link_ref_sync enable row level security;
alter table private.outreach_campaign_stats enable row level security;
alter table private.county_report_link_views enable row level security;
alter table private.county_report_view_sync enable row level security;
revoke all on private.outreach_link_refs, private.outreach_link_ref_sync, private.outreach_campaign_stats,
  private.county_report_link_views, private.county_report_view_sync
  from public, anon, authenticated, service_role, hub_app_server;

-- Pennsylvania's six campaigns built by hand, before a launch recorded them. The state is a label for the dashboard only.
create or replace function private.outreach_hand_built_state(p_campaign text) returns text
language sql immutable set search_path = '' as $$
  select case when p_campaign in (
    'f00275f1-631f-4b7f-94e2-c121f78014a8', 'd1dead79-7e80-44dd-850c-6c06fdb4732a', '57f2418a-c125-4fdb-b26d-a3fd04ff4f38',
    'f1808c1a-a5c4-4370-b30a-5664c6745233', '3843a1e4-ef18-4b57-bdfe-b29b4f1a5e27', '7deb4b8f-30fd-4795-86cb-27e83fabf5f4'
  ) then 'PA' end;
$$;
revoke all on function private.outreach_hand_built_state(text) from public, anon, authenticated, service_role, hub_app_server;

-- A personal mailbox is not a business's domain, so it never attributes a trial.
create or replace function private.outreach_consumer_domain(p_domain text) returns boolean
language sql immutable set search_path = '' as $$
  select lower(coalesce(p_domain, '')) in (
    'gmail.com', 'googlemail.com', 'yahoo.com', 'ymail.com', 'hotmail.com', 'outlook.com', 'live.com', 'msn.com',
    'icloud.com', 'me.com', 'mac.com', 'aol.com', 'comcast.net', 'verizon.net', 'att.net', 'sbcglobal.net',
    'proton.me', 'protonmail.com', 'gmx.com', 'mail.com');
$$;
revoke all on function private.outreach_consumer_domain(text) from public, anon, authenticated, service_role, hub_app_server;

-- Server: remember each lead's reference. The same Instantly lead id always gets the same reference back.
create or replace function private.outreach_link_ref_ensure(p_leads jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare v jsonb; v_lead text; v_campaign text; v_email text; v_name text; v_fips text; v_state text; v_launch uuid;
  v_ref text; v_try integer; v_count integer := 0;
begin
  perform private.require_hub_app_server();
  if jsonb_typeof(p_leads) is distinct from 'array' or jsonb_array_length(p_leads) > 200 then
    raise exception 'Invalid lead page' using errcode = '22023';
  end if;
  for v in select value from jsonb_array_elements(p_leads) loop
    v_lead := lower(coalesce(v ->> 'leadId', ''));
    v_campaign := lower(coalesce(v ->> 'campaignId', ''));
    v_email := lower(btrim(coalesce(v ->> 'email', '')));
    v_name := left(coalesce(v ->> 'campaignName', ''), 200);
    v_fips := nullif(v ->> 'countyFips', '');
    v_state := nullif(v ->> 'state', '');
    if v_lead !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or v_campaign !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or v_email !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' or char_length(v_email) > 320
      or (v_fips is not null and v_fips !~ '^\d{5}$')
      or (v_state is not null and v_state !~ '^[A-Z]{2}$') then
      continue;
    end if;
    v_launch := null; v_state := coalesce(v_state, private.outreach_hand_built_state(v_campaign));
    select l.id, l.state into v_launch, v_name
      from private.state_launches l
      cross join lateral jsonb_each(l.campaigns) entry
      where entry.value ->> 'id' = v_campaign
      limit 1;
    -- A campaign no launch lists leaves the state already chosen. SELECT INTO would otherwise clear it.
    if found then v_state := coalesce(v_state, v_name); else v_launch := null; end if;
    v_name := left(coalesce(v ->> 'campaignName', ''), 200);
    if exists (select 1 from private.outreach_link_refs where instantly_lead_id = v_lead) then
      update private.outreach_link_refs set
        email = v_email, campaign_id = v_campaign, campaign_name = v_name,
        county_fips = coalesce(v_fips, county_fips),
        state_code = coalesce(v_state, state_code),
        state_launch_id = coalesce(v_launch, state_launch_id)
      where instantly_lead_id = v_lead;
      v_count := v_count + 1;
      continue;
    end if;
    v_ref := null;
    for v_try in 1..5 loop
      v_ref := rtrim(translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/', '-_'), '=');
      exit when not exists (select 1 from private.outreach_link_refs where ref = v_ref);
      v_ref := null;
    end loop;
    if v_ref is null then raise exception 'Could not mint a reference' using errcode = '23505'; end if;
    insert into private.outreach_link_refs (ref, instantly_lead_id, email, campaign_id, campaign_name, state_launch_id, state_code, county_fips)
    values (v_ref, v_lead, v_email, v_campaign, v_name, v_launch, v_state, v_fips);
    v_count := v_count + 1;
  end loop;
  update private.outreach_link_ref_sync set synced_at = now() where id;
  return v_count;
end; $$;
revoke all on function private.outreach_link_ref_ensure(jsonb) from public, anon, authenticated, service_role;
grant execute on function private.outreach_link_ref_ensure(jsonb) to hub_app_server;

create or replace function private.outreach_link_ref_cursor() returns jsonb
language plpgsql stable security definer set search_path = '' as $$ begin
  perform private.require_hub_app_server();
  return (select jsonb_build_object('campaignId', campaign_id, 'after', after_lead) from private.outreach_link_ref_sync where id);
end; $$;
revoke all on function private.outreach_link_ref_cursor() from public, anon, authenticated, service_role;
grant execute on function private.outreach_link_ref_cursor() to hub_app_server;

create or replace function private.outreach_link_ref_cursor_save(p_campaign text, p_after text) returns void
language plpgsql security definer set search_path = '' as $$ begin
  perform private.require_hub_app_server();
  if p_campaign is not null and p_campaign !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Invalid campaign' using errcode = '22023';
  end if;
  if p_after is not null and char_length(p_after) > 200 then raise exception 'Invalid cursor' using errcode = '22023'; end if;
  update private.outreach_link_ref_sync set campaign_id = p_campaign, after_lead = p_after, synced_at = now() where id;
end; $$;
revoke all on function private.outreach_link_ref_cursor_save(text, text) from public, anon, authenticated, service_role;
grant execute on function private.outreach_link_ref_cursor_save(text, text) to hub_app_server;

create or replace function private.outreach_campaign_stats_save(p_rows jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare v jsonb; v_count integer := 0; v_id text; v_emailed integer;
begin
  perform private.require_hub_app_server();
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 200 then
    raise exception 'Invalid campaign page' using errcode = '22023';
  end if;
  for v in select value from jsonb_array_elements(p_rows) loop
    v_id := lower(coalesce(v ->> 'campaignId', ''));
    if v_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then continue; end if;
    v_emailed := case when (v ->> 'emailed') ~ '^[0-9]+$' then (v ->> 'emailed')::integer end;
    insert into private.outreach_campaign_stats (campaign_id, campaign_name, emailed)
    values (v_id, left(coalesce(v ->> 'campaignName', ''), 200), v_emailed)
    on conflict (campaign_id) do update set campaign_name = excluded.campaign_name, emailed = excluded.emailed, synced_at = now();
    v_count := v_count + 1;
  end loop;
  return v_count;
end; $$;
revoke all on function private.outreach_campaign_stats_save(jsonb) from public, anon, authenticated, service_role;
grant execute on function private.outreach_campaign_stats_save(jsonb) to hub_app_server;

create or replace function private.county_report_views_cursor() returns bigint
language plpgsql stable security definer set search_path = '' as $$ begin
  perform private.require_hub_app_server();
  return (select after_id from private.county_report_view_sync where id);
end; $$;
revoke all on function private.county_report_views_cursor() from public, anon, authenticated, service_role;
grant execute on function private.county_report_views_cursor() to hub_app_server;

create or replace function private.county_report_views_record(p_views jsonb, p_next bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb; v_id bigint; v_at timestamptz; v_ref text; v_fips text; v_recorded integer := 0; v_ignored integer := 0;
begin
  perform private.require_hub_app_server();
  if jsonb_typeof(p_views) is distinct from 'array' or jsonb_array_length(p_views) > 500 or p_next is null or p_next < 0 then
    raise exception 'Invalid page' using errcode = '22023';
  end if;
  for v in select value from jsonb_array_elements(p_views) loop
    begin
      v_id := (v ->> 'id')::bigint; v_at := (v ->> 'viewed_at')::timestamptz;
    exception when others then v_ignored := v_ignored + 1; continue;
    end;
    v_ref := coalesce(v ->> 'ref', '');
    v_fips := nullif(v ->> 'county_fips', '');
    if v_ref !~ '^[A-Za-z0-9_-]{16,40}$' or v_at is null or v_at > now() + interval '5 minutes'
      or (v_fips is not null and v_fips !~ '^\d{5}$') then
      v_ignored := v_ignored + 1; continue;
    end if;
    begin
      insert into private.county_report_link_views (id, ref, county_fips, viewed_at, viewed_hour)
      values (v_id, v_ref, v_fips, v_at, date_trunc('hour', v_at));
      v_recorded := v_recorded + 1;
    exception when unique_violation then v_ignored := v_ignored + 1;
    end;
  end loop;
  update private.county_report_view_sync set after_id = greatest(after_id, p_next), synced_at = now() where id;
  return jsonb_build_object('recorded', v_recorded, 'ignored', v_ignored);
end; $$;
revoke all on function private.county_report_views_record(jsonb, bigint) from public, anon, authenticated, service_role;
grant execute on function private.county_report_views_record(jsonb, bigint) to hub_app_server;

-- One row per campaign, one roll-up per state, a total, and the trials that match no campaign.
-- trialsRef: utm_term is that lead's reference. trialsEmail: the signup email, or a business domain used by only one campaign.
-- ambiguous: domain matches, including those not credited because the domain is in more than one campaign.
create or replace function private.intel_campaign_attribution() returns jsonb
language sql stable security definer set search_path = '' as $$
with refs as (
  select r.ref, r.campaign_id, r.campaign_name, r.state_code, r.email,
    split_part(r.email, '@', 2) as domain
  from private.outreach_link_refs r
), opened as (
  select distinct ref from private.county_report_link_views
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
revoke all on function private.intel_campaign_attribution() from public, anon, authenticated, service_role, hub_app_server;

create or replace function hub.intel_campaign_attribution() returns jsonb
language plpgsql stable security definer set search_path = '' as $$ begin
  perform hub.authorize_app_admin();
  return private.intel_campaign_attribution();
end; $$;
revoke all on function hub.intel_campaign_attribution() from public, anon, service_role;
grant execute on function hub.intel_campaign_attribution() to authenticated;
