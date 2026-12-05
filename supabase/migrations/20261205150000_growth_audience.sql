-- Websites for the LinkedIn company lists, found without making anyone a prospect (owner decision 2026-12-05; docs/CUSTOMER_GROWTH.md,
-- "Websites for the LinkedIn company lists").
--
-- The five market lists (server/growth/linkedin-cohorts.mjs) need each company's own website, and LinkedIn needs 300 companies on a list.
-- Until now a website was confirmed only by the Medicare roster's look-ups (growth_roster_targets), which also graduate the agency into the
-- outreach pipeline, so the lists could grow only where the owner was prospecting by email (Pennsylvania). This migration lets the
-- Marketing Manager confirm websites for the lists alone:
--
-- - private.growth_audience_targets: one row per provider of Intel's company directory (company_directory in its signed feed: home
--   health and hospice from the newest Provider of Services quarter, nursing homes from the nursing home directory, and personal care
--   and assisted living homes only where the state's terms allow advertising use; family-home programs and withheld names never come).
--   It keeps the directory's record and, once a look-up confirms it, the provider's own website and how it was confirmed (its CMS
--   telephone number on the site, or its name and place). It never creates a growth organization, opportunity, contact or message;
-- - private.growth_audience_sync: where each market's weekly read of the directory is;
-- - private.growth_audience_usage: look-ups and Hunter searches per Eastern day, so the owner's daily and monthly numbers hold;
-- - server functions to save a page of the directory, hand out the next providers to look up (nursing home chains first, one facility
--   standing for its chain, at most three tries a chain; never a CCN the roster already looks up, nor a facility of a chain already
--   confirmed), record what a look-up found, and report where each market stands;
-- - hub.growth_linkedin_audience_rows(): the owner's read, in the shape the list builder reads a directory record;
-- - seven settings (Settings -> Customer growth), the switch off;
-- - the growth.audience schedule (every 30 minutes; it does nothing while the switch is off).
--
-- Nothing here sends anything, uploads an audience, changes a campaign or loosens a send check.
set local lock_timeout = '10s';

insert into private.hub_settings (key, kind) values
  ('growth.audience', 'flag'),
  ('growth.audience_markets', 'list'),
  ('growth.audience_states', 'list'),
  ('growth.audience_daily', 'number'),
  ('growth.audience_monthly', 'number'),
  ('growth.audience_hunter_monthly', 'number'),
  ('growth.audience_keep_low_yield', 'list')
on conflict (key) do nothing;

create table private.growth_audience_targets (
  key text primary key check (key ~ '^(ccn:[0-9A-Z]{6,10}|license:[A-Z]{2}\|[a-z_]{1,60}\|.{1,64})$'),
  market text not null check (market in ('home_health', 'hospice', 'skilled_nursing', 'personal_care', 'assisted_living')),
  source text not null check (source in ('cms_provider_of_services', 'cms_nursing_home_directory', 'state_licensing')),
  name text not null check (char_length(name) between 1 and 300),
  operator text check (char_length(operator) between 1 and 300),
  chain_id text check (char_length(chain_id) between 1 and 40),
  category text not null default '' check (char_length(category) <= 200),
  city text check (char_length(city) <= 200),
  state text not null check (state ~ '^[A-Z]{2}$'),
  zip text check (zip ~ '^[0-9]{5}$'),
  phone text check (phone ~ '^[0-9]{10}$'),
  ccn text check (ccn ~ '^[0-9A-Z]{6,10}$'),
  license_number text check (char_length(license_number) <= 60),
  source_issues text[] not null default '{}' check (cardinality(source_issues) <= 12),
  -- Intel sends only records whose source allows advertising use; anything else is refused, never assumed.
  use text not null default 'permitted' check (use = 'permitted'),
  as_of text check (char_length(as_of) <= 10),
  -- Whether the directory's latest complete read of the market still listed it. A record it no longer lists is on no list.
  listed boolean not null default true,
  seen_at timestamptz not null default now(),
  status text not null default 'new' check (status in ('new', 'resolving', 'unresolved', 'confirmed')),
  reason text check (reason ~ '^[a-z_]{1,40}$'),
  domain text check (char_length(domain) <= 253 and domain ~ '^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$'),
  confirmation text check (confirmation in ('phone', 'name')),
  -- How the site was found: the name search, the telephone search, Hunter's company search, or the facility's chain's own look-up.
  found_by text check (found_by in ('search', 'phone_search', 'hunter', 'chain')),
  -- Whether the facility stood for its chain in a look-up (at most three per chain).
  chain_lookup boolean not null default false,
  attempts integer not null default 0 check (attempts between 0 and 1000),
  started_at timestamptz,
  resolve_after timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'confirmed') = (domain is not null and confirmation is not null and found_by is not null))
);
create index growth_audience_targets_next on private.growth_audience_targets (market, status) where listed and status in ('new', 'unresolved', 'resolving');
create index growth_audience_targets_chain on private.growth_audience_targets (chain_id) where chain_id is not null;
create index growth_audience_targets_domain on private.growth_audience_targets (domain) where domain is not null;
create index growth_audience_targets_ccn on private.growth_audience_targets (ccn) where ccn is not null;

