-- Outreach guards from the Phase 1 review of November 28, 2026 (docs/STATE_LAUNCHES.md):
--   1. an approved answer to an Instantly reply goes out only to someone the Hub may still email (outreach_email_stopped);
--   2. a webhook event is matched to a facility of the launch that owns its campaign, never another launch's (state_launch_event);
--   3. a county report claim is given back when the report could not be sent (state_launch_report_release);
--   4. "Find more people" knows the business domains a launch already put in a campaign (state_launch_used_domains);
--   5. the Marketing Manager's cold email stops for an organization whose facility is on the do-not-contact list (growth_outreach_stopped).
--
-- 1. An approved answer to an Instantly reply goes out only to someone the Hub may still email.
-- The Sales Executive's draft can wait for the owner's approval; meanwhile the prospect may reply "remove me", which puts them on
-- the do-not-contact and suppression lists. The executor (server/outreach/replies.mjs) asks this before it sends: the address is
-- not suppressed, and neither it, its domain nor a facility a launch or sequence holds it for is on the do-not-contact list.
-- Answers null when the address may be emailed, else why not ('suppressed' or 'do_not_contact').
create or replace function private.outreach_email_stopped(p_email text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_hash text;
begin
  perform private.require_hub_app_server();
  if v_email !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' or char_length(v_email) > 320 then
    raise exception 'Invalid email' using errcode = '22023';
  end if;
  v_hash := private.email_hash(v_email);
  if exists (select 1 from private.email_suppressions s where s.email_hash = v_hash) then return 'suppressed'; end if;
  if exists (select 1 from private.outreach_do_not_contact d
              where (d.kind = 'email_hash' and d.value = v_hash) or (d.kind = 'domain' and d.value = split_part(v_email, '@', 2))) then
    return 'do_not_contact';
  end if;
  if exists (select 1 from private.outreach_do_not_contact d
              where d.kind = 'ccn' and d.value in (
                select t.ccn from private.state_launch_targets t where t.email = v_email
                union all
                select r.ccn from private.owner_sequence_recipients r where r.email = v_email and r.ccn is not null)) then
    return 'do_not_contact';
  end if;
  return null;
end; $$;

revoke all on function private.outreach_email_stopped(text) from public, anon, authenticated, service_role;
grant execute on function private.outreach_email_stopped(text) to hub_app_server;

-- 2. What Instantly reported about an address, as in 20261128230000_instantly_optouts.sql, matched only to a facility of the launch whose
-- campaign the event came from. It took any launch's facility with the address: a "yes" in a campaign built by hand (Pennsylvania's,
-- with no facilities in the Hub) could send another state's county report to a head office both lists held.
create or replace function private.state_launch_event(p_campaign text, p_email text, p_kind text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(btrim(p_email)); v_domain text; t private.state_launch_targets%rowtype; v_reason text;
begin
  perform private.require_hub_app_server();
  if p_kind not in ('replied', 'opted_out', 'complaint', 'bounced') then raise exception 'Invalid kind' using errcode = '22023'; end if;
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' or char_length(v_email) > 320 then raise exception 'Invalid address' using errcode = '22023'; end if;
  select * into t from private.state_launch_targets x where x.email = v_email and x.campaign_id = p_campaign
    order by x.updated_at desc limit 1;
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

-- 3. Gives a facility's county report claim back when the report could not be sent, so a later "yes" asks Intel again (the AI path
-- already gives its claim back, outreach_report_release).
create or replace function private.state_launch_report_release(p_target uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  update private.state_launch_targets set report_sent_at = null, updated_at = now() where id = p_target and report_sent_at is not null;
  return found;
end; $$;

-- 4. The business domains a launch has already put in a campaign: "Find more people" keeps one person per business, as the first
-- pass did (state_launch_leads lists only people not yet in a campaign).
create or replace function private.state_launch_used_domains(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  return (select coalesce(jsonb_agg(distinct split_part(t.email, '@', 2)), '[]'::jsonb)
    from private.state_launch_targets t where t.launch_id = p_id and t.status <> 'found' and t.email is not null and t.campaign_id is not null);
end; $$;

revoke all on function private.state_launch_event(text, text, text), private.state_launch_report_release(uuid), private.state_launch_used_domains(uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.state_launch_event(text, text, text), private.state_launch_report_release(uuid), private.state_launch_used_domains(uuid)
  to hub_app_server;

-- 5. The Marketing Manager's own cold email stops for an organization whose facility (CCN) is on the do-not-contact list, as for its
-- domain: an Instantly "no thanks" from a free-mail address names the facility only (20261128230000), and the growth send claim never
-- read it. Rewritten by text, after the tail 20261127210000_owner_sequence_guard.sql gave it (its owner-sequence check), as
-- 20261127150000_owner_sequences.sql added the domain.
do $$
declare
  d text := pg_get_functiondef('private.growth_outreach_stopped(uuid)'::regprocedure);
  anchor constant text := $q$and (r.domain = lower(g.domain) or r.ccn in (select t.ccn from private.growth_roster_targets t where t.organization_id = p_org)));$q$;
begin
  if position($q$n.kind = 'ccn'$q$ in d) > 0 then return; end if;
  if position(anchor in d) = 0 then raise exception 'growth_outreach_stopped changed; update this migration' using errcode = '55000'; end if;
  execute replace(d, anchor, $q$and (r.domain = lower(g.domain) or r.ccn in (select t.ccn from private.growth_roster_targets t where t.organization_id = p_org)))
  or exists (select 1 from private.growth_roster_targets rt join private.outreach_do_not_contact n on n.kind = 'ccn' and n.value = rt.ccn
    where rt.organization_id = p_org);$q$);
end $$;
