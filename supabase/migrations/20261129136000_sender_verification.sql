-- No automatic answer to an address nobody verified (owner decision, November 29, 2026; agents review A3).
--
-- An email whose From fails SPF and DKIM started a new conversation with the forged address, and a website form carries whatever
-- address was typed. Nothing marked either, so the Concierge's and the Sales Executive's drafted answers, and the fixed
-- acknowledgment, went to that address on their own once handed over: anyone could have CareMetric email an AI answer to a third
-- party under a subject of their choosing. Now:
-- - Each inbound email records whether its sender was verified (private.communication_messages.sender_verified, set by the Hub
--   server from the SPF and DKIM results it already reads, through private.record_inbound_sender). Unknown counts as unverified.
-- - An automatic answer by email goes only to a sender whose latest email was verified (code sender_unverified otherwise).
-- - The fixed acknowledgment by email goes to a verified email sender, or to a website form's address, as before for forms.
-- - The owner's own approval sends either, and chat is unchanged: only the chat's holder sees the reply.
-- - agent_communication_snapshot says senderVerified, so the agents propose a reply for the owner instead of an answer that would
--   be refused.
set local lock_timeout = '10s';

alter table private.communication_messages add column if not exists sender_verified boolean;

create or replace function private.record_inbound_sender(p_provider_message_id text, p_verified boolean) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  update private.communication_messages set sender_verified = p_verified
   where direction = 'inbound' and provider_message_id = 'email:' || p_provider_message_id and sender_verified is null;
end $$;
revoke all on function private.record_inbound_sender(text, boolean) from public, anon, authenticated, service_role;
grant execute on function private.record_inbound_sender(text, boolean) to hub_app_server;

-- Whether an automatic email may go to the conversation's address: a Hub email whose latest inbound message was verified.
create or replace function private.communication_sender_verified(p_communication uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select c.channel = 'email' and c.source_system = 'hub.email' and coalesce(m.sender_verified, false)
    from private.communications c
    left join lateral (select i.sender_verified from private.communication_messages i
      where i.communication_id = c.id and i.direction = 'inbound' order by i.created_at desc, i.id desc limit 1) m on true
    where c.id = p_communication), false);
$$;
revoke all on function private.communication_sender_verified(uuid) from public, anon, authenticated, service_role;

do $$
declare
  anchor constant text := $q$  if v_action.decided_by is null and private.owner_sequence_contact(v_communication.contact_email) then
    return jsonb_build_object('state', 'refused', 'code', 'owner_sequence');
  end if;$q$;
  d text;
begin
  d := pg_get_functiondef('private.agent_answer_begin(uuid,integer,text[])'::regprocedure);
  if position('sender_unverified' in d) = 0 then
    if position(anchor in d) = 0 then raise exception 'agent_answer_begin changed; update this migration' using errcode = '55000'; end if;
    execute replace(d, anchor, anchor || $q$
  -- An automatic answer by email goes only to a sender whose address was verified (agents review A3, November 29, 2026).
  if v_action.decided_by is null and (v_action.input ->> 'route') = 'email' and not private.communication_sender_verified(v_communication.id) then
    return jsonb_build_object('state', 'refused', 'code', 'sender_unverified');
  end if;$q$);
  end if;

  d := pg_get_functiondef('private.agent_acknowledge_begin(uuid,integer,text[])'::regprocedure);
  if position('sender_unverified' in d) = 0 then
    if position(anchor in d) = 0 then raise exception 'agent_acknowledge_begin changed; update this migration' using errcode = '55000'; end if;
    execute replace(d, anchor, anchor || $q$
  -- The fixed acknowledgment by email: to a verified email sender, or to a website form's address (agents review A3).
  if v_action.decided_by is null and (v_action.input ->> 'route') = 'email' and v_communication.channel = 'email'
    and not private.communication_sender_verified(v_communication.id) then
    return jsonb_build_object('state', 'refused', 'code', 'sender_unverified');
  end if;$q$);
  end if;

  d := pg_get_functiondef('private.agent_communication_snapshot(uuid,uuid,integer,integer)'::regprocedure);
  if position('senderVerified' in d) = 0 then
    if position($q$'headMessageId', v_head, 'latestInboundId', v_inbound_id, 'answered', v_answered,$q$ in d) = 0 then
      raise exception 'agent_communication_snapshot changed; update this migration' using errcode = '55000';
    end if;
    execute replace(d, $q$'headMessageId', v_head, 'latestInboundId', v_inbound_id, 'answered', v_answered,$q$,
      $q$'headMessageId', v_head, 'latestInboundId', v_inbound_id, 'answered', v_answered,
    -- Whether an automatic email may go to this address (20261129136000_sender_verification.sql).
    'senderVerified', private.communication_sender_verified(c.id),$q$);
  end if;
end $$;