create table private.growth_audience_sync (
  market text primary key check (market in ('home_health', 'hospice', 'skilled_nursing', 'personal_care', 'assisted_living')),
  -- Postgres regular expressions repeat at most 255 times, so the length is checked on its own.
  cursor text check (char_length(cursor) between 4 and 400 and cursor ~ '^[A-Za-z0-9_-]+$'),
  complete boolean not null default false,
  started_at timestamptz,
  synced_at timestamptz,
  pages integer not null default 0 check (pages >= 0),
  rows integer not null default 0 check (rows >= 0),
  -- The first page's account of what Intel listed and withheld, and why (source terms, family homes, withheld names, swing beds, closed).
  summary jsonb check (summary is null or (jsonb_typeof(summary) = 'object' and pg_column_size(summary) <= 20000))
);
insert into private.growth_audience_sync (market) values ('home_health'), ('hospice'), ('skilled_nursing'), ('personal_care'), ('assisted_living');

create table private.growth_audience_usage (
  day date primary key,
  lookups integer not null default 0 check (lookups >= 0),
  hunter integer not null default 0 check (hunter >= 0)
);

alter table private.growth_audience_targets enable row level security;
alter table private.growth_audience_sync enable row level security;
alter table private.growth_audience_usage enable row level security;
revoke all on private.growth_audience_targets, private.growth_audience_sync, private.growth_audience_usage
  from public, anon, authenticated, service_role, hub_app_server;

-- The Eastern day and month the owner's numbers count in.
create function private.growth_audience_day() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'America/New_York')::date $$;

-- Server: each market's read, what each market's look-ups found, and today's and this month's use.
create function private.growth_audience_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_day date := private.growth_audience_day(); begin
 perform private.require_hub_app_server();
 return jsonb_build_object(
   'sync', (select coalesce(jsonb_object_agg(s.market, jsonb_build_object('cursor', s.cursor, 'complete', s.complete, 'startedAt', s.started_at,
       'syncedAt', s.synced_at, 'pages', s.pages, 'rows', s.rows)), '{}'::jsonb) from private.growth_audience_sync s),
   -- A look-up counts once it has an answer: a search that could not run ('retry') is no answer, and a facility its chain's look-up
   -- confirmed was not looked up itself.
   'markets', (select coalesce(jsonb_object_agg(m.market, jsonb_build_object('listed', m.listed, 'looked', m.looked, 'confirmed', m.confirmed,
       'covered', m.covered)), '{}'::jsonb) from (
     select t.market, count(*) filter (where t.listed) as listed,
            count(*) filter (where t.attempts > 0 and (t.status = 'confirmed' and t.found_by <> 'chain' or t.status = 'unresolved' and t.reason is distinct from 'retry')) as looked,
            count(*) filter (where t.attempts > 0 and t.status = 'confirmed' and t.found_by <> 'chain') as confirmed,
            count(*) filter (where t.listed and t.status = 'confirmed') as covered
       from private.growth_audience_targets t group by t.market) m),
   'usage', jsonb_build_object(
     'today', coalesce((select u.lookups from private.growth_audience_usage u where u.day = v_day), 0),
     'month', coalesce((select sum(u.lookups) from private.growth_audience_usage u where u.day >= date_trunc('month', v_day)::date and u.day <= v_day), 0),
     'hunterMonth', coalesce((select sum(u.hunter) from private.growth_audience_usage u where u.day >= date_trunc('month', v_day)::date and u.day <= v_day), 0)));
