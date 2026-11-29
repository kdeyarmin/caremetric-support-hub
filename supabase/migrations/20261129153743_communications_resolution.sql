-- Communications ownership recovery. Owner instruction 2026-11-29, issue #346.
-- Recovery is bounded and never replays a previous reply, rejection, proposal or uncertain delivery.
set local lock_timeout = '10s';

create or replace function private.agent_concierge_recovery_pending(p_limit integer, p_channels text[] default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  if p_limit is null or p_limit not between 1 and 50 then
    raise exception 'Choose between 1 and 50 conversations.' using errcode = '22023';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'reference', q.reference, 'channel', q.channel,
      'messageId', q.message_id, 'receivedAt', q.received_at, 'previouslyTriaged', q.previously_triaged)
      order by q.received_at, q.message_id), '[]'::jsonb)
    from (
      select c.id, c.reference, c.channel, m.id as message_id, m.created_at as received_at, t.id is not null as previously_triaged
      from private.communications c
      cross join lateral (
        select i.id, i.created_at from private.communication_messages i
        where i.communication_id = c.id and i.direction = 'inbound'
        order by i.created_at desc, i.id desc limit 1
      ) m
      left join private.agent_tasks t on t.request_key = 'concierge:' || m.id::text
      where c.status <> 'closed'
        and (p_channels is null or c.channel = any(p_channels))
        and m.created_at between now() - interval '30 days' and now() - interval '8 hours'
        and ((t.id is null and c.source_system in ('hub.email','hub.sms','hub.chat','breathe.phone','carebase.web','intel.web','advisors.web'))
          or (t.status in ('done','failed') and t.updated_at <= now() - interval '30 minutes' and t.result->>'resolution' is null))
        and not exists (select 1 from private.agent_tasks r where r.request_key = 'concierge-recovery:' || m.id::text)
        and not exists (select 1 from private.agent_tasks s where s.kind = 'sales.reply' and s.payload->>'messageId' = m.id::text)
        and not exists (
          select 1 from private.communication_messages a where a.communication_id = c.id
          and a.direction in ('outbound','note') and (a.created_at,a.id) > (m.created_at,m.id))
        and not exists (
          select 1 from private.agent_actions a where a.task_id = t.id
          or (a.target_kind = 'communication' and a.input->>'communicationId' = c.id::text and a.created_at >= m.created_at))
      order by m.created_at, m.id limit p_limit
    ) q
  );
end $$;

revoke all on function private.agent_concierge_recovery_pending(integer,text[]) from public, anon, authenticated, service_role;
grant execute on function private.agent_concierge_recovery_pending(integer,text[]) to hub_app_server;

