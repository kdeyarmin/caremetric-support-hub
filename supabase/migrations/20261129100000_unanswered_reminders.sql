-- Reminders about conversations still waiting for an answer (review of November 28, 2026, finding U1).
--
-- Why. Of the 16 emails that reached Communications from November 15 to 24, 14 were still new with no answer on November 28. The
-- Concierge alerted the owner once about each (or skipped it); after that first alert nothing reminded anyone, and nothing in the
-- queue said who was still waiting.
--
-- What. private.communications_waiting lists the conversations, open or new, whose newest message is from the customer, came in
-- more than p_hours ago and within the last 30 days, and has no reply or note after it: the count, and the oldest few by reference,
-- channel and waiting time only (never a name, an address or what was said). The Hub server reminds the owner while any wait,
-- from 7:00 to 21:00 Eastern, once a day, and again when a newer conversation joins them (server/communications-waiting.mjs). Closing a
-- conversation, or answering it, takes it off.
--
-- Setting (Settings → Support): "Remind me about unanswered messages after" (support.unanswered_hours, hours; 8 by default).
-- Nothing is sent to a customer. 20261129100100_unanswered_reminders_contract.sql declares support.unanswered-reminders.v1.
set local lock_timeout = '10s';

insert into private.hub_settings (key, kind) values ('support.unanswered_hours', 'number')
on conflict (key) do nothing;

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
      where c.status in ('new', 'open')
        and m.created_at <= now() - make_interval(hours => p_hours)
        and m.created_at >= now() - interval '30 days'
        and not exists (
          select 1 from private.communication_messages a
          where a.communication_id = c.id and a.direction in ('outbound', 'note')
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
