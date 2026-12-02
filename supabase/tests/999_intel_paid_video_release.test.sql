begin;
select no_plan();
select ok(hub.get_backend_contract()->'features' ? 'platform.agents.intel-paid-video-release.v1','Owner release capability is declared');
select ok((select relrowsecurity from pg_class where oid='private.intel_paid_video_releases'::regclass),'Release table has RLS');
select ok(not bool_or(has_table_privilege(role_name,'private.intel_paid_video_releases','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'No application role can directly alter release bindings')
from unnest(array['anon','authenticated','service_role','hub_app_server']) role_name;
select ok(not bool_or(has_table_privilege(role_name,'private.intel_paid_video_review_history','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'Prior owner rationale is private')
from unnest(array['anon','authenticated','service_role','hub_app_server']) role_name;
select ok(has_function_privilege('authenticated','hub.request_intel_paid_video_release(jsonb,uuid)','execute')
  and not has_function_privilege('anon','hub.request_intel_paid_video_release(jsonb,uuid)','execute'),'Only an authenticated owner command may propose');
select ok(not bool_or(has_function_privilege(role_name,'private.intel_paid_release_checkpoint(uuid,integer,jsonb)','execute')),'Browser and service roles cannot append provider checkpoints')
from unnest(array['anon','authenticated','service_role']) role_name;
select throws_ok($q$select private.intel_paid_release_context(gen_random_uuid(),1)$q$,'42501',null,'Real runtime connection guard is enforced');
set local request.jwt.claims='{"sub":"09990002-0000-4000-8000-000000000001","role":"authenticated","sms_session_id":"09990002-0000-4000-8000-000000000003"}';
select throws_ok($q$select hub.request_intel_paid_video_release('{}',gen_random_uuid())$q$,'28000',null,'Forged session cannot propose paid work');
select throws_ok($q$select hub.review_intel_paid_video_step(gen_random_uuid(),gen_random_uuid())$q$,'28000',null,'Forged session cannot reopen paid work');

-- The disposable test administrator cannot become session_user=hub_app_server.
-- Verify those real guards above, then replace only the connection-verification
-- predicates inside this rolled-back test. The real owner permission/session,
-- normal decide/execute operations and every paid binding/checkpoint remain in use.
create or replace function private.require_hub_app_server() returns void language plpgsql stable set search_path='' as $f$ begin return; end $f$;
create or replace function private.current_app_session_verified() returns boolean language sql stable set search_path='' as $f$ select true $f$;
insert into auth.users(id,email,is_anonymous) values('09990002-0000-4000-8000-000000000001','paid-owner@test.invalid',false);
insert into private.staff_permissions(user_id,permission,granted_by) values('09990002-0000-4000-8000-000000000001','platform.admin','09990002-0000-4000-8000-000000000001');
insert into private.sms_identities(user_id,phone_e164,identity_version,verified_at)
values('09990002-0000-4000-8000-000000000001','+12025550179','09990002-0000-4000-8000-000000000002',now());
insert into private.sms_sessions(id,user_id,identity_version,token_hash,expires_at)
values('09990002-0000-4000-8000-000000000003','09990002-0000-4000-8000-000000000001','09990002-0000-4000-8000-000000000002','synthetic-not-a-token',now()+interval '1 hour');

create function pg_temp.paid_event(p_stage text,p_binding jsonb) returns jsonb language sql immutable as $f$
  select (p_binding-'assetId')||jsonb_build_object('stage',p_stage,'videoId','urn:li:video:synthetic','campaignGroupId','701','campaignId','702','creativeId','703');
$f$;
create function pg_temp.paid_contract() returns setof text language plpgsql as $test$
declare b jsonb; proposed jsonb; aid uuid; rid uuid; activate uuid; asset uuid; request_id uuid:=gen_random_uuid();
  receipt jsonb; stage text; initial_input jsonb; original_end text; owner_id uuid:='09990002-0000-4000-8000-000000000001';
begin
  if now()<'2026-12-01 05:00+00' or now()+interval '10 days 1 hour'>'2027-01-01 05:00+00' then
    return query select * from skip('The real December ten-day release calendar is closed',1); return;
  end if;
  update private.hub_settings set value='10000' where key='ads.monthly_budget_cents';
  update private.hub_settings set value='10' where key='ads.flight_days';
  update private.hub_settings set value='0' where key='social.max_daily_budget_cents';
  update private.hub_settings set value='"561614589:147049306"' where key='ads.linkedin_intel_identity';
  update private.hub_settings set value='["PA"]' where key='growth.roster_states';
  update private.hub_settings set value='true' where key='agents.enabled';
  update private.agents set status='active' where key='social_manager';
  update private.marketing_products set marketed=true where product='caremetric-intel';
  -- Synthetic database metadata fixture; these are NOT playable approved media.
  -- The executor test separately proves that forged cached metadata cannot upload
  -- these bytes: it hashes the complete master before the first provider write.
  proposed:=private.creative_video_store_scoped(owner_id,array['linkedin.video_landscape'],'Synthetic paid contract',
    decode('0000001866747970','hex')||convert_to(repeat('0',18663722),'UTF8'),133,1920,1080,true,gen_random_uuid(),'all_markets');
  asset:=(proposed->'assets'->0->>'id')::uuid;
  b:=private.intel_paid_release_template()||jsonb_build_object('assetId',asset,'startAt',now()+interval '1 hour','endAt',now()+interval '10 days 1 hour');
  return query select is(private.intel_paid_release_asset_ok(b),false,'A different cached file hash cannot qualify');
  update private.creative_assets set intel_video_sha256=b->>'sha256' where id=asset;
  update private.creative_files set sha256=b->>'sha256' where asset_id=asset;
  return query select is(private.intel_paid_release_asset_ok(b),true,'Exact all-markets metadata qualifies for owner review');
  proposed:=hub.request_intel_paid_video_release(b,request_id); aid:=(proposed->>'actionId')::uuid; rid:=(proposed->>'id')::uuid;
  return query select is((select status from private.agent_actions where id=aid),'proposed','Request creates a normal proposal, not approval');
  return query select is((select count(*)::integer from private.ads_launch_reservations where action_id=aid),0,'Proposing does not spend or reserve');
  return query select is(hub.request_intel_paid_video_release(b,request_id)->>'already','true','An identical request returns its original release');
  return query select throws_ok(format('select hub.request_intel_paid_video_release(%L::jsonb,gen_random_uuid())',b),'55000',null,'A second December release is refused');
  return query select throws_ok(format('select hub.request_intel_paid_video_release(%L::jsonb,gen_random_uuid())',b||'{"message":"different copy"}'),'22023',null,'Changed copy cannot enter the fixed release');
  return query select throws_ok(format('update private.agent_actions set status=''auto_approved'' where id=%L',aid),'23514',null,'Automatic approval is structurally forbidden');
  return query select throws_ok(format('update private.agent_actions set status=''executing'' where id=%L',aid),'23514',null,'Execution requires an explicit recorded owner');
  return query select is(private.intel_paid_release_context(aid,1),null::jsonb,'Unapproved work has no execution context');
  return query select is(hub.decide_agent_action(aid,'approve','Synthetic owner review',(select input->>'bindingHash' from private.agent_actions where id=aid))->>'status','approved','The standard owner decide operation approves preparation');
  return query select is((select decided_by from private.agent_actions where id=aid),owner_id,'The exact approver is retained');
  return query select is(private.agent_action_execution(aid)->>'execution','1','The standard runtime claims the first execution');
  return query select is(private.intel_paid_release_context(aid,2),null::jsonb,'A stale execution is refused');
  return query select is(private.intel_paid_release_context(aid,1)->>'phase','prepare','Approved exact preparation obtains its fenced context');
  return query select is((select committed_cents from private.ads_launch_reservations where action_id=aid),10000,'The single full allocation is reserved before provider work');
  perform private.intel_paid_release_context(aid,1);
  return query select is((select count(*)::integer from private.ads_launch_reservations where month='2026-12'),1,'Repeated reads never reserve another flight');
  return query select throws_ok(format('select private.ads_launch_release(%L,1)',aid),'55000',null,'Even the old generic release operation cannot free this allocation');

  update private.agents set status='paused' where key='social_manager';
  return query select is(private.intel_paid_release_context(aid,1),null::jsonb,'Pausing the agent overrides earlier manual approval');
  return query select is(private.intel_paid_release_checkpoint(aid,1,pg_temp.paid_event('video_upload_attempted',b)),false,'A paused agent cannot record the next provider intent');
  update private.agents set status='active' where key='social_manager';
  update private.hub_settings set value='false' where key='agents.enabled';
  return query select is(private.intel_paid_release_context(aid,1),null::jsonb,'The global team pause stops this release');
  update private.hub_settings set value='true' where key='agents.enabled';
  update private.marketing_products set marketed=false where product='caremetric-intel';
  return query select is(private.intel_paid_release_context(aid,1),null::jsonb,'Turning off Intel marketing stops this release');
  update private.marketing_products set marketed=true where product='caremetric-intel';
  update private.agent_actions set expires_at=now()-interval '1 second' where id=aid;
  return query select is(private.intel_paid_release_context(aid,1),null::jsonb,'Expired approval cannot advance a provider write');
  update private.agent_actions set expires_at=now()+interval '2 days',not_before=now()+interval '1 hour' where id=aid;
  return query select is(private.intel_paid_release_context(aid,1),null::jsonb,'A future not-before fence is checked at checkpoints');
  update private.agent_actions set not_before=null where id=aid;
  select input into initial_input from private.agent_actions where id=aid;
  update private.agent_actions set input=jsonb_set(input,'{bindingHash}','"changed"') where id=aid;
  return query select is(private.intel_paid_release_context(aid,1),null::jsonb,'Mutating the approved action binding is refused');
  update private.agent_actions set input=initial_input where id=aid;
  update private.creative_assets set intel_video_scope='hospice' where id=asset;
  return query select is(private.intel_paid_release_context(aid,1),null::jsonb,'Changing the video to a sector scope stops broad activation');
  update private.creative_assets set intel_video_scope='all_markets' where id=asset;
  update private.hub_settings set value='5000' where key='ads.monthly_budget_cents';
  return query select is(private.intel_paid_release_context(aid,1),null::jsonb,'Changing the budget invalidates the exact release');
  update private.hub_settings set value='10000' where key='ads.monthly_budget_cents';

  return query select is(private.intel_paid_release_checkpoint(aid,1,pg_temp.paid_event('campaign_created',b)),false,'Out-of-order provider receipts are refused');
  return query select is(private.intel_paid_release_checkpoint(aid,1,pg_temp.paid_event('video_upload_attempted',b)||'{"uploadUrl":"https://test.invalid"}'),false,'Provider URLs and arbitrary fields never enter the ledger');
  return query select is(private.intel_paid_release_checkpoint(aid,1,pg_temp.paid_event('video_upload_attempted',b)||'{"sha256":"wrong"}'),false,'Different video bytes cannot start the sequence');
  foreach stage in array array['video_upload_attempted','video_upload_initialized','video_finalize_attempted','video_finalized'] loop
    return query select is(private.intel_paid_release_checkpoint(aid,1,pg_temp.paid_event(stage,b)),true,'Ordered checkpoint '||stage);
  end loop;
  return query select is(private.intel_paid_release_defer(aid,1),true,'Processing can defer without clearing uploaded media');
  return query select is((select status from private.agent_actions where id=aid),'approved','Processing defer preserves manual approval');
  return query select is((select decided_by from private.agent_actions where id=aid),owner_id,'Processing defer retains its original approver');
  return query select is(private.agent_action_execution(aid),null::jsonb,'Deferred processing cannot be claimed before its backoff');
  update private.agent_actions set not_before=now() where id=aid;
  return query select is(private.agent_action_execution(aid)->>'execution','2','The next processing check gets a new fence');
  return query select is(private.intel_paid_release_checkpoint(aid,2,pg_temp.paid_event('group_create_attempted',b)),true,'Group create intent is recorded before provider write');
  perform private.agent_action_executed(aid,false,'{"error":"linkedin_unconfirmed"}',2);
  return query select throws_ok(format('select hub.review_intel_paid_video_step(%L,%L)',rid,aid),'55000',null,'An uncertain write cannot be retried');
  update private.agent_actions set result='{"error":"linkedin_permission","linkedin":{"method":"GET","status":403,"resource":"adCampaignGroups"}}' where id=aid;
  return query select throws_ok(format('select hub.review_intel_paid_video_step(%L,%L)',rid,aid),'55000',null,'A refused read cannot clear a write intent');
  update private.agent_actions set result='{"error":"linkedin_permission","linkedin":{"method":"POST","status":403,"resource":"adCampaignGroups"}}' where id=aid;
  update private.intel_paid_video_checkpoints c set execution=1 where c.action_id=aid and c.stage='group_create_attempted';
  return query select throws_ok(format('select hub.review_intel_paid_video_step(%L,%L)',rid,aid),'55000',null,'A refusal for a different execution leaves the intent in place');
  update private.intel_paid_video_checkpoints c set execution=2,binding_hash=repeat('b',64) where c.action_id=aid and c.stage='group_create_attempted';
  return query select throws_ok(format('select hub.review_intel_paid_video_step(%L,%L)',rid,aid),'55000',null,'A refusal for a different binding leaves the intent in place');
  update private.intel_paid_video_checkpoints c set binding_hash=initial_input->>'bindingHash' where c.action_id=aid and c.stage='group_create_attempted';
  return query select is(hub.review_intel_paid_video_step(rid,aid)->>'status','proposed','An explicitly refused group write can return to review');
  return query select is((select metadata->'checkpoint'->>'execution' from private.audit_events where entity_id=aid and action='ads.intel_video_group_refusal_reconciled'),'2','The rejected intent and its execution remain audited');
  return query select is((select h.decision_note from private.intel_paid_video_review_history h join private.audit_events e
    on e.metadata->>'decisionHistoryId'=h.id::text where e.entity_id=aid and e.action='ads.intel_video_group_refusal_reconciled'
    and h.action_id=aid and h.decided_by=owner_id and h.execution=2),'Synthetic owner review','The refusal audit references the restricted original decision');
  return query select is((select count(*)::int from private.intel_paid_video_checkpoints where action_id=aid),4,'Only the denied write moves to the audit trail; the original upload stays recorded');
  return query select is(private.agent_action_execution(aid),null::jsonb,'Reconciliation cannot approve or execute the release');
  perform hub.decide_agent_action(aid,'approve','Review reconciled synthetic draft',(select input->>'bindingHash' from private.agent_actions where id=aid));
  return query select is(private.agent_action_execution(aid)->>'execution','3','The reviewed retry uses a new execution');
  return query select is(private.intel_paid_release_checkpoint(aid,3,pg_temp.paid_event('group_create_attempted',b)),true,'Record the next group request before submission');
  perform private.agent_action_executed(aid,false,'{"error":"linkedin_api_error","linkedin":{"method":"POST","status":500,"resource":"adCampaignGroups"}}',3);
  return query select throws_ok(format('select hub.review_intel_paid_video_step(%L,%L)',rid,aid),'55000',null,'Server errors retain the unresolved intent');
  update private.agent_actions set result='{"error":"linkedin_invalid_request","linkedin":{"method":"GET","status":400,"resource":"adCampaignGroups"}}' where id=aid;
  return query select throws_ok(format('select hub.review_intel_paid_video_step(%L,%L)',rid,aid),'55000',null,'Validation of a read cannot clear a write intent');
  update private.agent_actions set result='{"error":"linkedin_invalid_request","linkedin":{"method":"POST","status":400,"resource":"adCampaignGroups","errorCode":"MISSING_FIELD"}}' where id=aid;
  update private.intel_paid_video_checkpoints c set execution=2 where c.action_id=aid and c.stage='group_create_attempted';
  return query select throws_ok(format('select hub.review_intel_paid_video_step(%L,%L)',rid,aid),'55000',null,'A validation refusal must match the latest execution');
  update private.intel_paid_video_checkpoints c set execution=3,binding_hash=repeat('b',64) where c.action_id=aid and c.stage='group_create_attempted';
  return query select throws_ok(format('select hub.review_intel_paid_video_step(%L,%L)',rid,aid),'55000',null,'A validation refusal must match the exact binding');
  update private.intel_paid_video_checkpoints c set binding_hash=initial_input->>'bindingHash' where c.action_id=aid and c.stage='group_create_attempted';
  return query select is(hub.review_intel_paid_video_step(rid,aid)->>'status','proposed','A rejected group request returns to normal owner review');
  return query select is((select metadata->'providerResult'->'linkedin'->>'errorCode' from private.audit_events
    where entity_id=aid and action='ads.intel_video_group_refusal_reconciled' and metadata->'checkpoint'->>'execution'='3'),'MISSING_FIELD','The exact validation diagnostic remains audited');
  return query select is((select count(*)::int from private.intel_paid_video_checkpoints where action_id=aid),4,'The previous video upload remains recorded');
  return query select is(private.agent_action_execution(aid),null::jsonb,'A rejected request needs a new owner decision');
  perform hub.decide_agent_action(aid,'approve','Review validation refusal',(select input->>'bindingHash' from private.agent_actions where id=aid));
  return query select is(private.agent_action_execution(aid)->>'execution','4','The new decision receives a fresh execution fence');
  -- Advance the synthetic release's original calendar to model the elapsed start.
  b:=b||jsonb_build_object('startAt',to_char((now()-interval '1 hour') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'endAt',to_char((now()+interval '10 days'-interval '1 hour') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  update private.intel_paid_video_releases set binding=b,binding_hash=encode(sha256(convert_to(b::text,'UTF8')),'hex') where id=rid;
  update private.intel_paid_video_checkpoints c set binding_hash=(select binding_hash from private.intel_paid_video_releases where id=rid) where c.action_id=aid;
  update private.agent_actions set input=jsonb_set(input,'{bindingHash}',to_jsonb((select binding_hash from private.intel_paid_video_releases where id=rid))) where id=aid;
  update private.agent_actions set preview='Synthetic flight '||(b->>'startAt')||' to '||(b->>'endAt') where id=aid;
  select input into initial_input from private.agent_actions where id=aid;
  return query select is(private.intel_paid_release_checkpoint(aid,4,pg_temp.paid_event('group_create_attempted',b)),true,'The elapsed start request remains bound to its original dates');
  perform private.agent_action_executed(aid,false,'{"error":"linkedin_invalid_request","linkedin":{"method":"POST","status":400,"resource":"adCampaignGroups","errorCode":"DATE_TOO_EARLY","fieldErrors":[{"code":"DATE_TOO_EARLY","fieldPath":"/CampaignGroup/runSchedule/start"}]}}',4);
  original_end:=b->>'endAt';
  return query select is(hub.review_intel_paid_video_step(rid,aid)->>'status','proposed','An explicitly rejected elapsed start proposes future dates');
  return query select throws_ok(format('select hub.decide_agent_action(%L,%L,%L,%L)',aid,'approve','Stale displayed dates',initial_input->>'bindingHash'),'40001',null,'An old tab cannot approve a replacement schedule');
  return query select throws_ok(format('select hub.decide_agent_action(%L,%L,%L)',aid,'approve','Missing displayed version'),'40001',null,'A legacy request cannot approve unseen replacement dates');
  return query select is((select status from private.agent_actions where id=aid),'proposed','Stale decisions leave the new proposal undecided');
  return query select is(hub.get_intel_paid_video_release()->'release'->>'bindingHash',(select binding_hash from private.intel_paid_video_releases where id=rid),'Creative review receives its schedule version');
  return query select is((select item->>'bindingHash' from jsonb_array_elements(hub.get_agent_team()->'approvals') item where item->>'id'=aid::text),(select binding_hash from private.intel_paid_video_releases where id=rid),'AI Workforce approvals receive their schedule version');
  select binding into b from private.intel_paid_video_releases where id=rid;
  return query select ok((b->>'startAt')::timestamptz>now(),'The replacement start is in the future');
  return query select is(b->>'endAt',original_end,'The original authorized end is unchanged');
  return query select ok((b->>'endAt')::timestamptz-(b->>'startAt')::timestamptz<interval '10 days','A later start shortens the original flight');
  return query select is((select metadata->'previousBinding'->>'endAt' from private.audit_events where entity_id=aid and action='ads.intel_video_dates_reproposed'),original_end,'The complete original binding remains in the audit');
  return query select is(b-array['assetId','startAt','endAt'],private.intel_paid_release_template(),'Media identity, copy and destination retain the approved template');
  return query select is((select input->>'bindingHash' from private.agent_actions where id=aid),(select binding_hash from private.intel_paid_video_releases where id=rid),'The next decision binds the replacement dates');
  return query select is((select count(*)::int from private.intel_paid_video_checkpoints c where c.action_id=aid and c.binding_hash=(select binding_hash from private.intel_paid_video_releases where id=rid)),4,'Only the original finalized media carries forward');
  return query select is((select metadata->>'previousBindingHash' from private.audit_events where entity_id=aid and action='ads.intel_video_dates_reproposed'),initial_input->>'bindingHash','The previous dates remain linked in the audit');
  return query select ok((select position(b->>'startAt' in preview)>0 and position(b->>'endAt' in preview)>0 from private.agent_actions where id=aid),'The approval preview shows the new dates');
  return query select is((select committed_cents from private.ads_launch_reservations where action_id=aid),10000,'Rescheduling retains the original allocation');
  return query select is(private.agent_action_execution(aid),null::jsonb,'Replacement dates cannot execute before fresh approval');
  perform hub.decide_agent_action(aid,'approve','Review the future start and unchanged end',(select input->>'bindingHash' from private.agent_actions where id=aid));
  return query select is(private.agent_action_execution(aid)->>'execution','5','Future dates execute under their fresh approval');
  foreach stage in array array['group_create_attempted','group_created','campaign_create_attempted','campaign_created','video_creative_create_attempted','video_creative_created','draft_verified'] loop
    return query select is(private.intel_paid_release_checkpoint(aid,5,pg_temp.paid_event(stage,b)),true,'Ordered checkpoint '||stage);
  end loop;
  return query select is(private.intel_paid_release_checkpoint(aid,5,pg_temp.paid_event('draft_verified',b)),false,'A durable receipt cannot be replayed');
  return query select is(private.intel_paid_release_checkpoint(aid,5,pg_temp.paid_event('creative_activate_attempted',b)),false,'Preparation cannot activate creative');
  receipt:=jsonb_build_object('campaignGroupId','701','campaignId','702','creativeId','703','videoId','urn:li:video:synthetic','postId','urn:li:share:7100000000000000001',
    'prepared',true,'launched',false,'review',null,'providerServing',false,'deliveryObserved',false,'checkedAt',now());
  return query select is(private.intel_paid_release_finish(aid,5,receipt||'{"campaignId":"999"}'),null::jsonb,'A different provider object cannot be recorded as the draft');
  proposed:=private.intel_paid_release_finish(aid,5,receipt); activate:=(proposed->>'activationActionId')::uuid;
  return query select ok(activate is not null,'Verified draft creates a second normal owner proposal');
  return query select is((select status from private.agent_actions where id=activate),'proposed','Activation remains unapproved');
  perform private.agent_action_executed(aid,true,receipt,5);
  return query select is(private.agent_action_execution(activate),null::jsonb,'Unapproved activation cannot be claimed');
  perform hub.decide_agent_action(activate,'approve','Synthetic final activation approval',(select input->>'bindingHash' from private.agent_actions where id=activate));
  perform private.agent_action_execution(activate);
  return query select is(private.intel_paid_release_context(activate,1)->>'phase','activate','Separately approved activation gets the same immutable binding');
  return query select is((select count(*)::integer from private.ads_launch_reservations where month='2026-12'),1,'Activation reuses the preparation allocation');
  return query select is(private.intel_paid_release_checkpoint(activate,1,pg_temp.paid_event('creative_activate_attempted',b)),true,'Activation intent records the second approver');
  perform private.agent_action_executed(activate,false,'{"error":"synthetic_unconfirmed"}',1);
  return query select is(hub.review_intel_paid_video_step(rid,activate)->>'status','proposed','A failed step returns only to owner review');
  return query select is((select decided_by from private.agent_actions where id=activate),null::uuid,'Re-review requires a new explicit decision');
  perform hub.decide_agent_action(activate,'approve','Synthetic readback reconciliation approval',(select input->>'bindingHash' from private.agent_actions where id=activate));
  perform private.agent_action_execution(activate);
  return query select is(private.intel_paid_release_checkpoint(activate,2,pg_temp.paid_event('creative_activated',b)),false,'A new execution cannot assert an old response without positive reconciliation');
  return query select is(private.intel_paid_release_checkpoint(activate,2,pg_temp.paid_event('creative_activated',b)||'{"reconciled":true}'),true,'Positive provider readback may reconcile the recorded intent');
  foreach stage in array array['group_activate_attempted','group_activated','campaign_activate_attempted','campaign_activated','launch_verified'] loop
    return query select is(private.intel_paid_release_checkpoint(activate,2,pg_temp.paid_event(stage,b)),true,'Ordered activation checkpoint '||stage);
  end loop;
  receipt:=receipt||'{"launched":true,"review":"PENDING"}';
  return query select is(private.intel_paid_release_finish(activate,2,receipt||'{"review":null}'),null::jsonb,'An absent review status cannot become an activation receipt');
  return query select is(private.intel_paid_release_finish(activate,2,receipt||'{"deliveryObserved":true}'),null::jsonb,'Activation cannot claim observed delivery');
  return query select is(private.intel_paid_release_finish(activate,2,receipt)->>'recorded','true','Pending LinkedIn review is accurately recorded after activation');
  return query select is((select count(*)::integer from private.intel_paid_video_checkpoints where action_id=aid),18,'All provider stages remain on the original single reservation');
  return query select is((select count(*)::integer from private.audit_events where action='ads.intel_owner_video_checkpoint' and entity_id in (aid,activate)
    and actor_id=owner_id and metadata->>'approvedAt' is not null),21,'Every checkpoint keeps its original owner approval');
  return query select is((select count(*)::integer from private.audit_events where action='ads.intel_owner_video_checkpoint' and entity_id in (aid,activate)
    and actor_id=owner_id and metadata->>'bindingHash'=(select binding_hash from private.intel_paid_video_releases where id=rid)
    and metadata->>'approvedAt' is not null),14,'Only later draft and activation events use the replacement schedule binding');
  return query select is((hub.get_intel_paid_video_release()->'release'->'launchReceipt'->>'review'),'PENDING','Owner UI receives provider review status without implying delivery');
end $test$;
select * from pg_temp.paid_contract();
select * from finish();
rollback;
