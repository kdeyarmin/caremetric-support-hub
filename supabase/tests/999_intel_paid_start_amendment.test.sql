begin;
select no_plan();
select ok(hub.get_backend_contract()->'features' ? 'platform.agents.intel-paid-start-amendment.v1','Bounded provider-start capability is declared');
select ok((select c.relrowsecurity from pg_class c where c.oid='private.intel_paid_start_amendments'::regclass),'Schedule evidence has RLS');
select ok(not bool_or(has_table_privilege(r,'private.intel_paid_start_amendments','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'No application role can manufacture or replace schedule evidence')
from unnest(array['anon','authenticated','service_role','hub_app_server']) r;
select ok(not bool_or(has_function_privilege(r,'private.intel_paid_later_start_source(uuid,uuid)','execute')),'The source snapshot is not an application RPC')
from unnest(array['anon','authenticated','service_role','hub_app_server']) r;
select ok(has_function_privilege('authenticated','hub.decide_intel_paid_video_schedule(uuid,text,text,text,text)','execute')
  and not has_function_privilege('anon','hub.decide_intel_paid_video_schedule(uuid,text,text,text,text)','execute'),'Only authenticated owner commands can submit a displayed schedule decision');
set local request.jwt.claims='{"sub":"09990004-0000-4000-8000-000000000001","role":"authenticated","sms_session_id":"09990004-0000-4000-8000-000000000003"}';
select throws_ok($q$select hub.intel_paid_later_start_review_context(gen_random_uuid(),gen_random_uuid())$q$,'42501',null,'A direct authenticated session cannot obtain trusted provider-proof context');
select throws_ok($q$select hub.propose_intel_paid_later_start(gen_random_uuid(),gen_random_uuid(),repeat('a',64),'09990004-0000-4000-8000-000000000001','{}')$q$,'42501',null,'A direct authenticated session cannot invent server-observed inventory');
select throws_ok($q$select hub.decide_intel_paid_video_schedule(gen_random_uuid(),'approve',null,repeat('a',64),repeat('b',64))$q$,'42501',null,'A direct authenticated session cannot manufacture the decision marker');

-- This administrator cannot become session_user=hub_app_server. Verify the real
-- fences above, then substitute only those session predicates in this rolled-back
-- fixture. Owner permissions, SMS session, normal decisions and paid gates remain.
create or replace function private.require_hub_app_server() returns void language plpgsql stable set search_path='' as $f$ begin return; end $f$;
create or replace function private.current_app_session_verified() returns boolean language sql stable set search_path='' as $f$ select true $f$;
insert into auth.users(id,email,is_anonymous) values('09990004-0000-4000-8000-000000000001','paid-start-owner@test.invalid',false);
insert into private.staff_permissions(user_id,permission,granted_by) values('09990004-0000-4000-8000-000000000001','platform.admin','09990004-0000-4000-8000-000000000001');
insert into private.sms_identities(user_id,phone_e164,identity_version,verified_at)
values('09990004-0000-4000-8000-000000000001','+12025550177','09990004-0000-4000-8000-000000000002',now());
insert into private.sms_sessions(id,user_id,identity_version,token_hash,expires_at)
values('09990004-0000-4000-8000-000000000003','09990004-0000-4000-8000-000000000001','09990004-0000-4000-8000-000000000002','synthetic-not-a-token',now()+interval '1 hour');

create function pg_temp.start_event(p_stage text,p_binding jsonb,p_schedule jsonb) returns jsonb language sql immutable as $f$
  select (p_binding-'assetId')||jsonb_build_object('stage',p_stage,'videoId','urn:li:video:synthetic-start',
    'campaignGroupId','801','campaignId','802','creativeId','803','startAt',p_schedule->>'startAt','scheduleHash',p_schedule->>'hash');
$f$;
create function pg_temp.start_contract() returns setof text language plpgsql as $test$
declare
  owner_id uuid:='09990004-0000-4000-8000-000000000001'; aid uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid();
  asset uuid; activation uuid; b jsonb; bh text; created jsonb; source jsonb; proof jsonb; schedule jsonb; event jsonb; receipt jsonb;
  before_action jsonb; before_media jsonb; before_reservation jsonb; original_input jsonb; preserved_input jsonb; p_stage text;
  original_result jsonb:='{"error":"linkedin_invalid_request","linkedin":{"method":"POST","status":400,"resource":"adCampaignGroups","errorCode":"DATE_TOO_EARLY","fieldErrors":[{"code":"DATE_TOO_EARLY","fieldPath":"/CampaignGroup/runSchedule/start"}]}}';
begin
  if now()<='2026-12-02 01:38+00' or now()+interval '11 minutes'>='2026-12-12 01:38+00' then
    return query select * from skip('The historical execution-7 fixed-end amendment window is closed',1); return;
  end if;
  update private.hub_settings set value='10000' where key='ads.monthly_budget_cents';
  update private.hub_settings set value='10' where key='ads.flight_days';
  update private.hub_settings set value='0' where key='social.max_daily_budget_cents';
  update private.hub_settings set value='"561614589:147049306"' where key='ads.linkedin_intel_identity';
  update private.hub_settings set value='["PA"]' where key='growth.roster_states';
  update private.hub_settings set value='true' where key='agents.enabled';
  update private.agents set status='active' where key='social_manager';
  update private.marketing_products set marketed=true where product='caremetric-intel';
  -- Synthetic metadata only. No provider/media upload occurs in SQL tests; the
  -- executor tests separately verify complete source bytes before provider writes.
  created:=private.creative_video_store_scoped(owner_id,array['linkedin.video_landscape'],'Synthetic bounded-start contract',
    decode('0000001866747970','hex')||convert_to(repeat('0',18663722),'UTF8'),133,1920,1080,true,gen_random_uuid(),'all_markets');
  asset:=(created->'assets'->0->>'id')::uuid;
  b:=private.intel_paid_release_template()||jsonb_build_object('assetId',asset,
    'startAt','2026-12-02T01:38:00.000Z','endAt','2026-12-12T01:38:00.000Z');
  bh:=encode(sha256(convert_to(b::text,'UTF8')),'hex');
  update private.creative_assets set intel_video_sha256=b->>'sha256' where id=asset;
  update private.creative_files set sha256=b->>'sha256' where asset_id=asset;
  original_input:=jsonb_build_object('releaseId',rid,'phase','prepare','bindingHash',bh);
  -- Seed the exact historical source directly. The new-release API correctly
  -- refuses past starts and must not be weakened to construct this test fixture.
  insert into private.agent_actions(id,agent_key,kind,target_kind,target_id,preview,input,status,executions,
    decided_by,decided_at,decision_note,executing_at,executed_at,result,expires_at)
  values(aid,'social_manager','social.intel_paid_video','social_item','linkedin:caremetric-intel:2026-12:prepare',
    'Original authorized ten-day window',original_input,'failed',7,owner_id,now()-interval '3 minutes',
    'Original execution 7 owner decision',now()-interval '2 minutes',now()-interval '1 minute',original_result,(b->>'endAt')::timestamptz);
  insert into private.intel_paid_video_releases(id,month,request_key,binding,binding_hash,prepare_action,created_by)
  values(rid,'2026-12',gen_random_uuid(),b,bh,aid,owner_id);
  insert into private.ads_launch_reservations(action_id,month,platform,daily_cents,days,committed_cents)
  values(aid,'2026-12','linkedin',1000,10,10000);
  insert into private.intel_paid_video_checkpoints(action_id,stage,execution,binding_hash,provider_id)
  values(aid,'video_upload_attempted',4,bh,null),(aid,'video_upload_initialized',4,bh,'urn:li:video:synthetic-start'),
    (aid,'video_finalize_attempted',4,bh,'urn:li:video:synthetic-start'),(aid,'video_finalized',4,bh,'urn:li:video:synthetic-start'),
    (aid,'group_create_attempted',7,bh,null);
  select to_jsonb(a) into before_action from private.agent_actions a where a.id=aid;
  select jsonb_agg(to_jsonb(c) order by c.stage) into before_media from private.intel_paid_video_checkpoints c
    where c.action_id=aid and c.stage<>'group_create_attempted';
  select to_jsonb(r) into before_reservation from private.ads_launch_reservations r where r.action_id=aid;
  proof:=jsonb_build_object('verified',true,'identity','561614589:147049306','accountType','BUSINESS',
    'videoId','urn:li:video:synthetic-start','videoAvailable',true,'baselineGroupId','1262446994',
    'inventoryScope','all-documented-statuses-v1','complete',true,'groupCount',1,'campaignCount',0,'groupPages',1,'campaignPages',1,
    'checkedAt',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'inventorySha256',repeat('c',64));

  return query select throws_ok(format('select hub.review_intel_paid_video_step(%L,%L)',rid,aid),'55000',null,'Generic review cannot clear the exact elapsed-start rejection');
  return query select is((select to_jsonb(a) from private.agent_actions a where a.id=aid),before_action,'Refused generic review preserves the original decision and result');
  return query select is((select count(*)::int from private.intel_paid_video_checkpoints c where c.action_id=aid),5,'Refused generic review preserves all five source checkpoints');
  update private.agent_actions set executions=6 where id=aid;
  return query select is(private.intel_paid_later_start_source(rid,aid),null::jsonb,'Another source execution does not qualify');
  update private.agent_actions set executions=7,result=original_result#-'{linkedin,fieldErrors}' where id=aid;
  return query select is(private.intel_paid_later_start_source(rid,aid),null::jsonb,'An unqualified HTTP 400 cannot enter the bounded-start path');
  return query select throws_ok(format('select hub.review_intel_paid_video_step(%L,%L)',rid,aid),'55000',null,'An elapsed-start code without its field proof also cannot use generic review');
  update private.agent_actions set result=original_result where id=aid;
  update private.intel_paid_video_checkpoints c set provider_id='999' where c.action_id=aid and c.stage='group_create_attempted';
  return query select is(private.intel_paid_later_start_source(rid,aid),null::jsonb,'An intent with a provider ID cannot be replaced');
  update private.intel_paid_video_checkpoints c set provider_id=null where c.action_id=aid and c.stage='group_create_attempted';
  source:=hub.intel_paid_later_start_review_context(rid,aid);
  return query select is(source->'binding',b,'The preflight context retains the original authorized binding');
  return query select is(source->>'reviewerId',owner_id::text,'The real owner identity binds the server proof');
  return query select is(private.intel_paid_start_inventory_ok(proof,'urn:li:video:synthetic-start'),true,'Complete typed inventory is accepted');
  return query select is(private.intel_paid_start_inventory_ok(null,'urn:li:video:synthetic-start'),false,'Missing inventory is refused');
  return query select is(private.intel_paid_start_inventory_ok(proof||'{"raw":"untrusted"}','urn:li:video:synthetic-start'),false,'Arbitrary provider/client fields are refused');
  return query select is(private.intel_paid_start_inventory_ok(proof||'{"groupPages":"1"}','urn:li:video:synthetic-start'),false,'Inventory page counts must be bounded integers');
  return query select is(private.intel_paid_start_inventory_ok(proof||'{"campaignPages":11}','urn:li:video:synthetic-start'),false,'Truncated or over-limit inventory is refused');
  return query select is(private.intel_paid_start_inventory_ok(proof||'{"accountType":"ENTERPRISE"}','urn:li:video:synthetic-start'),false,'A different account type cannot qualify');
  return query select is(private.intel_paid_start_inventory_ok(proof||'{"campaignCount":1}','urn:li:video:synthetic-start'),false,'Any campaign blocks a new group request');
  return query select is(private.intel_paid_start_inventory_ok(proof||jsonb_build_object('checkedAt',to_char((now()-interval '3 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),'urn:li:video:synthetic-start'),false,'Old inventory cannot authorize a proposal');
  return query select is(private.intel_paid_start_inventory_ok(proof,'urn:li:video:different'),false,'The exact finalized video must be observed');
  return query select throws_ok(format('select hub.propose_intel_paid_later_start(%L,%L,%L,%L,%L::jsonb)',rid,aid,source->>'sourceSha256',gen_random_uuid(),proof),'42501',null,'A proof cannot change reviewers');
  return query select throws_ok(format('select hub.propose_intel_paid_later_start(%L,%L,%L,%L,%L::jsonb)',rid,aid,repeat('d',64),owner_id,proof),'55000',null,'A stale source snapshot cannot create an amendment');
  return query select throws_ok(format('select hub.propose_intel_paid_later_start(%L,%L,%L,%L,NULL)',rid,aid,source->>'sourceSha256',owner_id),'55000',null,'An absent provider proof cannot create an amendment');
  update private.agents set status='paused' where key='social_manager';
  return query select throws_ok(format('select hub.propose_intel_paid_later_start(%L,%L,%L,%L,%L::jsonb)',rid,aid,source->>'sourceSha256',owner_id,proof),'55000',null,'Pause is rechecked after provider inspection');
  update private.agents set status='active' where key='social_manager';

  created:=hub.propose_intel_paid_later_start(rid,aid,source->>'sourceSha256',owner_id,proof); schedule:=created->'providerSchedule';
  return query select is(created->>'status','proposed','The corrected schedule requires a new normal owner decision');
  return query select ok((schedule->>'startAt')::timestamptz>now()+interval '10 minutes' and (schedule->>'startAt')::timestamptz<=now()+interval '11 minutes','The deployed owner request freezes one rounded future start');
  return query select is(schedule->>'endAt',b->>'endAt','The provider end remains the original fixed end');
  return query select ok((schedule->>'endAt')::timestamptz-(schedule->>'startAt')::timestamptz<interval '10 days','The effective provider interval is shorter, never a replacement ten days');
  return query select is(schedule->>'originalBindingHash',bh,'The separate schedule references the original binding hash');
  return query select is((select r.binding from private.intel_paid_video_releases r where r.id=rid),b,'Original release JSON is unchanged');
  return query select is((select r.binding_hash from private.intel_paid_video_releases r where r.id=rid),bh,'Original release hash is unchanged');
  return query select is((select jsonb_agg(to_jsonb(c) order by c.stage) from private.intel_paid_video_checkpoints c where c.action_id=aid),before_media,'All four finalized-media rows remain byte-for-byte unchanged');
  return query select is((select to_jsonb(r) from private.ads_launch_reservations r where r.action_id=aid),before_reservation,'The original reservation row remains unchanged');
  return query select is((select s.source_snapshot->'action' from private.intel_paid_start_amendments s where s.release_id=rid),before_action,'Original owner decision and failure are retained in immutable history');
  return query select is((select s.source_snapshot->'intent'->>'execution' from private.intel_paid_start_amendments s where s.release_id=rid),'7','The exact rejected intent is retained');
  return query select is((select h.decision_note from private.intel_paid_start_amendments s join private.intel_paid_video_review_history h on h.id=s.decision_history_id where s.release_id=rid),'Original execution 7 owner decision','The earlier rationale remains in restricted decision history');
  return query select is((select a.input from private.agent_actions a where a.id=aid),original_input||jsonb_build_object('scheduleHash',schedule->>'hash'),'Only the separately approved schedule hash is added to action input');
  return query select ok((select position(schedule->>'startAt' in a.preview)>0 and position(b->>'endAt' in a.preview)>0 from private.agent_actions a where a.id=aid),'The review preview displays both exact effective dates');
  return query select is(hub.propose_intel_paid_later_start(rid,aid,source->>'sourceSha256',owner_id,proof)->'providerSchedule',schedule,'A repeated proposal returns the same frozen schedule');
  return query select is(hub.intel_paid_later_start_review_context(rid,aid)->'providerSchedule',schedule,'A repeated preflight cannot select another start');
  return query select is((select count(*)::int from private.intel_paid_start_amendments s where s.release_id=rid),1,'Only one amendment exists per release');
  return query select throws_ok(format('update private.intel_paid_start_amendments set start_at=start_at+interval ''1 minute'' where release_id=%L',rid),'55000',null,'The frozen start cannot be moved');
  return query select throws_ok(format('delete from private.intel_paid_start_amendments where release_id=%L',rid),'55000',null,'Schedule history cannot be deleted');
  return query select is(private.agent_action_execution(aid),null::jsonb,'A schedule proposal cannot execute without owner approval');

  return query select throws_ok(format('select hub.decide_agent_action(%L,''approve'',''stale tab'')',aid),'55000',null,'The generic action-ID approval cannot approve an unseen amended schedule');
  return query select throws_ok(format('select hub.decide_agent_action(%L,''reject'',''stale tab'')',aid),'55000',null,'Generic rejection also cannot bypass the displayed-schedule review');
  return query select throws_ok(format('select hub.decide_intel_paid_video_schedule(%L,''approve'',null,%L,%L)',aid,bh,repeat('a',64)),'55000',null,'A stale displayed schedule hash is refused atomically');
  return query select throws_ok(format('select hub.decide_intel_paid_video_schedule(%L,''approve'',null,%L,%L)',aid,repeat('a',64),schedule->>'hash'),'55000',null,'A stale displayed original binding hash is refused atomically');
  return query select is(coalesce(nullif(current_setting('hub.intel_paid_schedule_decision',true),''),'cleared'),'cleared','A failed decision leaves no authorization marker');
  return query select is(hub.decide_intel_paid_video_schedule(aid,'approve','Reviewed fixed-end schedule',bh,schedule->>'hash')->>'status','approved','The exact displayed schedule is approved through the normal decision lifecycle');
  return query select is(coalesce(nullif(current_setting('hub.intel_paid_schedule_decision',true),''),'cleared'),'cleared','The successful decision clears its transaction marker');
  return query select is((select count(*)::int from private.audit_events e where e.entity_id=aid and e.action='ads.intel_paid_schedule_decided' and e.metadata->>'bindingHash'=bh and e.metadata->>'scheduleHash'=schedule->>'hash' and e.actor_id=owner_id),1,'Approval records the exact displayed hashes and owner once');
  return query select is(private.agent_action_execution(aid)->>'execution','8','The amended request receives the next execution fence');
  return query select is(private.intel_paid_release_context(aid,8)->'binding',b,'The worker still receives the original authorized binding');
  return query select is(private.intel_paid_release_context(aid,8)->'providerSchedule',schedule,'The worker receives the one frozen provider schedule');
  preserved_input:=original_input||jsonb_build_object('scheduleHash',schedule->>'hash');
  update private.agent_actions set input=original_input where id=aid;
  return query select is(private.intel_paid_release_context(aid,8),null::jsonb,'An action missing the approved schedule hash cannot run');
  update private.agent_actions set input=preserved_input where id=aid;
  update private.hub_settings set value='false' where key='agents.enabled';
  return query select is(private.intel_paid_release_context(aid,8),null::jsonb,'A global pause still overrides amended approval');
  update private.hub_settings set value='true' where key='agents.enabled';
  update private.agent_actions set not_before=now()+interval '1 hour' where id=aid;
  return query select is(private.intel_paid_release_context(aid,8),null::jsonb,'A future not-before still blocks amended execution');
  update private.agent_actions set not_before=null,expires_at=now()-interval '1 second' where id=aid;
  return query select is(private.intel_paid_release_context(aid,8),null::jsonb,'Expired amended approval cannot advance a write');
  update private.agent_actions set expires_at=(schedule->>'startAt')::timestamptz-interval '60 seconds' where id=aid;
  return query select is(private.intel_paid_start_dispatch_ok(now()-interval '1 second',(b->>'endAt')::timestamptz),false,'A past start is refused by the actual dispatch predicate');
  return query select is(private.intel_paid_start_dispatch_ok(now()+interval '59 seconds',(b->>'endAt')::timestamptz),false,'Insufficient creation headroom is refused');
  return query select is(private.intel_paid_start_dispatch_ok(now()+interval '60 seconds',(b->>'endAt')::timestamptz),true,'The documented engineering headroom boundary is accepted');
  return query select is(private.intel_paid_start_dispatch_ok((schedule->>'startAt')::timestamptz,(b->>'endAt')::timestamptz+interval '1 minute'),false,'Dispatch cannot extend the original end');
  event:=pg_temp.start_event('group_create_attempted',b,schedule)||jsonb_build_object('inventoryProof',proof);
  return query select is(private.intel_paid_release_checkpoint(aid,8,event-'scheduleHash'),false,'Every amended checkpoint requires its schedule hash');
  return query select is(private.intel_paid_release_checkpoint(aid,8,event||jsonb_build_object('startAt',b->>'startAt')),false,'The rejected original provider start cannot be dispatched again');
  return query select is(private.intel_paid_release_checkpoint(aid,8,event||'{"endAt":"2026-12-13T01:38:00.000Z"}'),false,'An extended end cannot enter the provider ledger');
  return query select is(private.intel_paid_release_checkpoint(aid,8,event-'inventoryProof'),false,'A second fresh inventory is required immediately before intent');
  return query select is(private.intel_paid_release_checkpoint(aid,8,jsonb_set(event,'{inventoryProof,inventorySha256}',to_jsonb(repeat('d',64)))),false,'Changed full inventory cannot authorize creation');
  return query select is(private.intel_paid_release_checkpoint(aid,8,jsonb_set(event,'{inventoryProof,checkedAt}',to_jsonb(to_char((now()-interval '1 second') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')))),false,'Dispatch inventory must follow the current approval and execution');
  return query select is(private.intel_paid_release_checkpoint(aid,8,event),true,'Matching fresh inventory durably records the single corrected group intent');
  return query select is(private.intel_paid_release_checkpoint(aid,8,event),false,'A duplicate or racing group intent cannot receive a second allowance');
  foreach p_stage in array array['group_created','campaign_create_attempted','campaign_created','video_creative_create_attempted','video_creative_created','draft_verified'] loop
    return query select is(private.intel_paid_release_checkpoint(aid,8,pg_temp.start_event(p_stage,b,schedule)),true,'Frozen-schedule checkpoint '||p_stage);
  end loop;
  return query select is(private.intel_paid_release_checkpoint(aid,8,pg_temp.start_event('creative_activate_attempted',b,schedule)),false,'Preparation cannot activate any object');
  receipt:=jsonb_build_object('campaignGroupId','801','campaignId','802','creativeId','803','videoId','urn:li:video:synthetic-start',
    'postId','urn:li:share:7100000000000000002','prepared',true,'launched',false,'review',null,'providerServing',false,
    'deliveryObserved',false,'checkedAt',now(),'scheduleHash',schedule->>'hash');
  return query select is(private.intel_paid_release_finish(aid,8,receipt-'scheduleHash'),null::jsonb,'Draft completion cannot omit the approved schedule');
  return query select is(private.intel_paid_release_finish(aid,8,receipt||jsonb_build_object('scheduleHash',repeat('d',64))),null::jsonb,'Draft completion cannot substitute another schedule');
  created:=private.intel_paid_release_finish(aid,8,receipt); activation:=(created->>'activationActionId')::uuid;
  return query select ok(activation is not null,'A complete verified draft proposes a separate activation');
  return query select is((select a.input->>'scheduleHash' from private.agent_actions a where a.id=activation),schedule->>'hash','Activation binds the same schedule hash');
  return query select ok((select position(schedule->>'startAt' in a.preview)>0 and position(schedule->>'endAt' in a.preview)>0 from private.agent_actions a where a.id=activation),'Activation review displays the exact effective schedule');
  perform private.agent_action_executed(aid,true,receipt,8);
  return query select throws_ok(format('select hub.decide_agent_action(%L,''approve'',null)',activation),'55000',null,'Generic action-ID approval cannot approve amended activation');
  return query select throws_ok(format('select hub.decide_intel_paid_video_schedule(%L,''approve'',null,%L,%L)',activation,bh,repeat('d',64)),'55000',null,'Stale activation schedule approval is refused');
  perform hub.decide_intel_paid_video_schedule(activation,'approve','Reviewed fixed-end activation',bh,schedule->>'hash');
  perform private.agent_action_execution(activation);
  return query select is(private.intel_paid_release_context(activation,1)->'providerSchedule',schedule,'Separately approved activation uses the same immutable schedule');
  foreach p_stage in array array['creative_activate_attempted','creative_activated','group_activate_attempted','group_activated','campaign_activate_attempted','campaign_activated','launch_verified'] loop
    return query select is(private.intel_paid_release_checkpoint(activation,1,pg_temp.start_event(p_stage,b,schedule)),true,'Frozen-schedule activation checkpoint '||p_stage);
  end loop;
  receipt:=receipt||'{"launched":true,"review":"PENDING"}';
  return query select is(private.intel_paid_release_finish(activation,1,receipt-'scheduleHash'),null::jsonb,'Launch receipt must retain the approved schedule');
  return query select is(private.intel_paid_release_finish(activation,1,receipt)->>'recorded','true','Actual activation and pending review are recorded without claiming delivery');
  return query select is((select r.binding from private.intel_paid_video_releases r where r.id=rid),b,'Completion preserves every original authorized term');
  return query select is((select jsonb_agg(to_jsonb(c) order by c.stage) from private.intel_paid_video_checkpoints c where c.action_id=aid and c.stage in ('video_upload_attempted','video_upload_initialized','video_finalize_attempted','video_finalized')),before_media,'Completion preserves all original media checkpoint hashes and executions');
  return query select is((select to_jsonb(r) from private.ads_launch_reservations r where r.action_id=aid),before_reservation,'Completion retains the one original allocation without catch-up spend');
  return query select is((select count(*)::int from private.ads_launch_reservations r where r.month='2026-12'),1,'The corrected flow never creates a second reservation');
  return query select is(hub.get_intel_paid_video_release()->'release'->'providerSchedule',schedule,'Owner state retains the separate provider schedule after completion');
end $test$;
select * from pg_temp.start_contract();
select * from finish();
rollback;
