-- Opt-outs reach Instantly (docs/STATE_LAUNCHES.md, "Opt-outs"; review of 2026-11-28, finding C1).
--
-- Why. The Hub checks every person against its do-not-contact and suppression lists before a state launch uploads them to Instantly,
-- and never told Instantly afterwards. Someone who opted out through any Hub email (a growth email's unsubscribe link, an owner
-- sequence, a complaint) after their address went into an Instantly campaign kept getting that campaign's remaining steps, and the
-- Pennsylvania campaigns built by hand in Instantly were never checked at all. An opt-out has to cover every commercial email.
--
-- What. Instantly's blocklist is checked across ongoing campaigns, so a blocked address stops getting email even when it is already
-- in a sequence (Instantly's help, "How to Stop Sending to Specific Leads"). The Hub adds to it:
-- 1. every address the Hub holds (state launch people, growth contacts, owner sequence people) whose address is suppressed or on the
--    do-not-contact list, or whose growth contact opted out, or whose facility is on the do-not-contact list;
-- 2. every business domain on the do-not-contact list, which reaches the hand-built campaigns too;
-- 3. every address Instantly itself reports as opted out (private.state_launch_event, below): the plain address is kept only until
--    Instantly has it, so a "no thanks" in a hand-built campaign is blocked in every other campaign of the workspace.
-- private.instantly_blocks records what Instantly was told. An address is kept as its hash once blocked; the plain address waits in
-- `pending` only until then.
--
-- Setting (Settings → Customer growth): "Tell Instantly about opt-outs" (outreach.instantly_optouts, on by default).
-- Nothing is sent to anyone by this migration. 20261128230100_instantly_optouts_contract.sql declares platform.agents.instantly-optouts.v1.
set local lock_timeout = '10s';

insert into private.hub_settings (key, kind) values ('outreach.instantly_optouts', 'flag')
on conflict (key) do nothing;

create table if not exists private.instantly_blocks (
  kind text not null check (kind in ('email', 'domain')),
  -- An address's hash, or the domain.
  value text not null check (char_length(value) between 3 and 253),
  reason text not null check (reason in ('suppressed', 'do_not_contact', 'opted_out')),
  -- What to send to Instantly: the address or the domain, cleared for an address once Instantly has it.
  pending text check (pending is null or (char_length(pending) <= 320 and pending = lower(pending))),
  attempts integer not null default 0 check (attempts between 0 and 1000),
  last_error text check (last_error ~ '^[a-z_]{1,60}$'),
  tried_at timestamptz,
  blocked_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (kind, value),
  check (kind <> 'email' or value ~ '^[a-f0-9]{64}$'),
  check (kind <> 'domain' or value ~ '^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$'),
  check (blocked_at is not null or pending is not null)
);
create index if not exists instantly_blocks_waiting_idx on private.instantly_blocks (created_at) where blocked_at is null;

alter table private.instantly_blocks enable row level security;
revoke all on private.instantly_blocks from public, anon, authenticated, service_role, hub_app_server;

-- The next entries to send to Instantly, oldest first: first records every new opt-out the Hub can name (see the header), then answers
-- up to p_limit entries not yet blocked. One that failed waits an hour for each failure, at most a day.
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

  return (select coalesce(jsonb_agg(jsonb_build_object('kind', b.kind, 'value', b.pending, 'reason', b.reason, 'attempts', b.attempts)
      order by b.created_at), '[]'::jsonb)
    from (select * from private.instantly_blocks w
      where w.blocked_at is null and w.pending is not null
        and (w.tried_at is null or w.tried_at < now() - make_interval(hours => least(w.attempts, 24)))
      order by w.created_at limit p_limit) b);
end; $$;

-- Records Instantly's answer for one entry: blocked (the plain address is dropped and the block audited, never the address itself), or
-- refused with a short reason (tried again later). Answers the entry's failures so far, or null for an entry the Hub never queued.
create or replace function private.outreach_block_done(p_kind text, p_value text, p_ok boolean, p_error text default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_value text := lower(btrim(p_value)); v_key text; b private.instantly_blocks%rowtype;
begin
  perform private.require_hub_app_server();
  if p_kind not in ('email', 'domain') or v_value is null or p_ok is null then raise exception 'Invalid block' using errcode = '22023'; end if;
  v_key := case when p_kind = 'email' then private.email_hash(v_value) else v_value end;
  select * into b from private.instantly_blocks where kind = p_kind and value = v_key for update;
  if not found then return null; end if;
  if b.blocked_at is not null then return b.attempts; end if;
  if p_ok then
    update private.instantly_blocks set blocked_at = now(), tried_at = now(), last_error = null,
      pending = case when p_kind = 'email' then null else pending end
    where kind = p_kind and value = v_key;
    insert into private.audit_events(actor_id, action, entity_type, metadata)
    values (null, 'growth.instantly_blocked', 'instantly_block',
      jsonb_build_object('kind', p_kind, 'reason', b.reason) || case when p_kind = 'domain' then jsonb_build_object('domain', v_key) else '{}'::jsonb end);
    return b.attempts;
  end if;
  update private.instantly_blocks set attempts = least(attempts + 1, 1000), tried_at = now(),
    last_error = case when p_error ~ '^[a-z_]{1,60}$' then p_error else 'failed' end
  where kind = p_kind and value = v_key;
  return least(b.attempts + 1, 1000);
end; $$;

-- How many opt-outs Instantly has been told about, how many wait, and how many have failed three times or more (State launches).
create or replace function private.outreach_block_counts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  return (select jsonb_build_object(
    'blocked', count(*) filter (where blocked_at is not null),
    'waiting', count(*) filter (where blocked_at is null),
    'failing', count(*) filter (where blocked_at is null and attempts >= 3))
  from private.instantly_blocks);
end; $$;

-- What Instantly reported about an address (server/outreach/webhook.mjs), as in 20261128100000_state_launches.sql, and now also: an
-- opt-out or a complaint queues the address for Instantly's blocklist, so it stops in every other campaign of the workspace (the
-- domain goes there from the do-not-contact list).
create or replace function private.state_launch_event(p_campaign text, p_email text, p_kind text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(btrim(p_email)); v_domain text; t private.state_launch_targets%rowtype; v_reason text;
begin
  perform private.require_hub_app_server();
  if p_kind not in ('replied', 'opted_out', 'complaint', 'bounced') then raise exception 'Invalid kind' using errcode = '22023'; end if;
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' or char_length(v_email) > 320 then raise exception 'Invalid address' using errcode = '22023'; end if;
  select * into t from private.state_launch_targets x where x.email = v_email
    order by (x.campaign_id = p_campaign) desc nulls last, x.updated_at desc limit 1;
  if p_kind in ('opted_out', 'complaint') then
    v_reason := case when p_kind = 'complaint' then 'complaint' else 'opted_out' end;
    v_domain := split_part(v_email, '@', 2);
    insert into private.outreach_do_not_contact(kind, value, reason, source) values ('email_hash', private.email_hash(v_email), v_reason, 'instantly')
      on conflict do nothing;
    if not private.growth_free_mail(v_domain) and v_domain ~ '^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$' then
      insert into private.outreach_do_not_contact(kind, value, reason, source) values ('domain', v_domain, v_reason, 'instantly') on conflict do nothing;
    end if;
    if t.id is not null and t.ccn ~ '^[0-9A-Z]{6}$' then
      insert into private.outreach_do_not_contact(kind, value, reason, source) values ('ccn', t.ccn, v_reason, 'instantly') on conflict do nothing;
    end if;
    insert into private.email_suppressions(email_hash) values (private.email_hash(v_email)) on conflict do nothing;
    insert into private.instantly_blocks(kind, value, reason, pending) values ('email', private.email_hash(v_email), 'opted_out', v_email)
      on conflict (kind, value) do nothing;
  end if;
  if t.id is null then return jsonb_build_object('target', null); end if;
  update private.state_launch_targets set status = case
      when p_kind in ('opted_out', 'complaint') then 'opted_out' when p_kind = 'bounced' then 'bounced'
      when status in ('opted_out', 'bounced') then status else 'replied' end, updated_at = now()
  where id = t.id;
  return jsonb_build_object('target', jsonb_build_object('id', t.id, 'ccn', t.ccn, 'name', t.name, 'setting', t.setting, 'segment', t.segment,
    'county', t.county, 'countyFips', t.county_fips, 'personName', t.person_name, 'reportSent', t.report_sent_at is not null,
    'state', (select l.state from private.state_launches l where l.id = t.launch_id)));
end; $$;

revoke all on function private.outreach_block_next(integer), private.outreach_block_done(text, text, boolean, text), private.outreach_block_counts(),
  private.state_launch_event(text, text, text) from public, anon, authenticated, service_role;
grant execute on function private.outreach_block_next(integer), private.outreach_block_done(text, text, boolean, text), private.outreach_block_counts(),
  private.state_launch_event(text, text, text) to hub_app_server;
