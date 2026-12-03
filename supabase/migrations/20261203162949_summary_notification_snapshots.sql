-- Group held communications queue alerts and refresh their counts for the owner's summary. The notification
-- ledger remains complete; sent emails, unrelated notifications and individual tickets are unchanged.
-- Counts and the 25-item cap use the same grouped set, so replaced snapshots are not reported as hidden.

create or replace function private.agent_summary_facts(p_since timestamptz, p_until timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_inbound jsonb;
  v_outbound jsonb;
  v_held jsonb;
  v_held_count bigint;
  v_queue jsonb;
  v_queue_owner bigint;
  v_queue_team bigint;
  v_queue_hours integer;
  v_queue_subject text;
begin
  perform private.require_hub_app_server();
  if p_since is null or p_until is null or p_until <= p_since or p_until - p_since > interval '8 days' then
    raise exception 'Choose a window of at most eight days.' using errcode = '22023';
  end if;

  with thread as (
    select m.direction, m.delivery, m.communication_id, c.channel, c.created_at as opened_at
    from private.communications c
    join private.communication_messages m on m.communication_id = c.id and m.created_at >= p_since and m.created_at < p_until
    where c.last_message_at >= p_since
  )
  select
    jsonb_build_object(
      'messages', count(*) filter (where direction = 'inbound'),
      'conversations', count(distinct communication_id) filter (where direction = 'inbound'),
      'newConversations', count(distinct communication_id) filter (where direction = 'inbound' and opened_at >= p_since and opened_at < p_until),
      'byChannel', coalesce((select jsonb_object_agg(x.channel, x.n) from (
        select t.channel, count(distinct t.communication_id) as n from thread t where t.direction = 'inbound' group by t.channel) x), '{}'::jsonb)),
    jsonb_build_object(
      'messages', count(*) filter (where direction = 'outbound' and delivery = 'sent'),
      'conversations', count(distinct communication_id) filter (where direction = 'outbound' and delivery = 'sent'))
  into v_inbound, v_outbound
  from thread;

  -- The latest held queue alert can be stale after the owner resolves its cases. Read current overdue
  -- counts only when this summary has such an alert. A read failure fails the summary, never "all clear".
  if exists (select 1 from private.owner_notifications n
    where n.status = 'held' and n.created_at >= p_since and n.created_at < p_until
      and n.channel = 'email' and n.agent_key is null
      and n.dedupe_key ~ '^communications-waiting:[0-9]{4}-[0-9]{2}-[0-9]{2}:(exceptions:[a-f0-9]{24}|workforce-update)$') then
    select greatest(1, least(72, round(coalesce((select case when jsonb_typeof(value) = 'number'
      then (value #>> '{}')::numeric end from private.hub_settings where key = 'support.unanswered_hours'), 8))))::integer
      into v_queue_hours;
    v_queue := private.communications_resolution_waiting(v_queue_hours, 1);
    if jsonb_typeof(v_queue -> 'ownerCount') is distinct from 'number'
      or jsonb_typeof(v_queue -> 'workforceCount') is distinct from 'number' then
      raise exception 'Communications queue counts are unavailable.' using errcode = '55000';
    end if;
    v_queue_owner := (v_queue ->> 'ownerCount')::bigint;
    v_queue_team := (v_queue ->> 'workforceCount')::bigint;
    if v_queue_owner < 0 or v_queue_team < 0 then
      raise exception 'Communications queue counts are invalid.' using errcode = '55000';
    end if;
    v_queue_subject := case when v_queue_owner = 0 and v_queue_team = 0
      then 'Communications queue now: no overdue exceptions or processing (earlier alerts retained in history)'
      else format('Communications queue now: %s awaiting your review; %s in processing or recovery', v_queue_owner, v_queue_team) end;
  end if;

  -- Match the producer's durable key, not its human-readable subject. Group before the display cap
  -- so repeated snapshots cannot crowd out individual ticket alerts. The ledger stays unchanged.
  with identified as (
    select n.*, case when n.channel = 'email' and n.agent_key is null
      and n.dedupe_key ~ '^communications-waiting:[0-9]{4}-[0-9]{2}-[0-9]{2}:(exceptions:[a-f0-9]{24}|workforce-update)$'
      then 'communications-resolution' else 'notification:' || n.id::text end as summary_key
    from private.owner_notifications n
    where n.status = 'held' and n.created_at >= p_since and n.created_at < p_until
  ), ranked as (
    select n.*, row_number() over (partition by n.summary_key order by n.created_at desc, n.id desc) as snapshot_rank
    from identified n
  ), snapshots as (
    select * from ranked where snapshot_rank = 1
  )
  select
    (select coalesce(jsonb_agg(jsonb_build_object(
                    'subject', case when n.summary_key = 'communications-resolution' then v_queue_subject else n.subject end,
                    'attention', case when n.summary_key = 'communications-resolution'
                      then case when v_queue_owner > 0 then 'decision' else 'update' end else n.attention end,
                    'agent', n.agent_key, 'name', a.display_name, 'at', n.created_at)
                  order by n.created_at, n.id), '[]'::jsonb)
     from (select * from snapshots order by created_at desc, id desc limit 25) n
     left join private.agents a on a.key = n.agent_key),
    (select count(*) from snapshots)
  into v_held, v_held_count;

  return jsonb_build_object(
    'since', p_since, 'until', p_until, 'generatedAt', now(),
    'day', jsonb_build_object(
      'runs', (select count(*) from private.agent_runs where started_at >= p_since and started_at < p_until),
      'tasksDone', (select count(*) from private.agent_tasks where status = 'done' and finished_at >= p_since and finished_at < p_until),
      'tasksFailed', (select count(*) from private.agent_tasks where status = 'failed' and finished_at >= p_since and finished_at < p_until),
      'actionsExecuted', (select count(*) from private.agent_actions where status = 'executed' and executed_at >= p_since and executed_at < p_until),
      'incidentsOpened', (select count(*) from private.agent_tasks where kind = 'probe.incident' and created_at >= p_since and created_at < p_until),
      'incidentsClosed', (select count(*) from private.agent_tasks where kind = 'probe.recovery' and created_at >= p_since and created_at < p_until),
      'spendCents', (select coalesce(sum(cost_cents), 0) from private.agent_runs where started_at >= p_since and started_at < p_until)),
    -- By agent, the work that took a run (a check that found nothing new records none), busiest first.
    'work', (select coalesce(jsonb_agg(jsonb_build_object('agent', a.key, 'name', a.display_name, 'runs', w.runs, 'spendCents', w.spend)
                                       order by w.runs desc, a.key), '[]'::jsonb)
             from (select r.agent_key, count(*) as runs, coalesce(sum(r.cost_cents), 0) as spend from private.agent_runs r
                   where r.started_at >= p_since and r.started_at < p_until group by r.agent_key) w
             join private.agents a on a.key = w.agent_key),
    'executed', (select coalesce(jsonb_object_agg(x.kind, x.n), '{}'::jsonb) from (
                   select kind, count(*) as n from private.agent_actions
                   where status = 'executed' and executed_at >= p_since and executed_at < p_until group by kind) x),
    'waiting', (select coalesce(jsonb_object_agg(x.kind, x.n), '{}'::jsonb) from (
                  select kind, count(*) as n from private.agent_actions where status = 'proposed' and expires_at > now() group by kind) x),
    'inbound', v_inbound,
    'outbound', v_outbound,
    -- Conversations whose newest message arrived in the window and has had no reply or note since, and that are not closed: what still
    -- waits for an answer now, of what the window brought in.
    'unanswered', (select jsonb_build_object('count', count(*), 'oldestAt', min(x.at)) from (
                     select c.id, (select max(m.created_at) from private.communication_messages m
                                   where m.communication_id = c.id and m.direction = 'inbound') as at
                     from private.communications c
                     where c.last_message_at >= p_since and c.status <> 'closed') x
                   where x.at >= p_since
                     and not exists (select 1 from private.communication_messages a
                                     where a.communication_id = x.id and a.direction in ('outbound', 'note') and a.created_at > x.at)),
    'notifications', jsonb_build_object(
      'held', v_held,
      'heldCount', v_held_count,
      -- Emails that went at once: not the summary or the brief themselves.
      'sent', (select coalesce(jsonb_agg(jsonb_build_object('subject', n.subject, 'severity', n.severity, 'at', n.created_at) order by n.created_at, n.id), '[]'::jsonb)
               from (select * from private.owner_notifications
                     where channel = 'email' and status = 'sent' and created_at >= p_since and created_at < p_until
                       and dedupe_key not like 'summary:%' and dedupe_key not like 'brief:%'
                     order by created_at desc, id desc limit 15) n),
      'sentCount', (select count(*) from private.owner_notifications
                    where channel = 'email' and status = 'sent' and created_at >= p_since and created_at < p_until
                      and dedupe_key not like 'summary:%' and dedupe_key not like 'brief:%'))
  );
end;
$$;
revoke all on function private.agent_summary_facts(timestamptz, timestamptz) from public, anon, authenticated, service_role;
grant execute on function private.agent_summary_facts(timestamptz, timestamptz) to hub_app_server;
