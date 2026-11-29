-- A domain on do-not-contact stops the agency's mail domain and its website alike (Phase 1 review, batch 4, November 29, 2026).
--
-- Why. Two kinds of domain meet on the do-not-contact list. An opt-out from an Instantly campaign, a state launch or a reply guard writes
-- the address's own mail domain (split_part(email, '@', 2)). An owner sequence's recipient, and a growth organization, carry the agency's
-- website domain when one is known (server/growth/owner-sequence.mjs uses the website before the address's domain). So a "no thanks" from
-- x@acmehealth.org didn't stop an owner sequence email to jane@acmehealth.org whose agency's website is acmehha.com, nor the Marketing
-- Manager's cold email to that agency; and an owner-sequence opt-out blocked only the website, not the mail domain the agency answers from.
--
-- What. The owner-sequence check, the owner-sequence opt-out and the Marketing Manager's stop each also read the address's own mail domain,
-- free mail excepted (private.growth_free_mail). Nothing else changes.
set local lock_timeout = '10s';

create or replace function private.owner_sequence_blocked(p_email text, p_domain text, p_ccn text) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from private.outreach_do_not_contact d where d.kind = 'email_hash' and d.value = private.email_hash(p_email))
      or (p_domain is not null and exists (select 1 from private.outreach_do_not_contact d where d.kind = 'domain' and d.value = lower(p_domain)))
      or exists (select 1 from private.outreach_do_not_contact d
                  where d.kind = 'domain' and d.value = split_part(lower(btrim(p_email)), '@', 2)
                    and split_part(lower(btrim(p_email)), '@', 2) <> '' and not private.growth_free_mail(split_part(lower(btrim(p_email)), '@', 2)))
      or (p_ccn is not null and exists (select 1 from private.outreach_do_not_contact d where d.kind = 'ccn' and d.value = p_ccn))
      then 'do_not_contact'
    when exists (select 1 from private.email_suppressions s where s.email_hash = private.email_hash(p_email)) then 'suppressed'
  end
$$;

create or replace function private.owner_sequence_forbid(p_recipient uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare r private.owner_sequence_recipients%rowtype; v_domain text; v_mail text;
begin
  select * into r from private.owner_sequence_recipients where id = p_recipient;
  if not found then return; end if;
  v_domain := case when r.domain is not null and not private.growth_free_mail(r.domain) then r.domain end;
  -- The address's own mail domain, when it says something about the business and isn't the domain already recorded.
  v_mail := nullif(split_part(r.email, '@', 2), '');
  if v_mail is not null and (private.growth_free_mail(v_mail) or v_mail = v_domain) then v_mail := null; end if;
  insert into private.outreach_do_not_contact(kind, value, reason, source) values ('email_hash', private.email_hash(r.email), p_reason, 'owner_sequence')
    on conflict do nothing;
  if v_domain is not null then
    insert into private.outreach_do_not_contact(kind, value, reason, source) values ('domain', v_domain, p_reason, 'owner_sequence') on conflict do nothing;
  end if;
  if v_mail is not null then
    insert into private.outreach_do_not_contact(kind, value, reason, source) values ('domain', v_mail, p_reason, 'owner_sequence') on conflict do nothing;
  end if;
  if r.ccn is not null then
    insert into private.outreach_do_not_contact(kind, value, reason, source) values ('ccn', r.ccn, p_reason, 'owner_sequence') on conflict do nothing;
  end if;
  insert into private.email_suppressions(email_hash) values (private.email_hash(r.email)) on conflict do nothing;
  update private.owner_sequence_messages m set status = 'cancelled' from private.owner_sequence_recipients x
   where m.recipient_id = x.id and m.status = 'scheduled' and x.id <> r.id and x.status = 'active'
     and (x.email = r.email or (v_domain is not null and x.domain = v_domain) or (r.ccn is not null and x.ccn = r.ccn)
       or (v_mail is not null and (x.domain = v_mail or split_part(x.email, '@', 2) = v_mail)));
  update private.owner_sequence_recipients x set status = 'stopped', stop_reason = 'do_not_contact', stopped_at = now()
   where x.id <> r.id and x.status = 'active'
     and (x.email = r.email or (v_domain is not null and x.domain = v_domain) or (r.ccn is not null and x.ccn = r.ccn)
       or (v_mail is not null and (x.domain = v_mail or split_part(x.email, '@', 2) = v_mail)));
end; $$;

revoke all on function private.owner_sequence_blocked(text, text, text), private.owner_sequence_forbid(uuid, text)
  from public, anon, authenticated, service_role, hub_app_server;

-- The Marketing Manager's stop also reads the mail domains of the agency's own contacts.
do $$
declare
  d text := pg_get_functiondef('private.growth_outreach_stopped(uuid)'::regprocedure);
  anchor constant text := $q$  or exists (select 1 from private.growth_organizations g join private.outreach_do_not_contact n on n.kind = 'domain' and n.value = lower(g.domain)
    where g.id = p_org)$q$;
begin
  if position('growth_free_mail' in d) > 0 then return; end if;
  if position(anchor in d) = 0 then raise exception 'growth_outreach_stopped changed; update this migration' using errcode = '55000'; end if;
  execute replace(d, anchor, anchor || $q$
  or exists (select 1 from private.growth_contacts c join private.outreach_do_not_contact n
      on n.kind = 'domain' and n.value = split_part(lower(btrim(c.email)), '@', 2)
    where c.organization_id = p_org and position('@' in c.email) > 0 and not private.growth_free_mail(split_part(lower(btrim(c.email)), '@', 2)))$q$);
end $$;