end; $$;

-- Server: one page of a market's directory (at most 500 records) and where the read is. A new read starts from the first page; when a
-- read completes, the market's records it did not list are marked as no longer listed. A confirmed website is kept.
create function private.growth_audience_save_page(p_market text, p_rows jsonb, p_sync jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare r jsonb; v_n integer := 0; v_restart boolean; v_complete boolean; v_started timestamptz; begin
 perform private.require_hub_app_server(); perform pg_advisory_xact_lock(hashtextextended('growth.audience', 0));
 if p_market is null or p_market not in ('home_health', 'hospice', 'skilled_nursing', 'personal_care', 'assisted_living')
   or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 500 or jsonb_typeof(p_sync) is distinct from 'object'
   or (coalesce(p_sync ->> 'cursor', '') <> '' and (char_length(p_sync ->> 'cursor') not between 4 and 400 or (p_sync ->> 'cursor') !~ '^[A-Za-z0-9_-]+$'))
   or (p_sync -> 'summary' is not null and jsonb_typeof(p_sync -> 'summary') not in ('object', 'null')) then
  raise exception 'Invalid directory page' using errcode = '22023';
 end if;
 v_restart := coalesce((p_sync ->> 'restart')::boolean, false);
 v_complete := coalesce((p_sync ->> 'complete')::boolean, false);
 update private.growth_audience_sync set
   cursor = nullif(p_sync ->> 'cursor', ''), complete = v_complete,
   started_at = case when v_restart or started_at is null then now() else started_at end,
   synced_at = case when v_complete then now() else synced_at end,
   pages = case when v_restart then 0 else pages end + 1,
   rows = case when v_restart then 0 else rows end + jsonb_array_length(p_rows),
   summary = case when v_restart and jsonb_typeof(p_sync -> 'summary') = 'object' then p_sync -> 'summary' else summary end
  where market = p_market returning started_at into v_started;
 for r in select value from jsonb_array_elements(p_rows) loop
  if jsonb_typeof(r) <> 'object' or r ->> 'market' is distinct from p_market or r ->> 'use' is distinct from 'permitted'
    or jsonb_typeof(coalesce(r -> 'source_issues', '[]')) <> 'array' then
   raise exception 'Invalid directory record' using errcode = '22023';
  end if;
  insert into private.growth_audience_targets as x (key, market, source, name, operator, chain_id, category, city, state, zip, phone, ccn,
    license_number, source_issues, use, as_of, listed, seen_at)
  values (r ->> 'key', p_market, r ->> 'source', left(r ->> 'name', 300), left(nullif(r ->> 'operator', ''), 300), left(nullif(r ->> 'chain_id', ''), 40),
    left(coalesce(r ->> 'category', ''), 200), left(nullif(r ->> 'city', ''), 200), r ->> 'state', nullif(r ->> 'zip', ''), nullif(r ->> 'phone', ''),
    nullif(r ->> 'ccn', ''), left(nullif(r ->> 'license_number', ''), 60),
    array(select left(value, 40) from jsonb_array_elements_text(coalesce(r -> 'source_issues', '[]')) limit 12), 'permitted',
    left(nullif(r ->> 'as_of', ''), 10), true, now())
  on conflict (key) do update set
    market = excluded.market, source = excluded.source, name = excluded.name, operator = excluded.operator, chain_id = excluded.chain_id,
    category = excluded.category, city = excluded.city, state = excluded.state, zip = excluded.zip, phone = excluded.phone, ccn = excluded.ccn,
    license_number = excluded.license_number, source_issues = excluded.source_issues, as_of = excluded.as_of, listed = true, seen_at = now(),
    updated_at = now();
  v_n := v_n + 1;
 end loop;
 if v_complete then
  update private.growth_audience_targets set listed = false, updated_at = now()
   where market = p_market and listed and seen_at < v_started;
 end if;
 return v_n;
end; $$;

-- Server: the next providers of one market to look up, within the owner's daily and monthly numbers (Eastern). Nursing home chains come
-- first, one facility standing for its chain (its operator's website is the company), at most three facilities a chain; then single
-- facilities. A CCN the Medicare roster looks up, a facility of a chain already confirmed and a record the lists would leave out anyway
-- (closed, or an identity the source itself says is unclear) are never handed out. The owner's states come first, in their order; within
-- them, records are spread across states (md5 of the key) so a first hundred look-ups sample the market. One left resolving for an hour
-- (a restart) is handed out again.
create function private.growth_audience_next(p_market text, p_states text[], p_limit integer, p_daily integer, p_monthly integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_day date := private.growth_audience_day(); v_today integer; v_month integer; v_left integer; v_out jsonb;
  v_skip constant text[] := array['past_expiration', 'listed_twice', 'duplicate_license_number', 'listed_under_two_types', 'missing_name']; begin
 perform private.require_hub_app_server(); perform pg_advisory_xact_lock(hashtextextended('growth.audience', 0));
 if p_market is null or p_market not in ('home_health', 'hospice', 'skilled_nursing', 'personal_care', 'assisted_living')
   or p_states is null or cardinality(p_states) > 60 or exists (select 1 from unnest(p_states) s where s !~ '^[A-Z]{2}$')
   or p_limit is null or p_limit < 1 or p_limit > 20 or p_daily is null or p_daily < 0 or p_daily > 1000
   or p_monthly is null or p_monthly < 0 or p_monthly > 20000 then
  raise exception 'Invalid audience request' using errcode = '22023';
 end if;
 v_today := coalesce((select u.lookups from private.growth_audience_usage u where u.day = v_day), 0);
 v_month := coalesce((select sum(u.lookups) from private.growth_audience_usage u where u.day >= date_trunc('month', v_day)::date and u.day <= v_day), 0);
 v_left := least(p_limit, greatest(p_daily - v_today, 0), greatest(p_monthly - v_month, 0));
 if v_left = 0 then
  return jsonb_build_object('targets', '[]'::jsonb, 'capped', case when v_month >= p_monthly then 'monthly' else 'daily' end);
 end if;
 with candidates as (
   select t.key, t.state, t.chain_id,
          (t.market = 'skilled_nursing' and t.chain_id is not null and t.operator is not null
           and (select count(*) from private.growth_audience_targets c where c.chain_id = t.chain_id and c.chain_lookup) < 3) as chain_rep
     from private.growth_audience_targets t
    where t.listed and t.market = p_market
      and (cardinality(p_states) = 0 or t.state = any(p_states))
      and ((t.status in ('new', 'unresolved') and (t.resolve_after is null or t.resolve_after <= now()))
           or (t.status = 'resolving' and t.started_at < now() - interval '1 hour'))
      and not (t.source_issues && v_skip)
      and not (t.ccn is not null and exists (select 1 from private.growth_roster_targets r where r.ccn = t.ccn))
      and not (t.chain_id is not null and exists (select 1 from private.growth_audience_targets c
                 where c.chain_id = t.chain_id and (c.status = 'confirmed' or (c.status = 'resolving' and c.chain_lookup and c.started_at >= now() - interval '1 hour'))))),
 ranked as (
   select c.key, c.chain_rep, array_position(p_states, c.state) as position,
          row_number() over (partition by case when c.chain_rep then c.chain_id else c.key end
                             order by array_position(p_states, c.state) nulls last, md5(c.key)) as n
     from candidates c),
 picked as (
   select r.key, r.chain_rep from ranked r where r.n = 1
    order by r.chain_rep desc, r.position nulls last, md5(r.key) limit v_left),
 marked as (
   update private.growth_audience_targets t set status = 'resolving', attempts = t.attempts + 1, started_at = now(),
          chain_lookup = t.chain_lookup or p.chain_rep, updated_at = now()
     from picked p where t.key = p.key returning t.*, p.chain_rep)
 select coalesce(jsonb_agg(jsonb_build_object('key', m.key, 'market', m.market, 'name', m.name, 'operator', m.operator, 'chainId', m.chain_id,
     'chainLookup', m.chain_rep, 'city', m.city, 'state', m.state, 'zip', m.zip, 'phone', m.phone, 'ccn', m.ccn, 'attempts', m.attempts,
     'chainStates', case when m.chain_rep then (select coalesce(jsonb_agg(distinct c.state order by c.state), '[]'::jsonb)
                                                 from private.growth_audience_targets c where c.chain_id = m.chain_id and c.listed) end)
   order by m.chain_rep desc, md5(m.key)), '[]'::jsonb)
   into v_out from marked m;
 return jsonb_build_object('targets', v_out);
end; $$;

-- Server: what looking a provider up found. `searched` says a paid search was made (counted toward the owner's numbers), `hunter` that
-- Hunter's company search was asked. A confirmed site is kept with how it was confirmed; for a facility that stood for its chain, every
-- listed facility of the chain not confirmed otherwise takes the chain's site, confirmed by the chain's look-up. A host that already serves
-- three providers outside one chain takes another only on a telephone match, so an aggregator cannot collect providers by name alone.
-- Nothing else is written: no organization, opportunity, contact or message.
create function private.growth_audience_resolved(p_key text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t private.growth_audience_targets%rowtype; v_day date := private.growth_audience_day(); v_outcome text; v_domain text;
  v_confirmation text; v_found_by text; v_reason text; v_chain integer := 0; begin
 perform private.require_hub_app_server(); perform pg_advisory_xact_lock(hashtextextended('growth.audience', 0));
 if p_key is null or jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Invalid audience result' using errcode = '22023'; end if;
 select * into t from private.growth_audience_targets where key = p_key for update;
 if not found or t.status <> 'resolving' then raise exception 'That provider is not being looked up' using errcode = '22023'; end if;
 if coalesce((p_data ->> 'searched')::boolean, false) or coalesce((p_data ->> 'hunter')::boolean, false) then
  insert into private.growth_audience_usage as u (day, lookups, hunter)
  values (v_day, case when coalesce((p_data ->> 'searched')::boolean, false) then 1 else 0 end, case when coalesce((p_data ->> 'hunter')::boolean, false) then 1 else 0 end)
  on conflict (day) do update set lookups = u.lookups + excluded.lookups, hunter = u.hunter + excluded.hunter;
 end if;
 v_outcome := p_data ->> 'outcome';
 if v_outcome = 'confirmed' then
  v_domain := lower(btrim(coalesce(p_data ->> 'domain', '')));
  v_confirmation := p_data ->> 'confirmation';
  v_found_by := p_data ->> 'foundBy';
  if v_domain !~ '^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$' or char_length(v_domain) > 253 or v_confirmation not in ('phone', 'name')
    or v_found_by is null or v_found_by not in ('search', 'phone_search', 'hunter') then
   raise exception 'Invalid audience result' using errcode = '22023';
  end if;
  if v_confirmation = 'name' and not t.chain_lookup and (select count(*) from private.growth_audience_targets c
      where c.domain = v_domain and c.status = 'confirmed' and c.key <> t.key and (t.chain_id is null or c.chain_id is distinct from t.chain_id)) >= 3 then
   v_outcome := 'unresolved'; v_reason := 'shared_host';
  else
   update private.growth_audience_targets set status = 'confirmed', domain = v_domain, confirmation = v_confirmation, found_by = v_found_by,
     reason = null, resolve_after = null, resolved_at = now(), updated_at = now() where key = t.key;
   if t.chain_lookup and t.chain_id is not null then
    update private.growth_audience_targets set status = 'confirmed', domain = v_domain, confirmation = 'name', found_by = 'chain',
      reason = null, resolve_after = null, resolved_at = now(), updated_at = now()
     where chain_id = t.chain_id and key <> t.key and listed and status <> 'confirmed'
       and not (status = 'resolving' and started_at >= now() - interval '1 hour');
    get diagnostics v_chain = row_count;
   end if;
   return jsonb_build_object('confirmed', true, 'chain', v_chain);
  end if;
 elsif v_outcome = 'unresolved' then
  v_reason := p_data ->> 'reason';
  if v_reason is null or v_reason !~ '^[a-z_]{1,40}$' then raise exception 'Invalid audience result' using errcode = '22023'; end if;
 else
  raise exception 'Invalid audience result' using errcode = '22023';
 end if;
 -- Not found: asked again in 90 days, or in an hour when the search itself could not run. A chain try that could not run is no try.
 update private.growth_audience_targets set status = 'unresolved', reason = v_reason,
   resolve_after = now() + case when v_reason = 'retry' then interval '1 hour' else interval '90 days' end,
   chain_lookup = case when v_reason = 'retry' then false else chain_lookup end, resolved_at = now(), updated_at = now()
  where key = t.key;
 return jsonb_build_object('confirmed', false, 'reason', v_reason);
end; $$;

revoke all on function private.growth_audience_day(), private.growth_audience_state(), private.growth_audience_save_page(text, jsonb, jsonb),
  private.growth_audience_next(text, text[], integer, integer, integer), private.growth_audience_resolved(text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function private.growth_audience_state(), private.growth_audience_save_page(text, jsonb, jsonb),
  private.growth_audience_next(text, text[], integer, integer, integer), private.growth_audience_resolved(text, jsonb) to hub_app_server;

-- Owner: the directory's listed records, in the shape the list builder reads (server/growth/linkedin-cohorts.mjs). A confirmed record is
-- 'graduated' and belongs to the growth organization of its website when the Hub already has one (so a customer, an internal or a
-- disqualified business stays off every list), else to its website alone. Read only.
create function hub.growth_linkedin_audience_rows() returns jsonb
language plpgsql stable security definer set search_path = '' as $$ begin
  perform hub.authorize_app_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('key', t.key, 'ccn', t.ccn, 'market', t.market, 'name', t.name, 'operator', t.operator,
      'chainId', t.chain_id, 'category', t.category, 'city', t.city, 'state', t.state, 'zip', t.zip, 'use', t.use, 'sourceIssues', to_jsonb(t.source_issues),
      'status', case when t.status = 'confirmed' then 'graduated' else t.status end,
      'organizationId', case when t.status = 'confirmed' then coalesce(o.id::text, 'domain:' || t.domain) end,
      'organization', case when t.status = 'confirmed' then o.name end,
      'domain', case when t.status = 'confirmed' then t.domain end,
      'confirmation', case when t.status = 'confirmed' then t.confirmation end,
      'internal', coalesce(o.internal, false),
      'customer', o.tenant_id is not null or coalesce(g.stage in ('trial', 'activated', 'paying', 'retained'), false),
      'disqualified', coalesce(g.stage = 'disqualified', false)) order by t.key)
    from private.growth_audience_targets t
    left join private.growth_organizations o on t.status = 'confirmed' and o.domain = t.domain
    left join private.growth_opportunities g on g.organization_id = o.id and g.product = 'caremetric-intel'
   where t.listed), '[]'::jsonb);
end; $$;

revoke all on function hub.growth_linkedin_audience_rows() from public, anon, service_role;
grant execute on function hub.growth_linkedin_audience_rows() to authenticated;

insert into private.agent_schedules (agent_key, task_kind, cadence, every_seconds, at_local, timezone, requires_session, next_run_at)
values ('marketing_manager', 'growth.audience', 'interval', 1800, null, 'America/New_York', false, now())
on conflict (agent_key, task_kind) do nothing;
