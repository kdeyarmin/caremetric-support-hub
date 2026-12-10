-- Customer emails greet the reader by first name (owner, 2026-12-10: "speak almost personally to the prospective customers").
--
-- private.agent_lifecycle_begin_send hands the Hub the one address a customer email goes to. It now also hands over the name the person
-- typed when they started their trial (the trial_signup lead Intel sends, private.leads.contact_name), or one they typed on another of
-- our forms, newest first, as `name`; with none, the answer is as before. The Hub uses it only for the greeting ("Hi Tim,", else
-- "Hello,"), so the wording that is approved and hashed is unchanged and no pending email goes stale. The name is never stored with
-- the send, logged or returned anywhere else. Everything else in the function is 20261118210000_lifecycle_and_sales_fixes.sql's.
set local lock_timeout = '10s';

create or replace function private.agent_lifecycle_begin_send(p_action_id uuid, p_execution integer, p_unsubscribe_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_action private.agent_actions%rowtype;
  v_agent private.agents%rowtype;
  v_recorded text;
  v_live boolean;
  v_tenant uuid;
  v_email text;
  v_hash text;
  v_name text;
begin
  perform private.require_hub_app_server();
  -- Growth and native lifecycle claims share this lock before taking any row lock or send reservation.
  perform pg_advisory_xact_lock(hashtextextended('growth.workflow', 0));
  if p_unsubscribe_hash is not null and p_unsubscribe_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Choose an unsubscribe link.' using errcode = '22023';
  end if;
  select * into v_action from private.agent_actions where id = p_action_id for update;
  if not found or v_action.kind <> 'email.send' then
    raise exception 'Unknown customer email.' using errcode = 'P0002';
  end if;
  if v_action.status <> 'executing' or (p_execution is not null and v_action.executions <> p_execution) then
    raise exception 'That email is not being sent.' using errcode = '55000';
  end if;
  select e.status into v_recorded from private.agent_lifecycle_emails e where e.action_id = p_action_id;
  if found then
    return jsonb_build_object('state', 'recorded', 'status', v_recorded);
  end if;
  if p_unsubscribe_hash is null then
    return jsonb_build_object('state', 'unrecorded');
  end if;
  -- Nobody approved it: the Account Manager must still be active and trusted with this template, now.
  if v_action.decided_by is null then
    select * into v_agent from private.agents where key = v_action.agent_key for share;
    if v_agent.status is distinct from 'active' or v_agent.autonomy is distinct from 'act' or jsonb_typeof(v_agent.config -> 'auto_send_templates') is distinct from 'array'
      or not ((v_agent.config -> 'auto_send_templates') ? (v_action.input ->> 'template')) then
      return jsonb_build_object('state', 'auto_send_off');
    end if;
  end if;
  select livemode into v_live from private.billing_settings;
  select btrim(c.email), c.tenant_id into v_email, v_tenant
  from private.billing_customers c join hub.tenants t on t.id = c.tenant_id
  where t.slug = v_action.target_id and not c.deleted and c.livemode and coalesce(v_live, true);
  if v_email is null or v_email !~ '^[^[:space:]@<>"]+@[^[:space:]@<>"]+\.[^[:space:]@<>"]+$' or char_length(v_email) > 320 then
    return jsonb_build_object('state', 'no_address');
  end if;
  if private.growth_internal_address(v_email)
    or exists (select 1 from private.growth_organizations g where g.tenant_id = v_tenant and g.internal) then
    return jsonb_build_object('state', 'suppressed');
  end if;
  v_hash := private.email_hash(v_email);
  if exists (select 1 from private.email_suppressions x where x.email_hash = v_hash) then
    return jsonb_build_object('state', 'suppressed');
  end if;
  if exists (select 1 from private.growth_messages m join private.growth_contacts c on c.id = m.contact_id
    where c.email = lower(btrim(v_email)) and m.attempted_at > now() - make_interval(hours => (select max(min_gap_hours) from private.growth_policies))) then
    return jsonb_build_object('state', 'frequency_limited');
  end if;
  -- The cap is counted and taken one send at a time, so two servers cannot both take the twentieth.
  perform pg_advisory_xact_lock(hashtextextended('private.agent_lifecycle_emails', 0));
  if (select count(*) from private.agent_lifecycle_emails e
      where e.created_at >= private.agent_day_start() and e.status in ('sending', 'sent', 'unknown')) >= 20 then
    return jsonb_build_object('state', 'daily_limit');
  end if;
  insert into private.agent_lifecycle_emails (action_id, period_key, template, email_hash, unsubscribe_hash)
  values (v_action.id, v_action.input ->> 'periodKey', v_action.input ->> 'template', v_hash, p_unsubscribe_hash);
  -- The name the person typed when they started their trial (Intel's sign-up lead), else on another form of ours, newest first. Only the
  -- greeting uses it ("Hi Tim,"); it is handed over with the address, never stored with the send, and a long or empty one is not given.
  select btrim(l.contact_name) into v_name from private.leads l
  where l.contact_email = lower(v_email) and nullif(btrim(l.contact_name), '') is not null and char_length(btrim(l.contact_name)) <= 120
  order by (l.kind = 'trial_signup') desc, l.received_at desc, l.id desc limit 1;
  return jsonb_build_object('state', 'ready', 'to', v_email) || case when v_name is null then '{}'::jsonb else jsonb_build_object('name', v_name) end;
end;
$$;
revoke all on function private.agent_lifecycle_begin_send(uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function private.agent_lifecycle_begin_send(uuid, integer, text) to hub_app_server;
