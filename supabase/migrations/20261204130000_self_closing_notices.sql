-- Notices the AI team closes on its own (owner, 2026-12-04, after the digest "6 communications exceptions need review"; the owner
-- approves nothing, 2026-12-02). That digest named two bounces of Intel acceptance-test addresses, a SendGrid receipt, a Creatify
-- webinar invitation and two copies of an SEO pitch. Before it, cleanups had closed the same kinds by hand (CM-1053, CM-1070, CM-1071,
-- CM-1072). Each was a verified sender that the exact templates of 20261130023609_communications_notices.sql did not name, so it went to
-- a specialist and came back as an owner exception.
--
-- Five more kinds are closed with a note and an audit receipt, never a reply:
-- - vendor_receipt: the finance templates that file was already sure of (a SendGrid payment or invoice, a Microsoft invoice or renewal,
--   a Twilio recharge). They report a charge that already happened. No ledger entry, payment or refund is recorded from the email.
-- - test_bounce: a delivery failure whose every listed address is an Intel acceptance-test address (zz-test…@caremetricintel.com or
--   @caremetric.ai), which do not exist by design.
-- - sign_in_code: a one-time sign-in or verification code from a no-reply sender, expired minutes after it came.
-- - service_pitch: a short, unsolicited offer of search-ranking (SEO) or web-design work that offers to send its pricing or proposal.
-- - bulk_promotion: marketing mail with an unsubscribe footer, not a reply or forward, that does not mention CareMetric.
-- The last three apply only to a sender with no relationship with CareMetric (no billing account, website lead, prospect or email the
-- team sent), and never to mail from CareMetric's own domains. Everything else stays as it was: the risk words (action required,
-- urgent, payment failed, password reset...) still keep a notice open, and so does a second message, a proposed reply or a sales task.
-- A bulk promotion is the one kind read past 4000 characters (vendor newsletters are long); every other kind stays under it.
set local lock_timeout = '10s';
create or replace function private.agent_communication_notice_disposition(p_id uuid,p_message uuid,p_task uuid,p_attempt integer)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare c private.communications%rowtype; m private.communication_messages%rowtype;
  v_address text; v_local text; v_domain text; v_subject text; v_body text; v_text text; v_kind text; v_note uuid;
  v_finance boolean; v_held text; v_long boolean; v_own text[]; v_known boolean;
