-- Later batches in a state already launched start on their own (owner decision, 2026-12-09: "Auto for launched states"). A state the
-- owner has never launched still waits for his Launch click.
--
-- A later batch is a launch that becomes ready in a state the owner launched before: the state chosen again for a kind of organization
-- it did not reach, or a campaign for a new kind made by "Find people with Instantly" or the website pass in a state already sending.
-- "Launched before" means a launch of the state reached launched after the owner's approval: his Launch click (hub.state_launch_approve,
-- which records him as approver) or an operator recording it on his word (audit growth.state_launch_approved, as every launch from
-- December 5 to 8 was). A launch started on its own does not count as an approval of its own.
--
-- 1. private.state_launch_owner_launched(state): that rule, read by the functions below.
-- 2. private.state_launch_auto_candidate(): the open ready launch of such a state, with the campaigns of that state already started, so
--    the Marketing Manager checks them in Instantly first. Null when there is none, or while "Build state launches in Instantly" is off.
-- 3. private.state_launch_auto_start(id, waiting): with no reason to wait, moves the batch from ready to launching as the Launch click
--    does, records no approver and audits growth.state_launch_auto_started; the Marketing Manager starts its campaigns on its next run
--    (launch.mjs activate). With a reason (one of the state's campaigns is paused, the mailboxes are not ready, Intel blocks the state),
--    the batch stays ready and the reason is kept for State launches and the end-of-day email.
-- 4. private.state_launch_picture() and hub.state_launches() say which ready launch starts on its own, and why it waits.
--
-- Nothing is sent by this migration. 20261210110100_state_launch_auto_start_contract.sql declares
-- platform.agents.state-launch-auto-start.v1; until then the Hub server never calls these functions.
set local lock_timeout = '10s';

create index if not exists audit_events_state_launch_approved_idx on private.audit_events (entity_id)
  where action = 'growth.state_launch_approved';

create or replace function private.state_launch_owner_launched(p_state text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from private.state_launches l
     where l.state = p_state and l.launched_at is not null
       and (l.approved_by is not null
         or exists (select 1 from private.audit_events a
                     where a.action = 'growth.state_launch_approved' and a.entity_type = 'state_launch' and a.entity_id = l.id)));
$$;
revoke all on function private.state_launch_owner_launched(text) from public, anon, authenticated, service_role, hub_app_server;

create or replace function private.state_launch_auto_candidate() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare l private.state_launches%rowtype;
begin
  perform private.require_hub_app_server();
  if not coalesce((select s.value = 'true'::jsonb from private.hub_settings s where s.key = 'outreach.instantly'), false) then return null; end if;
  select * into l from private.state_launches where status = 'ready' and campaigns <> '{}'::jsonb order by created_at limit 1;
  if not found or not private.state_launch_owner_launched(l.state) then return null; end if;
  return jsonb_build_object('id', l.id, 'state', l.state,
    'leads', case when l.summary ->> 'leads' ~ '^[0-9]+$' then (l.summary ->> 'leads')::integer else 0 end,
    'waiting', l.progress ->> 'autoWaiting',
    'sending', (select coalesce(jsonb_agg(distinct c.value ->> 'id'), '[]'::jsonb)
                  from private.state_launches s
                  cross join lateral jsonb_each(case when jsonb_typeof(s.campaigns) = 'object' then s.campaigns else '{}'::jsonb end) c
                 where s.state = l.state and c.value ->> 'started' = 'true'
                   and c.value ->> 'id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'));
end; $$;

create or replace function private.state_launch_auto_start(p_id uuid, p_waiting text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l private.state_launches%rowtype;
begin
  perform private.require_hub_app_server();
  if p_waiting is not null and p_waiting !~ '^[a-z_]{1,40}$' then raise exception 'Invalid reason' using errcode = '22023'; end if;
  if not coalesce((select s.value = 'true'::jsonb from private.hub_settings s where s.key = 'outreach.instantly'), false) then
    return jsonb_build_object('id', p_id, 'started', false, 'reason', 'switch_off');
  end if;
  select * into l from private.state_launches where id = p_id for update;
  if not found then raise exception 'Unknown launch' using errcode = 'P0002'; end if;
  if l.status <> 'ready' or l.campaigns = '{}'::jsonb then return jsonb_build_object('id', l.id, 'started', false, 'reason', 'not_ready'); end if;
  if not private.state_launch_owner_launched(l.state) then return jsonb_build_object('id', l.id, 'started', false, 'reason', 'new_state'); end if;
  if p_waiting is not null then
    if l.progress ->> 'autoWaiting' is distinct from p_waiting then
      update private.state_launches set progress = progress || jsonb_build_object('autoWaiting', p_waiting), updated_at = now() where id = l.id;
    end if;
    return jsonb_build_object('id', l.id, 'started', false, 'reason', p_waiting);
  end if;
  update private.state_launches
     set status = 'launching', progress = (progress - 'autoWaiting') || jsonb_build_object('autoStarted', true), updated_at = now()
   where id = l.id;
  insert into private.audit_events(actor_id, action, entity_type, entity_id, metadata)
  values (null, 'growth.state_launch_auto_started', 'state_launch', l.id, jsonb_build_object('state', l.state,
    'campaigns', (select count(*) from jsonb_each(l.campaigns) c where c.value ->> 'started' is distinct from 'true'),
    'reason', 'Owner decision 2026-12-09: later batches in a state already launched start on their own.'));
  return jsonb_build_object('id', l.id, 'started', true, 'status', 'launching');
end; $$;

revoke all on function private.state_launch_auto_candidate(), private.state_launch_auto_start(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function private.state_launch_auto_candidate(), private.state_launch_auto_start(uuid, text) to hub_app_server;

-- The end-of-day email's picture (20261208210000_state_launch_picture.sql), saying which ready launch starts on its own and why it waits.
create or replace function private.state_launch_picture() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  return (select coalesce(jsonb_agg(x.row order by x.created_at desc), '[]'::jsonb) from (
    select s.created_at, jsonb_build_object(
      'state', s.state, 'status', s.status,
      'leads', case when s.summary ->> 'leads' ~ '^[0-9]+$' then (s.summary ->> 'leads')::integer else 0 end,
      'found', case when s.progress ->> 'found' ~ '^[0-9]+$' then (s.progress ->> 'found')::integer else 0 end,
      'hunterCredits', case when coalesce(s.summary ->> 'hunterCredits', s.progress ->> 'hunterSearches') ~ '^[0-9]+$'
        then coalesce(s.summary ->> 'hunterCredits', s.progress ->> 'hunterSearches')::integer end,
      'creditsSaved', case when coalesce(s.summary ->> 'creditsSaved', s.progress ->> 'creditsSaved') ~ '^[0-9]+$'
        then coalesce(s.summary ->> 'creditsSaved', s.progress ->> 'creditsSaved')::integer else 0 end,
      'inCampaign', (select count(*)::integer from private.state_launch_targets t where t.launch_id = s.id and t.status in ('added', 'replied', 'bounced', 'opted_out')),
      'bounced', (select count(*)::integer from private.state_launch_targets t where t.launch_id = s.id and t.status = 'bounced'),
      'autoStart', s.status = 'ready' and private.state_launch_owner_launched(s.state),
      'autoWaiting', case when s.status = 'ready' then s.progress ->> 'autoWaiting' end,
      -- The people in the campaigns not started yet: a state built again after it was launched also counts the ones already sending.
      'waitingLeads', case when s.status = 'ready' then (select coalesce(sum(case when c.value ->> 'leads' ~ '^[0-9]+$' then (c.value ->> 'leads')::integer else 0 end), 0)::integer
        from jsonb_each(case when jsonb_typeof(s.campaigns) = 'object' then s.campaigns else '{}'::jsonb end) c
        where c.value ->> 'started' is distinct from 'true') end
    ) as row
    from private.state_launches s
    where s.status in ('queued', 'building', 'ready', 'launching', 'launched', 'failed')
    order by s.created_at desc limit 8) x);
end; $$;

-- State launches (20261128100000_state_launches.sql), with the same two answers for the page.
create or replace function hub.state_launches() returns jsonb
language plpgsql stable security definer set search_path = '' as $$ begin
  perform hub.authorize_app_admin();
  return jsonb_build_object(
    'enabled', coalesce((select s.value = 'true'::jsonb from private.hub_settings s where s.key = 'outreach.instantly'), false),
    'launches', (select coalesce(jsonb_agg(x order by x."createdAt" desc), '[]'::jsonb) from (
      select l.id, l.state, l.status, l.stage, l.progress, l.summary, l.campaigns, l.error, l.created_at as "createdAt", l.ready_at as "readyAt",
        l.launched_at as "launchedAt",
        (select coalesce(jsonb_object_agg(c.key, c.n), '{}'::jsonb) from (select t.status as key, count(*) as n from private.state_launch_targets t
          where t.launch_id = l.id group by t.status) c) as counts,
        (l.status = 'ready' and private.state_launch_owner_launched(l.state)) as "autoStart"
      from private.state_launches l order by l.created_at desc limit 60) x));
end; $$;
