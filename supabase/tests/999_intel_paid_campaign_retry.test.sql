begin;
select no_plan();
select ok(hub.get_backend_contract()->'features' ? 'platform.agents.intel-paid-campaign-retry.v1','The reviewed campaign retry is declared');
select ok((select c.relrowsecurity from pg_class c where c.oid='private.intel_paid_campaign_retries'::regclass),'Campaign retry evidence has RLS');
select ok(not bool_or(has_table_privilege(r,'private.intel_paid_campaign_retries','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'No application role can manufacture or replace retry evidence')
from unnest(array['anon','authenticated','service_role','hub_app_server']) r;
select ok(not bool_or(has_function_privilege(r,'private.intel_paid_campaign_retry_source(uuid,uuid)','execute')
  or has_function_privilege(r,'private.intel_paid_effective_start(uuid)','execute')),'The retry source and the schedule in force are not application RPCs')
from unnest(array['anon','authenticated','service_role','hub_app_server']) r;
select ok(has_function_privilege('authenticated','hub.propose_intel_paid_campaign_retry(uuid,uuid,text,uuid,jsonb)','execute')
  and not has_function_privilege('anon','hub.propose_intel_paid_campaign_retry(uuid,uuid,text,uuid,jsonb)','execute')
  and not has_function_privilege('hub_app_server','hub.propose_intel_paid_campaign_retry(uuid,uuid,text,uuid,jsonb)','execute'),'Only an authenticated owner command can propose the retry');
set local request.jwt.claims='{"sub":"09990005-0000-4000-8000-000000000001","role":"authenticated","sms_session_id":"09990005-0000-4000-8000-000000000003"}';
select throws_ok($q$select hub.intel_paid_campaign_retry_review_context(gen_random_uuid(),gen_random_uuid())$q$,'42501',null,'A direct authenticated session cannot obtain the retry context');
select throws_ok($q$select hub.propose_intel_paid_campaign_retry(gen_random_uuid(),gen_random_uuid(),repeat('a',64),'09990005-0000-4000-8000-000000000001','{}')$q$,'42501',null,'A direct authenticated session cannot invent a deleted group or inventory');

-- As in the later-start test: verify the real fences above, then substitute only the session predicates in this rolled-back fixture.
create or replace function private.require_hub_app_server() returns void language plpgsql stable set search_path='' as $f$ begin return; end $f$;
create or replace function private.current_app_session_verified() returns boolean language sql stable set search_path='' as $f$ select true $f$;
insert into auth.users(id,email,is_anonymous) values('09990005-0000-4000-8000-000000000001','paid-retry-owner@test.invalid',false);
insert into private.staff_permissions(user_id,permission,granted_by) values('09990005-0000-4000-8000-000000000001','platform.admin','09990005-0000-4000-8000-000000000001');
insert into private.sms_identities(user_id,phone_e164,identity_version,verified_at)
values('09990005-0000-4000-8000-000000000001','+12025550178','09990005-0000-4000-8000-000000000002',now());
insert into private.sms_sessions(id,user_id,identity_version,token_hash,expires_at)
values('09990005-0000-4000-8000-000000000003','09990005-0000-4000-8000-000000000001','09990005-0000-4000-8000-000000000002','synthetic-not-a-token',now()+interval '1 hour');

create function pg_temp.retry_event(p_stage text,p_binding jsonb,p_schedule jsonb) returns jsonb language sql immutable as $f$
  select (p_binding-'assetId')||jsonb_build_object('stage',p_stage,'videoId','urn:li:video:synthetic-retry',
    'campaignGroupId','901','campaignId','902','creativeId','903','startAt',p_schedule->>'startAt','scheduleHash',p_schedule->>'hash');
$f$;
create function pg_temp.retry_contract() returns setof text language plpgsql as $test$
declare
  owner_id uuid:='09990005-0000-4000-8000-000000000001'; aid uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
  asset uuid; history_id uuid; b jsonb; bh text; sh text; created jsonb; source jsonb; proof jsonb; previous jsonb; schedule jsonb; event jsonb;
  before_action jsonb; before_media jsonb; before_reservation jsonb; amendment_input jsonb; p_stage text;
  refused jsonb:='{"error":"linkedin_invalid_request","linkedin":{"method":"POST","status":422,"resource":"adCampaigns"}}';
begin
  if now()<='2026-12-02 04:26+00' or now()+interval '11 minutes'>='2026-12-12 01:38+00' then
    return query select * from skip('The December campaign retry window is closed',1); return;
  end if;
  update private.hub_settings set value='10000' where key='ads.monthly_budget_cents';
  update private.hub_settings set value='10' where key='ads.flight_days';
  update private.hub_settings set value='0' where key='social.max_daily_budget_cents';
  update private.hub_settings set value='"561614589:147049306"' where key='ads.linkedin_intel_identity';
  update private.hub_settings set value='["PA"]' where key='growth.roster_states';
  update private.hub_settings set value='true' where key='agents.enabled';
  update private.agents set status='active' where key='social_manager';
  update private.marketing_products set marketed=true where product='caremetric-intel';
  created:=private.creative_video_store_scoped(owner_id,array['linkedin.video_landscape'],'Synthetic campaign retry contract',
    decode('0000001866747970','hex')||convert_to(repeat('0',18663722),'UTF8'),133,1920,1080,true,gen_random_uuid(),'all_markets');
  asset:=(created->'assets'->0->>'id')::uuid;
  b:=private.intel_paid_release_template()||jsonb_build_object('assetId',asset,
    'startAt','2026-12-02T01:38:00.000Z','endAt','2026-12-12T01:38:00.000Z');
  bh:=encode(sha256(convert_to(b::text,'UTF8')),'hex');
  update private.creative_assets set intel_video_sha256=b->>'sha256' where id=asset;
  update private.creative_files set sha256=b->>'sha256' where asset_id=asset;
  -- The recorded production state: the reviewed later start (execution 7), then execution 8's group created and campaign refused.
  insert into private.agent_actions(id,agent_key,kind,target_kind,target_id,preview,input,status,executions,
    decided_by,decided_at,decision_note,executing_at,executed_at,result,expires_at)
  values(aid,'social_manager','social.intel_paid_video','social_item','linkedin:caremetric-intel:2026-12:prepare',
    'Later-start schedule',jsonb_build_object('releaseId',rid,'phase','prepare','bindingHash',bh),'failed',7,owner_id,now()-interval '20 minutes',
    'Original execution 7 owner decision',now()-interval '20 minutes',now()-interval '19 minutes','{}'::jsonb,(b->>'endAt')::timestamptz);
  insert into private.intel_paid_video_releases(id,month,request_key,binding,binding_hash,prepare_action,created_by)
  values(rid,'2026-12',gen_random_uuid(),b,bh,aid,owner_id);
  insert into private.ads_launch_reservations(action_id,month,platform,daily_cents,days,committed_cents)
  values(aid,'2026-12','linkedin',1000,10,10000);
  insert into private.intel_paid_video_review_history(action_id,execution,decided_by,decided_at,decision_note)
    values(aid,7,owner_id,now()-interval '20 minutes','Original execution 7 owner decision') returning id into history_id;
  sh:=private.intel_paid_schedule_hash(sid,'2026-12-02 04:26+00','2026-12-12 01:38+00',bh);
  insert into private.intel_paid_start_amendments(id,release_id,source_action,source_execution,original_binding_hash,start_at,end_at,schedule_hash,
    source_snapshot,source_sha256,decision_history_id,inventory_proof,created_by,created_at)
  values(sid,rid,aid,7,bh,'2026-12-02 04:26+00','2026-12-12 01:38+00',sh,jsonb_build_object('binding',b),
    encode(sha256(convert_to(jsonb_build_object('binding',b)::text,'UTF8')),'hex'),history_id,'{"synthetic":true}',owner_id,now()-interval '10 minutes');
  amendment_input:=jsonb_build_object('releaseId',rid,'phase','prepare','bindingHash',bh,'scheduleHash',sh);
  update private.agent_actions set input=amendment_input,executions=8,decided_at=now()-interval '3 minutes',decision_note='Execution 8 owner decision',
    executing_at=now()-interval '2 minutes',executed_at=now()-interval '1 minute',result=refused where id=aid;
  insert into private.intel_paid_video_checkpoints(action_id,stage,execution,binding_hash,provider_id)
  values(aid,'video_upload_attempted',4,bh,null),(aid,'video_upload_initialized',4,bh,'urn:li:video:synthetic-retry'),
    (aid,'video_finalize_attempted',4,bh,'urn:li:video:synthetic-retry'),(aid,'video_finalized',4,bh,'urn:li:video:synthetic-retry'),
    (aid,'group_create_attempted',8,bh,null),(aid,'group_created',8,bh,'1262996744'),(aid,'campaign_create_attempted',8,bh,null);
  select to_jsonb(a) into before_action from private.agent_actions a where a.id=aid;
  select jsonb_agg(to_jsonb(c) order by c.stage) into before_media from private.intel_paid_video_checkpoints c
    where c.action_id=aid and c.execution=4;
  select to_jsonb(r) into before_reservation from private.ads_launch_reservations r where r.action_id=aid;
  previous:=private.intel_paid_provider_schedule(rid);
  proof:=jsonb_build_object('verified',true,'identity','561614589:147049306','accountType','BUSINESS',
    'videoId','urn:li:video:synthetic-retry','videoAvailable',true,'baselineGroupId','1262446994',
    'inventoryScope','all-documented-statuses-v1','complete',true,'groupCount',1,'campaignCount',0,'groupPages',1,'campaignPages',1,
    'checkedAt',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'inventorySha256',repeat('e',64));

  return query select is(previous->>'hash',sh,'Before a retry the later start is the schedule in force');
  return query select throws_ok(format('select hub.review_intel_paid_video_step(%L,%L)',rid,aid),'55000',null,'Generic review still refuses the partial creation');
  return query select is((select to_jsonb(a) from private.agent_actions a where a.id=aid),before_action,'The refused generic review preserves the decision and result');
  update private.agent_actions set result='{"error":"linkedin_invalid_request","linkedin":{"method":"POST","status":400,"resource":"adCampaigns"}}' where id=aid;
  return query select is(private.intel_paid_campaign_retry_source(rid,aid),null::jsonb,'Another refusal does not qualify');
  update private.agent_actions set result=refused,executions=9 where id=aid;
  return query select is(private.intel_paid_campaign_retry_source(rid,aid),null::jsonb,'Another source execution does not qualify');
  update private.agent_actions set executions=8 where id=aid;
  update private.intel_paid_video_checkpoints c set provider_id='999' where c.action_id=aid and c.stage='group_created';
  return query select is(private.intel_paid_campaign_retry_source(rid,aid),null::jsonb,'Only the recorded group 1262996744 qualifies');
  update private.intel_paid_video_checkpoints c set provider_id='1262996744' where c.action_id=aid and c.stage='group_created';
  update private.intel_paid_video_checkpoints c set provider_id='5' where c.action_id=aid and c.stage='campaign_create_attempted';
  return query select is(private.intel_paid_campaign_retry_source(rid,aid),null::jsonb,'A campaign intent with a provider ID cannot be retried here');
  update private.intel_paid_video_checkpoints c set provider_id=null where c.action_id=aid and c.stage='campaign_create_attempted';
  update private.agent_actions set input=amendment_input-'scheduleHash' where id=aid;
  return query select is(private.intel_paid_campaign_retry_source(rid,aid),null::jsonb,'Only the step that ran under the reviewed later start qualifies');
  update private.agent_actions set input=amendment_input where id=aid;
  return query select ok(private.intel_paid_campaign_retry_source(rid,aid) is not null,'The exact recorded refusal qualifies');

  return query select throws_ok(format('select hub.propose_intel_paid_campaign_retry(%L,%L,%L,%L,%L::jsonb)',rid,aid,
    private.intel_paid_campaign_retry_source(rid,aid)->>'sourceSha256',owner_id,proof),'55000',null,'No retry without the recorded request to delete the group');
  source:=hub.intel_paid_campaign_retry_review_context(rid,aid);
  return query select is(source->>'groupId','1262996744','The context names the group the server may delete');
  return query select is(source->'previousSchedule',previous,'The context carries the schedule the group was created with');
  return query select is(source->>'reviewerId',owner_id::text,'The real owner identity binds the server proof');
  return query select is((source->>'sourceExecution')::int,8,'The source is execution 8');
  return query select is((select count(*)::int from private.audit_events e where e.entity_id=aid and e.action='ads.intel_video_group_retire_requested' and e.actor_id=owner_id),1,'The request to delete the group is recorded before any provider call');
  return query select throws_ok(format('select hub.propose_intel_paid_campaign_retry(%L,%L,%L,%L,%L::jsonb)',rid,aid,source->>'sourceSha256',gen_random_uuid(),proof),'42501',null,'A proof cannot change reviewers');
  return query select throws_ok(format('select hub.propose_intel_paid_campaign_retry(%L,%L,%L,%L,%L::jsonb)',rid,aid,repeat('d',64),owner_id,proof),'55000',null,'A stale source snapshot cannot create a retry');
  return query select throws_ok(format('select hub.propose_intel_paid_campaign_retry(%L,%L,%L,%L,NULL)',rid,aid,source->>'sourceSha256',owner_id),'55000',null,'An absent provider proof cannot create a retry');
  return query select throws_ok(format('select hub.propose_intel_paid_campaign_retry(%L,%L,%L,%L,%L::jsonb)',rid,aid,source->>'sourceSha256',owner_id,proof||'{"groupCount":2}'),'55000',null,'An account still holding the group cannot create a retry');
  update private.agents set status='paused' where key='social_manager';
  return query select throws_ok(format('select hub.propose_intel_paid_campaign_retry(%L,%L,%L,%L,%L::jsonb)',rid,aid,source->>'sourceSha256',owner_id,proof),'55000',null,'Pause is rechecked after the provider reads');
  update private.agents set status='active' where key='social_manager';

  created:=hub.propose_intel_paid_campaign_retry(rid,aid,source->>'sourceSha256',owner_id,proof); schedule:=created->'providerSchedule';
  return query select is(created->>'status','proposed','The retry requires a new owner decision');
  return query select ok((schedule->>'startAt')::timestamptz>now()+interval '10 minutes' and (schedule->>'startAt')::timestamptz<=now()+interval '11 minutes','One rounded future start is frozen');
  return query select ok((schedule->>'startAt')::timestamptz>(previous->>'startAt')::timestamptz,'The retry starts after the refused schedule');
  return query select is(schedule->>'endAt',b->>'endAt','The provider end remains the original fixed end');
  return query select is(schedule->>'originalBindingHash',bh,'The retry references the original binding hash');
  return query select ok(schedule->>'hash'<>sh,'The retry is a new schedule');
  return query select is(private.intel_paid_provider_schedule(rid),schedule,'The retry is now the schedule in force');
  return query select is((select count(*)::int from private.intel_paid_video_checkpoints c where c.action_id=aid),4,'The refused execution''s three checkpoints left the ledger');
  return query select is((select jsonb_agg(to_jsonb(c) order by c.stage) from private.intel_paid_video_checkpoints c where c.action_id=aid),before_media,'The finalized video checkpoints are unchanged');
  return query select is((select jsonb_array_length(e.metadata->'checkpoints') from private.audit_events e where e.entity_id=aid and e.action='ads.intel_video_campaign_refusal_reconciled'),3,'They are kept in the permanent audit trail');
  return query select is((select e.metadata->>'retiredCampaignGroupId' from private.audit_events e where e.entity_id=aid and e.action='ads.intel_video_campaign_refusal_reconciled'),'1262996744','The trail names the deleted group');
  return query select is((select to_jsonb(r) from private.ads_launch_reservations r where r.action_id=aid),before_reservation,'The one December allocation is unchanged');
  return query select is((select r.binding from private.intel_paid_video_releases r where r.id=rid),b,'The original release is unchanged');
  return query select is((select c.source_snapshot->'action' from private.intel_paid_campaign_retries c where c.release_id=rid),before_action,'The refused decision and result are retained in immutable history');
  return query select is((select a.input from private.agent_actions a where a.id=aid),amendment_input||jsonb_build_object('scheduleHash',schedule->>'hash'),'Only the new schedule hash replaces the old one in the action input');
  return query select ok((select position(schedule->>'startAt' in a.preview)>0 and position('1262996744' in a.preview)>0 from private.agent_actions a where a.id=aid),'The review preview shows the new start and the deleted group');
  return query select is(hub.propose_intel_paid_campaign_retry(rid,aid,source->>'sourceSha256',owner_id,proof)->'providerSchedule',schedule,'A repeated proposal returns the same schedule');
  return query select is(hub.intel_paid_campaign_retry_review_context(rid,aid)->'providerSchedule',schedule,'A repeated context cannot select another start');
  return query select is(hub.intel_paid_later_start_review_context(rid,aid)->'providerSchedule',schedule,'The later-start path reports the schedule in force and adds nothing');
  return query select throws_ok(format('update private.intel_paid_campaign_retries set start_at=start_at+interval ''1 minute'' where release_id=%L',rid),'55000',null,'The frozen retry start cannot be moved');
  return query select throws_ok(format('delete from private.intel_paid_campaign_retries where release_id=%L',rid),'55000',null,'Retry history cannot be deleted');
  return query select is(private.agent_action_execution(aid),null::jsonb,'The retry cannot execute without owner approval');
  return query select is(hub.get_intel_paid_video_release()->'release'->'providerSchedule',schedule,'The owner screen shows the retry schedule');

  return query select throws_ok(format('select hub.decide_agent_action(%L,''approve'',''stale tab'')',aid),'55000',null,'Generic approval cannot approve the unseen retry schedule');
  return query select throws_ok(format('select hub.decide_intel_paid_video_schedule(%L,''approve'',null,%L,%L)',aid,bh,sh),'55000',null,'The superseded later-start schedule cannot be approved');
  return query select is(hub.decide_intel_paid_video_schedule(aid,'approve','Reviewed campaign retry',bh,schedule->>'hash')->>'status','approved','The displayed retry schedule is approved through the normal decision');
  return query select is((select count(*)::int from private.audit_events e where e.entity_id=aid and e.action='ads.intel_paid_schedule_decided' and e.metadata->>'scheduleHash'=schedule->>'hash' and e.actor_id=owner_id),1,'Approval records the retry schedule hash once');
  return query select is(private.agent_action_execution(aid)->>'execution','9','The retry runs as execution 9');
  return query select is(private.intel_paid_release_context(aid,9)->'providerSchedule',schedule,'The worker receives the retry schedule');
  return query select is(jsonb_array_length(private.intel_paid_release_context(aid,9)->'receipts'),4,'The worker resumes from the finalized video');
  event:=pg_temp.retry_event('group_create_attempted',b,schedule)||jsonb_build_object('inventoryProof',proof);
  return query select is(private.intel_paid_release_checkpoint(aid,9,event||jsonb_build_object('startAt',previous->>'startAt','scheduleHash',sh)),false,'The refused schedule cannot be dispatched again');
  return query select is(private.intel_paid_release_checkpoint(aid,9,jsonb_set(event,'{inventoryProof,inventorySha256}',to_jsonb(repeat('d',64)))),false,'A changed account cannot authorize the new group');
  return query select is(private.intel_paid_release_checkpoint(aid,9,event),true,'The same fresh, empty account records the new group intent');
  foreach p_stage in array array['group_created','campaign_create_attempted','campaign_created','video_creative_create_attempted','video_creative_created','draft_verified'] loop
    return query select is(private.intel_paid_release_checkpoint(aid,9,pg_temp.retry_event(p_stage,b,schedule)),true,'Retry checkpoint '||p_stage);
  end loop;
  return query select is((select count(*)::int from private.ads_launch_reservations r where r.month='2026-12'),1,'The retry never creates a second reservation');
end $test$;
select * from pg_temp.retry_contract();
select * from finish();
rollback;