-- Only the one confirmed, executed acknowledgment for the current inbound may be followed up.
-- No unknown delivery, prior rejection, other action, or staff intervention is replayed.
-- The exact follow-up's own still-pending draft may resume owner notification only.
-- Internal helper: its callers are the server-only candidate and snapshot functions.
create or replace function private.agent_communication_ack_context(p_id uuid, p_message uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('agentKey', a.agent_key, 'product', case when a.agent_key = 'sales_executive' then t.payload->>'product' end,
    'approvalAlertTaskId', pending.task_id)
  from private.communications c
  join private.communication_messages m on m.communication_id = c.id and m.id = p_message and m.direction = 'inbound'
  join private.communication_messages o on o.communication_id = c.id and o.direction = 'outbound'
    and (o.created_at,o.id) > (m.created_at,m.id) and o.delivery = 'sent'
  join private.agent_actions a on a.request_key = o.request_key and a.status = 'executed'
    and a.target_kind = 'communication' and a.input->>'communicationId' = c.id::text
    and a.input->>'basedOnMessageId' = m.id::text
  left join private.agent_tasks t on t.id = a.task_id
  join private.agents g on g.key = a.agent_key and g.status = 'active' and g.autonomy = 'act'
  left join lateral (
    select x.id, x.task_id
    from private.agent_actions x
    join private.agent_tasks f on f.id = x.task_id
    where f.request_key = 'communication-followup:' || m.id::text
      and f.agent_key = a.agent_key and x.agent_key = a.agent_key
      and f.kind = case when a.agent_key = 'sales_executive' then 'sales.reply' else 'concierge.communication' end
      and f.payload->>'communicationId' = c.id::text and f.payload->>'messageId' = m.id::text
      and f.payload->'ackFollowup' = 'true'::jsonb
      and (a.agent_key <> 'sales_executive' or f.payload->>'product' = t.payload->>'product')
      and x.status = 'proposed' and x.kind in ('communication.answer','communication.reply')
      and x.target_kind = 'communication' and x.input->>'communicationId' = c.id::text
      and x.input->>'basedOnMessageId' = o.id::text and x.input->>'template' = 'drafted'
    limit 1
  ) pending on true
  where c.id = p_id and c.status <> 'closed'
    and (c.channel = 'chat' or private.communication_sender_verified(c.id))
    and m.created_at >= now() - interval '30 days'
    and o.created_at <= now() - interval '30 minutes'
    and private.agent_growth_acknowledgment(a.request_key)
    and (a.agent_key = 'support_concierge' or (a.agent_key = 'sales_executive' and t.payload->>'product' in ('carebase','caremetric-intel')))
    and not exists (select 1 from private.communication_messages x where x.communication_id = c.id
      and x.direction in ('inbound','outbound','note') and x.id <> o.id and (x.created_at,x.id) > (m.created_at,m.id))
    and not exists (select 1 from private.agent_actions x where x.id <> a.id and x.id is distinct from pending.id and
      (x.target_kind = 'communication' and x.input->>'communicationId' = c.id::text and x.created_at >= m.created_at
        or x.task_id = a.task_id))
    and not exists (select 1 from private.agent_tasks x where x.kind = 'sales.reply' and x.payload->>'messageId' = m.id::text
      and x.id is distinct from a.task_id and x.request_key <> 'communication-followup:' || m.id::text)
  limit 1;
$$;
revoke all on function private.agent_communication_ack_context(uuid,uuid) from public, anon, authenticated, service_role, hub_app_server;

create or replace function private.agent_concierge_ack_pending(p_limit integer, p_channels text[] default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  if p_limit is null or p_limit not between 1 and 50 then
    raise exception 'Choose between 1 and 50 conversations.' using errcode = '22023';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'reference', q.reference, 'messageId', q.message_id,
      'receivedAt', q.received_at, 'agentKey', q.context->>'agentKey', 'product', q.context->>'product')
      order by q.received_at,q.message_id), '[]'::jsonb)
    from (
      select c.id,c.reference,m.id as message_id,m.created_at as received_at,ctx.context
      from private.communications c
      cross join lateral (select i.id,i.created_at from private.communication_messages i
        where i.communication_id = c.id and i.direction = 'inbound' order by i.created_at desc,i.id desc limit 1) m
      cross join lateral (select private.agent_communication_ack_context(c.id,m.id) as context) ctx
      where c.status <> 'closed' and (p_channels is null or c.channel = any(p_channels))
        and m.created_at >= now() - interval '30 days' and ctx.context is not null
        and not exists (select 1 from private.agent_tasks t where t.request_key = 'communication-followup:' || m.id::text)
      order by m.created_at,m.id limit p_limit
    ) q
  );
end $$;
revoke all on function private.agent_concierge_ack_pending(integer,text[]) from public, anon, authenticated, service_role;
grant execute on function private.agent_concierge_ack_pending(integer,text[]) to hub_app_server;