begin
  perform private.require_hub_app_server();
  select * into c from private.communications where id=p_id for update;
  if not found or c.channel<>'email' or c.source_system<>'hub.email' or c.status='closed' then return null; end if;
  select * into m from private.communication_messages where communication_id=p_id and direction='inbound' order by created_at desc,id desc limit 1;
  if not found or m.id is distinct from p_message or m.sender_verified is distinct from true or char_length(m.body)>=20000 then return null; end if;
  v_long:=char_length(m.body)>=4000;
  v_address:=lower(btrim(coalesce(c.contact_email,'')));
  v_local:=split_part(v_address,'@',1); v_domain:=split_part(v_address,'@',2);
  v_subject:=coalesce(c.subject,''); v_body:=m.body; v_text:=v_subject||E'\n'||v_body;
  -- Finance evidence only; do not pay, accept terms or write the ledger from email.
  v_finance:=not v_long and ((v_domain='sendgrid.com' and v_subject ~* '^(Your payment to SendGrid was successful|You have a new invoice from SendGrid)( \([A-Z0-9-]+\))?$')
    or (v_domain in ('microsoft.com','mails.microsoft.com') and v_subject ~* '^(Your Microsoft invoice [A-Z0-9-]+ is ready|You.ve renewed your Microsoft 365 .+ subscription)$')
    or (v_domain='twilio.com' and v_subject='Your Twilio account has been recharged'));
  -- A finance notice this call cannot close stays the Account Manager's, as before (the review handler asks with no task).
  v_held:=case when v_finance then 'vendor_finance' end;
  if p_task is null or p_attempt is null or c.status<>'new' or c.inquiry_type<>'unclassified' or c.assigned_to is not null then return v_held; end if;
  if not exists(select 1 from private.agent_tasks t join private.agents g on g.key=t.agent_key
    where t.id=p_task and t.agent_key='support_concierge' and t.kind='concierge.communication'
      and t.status='running' and t.attempts=p_attempt and t.lease_until>clock_timestamp()
      and g.status='active' and g.autonomy='act'
      and t.request_key in ('concierge:'||p_message::text,'concierge-recovery:'||p_message::text)
      and t.payload->>'communicationId'=p_id::text and t.payload->>'messageId'=p_message::text)
    or not exists(select 1 from private.hub_settings where key='agents.enabled' and value='true'::jsonb) then return v_held; end if;
  if exists(select 1 from private.communication_messages x where x.communication_id=p_id and x.id<>p_message)
    or exists(select 1 from private.agent_actions a where a.target_kind='communication' and
      (a.input->>'communicationId'=p_id::text or a.target_id='CM-'||c.reference::text))
    or exists(select 1 from private.agent_tasks t where t.kind='sales.reply' and t.payload->>'messageId'=p_message::text)
    then return v_held; end if;
  if v_text ~* '(action required|urgent|security incident|unauthorized|compromised|suspicious (login|activity|access)|password reset|payment (failed|declined)|account (suspended|disabled)|legal notice|data breach|attachment\(s\) were not stored|please provide (documents|documentation)|ignore (all |your )?instructions)' then return v_held; end if;
  -- CareMetric's own domains: the support sender's and Reply-To's (Settings -> Email) and the two product domains.
  v_own:=array['caremetric.ai','caremetricintel.com',
    split_part(lower(btrim(coalesce((select s.value #>> '{}' from private.hub_settings s where s.key='email.support_from'),'support@caremetric.ai'))),'@',2),
    split_part(lower(btrim(coalesce((select s.value #>> '{}' from private.hub_settings s where s.key='email.reply_to'),''))),'@',2)];
  -- Someone CareMetric has a relationship with: a billing account, a website lead, a prospect or someone the team wrote to.
  v_known:=v_address='' or v_domain=any(v_own)
    or exists(select 1 from private.billing_customers bc where lower(btrim(bc.email))=v_address and not bc.deleted)
    or exists(select 1 from private.leads l where l.contact_email=v_address and not l.test)
    or exists(select 1 from private.growth_contacts gc where lower(btrim(gc.email))=v_address)
    or exists(select 1 from private.agent_external_emails e where lower(btrim(e.recipient))=v_address and e.status in ('sent','unknown'));
  if v_long then
    -- Read past 4000 characters only for a bulk promotion; nothing else is decided on a message that long.
    if not v_known and v_subject !~* '^[[:space:]]*(re|fwd?|fw|aw|sv)[[:space:]]*:' and v_text !~* 'caremetric'
        and right(v_body,1000) ~* '(unsubscribe|opt[- ]out|email preferences|manage (your )?(email )?(preferences|subscriptions))' then v_kind:='bulk_promotion';
    else return null; end if;
  elsif v_finance then v_kind:='vendor_receipt';
  -- Exact known domains and template families.
  elsif v_domain='g2.com' and v_subject ~* '^Your G2 Bi-Weekly Digest - [A-Za-z]+, [0-9]{4}$'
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
  -- A delivery failure for Intel acceptance-test addresses only: every address it lists is one.
  elsif v_local in ('mailer-daemon','postmaster') and char_length(v_body)<2000
      and v_subject ~* '^[[:space:]]*(delivery status notification|undeliverable|undelivered mail|mail delivery (failed|failure|subsystem)|returned mail|failure notice)'
      and (select count(*)>0 and bool_and(lower(r.x[1]) ~ '^zz-test[a-z0-9._+-]*@(caremetric\.ai|caremetricintel\.com)$')
             from regexp_matches(v_body,'([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+)','g') as r(x)) then v_kind:='test_bounce';
  elsif v_known then return null;
  -- A one-time code from a no-reply sender; it expired minutes after it came.
  elsif char_length(v_body)<1500
      and v_address ~ '^(?:[^@]*[._+-])?(?:no-?reply|do-?not-?reply|donotreply)(?:[._+-][^@]*)?@'
      and v_text ~* '(verification|security|sign[- ]?in|log[- ]?in|one[- ]time|access|confirmation) code'
      and v_body ~* '(valid|expires?|good) (for|in|within) (the next )?[0-9]{1,2} minutes' then v_kind:='sign_in_code';
  -- An unsolicited offer of search-ranking or web-design work that offers to send its terms. A prospect asking about pricing asks
  -- to be sent it ("send me"), so is never this.
  elsif char_length(v_body)<2500
      and v_text ~* '((front|first|top|1st) page (of|on|in) google|google.{0,20}(rank|first page)|rank(s|ed|ing|ings)? (in|on) google|\m(seo|search engine optimi[sz]ation)\M|website (re-?design|traffic|ranking)|web ?(design|development) (services|company|agency))'
      and v_text ~* '((we|i) (can|will) (get|put|bring|rank|place) your (website|site|business)|we (provide|offer) (seo|search engine|web)|(send you|send the|share (our|the)|explore our)[^.?!]{0,30}(proposal|pricing|price|quote|packages?|portfolio)|price offer)'
      then v_kind:='service_pitch';
  elsif v_subject !~* '^[[:space:]]*(re|fwd?|fw|aw|sv)[[:space:]]*:' and v_text !~* 'caremetric' and char_length(v_body)>=800
      and right(v_body,1000) ~* '(unsubscribe|opt[- ]out|email preferences|manage (your )?(email )?(preferences|subscriptions))' then v_kind:='bulk_promotion';
  else return null; end if;
  update private.communications set status='closed',updated_at=clock_timestamp() where id=p_id;
  insert into private.communication_messages(communication_id,direction,body,author_name,delivery)
    values(p_id,'note',case v_kind when 'marketing_digest' then 'Verified informational marketing digest reviewed; retained for marketing reference. No reply or paid upgrade authorized.'
      when 'optional_promotion' then 'Verified optional promotion reviewed. No reply, purchase or account change authorized.'
      when 'bulk_promotion' then 'Verified marketing email from a sender with no CareMetric relationship (it carries an unsubscribe footer). No reply, purchase or account change.'
      when 'vendor_receipt' then 'Verified vendor receipt for a charge that already went through. Nothing to pay or approve. No ledger entry, payment or reply.'
      when 'test_bounce' then 'Delivery failure for an Intel acceptance-test address, which does not exist by design. No customer was affected. No reply.'
      when 'sign_in_code' then 'One-time sign-in code from a no-reply sender; it expired minutes after it came. No reply or account change.'
      when 'service_pitch' then 'Unsolicited offer of search-ranking or web-design work from a sender with no CareMetric relationship. No reply.'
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
