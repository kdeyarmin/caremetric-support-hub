-- Reminders about unanswered conversations count only a real answer (Phase 1 review, batch 3, November 29, 2026).
--
-- Why. private.communications_waiting (20261129100000_unanswered_reminders.sql) listed conversations that were new or open and had
-- no outbound message or note after the customer's. Recording a reply moves a conversation to waiting, so a conversation the Support
-- Concierge acknowledged ("a member of our team will review it and reply here"), or whose reply the provider refused, left the list:
-- the customer had no answer and nobody was reminded. The setting promises reminders "until someone actually answers".
--
-- What. A conversation waits while it is not closed and nothing after the customer's newest message answers it: a note, or an
-- outbound message that was not refused (private.agent_growth_answers), and not the AI team's fixed acknowledgment
-- (private.agent_growth_acknowledgment), as the lead desk already counts a first answer. Nothing else changes.
set local lock_timeout = '10s';

create or replace function private.communications_waiting(p_hours integer, p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  if p_hours is null or p_hours < 1 or p_hours > 168 then raise exception 'Choose between 1 and 168 hours.' using errcode = '22023'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 20 then raise exception 'List between 1 and 20 conversations.' using errcode = '22023'; end if;
  return (
    with waiting as (
      select c.reference, c.channel, m.created_at as received_at
      from private.communications c
      cross join lateral (
        select i.id, i.created_at from private.communication_messages i
        where i.communication_id = c.id and i.direction = 'inbound'
        order by i.created_at desc, i.id desc limit 1) m
      where c.status <> 'closed'
        and m.created_at <= now() - make_interval(hours => p_hours)
        and m.created_at >= now() - interval '30 days'
        and not exists (
          select 1 from private.communication_messages a
          where a.communication_id = c.id
            and private.agent_growth_answers(a.direction, a.delivery)
            and not private.agent_growth_acknowledgment(a.request_key)
            and (a.created_at, a.id) > (m.created_at, m.id))
    )
    select jsonb_build_object(
      'count', (select count(*) from waiting),
      'newest', (select max(received_at) from waiting),
      'oldest', coalesce((select jsonb_agg(jsonb_build_object('reference', w.reference, 'channel', w.channel, 'receivedAt', w.received_at)
          order by w.received_at, w.reference)
        from (select * from waiting order by received_at, reference limit p_limit) w), '[]'::jsonb))
  );
end; $$;

revoke all on function private.communications_waiting(integer, integer) from public, anon, authenticated, service_role;
grant execute on function private.communications_waiting(integer, integer) to hub_app_server;
