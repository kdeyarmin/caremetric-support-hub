-- A Sales Executive answer to someone who opted out is the owner's to send (agents review of November 29, 2026; Phase 1 review, batch 5).
--
-- When an inbound email says "take me off your list", the database opts the contact out and suppresses the address at ingest
-- (20261113150000_growth_reply_reading.sql), but the Sales Executive still takes the conversation and only the model's reading of it
-- stopped a reply. A model that read the message as an objection had its playbook answer sent automatically to an address that had just
-- opted out. private.agent_answer_begin now refuses an automatic Sales Executive answer, with 'opted_out', when the address is
-- suppressed, its growth contact is opted out, or the address is on do-not-contact. The owner can still approve an answer themselves:
-- the person wrote in, and whether to answer them is the owner's call. Support answers are unchanged, because an unsubscribe from
-- CareMetric's marketing email does not stop an answer to a support question.
set local lock_timeout = '10s';

do $$
declare
  d text := pg_get_functiondef('private.agent_answer_begin(uuid,integer,text[])'::regprocedure);
  anchor constant text := $q$  if v_action.decided_by is null and private.owner_sequence_contact(v_communication.contact_email) then
    return jsonb_build_object('state', 'refused', 'code', 'owner_sequence');
  end if;$q$;
begin
  if position($q$'code', 'opted_out'$q$ in d) > 0 then return; end if;
  if position(anchor in d) = 0 then raise exception 'agent_answer_begin changed; update this migration' using errcode = '55000'; end if;
  execute replace(d, anchor, anchor || $q$
  -- Someone who opted out of CareMetric's email: an automatic Sales Executive answer waits for the owner (Phase 1 review, batch 5).
  if v_action.decided_by is null and v_action.agent_key = 'sales_executive' and v_communication.contact_email is not null and (
    exists (select 1 from private.email_suppressions s where s.email_hash = private.email_hash(v_communication.contact_email))
    or exists (select 1 from private.growth_contacts gc
                where gc.email = lower(btrim(v_communication.contact_email)) and gc.eligibility = 'opted_out')
    or exists (select 1 from private.outreach_do_not_contact n
                where n.kind = 'email_hash' and n.value = private.email_hash(v_communication.contact_email))) then
    return jsonb_build_object('state', 'refused', 'code', 'opted_out');
  end if;$q$);
end $$;