-- Recheck the receipt immediately before the second attempt, not only when scheduling it.
create or replace function private.agent_communication_followup_snapshot(p_id uuid,p_message uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare context jsonb;
begin
  perform private.require_hub_app_server();
  context := private.agent_communication_ack_context(p_id,p_message);
  if context is null then return null; end if;
  return private.agent_communication_snapshot(p_id,null,3,4000) || jsonb_build_object('ackFollowup',context);
end $$;
revoke all on function private.agent_communication_followup_snapshot(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function private.agent_communication_followup_snapshot(uuid,uuid) to hub_app_server;

-- Internal specialist review is an ID-only handoff, not permission to send mail, mutate billing, or run code.
-- One review per inbound, even when the intake task is retried.
create or replace function private.agent_communication_review_handoff(p_id uuid,p_message uuid,p_agent text,p_category text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare c private.communications%rowtype;
begin
  perform private.require_hub_app_server();
  if not coalesce(
    (p_agent = 'account_manager' and p_category in ('billing','cancellation')) or
    (p_agent = 'platform_engineer' and p_category = 'outage') or
    (p_agent = 'chief_of_staff' and p_category = 'business_notice') or
    (p_agent = 'support_concierge' and p_category = 'channel_review'), false)
  then return false; end if;
  select * into c from private.communications where id = p_id;
  if not found or c.status = 'closed' then return false; end if;
  if (select id from private.communication_messages where communication_id = p_id and direction = 'inbound'
      order by created_at desc,id desc limit 1) is distinct from p_message then return false; end if;
  if not exists (select 1 from private.agents where key = p_agent and status = 'active' and autonomy = 'act')
    then return false; end if;
  perform private.agent_task_enqueue(p_agent,'communication.review','communication-review:' || p_message::text,
    jsonb_build_object('communicationId',p_id,'messageId',p_message,'category',p_category),3,null,'communication','CM-' || c.reference,false);
  return exists (select 1 from private.agent_tasks where request_key = 'communication-review:' || p_message::text
    and agent_key = p_agent and kind = 'communication.review' and status in ('queued','running','done'));
end $$;
revoke all on function private.agent_communication_review_handoff(uuid,uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function private.agent_communication_review_handoff(uuid,uuid,text,text) to hub_app_server;

-- Read-only reconciliation covers cases that may not be retried automatically.
-- Keep old open conversations visible even after the ordinary thirty-day send-recovery window.
-- Neither the candidate query nor its context grants permission to send or to change a conversation.
create or replace function private.agent_communication_reconcile_context(p_id uuid,p_message uuid)
returns text language sql stable set search_path = '' as $$
  select case
    when a.status = 'rejected' then 'previously_rejected'
    when a.status = 'expired' then 'approval_expired'
    when a.status = 'proposed' then 'approval_required'
    when a.status = 'failed' and a.error in ('delivery_unknown','delivery_unconfirmed','delivery_unsettled') then 'delivery_uncertain'
    when exists (select 1 from private.communication_messages u where u.communication_id=c.id and u.direction='outbound'
      and u.delivery in ('unknown','pending') and (u.created_at,u.id)>(m.created_at,m.id)) then 'delivery_uncertain'
    when a.status = 'failed' or exists (select 1 from private.communication_messages u where u.communication_id=c.id and u.direction='outbound'
      and u.delivery='failed' and (u.created_at,u.id)>(m.created_at,m.id)) then 'delivery_failed'
    when exists (select 1 from private.communication_messages n where n.communication_id=c.id and n.direction='note'
      and (n.created_at,n.id)>(m.created_at,m.id)) then 'staff_note_review'
    when c.channel='email' and not private.communication_sender_verified(c.id)
      and exists (select 1 from private.communication_messages o where o.communication_id=c.id and o.direction='outbound'
        and o.delivery='sent' and private.agent_growth_acknowledgment(o.request_key) and (o.created_at,o.id)>(m.created_at,m.id))
      then 'ack_sender_unverified'
    when m.created_at < now()-interval '30 days' then 'aged_backlog'
    when a.status='executed' and private.agent_communication_ack_context(c.id,m.id) is null then 'prior_action_review'
    else null end
  from private.communications c
  join private.communication_messages m on m.communication_id=c.id and m.id=p_message and m.direction='inbound'
  left join lateral (
    select x.status,x.result->>'error' as error from private.agent_actions x
    where x.target_kind='communication' and x.input->>'communicationId'=c.id::text and x.created_at>=m.created_at
    order by x.created_at desc,x.id desc limit 1
  ) a on true
  where c.id=p_id and c.status<>'closed'
    and m.created_at<=now()-interval '8 hours'
    and not exists (select 1 from private.communication_messages i where i.communication_id=c.id and i.direction='inbound'
      and (i.created_at,i.id)>(m.created_at,m.id))
    and not exists (select 1 from private.communication_messages o where o.communication_id=c.id and o.direction='outbound'
      and o.delivery='sent' and not private.agent_growth_acknowledgment(o.request_key) and (o.created_at,o.id)>(m.created_at,m.id))
    and not exists (select 1 from private.agent_tasks t where t.request_key in (
      'concierge:'||m.id::text,'concierge-recovery:'||m.id::text,'sales:'||m.id::text,'communication-followup:'||m.id::text,
      'communication-review:'||m.id::text,'communication-billing-guide:'||m.id::text) and t.status in ('queued','running','pending','retry'))
    and coalesce(a.status,'') not in ('approved','auto_approved','executing')
    and not exists (select 1 from private.agent_tasks t where t.request_key in ('concierge:'||m.id::text,'concierge-recovery:'||m.id::text)
      and t.result->>'resolution'='no_action' and m.sender_verified is true);
$$;
revoke all on function private.agent_communication_reconcile_context(uuid,uuid) from public, anon, authenticated, service_role, hub_app_server;

create or replace function private.agent_communication_reconcile_pending(p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  if p_limit is null or p_limit not between 1 and 50 then
    raise exception 'Choose between 1 and 50 conversations.' using errcode='22023';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'reference',q.reference,'messageId',q.message_id,
      'receivedAt',q.received_at,'reason',q.reason) order by q.received_at,q.message_id),'[]'::jsonb)
    from (
      select c.id,c.reference,m.id as message_id,m.created_at as received_at,r.reason
      from private.communications c
      cross join lateral (select i.id,i.created_at from private.communication_messages i where i.communication_id=c.id and i.direction='inbound'
        order by i.created_at desc,i.id desc limit 1) m
      cross join lateral (select private.agent_communication_reconcile_context(c.id,m.id) as reason) r
      where c.status<>'closed' and r.reason is not null
        and not exists (select 1 from private.agent_tasks t where t.request_key='communication-reconcile:'||m.id::text)
      order by m.created_at,m.id limit p_limit
    ) q
  );
end $$;
revoke all on function private.agent_communication_reconcile_pending(integer) from public, anon, authenticated, service_role;
grant execute on function private.agent_communication_reconcile_pending(integer) to hub_app_server;

create or replace function private.agent_communication_reconcile_snapshot(p_id uuid,p_message uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare reason text;
begin
  perform private.require_hub_app_server();
  reason:=private.agent_communication_reconcile_context(p_id,p_message);
  if reason is null then return null; end if;
  return (select jsonb_build_object('reference',c.reference,'channel',c.channel,'reason',reason)
    from private.communications c where c.id=p_id);
end $$;
revoke all on function private.agent_communication_reconcile_snapshot(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function private.agent_communication_reconcile_snapshot(uuid,uuid) to hub_app_server;

-- The owner sees specific exceptions, not a generic instruction to answer everything. Retain failed,
-- unknown and pending deliveries as unresolved. Only a confirmed substantive outbound reply or an
-- explicit closed conversation resolves a request; a generic note or acknowledgment does not.
create or replace function private.communications_resolution_waiting(p_hours integer, p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  if p_hours is null or p_hours not between 1 and 168 or p_limit is null or p_limit not between 1 and 20 then
    raise exception 'Invalid communications waiting range.' using errcode = '22023';
  end if;
  return (
    with team as (
      select exists(select 1 from private.agents where key = 'support_concierge' and status = 'active' and autonomy = 'act')
        and exists(select 1 from private.hub_settings where key = 'agents.enabled' and value = 'true'::jsonb) as active
    ), eligible_recovery as (
      select item->>'messageId' as mid from jsonb_array_elements(private.agent_concierge_recovery_pending(50,null)) item
    ), pending as (
      select c.reference, c.channel, m.id as message_id, m.created_at as received_at,
        case
          when reconcile.status in ('queued','running') and team.active then 'workforce_processing'
          when reconcile.status in ('failed','cancelled') then 'specialist_review_failed'
          when reconcile.status = 'done' and reconcile.result->>'reason' = private.agent_communication_reconcile_context(c.id,m.id) then reconcile.result->>'reason'
          when team.active and reconcile.id is null and private.agent_communication_reconcile_context(c.id,m.id) is not null then 'workforce_recovery'
          when a.status = 'rejected' then 'previously_rejected'
          when a.status = 'expired' then 'approval_expired'
          when a.status = 'failed' and a.error in ('delivery_unknown','delivery_unconfirmed','delivery_unsettled') then 'delivery_uncertain'
          when exists (select 1 from private.communication_messages u where u.communication_id = c.id and u.direction = 'outbound'
            and (u.created_at,u.id) > (m.created_at,m.id) and u.delivery in ('unknown','pending')) then 'delivery_uncertain'
          when a.status = 'failed' then 'delivery_failed'
          when a.status = 'proposed' then 'approval_required'
          when billing.status in ('queued','running') and team.active and billing.agent_active then 'workforce_processing'
          when billing.status in ('queued','running') then 'workforce_disabled'
          when billing.status = 'done' and billing.result->>'resolution' = 'exception' then 'knowledge_or_draft_blocker'
          when billing.status in ('failed','cancelled') then 'specialist_review_failed'
          when review.status in ('queued','running') and team.active and review.agent_active then 'workforce_processing'
          when review.status in ('queued','running') then 'workforce_disabled'
          when review.status = 'done' and review.result->>'resolution' = 'exception' then
            case when review.result->>'reason' in ('billing_authority','billing_identity','incident_diagnostics','vendor_action','channel_review')
                 then review.result->>'reason' else 'unresolved_exception' end
          when review.status in ('failed','cancelled') then 'specialist_review_failed'
          when not team.active then 'workforce_disabled'
          when a.status in ('approved','auto_approved','executing') or t.status in ('queued','pending','running','retry') or s.status in ('queued','pending','running','retry') then 'workforce_processing'
          when exists (select 1 from eligible_recovery e where e.mid = m.id::text) then 'workforce_recovery'
          when private.agent_communication_ack_context(c.id,m.id) is not null
            and not exists (select 1 from private.agent_tasks f where f.request_key = 'communication-followup:' || m.id::text) then 'workforce_recovery'
          when m.sender_verified is distinct from true and c.channel = 'email' then 'sender_unverified'
          when coalesce(s.result->>'draft',t.result->>'draft') in ('no_guides','no_answer','unavailable','budget','refused','rejected') then 'knowledge_or_draft_blocker'
          when t.result->>'reply' in ('machine_sender','answers_our_email','internal_sender') then 'business_notice_review'
          when c.channel in ('sms','phone') then 'channel_review'
          when t.id is null then 'untriaged'
          when t.result->>'reason' in ('auto_reply','own_sender') then 'automatic_notice_review'
          else 'unresolved_exception'
        end as reason
      from private.communications c
      cross join team
      cross join lateral (
        select i.id, i.created_at, i.sender_verified from private.communication_messages i where i.communication_id = c.id and i.direction = 'inbound'
        order by i.created_at desc,i.id desc limit 1
      ) m
      left join lateral (
        select t.id,t.status,t.result from private.agent_tasks t
        where t.request_key in ('concierge:' || m.id::text,'concierge-recovery:' || m.id::text,'communication-followup:' || m.id::text)
        order by case when t.request_key = 'communication-followup:' || m.id::text then 2 when t.request_key = 'concierge-recovery:' || m.id::text then 1 else 0 end desc limit 1
      ) t on true
      left join lateral (
        select s.status,s.result from private.agent_tasks s where s.kind = 'sales.reply' and s.payload->>'messageId' = m.id::text
        order by s.created_at desc limit 1
      ) s on true
      left join lateral (
        select t.status,t.result,(g.status = 'active' and g.autonomy = 'act') as agent_active
        from private.agent_tasks t join private.agents g on g.key = t.agent_key
        where t.request_key = 'communication-review:' || m.id::text
        limit 1
      ) review on true
      left join lateral (
        select t.status,t.result,(g.status = 'active' and g.autonomy = 'act') as agent_active
        from private.agent_tasks t join private.agents g on g.key = t.agent_key
        where t.request_key = 'communication-billing-guide:' || m.id::text
        limit 1
      ) billing on true
      left join lateral (
        select t.id,t.status,t.result from private.agent_tasks t
        where t.request_key='communication-reconcile:'||m.id::text limit 1
      ) reconcile on true
      left join lateral (
        select a.status,a.result->>'error' as error from private.agent_actions a where a.target_kind = 'communication'
          and a.input->>'communicationId' = c.id::text and a.created_at >= m.created_at
        order by a.created_at desc,a.id desc limit 1
      ) a on true
      where c.status <> 'closed'
        and m.created_at <= now() - make_interval(hours => p_hours)
        and not (m.sender_verified is true and coalesce(t.result->>'resolution','') = 'no_action')
        and not exists (
          select 1 from private.communication_messages a where a.communication_id = c.id and a.direction = 'outbound'
            and a.delivery = 'sent' and not private.agent_growth_acknowledgment(a.request_key)
            and (a.created_at,a.id) > (m.created_at,m.id))
    ), classified as (
      select *, reason not in ('workforce_processing','workforce_recovery') as needs_owner from pending
    )
    select jsonb_build_object(
      'count',(select count(*) from classified),
      'ownerCount',(select count(*) from classified where needs_owner),
      'workforceCount',(select count(*) from classified where not needs_owner),
      'newest',(select max(received_at) from classified),
      'ownerKeys',coalesce((select jsonb_agg(md5(message_id::text || ':' || reason) order by message_id,reason) from classified where needs_owner),'[]'::jsonb),
      'oldest',coalesce((select jsonb_agg(jsonb_build_object('reference',q.reference,'channel',q.channel,'receivedAt',q.received_at,'reason',q.reason)
        order by q.needs_owner desc,q.received_at,q.reference)
        from (select * from classified order by needs_owner desc,received_at,reference limit p_limit) q),'[]'::jsonb))
  );
end $$;
revoke all on function private.communications_resolution_waiting(integer,integer) from public, anon, authenticated, service_role;
grant execute on function private.communications_resolution_waiting(integer,integer) to hub_app_server;

-- The server keeps its previous behavior until both new operations are installed and declared.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.communications-resolution.v1';
  fn text;
begin
  if (contract @> '{"api_version":4}'::jsonb) is not true
     or not (contract->'features' @> '["platform.agents.concierge.v1","support.unanswered-reminders.v1"]'::jsonb) then
    raise exception 'The communications resolution feature requires the Concierge and overdue reminder contract.' using errcode = '55000';
  end if;
  foreach fn in array array['private.agent_concierge_recovery_pending(integer,text[])','private.communications_resolution_waiting(integer,integer)','private.agent_concierge_ack_pending(integer,text[])','private.agent_communication_followup_snapshot(uuid,uuid)','private.agent_communication_review_handoff(uuid,uuid,text,text)','private.agent_communication_reconcile_pending(integer)','private.agent_communication_reconcile_snapshot(uuid,uuid)'] loop
    if not has_function_privilege('hub_app_server',fn,'execute')
       or has_function_privilege('anon',fn,'execute') or has_function_privilege('authenticated',fn,'execute')
       or has_function_privilege('service_role',fn,'execute')
       or not coalesce((select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p where p.oid = fn::regprocedure),false) then
      raise exception 'Communications resolution reads must remain server-only' using errcode = '55000';
    end if;
  end loop;
  if not (contract->'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract,'{features}',(contract->'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
