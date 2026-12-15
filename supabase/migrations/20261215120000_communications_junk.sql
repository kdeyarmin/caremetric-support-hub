-- The AI team reads email from strangers and closes the junk itself (owner, 2026-12-15).
--
-- The digest of December 15 listed seven "communications exceptions" for the owner; the owner reviewed them and found them mostly
-- spam: two fake "voice message" emails (phishing, one of them answered with an acknowledgment), three SEO pitches written as fake
-- replies ("Re: SEO?", a quoted "From:" line), and a "submit your site to search engines" scam that the team acknowledged. The word rules
-- of 20261204130000_self_closing_notices.sql and 20261211030000_unsolicited_website_pitches.sql could not see past the fake quoting,
-- and the Concierge read "price" and "cost" as a sales inquiry. The owner: "there has to be a better way for the ai workforce to read
-- these emails, identify what they are, delete the trash, address the ones that aren't and be autonomous".
--
-- So the Support Concierge's model now reads each email from a sender with no CareMetric relationship before anything is sent or
-- proposed (server/agents/concierge/sort.mjs), and says whether it is junk: an unsolicited sales pitch, phishing, a scam or a
-- promotion. This file holds the database's half:
-- - private.communication_sender_known: the relationship test the notice disposition already used (an account, a website lead, a
--   prospect, someone the team or the owner wrote to, CareMetric's own domains and the owner's own addresses). Nobody it names is ever
--   closed as junk, whatever the model says.
-- - private.agent_communication_junk_eligible: whether one message may be read for junk at all (so the model is not asked about a
--   customer's message).
-- - private.agent_communication_junk_disposition: closes the conversation with an internal note and an audit receipt, never a reply,
--   only for the Concierge's own running task for that exact message, only while the AI team runs and the owner lets customer text go
--   to the model (Settings -> AI team), and only when nothing is waiting to be sent or approved for it.
-- - private.agent_concierge_sort_pending: open email conversations triaged before this existed (or whose sort could not run), so the
--   sweep has the model read each once. That is how the December 15 backlog clears.
-- Closing is not deleting: a closed conversation stays in Communications with the note, and reopening it is one click.
set local lock_timeout = '10s';

create or replace function private.communication_sender_known(p_address text)
returns boolean language sql stable set search_path = '' as $$
  with a as (select lower(btrim(coalesce(p_address, ''))) as address),
  own as (
    select array_remove(array['caremetric.ai', 'caremetricintel.com',
      nullif(split_part(lower(btrim(coalesce((select s.value #>> '{}' from private.hub_settings s where s.key = 'email.support_from'), 'support@caremetric.ai'))), '@', 2), ''),
      nullif(split_part(lower(btrim(coalesce((select s.value #>> '{}' from private.hub_settings s where s.key = 'email.reply_to'), ''))), '@', 2), ''),
      nullif(split_part(lower(btrim(coalesce((select s.value #>> '{}' from private.hub_settings s where s.key = 'email.growth_from'), ''))), '@', 2), '')], null) as domains
  )
  select a.address = '' or a.address !~ '^[^@[:space:]]+@[^@[:space:]]+$'
    or split_part(a.address, '@', 2) = any(own.domains)
    -- The owner's own addresses (Settings -> AI team): a forward from the owner is never junk.
    or exists (select 1 from private.hub_settings s where s.key = 'agents.owner_email' and lower(btrim(s.value #>> '{}')) = a.address)
    or exists (select 1 from private.hub_settings s cross join lateral jsonb_array_elements_text(case when jsonb_typeof(s.value) = 'array' then s.value else '[]'::jsonb end) e(x)
      where s.key = 'agents.owner_other_emails' and lower(btrim(e.x)) = a.address)
    or exists (select 1 from private.billing_customers bc where lower(btrim(bc.email)) = a.address and not bc.deleted)
    or exists (select 1 from private.leads l where lower(btrim(l.contact_email)) = a.address and not l.test)
    or exists (select 1 from private.growth_contacts gc where lower(btrim(gc.email)) = a.address)
    or exists (select 1 from private.agent_external_emails e where lower(btrim(e.recipient)) = a.address and e.status in ('sent', 'unknown'))
    -- Someone a person at CareMetric wrote to from Communications. The team's fixed acknowledgments and identifier notice do not count:
    -- they went to junk too before this file.
    or exists (select 1 from private.communications o join private.communication_messages om on om.communication_id = o.id
      where lower(btrim(o.contact_email)) = a.address and om.direction = 'outbound' and om.delivery in ('sent', 'unknown', 'pending')
        and not exists (select 1 from private.agent_actions x where x.request_key = om.request_key
          and x.kind in ('communication.reply', 'communication.acknowledge') and x.input ->> 'template' in ('standard', 'sales', 'phi')))
  from a, own;
$$;
revoke all on function private.communication_sender_known(text) from public, anon, authenticated, service_role, hub_app_server;

-- One message may be closed as junk only while it is the conversation's newest inbound email, nobody on the staff holds the
-- conversation, its sender has no relationship, and nothing is waiting to be sent, approved or reviewed for it.
create or replace function private.communication_junk_candidate(p_id uuid, p_message uuid)
returns boolean language sql stable set search_path = '' as $$
  select coalesce((
    select c.channel = 'email' and c.source_system = 'hub.email' and c.status <> 'closed' and c.assigned_to is null
      and m.id = p_message
      and not private.communication_sender_known(c.contact_email)
      and not exists (select 1 from private.agent_actions a where a.target_kind = 'communication'
        and (a.input ->> 'communicationId' = c.id::text or a.target_id = 'CM-' || c.reference::text)
        and a.status in ('proposed', 'approved', 'auto_approved', 'executing'))
      and not exists (select 1 from private.communication_messages u where u.communication_id = c.id
        and u.direction = 'outbound' and u.delivery in ('pending', 'unknown'))
      and not exists (select 1 from private.agent_tasks t where t.kind <> 'concierge.communication'
        and t.status in ('queued', 'running', 'awaiting_approval', 'awaiting_session') and t.payload ->> 'messageId' = p_message::text)
    from private.communications c
    cross join lateral (
      select i.id from private.communication_messages i where i.communication_id = c.id and i.direction = 'inbound'
      order by i.created_at desc, i.id desc limit 1
    ) m
    where c.id = p_id), false);
$$;
revoke all on function private.communication_junk_candidate(uuid, uuid) from public, anon, authenticated, service_role, hub_app_server;

create or replace function private.agent_communication_junk_eligible(p_id uuid, p_message uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  return private.communication_junk_candidate(p_id, p_message);
end $$;
revoke all on function private.agent_communication_junk_eligible(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function private.agent_communication_junk_eligible(uuid, uuid) to hub_app_server;

create or replace function private.agent_communication_junk_disposition(p_id uuid, p_message uuid, p_task uuid, p_attempt integer, p_kind text)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare c private.communications%rowtype; v_note uuid;
begin
  perform private.require_hub_app_server();
  if p_kind is null or p_kind not in ('cold_pitch', 'phishing', 'scam', 'promotion') or p_task is null or p_attempt is null then return null; end if;
  select * into c from private.communications where id = p_id for update;
  if not found then return null; end if;
  -- Only the Concierge's own running task for this exact message, while the team runs and the owner lets customer text go to the model.
  if not exists (select 1 from private.agent_tasks t join private.agents g on g.key = t.agent_key
      where t.id = p_task and t.agent_key = 'support_concierge' and t.kind = 'concierge.communication'
        and t.status = 'running' and t.attempts = p_attempt and t.lease_until > clock_timestamp()
        and g.status = 'active' and g.autonomy = 'act'
        and t.request_key in ('concierge:' || p_message::text, 'concierge-recovery:' || p_message::text, 'concierge-sort:' || p_message::text)
        and t.payload ->> 'communicationId' = p_id::text and t.payload ->> 'messageId' = p_message::text)
    or not exists (select 1 from private.hub_settings where key = 'agents.enabled' and value = 'true'::jsonb)
    or not exists (select 1 from private.hub_settings where key = 'agents.customer_text_to_ai' and value = 'true'::jsonb)
    or not private.communication_junk_candidate(p_id, p_message) then
    return null;
  end if;
  update private.communications set status = 'closed', updated_at = clock_timestamp() where id = p_id;
  insert into private.communication_messages(communication_id, direction, body, author_name, delivery)
    values (p_id, 'note', 'The AI team read this message and closed it as junk: ' || case p_kind
        when 'cold_pitch' then 'an unsolicited sales pitch (marketing, SEO, web design, leads or similar services)'
        when 'phishing' then 'a phishing attempt (it imitates a voicemail, invoice, delivery, sign-in or account notice to get a click or a reply)'
        when 'scam' then 'a scam (a fake listing, registration, renewal, award or payment demand)'
        else 'marketing or a newsletter' end
      || ', from a sender with no CareMetric relationship. No reply was sent and nothing was clicked or changed. Reopen it if this is wrong.',
      'AI workforce — Support Concierge', 'recorded')
    returning id into v_note;
  insert into private.audit_events(actor_id, action, entity_type, entity_id, product_id, changed_columns, reason_code, metadata)
    values (null, 'communication.update', 'communication', p_id, c.product_id, array['status'], 'ai_junk_disposition',
      jsonb_build_object('changed', jsonb_build_array('status'), 'prior_status', c.status, 'new_status', 'closed', 'reason', p_kind,
        'inbound_message_id', p_message, 'note_message_id', v_note, 'agent_task_id', p_task, 'external_send', false));
  return p_kind;
end $$;
revoke all on function private.agent_communication_junk_disposition(uuid, uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function private.agent_communication_junk_disposition(uuid, uuid, uuid, integer, text) to hub_app_server;

-- Open email conversations the Concierge triaged without a sort (before this file, or while the model was unavailable): each newest
-- message is read once more, for junk only, under the request key concierge-sort:<message>. Ids only, never text.
create or replace function private.agent_concierge_sort_pending(p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  if p_limit is null or p_limit not between 1 and 50 then
    raise exception 'Choose between 1 and 50 conversations.' using errcode = '22023';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'reference', q.reference, 'messageId', q.message_id)
      order by q.received_at, q.message_id), '[]'::jsonb)
    from (
      select c.id, c.reference, m.id as message_id, m.created_at as received_at
      from private.communications c
      cross join lateral (
        select i.id, i.created_at from private.communication_messages i
        where i.communication_id = c.id and i.direction = 'inbound'
        order by i.created_at desc, i.id desc limit 1
      ) m
      where c.status <> 'closed' and c.channel = 'email' and c.source_system = 'hub.email' and c.assigned_to is null
        and m.created_at > now() - interval '30 days'
        and exists (select 1 from private.agent_tasks t where t.request_key in ('concierge:' || m.id::text, 'concierge-recovery:' || m.id::text)
          and t.status in ('done', 'failed', 'awaiting_approval'))
        and not exists (select 1 from private.agent_tasks t
          where t.request_key in ('concierge:' || m.id::text, 'concierge-recovery:' || m.id::text, 'communication-followup:' || m.id::text)
            and (t.status in ('queued', 'running') or t.result ? 'sort'))
        and not exists (select 1 from private.agent_tasks s where s.request_key = 'concierge-sort:' || m.id::text)
        and private.communication_junk_candidate(c.id, m.id)
      order by m.created_at, m.id limit p_limit
    ) q
  );
end $$;
revoke all on function private.agent_concierge_sort_pending(integer) from public, anon, authenticated, service_role;
grant execute on function private.agent_concierge_sort_pending(integer) to hub_app_server;
