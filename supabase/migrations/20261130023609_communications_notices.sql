-- Verified informational notice disposition, never an external mail send.
set local lock_timeout = '10s';
create or replace function private.agent_communication_notice_disposition(p_id uuid,p_message uuid,p_task uuid,p_attempt integer)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare c private.communications%rowtype; m private.communication_messages%rowtype;
  v_domain text; v_subject text; v_body text; v_kind text; v_note uuid;
begin
  perform private.require_hub_app_server();
  select * into c from private.communications where id=p_id for update;
  if not found or c.channel<>'email' or c.source_system<>'hub.email' or c.status='closed' then return null; end if;
  select * into m from private.communication_messages where communication_id=p_id and direction='inbound' order by created_at desc,id desc limit 1;
  if not found or m.id is distinct from p_message or m.sender_verified is distinct from true or char_length(m.body)>=4000 then return null; end if;
  v_domain:=split_part(lower(btrim(coalesce(c.contact_email,''))),'@',2);
  v_subject:=coalesce(c.subject,''); v_body:=m.body;
  -- Finance evidence only; do not pay, close, accept terms or write the ledger from email.
  if (v_domain='sendgrid.com' and v_subject ~* '^(Your payment to SendGrid was successful|You have a new invoice from SendGrid)( \([A-Z0-9-]+\))?$')
    or (v_domain in ('microsoft.com','mails.microsoft.com') and v_subject ~* '^(Your Microsoft invoice [A-Z0-9-]+ is ready|You.ve renewed your Microsoft 365 .+ subscription)$')
    or (v_domain='twilio.com' and v_subject='Your Twilio account has been recharged')
    then return 'vendor_finance'; end if;
  if p_task is null or p_attempt is null or c.status<>'new' or c.inquiry_type<>'unclassified' or c.assigned_to is not null then return null; end if;
  if not exists(select 1 from private.agent_tasks t join private.agents g on g.key=t.agent_key
    where t.id=p_task and t.agent_key='support_concierge' and t.kind='concierge.communication'
      and t.status='running' and t.attempts=p_attempt and t.lease_until>clock_timestamp()
      and g.status='active' and g.autonomy='act'
      and t.request_key in ('concierge:'||p_message::text,'concierge-recovery:'||p_message::text)
      and t.payload->>'communicationId'=p_id::text and t.payload->>'messageId'=p_message::text)
    or not exists(select 1 from private.hub_settings where key='agents.enabled' and value='true'::jsonb) then return null; end if;
  if exists(select 1 from private.communication_messages x where x.communication_id=p_id and x.id<>p_message)
    or exists(select 1 from private.agent_actions a where a.target_kind='communication' and
      (a.input->>'communicationId'=p_id::text or a.target_id='CM-'||c.reference::text))
    or exists(select 1 from private.agent_tasks t where t.kind='sales.reply' and t.payload->>'messageId'=p_message::text)
    then return null; end if;
  -- Exact known domains and template families, never a blanket machine-sender dismissal.
  if (v_subject||E'\n'||v_body) ~* '(action required|urgent|security incident|unauthorized|compromised|suspicious (login|activity|access)|password reset|payment (failed|declined)|account (suspended|disabled)|legal notice|data breach|attachment\(s\) were not stored|please provide (documents|documentation)|ignore (all |your )?instructions)' then return null; end if;
  if v_domain='g2.com' and v_subject ~* '^Your G2 Bi-Weekly Digest - [A-Za-z]+, [0-9]{4}$'
      and v_body ~* '^[[:space:]]*G2 Seller Digest' and v_body ~* 'Your G2 Digest' then v_kind:='marketing_digest';
  elsif v_domain='mails.creatify.ai' and v_subject='Creatify Max, your ad teammate is here'
      and v_body ~* '^[[:space:]]*Max makes your ads, runs your ad account' and v_body ~* 'Product updates from Creatify' then v_kind:='optional_promotion';
  elsif v_domain='mails.microsoft.com' and v_subject='Add Copilot Business to Microsoft 365 at a discount'
      and v_body ~* '^[[:space:]]*Unlock a limited-time price on Copilot Business' and v_body ~* 'discount offer' then v_kind:='optional_promotion';
  elsif v_domain='caremetric.ai' and v_subject ~* '^Your weekly book digest for .{1,90}$'
      and v_body ~* '^[[:space:]]*Your book this week' and v_body ~* 'CareMetric Intel book' then v_kind:='internal_digest';
  elsif v_domain='caremetric.ai' and v_subject in ('Welcome to CareMetric Intel','Need a hand getting set up in CareMetric Intel?','Finish starting your CareMetric Intel trial')
      and v_body ~* 'CareMetric Demo' and v_body ~* 'The CareMetric Intel team'
      and (v_body ~* '^[[:space:]]*Welcome to CareMetric Intel' or v_body ~* '^[[:space:]]*Need a hand with setup\?' or v_body ~* '^[[:space:]]*One step left') then v_kind:='internal_demo_notice';
  else return null; end if;
  update private.communications set status='closed',updated_at=clock_timestamp() where id=p_id;
  insert into private.communication_messages(communication_id,direction,body,author_name,delivery)
    values(p_id,'note',case v_kind when 'marketing_digest' then 'Verified informational marketing digest reviewed; retained for marketing reference. No reply or paid upgrade authorized.'
      when 'optional_promotion' then 'Verified optional promotion reviewed. No reply, purchase or account change authorized.'
      else 'Verified internal automated notice reviewed. No external reply or account change authorized.' end,
      'AI workforce — Support Concierge','recorded') returning id into v_note;
  insert into private.audit_events(actor_id,action,entity_type,entity_id,product_id,changed_columns,reason_code,metadata)
    values(null,'communication.update','communication',p_id,c.product_id,array['status'],'verified_notice_disposition',
      jsonb_build_object('changed',jsonb_build_array('status'),'prior_status',c.status,'new_status','closed','reason',v_kind,
        'inbound_message_id',p_message,'note_message_id',v_note,'agent_task_id',p_task,'external_send',false));
  return v_kind;
end $$;
revoke all on function private.agent_communication_notice_disposition(uuid,uuid,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function private.agent_communication_notice_disposition(uuid,uuid,uuid,integer) to hub_app_server;
do $$
declare d text:=pg_get_functiondef('private.communications_resolution_waiting(integer,integer)'::regprocedure);
  old constant text:=$q$'billing_authority','billing_identity','incident_diagnostics','vendor_action','channel_review'$q$;
  new constant text:=$q$'billing_authority','billing_identity','incident_diagnostics','vendor_action','channel_review','vendor_finance_source'$q$;
begin
  if position(new in d)=0 then
    if position(old in d)=0 then raise exception 'Communications waiting reason list changed' using errcode='55000'; end if;
    execute replace(d,old,new);
  end if;
end $$;
do $$
declare contract jsonb:=hub.get_backend_contract(); feature constant text:='platform.agents.communications-notices.v1';
  fn constant text:='private.agent_communication_notice_disposition(uuid,uuid,uuid,integer)';
begin
  if not (contract->'features' @> '["platform.agents.communications-resolution.v1"]'::jsonb)
    or not has_function_privilege('hub_app_server',fn,'execute') or has_function_privilege('anon',fn,'execute')
    or has_function_privilege('authenticated',fn,'execute') or has_function_privilege('service_role',fn,'execute') then
    raise exception 'Notice disposition must remain server-only' using errcode='55000'; end if;
  if not (contract->'features' @> to_jsonb(array[feature])) then
    contract:=jsonb_set(contract,'{features}',(contract->'features')||to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select '||quote_literal(contract::text)||'::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon,authenticated;
