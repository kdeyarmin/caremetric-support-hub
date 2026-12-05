begin;
select no_plan();
select ok(hub.get_backend_contract()->'features' ? 'platform.agents.intel-paid-release-close.v1','The reviewed release closure is declared');
select ok((select c.relrowsecurity from pg_class c where c.oid='private.intel_paid_release_closures'::regclass),'Closure evidence has RLS');
select ok(not bool_or(has_table_privilege(r,'private.intel_paid_release_closures','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'No application role can write or read closure evidence directly')
from unnest(array['anon','authenticated','service_role','hub_app_server']) r;
select ok(has_function_privilege('authenticated','hub.close_intel_paid_video_release(uuid,uuid)','execute')
  and not has_function_privilege('anon','hub.close_intel_paid_video_release(uuid,uuid)','execute')
  and not has_function_privilege('hub_app_server','hub.close_intel_paid_video_release(uuid,uuid)','execute'),'Only an authenticated owner command can close the release');
set local request.jwt.claims='{"sub":"09990006-0000-4000-8000-000000000001","role":"authenticated","sms_session_id":"09990006-0000-4000-8000-000000000003"}';
select throws_ok($q$select hub.close_intel_paid_video_release(gen_random_uuid(),gen_random_uuid())$q$,'42501',null,'A direct authenticated session cannot close the release');

-- As in the retry test: verify the real fences above, then substitute only the session predicates in this rolled-back fixture.
create or replace function private.require_hub_app_server() returns void language plpgsql stable set search_path='' as $f$ begin return; end $f$;
create or replace function private.current_app_session_verified() returns boolean language sql stable set search_path='' as $f$ select true $f$;
insert into auth.users(id,email,is_anonymous) values('09990006-0000-4000-8000-000000000001','paid-close-owner@test.invalid',false);
insert into private.staff_permissions(user_id,permission,granted_by) values('09990006-0000-4000-8000-000000000001','platform.admin','09990006-0000-4000-8000-000000000001');
insert into private.sms_identities(user_id,phone_e164,identity_version,verified_at)
values('09990006-0000-4000-8000-000000000001','+12025550179','09990006-0000-4000-8000-000000000002',now());
insert into private.sms_sessions(id,user_id,identity_version,token_hash,expires_at)
values('09990006-0000-4000-8000-000000000003','09990006-0000-4000-8000-000000000001','09990006-0000-4000-8000-000000000002','synthetic-not-a-token',now()+interval '1 hour');

create function pg_temp.close_contract() returns setof text language plpgsql as $test$
declare
  owner_id uuid:='09990006-0000-4000-8000-000000000001'; aid uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid();
  b jsonb; bh text; closed jsonb; before_action jsonb; before_reservation jsonb;
  refused jsonb:='{"error":"linkedin_invalid_request","linkedin":{"method":"POST","status":422,"resource":"adCampaigns"}}';
begin
  b:=private.intel_paid_release_template()||jsonb_build_object('assetId',gen_random_uuid(),
    'startAt','2026-12-02T01:38:00.000Z','endAt','2026-12-12T01:38:00.000Z');
  bh:=encode(sha256(convert_to(b::text,'UTF8')),'hex');
  -- The recorded production state: execution 8 created group 1262996744, then LinkedIn refused the campaign request (HTTP 422).
  insert into private.agent_actions(id,agent_key,kind,target_kind,target_id,preview,input,status,executions,
    decided_by,decided_at,decision_note,executing_at,executed_at,result,expires_at)
  values(aid,'social_manager','social.intel_paid_video','social_item','linkedin:caremetric-intel:2026-12:prepare',
    'Refused campaign request',jsonb_build_object('releaseId',rid,'phase','prepare','bindingHash',bh),'failed',8,owner_id,now()-interval '3 days',
    'Execution 8 owner decision',now()-interval '3 days',now()-interval '3 days',refused,(b->>'endAt')::timestamptz);
  insert into private.intel_paid_video_releases(id,month,request_key,binding,binding_hash,prepare_action,created_by)
  values(rid,'2026-12',gen_random_uuid(),b,bh,aid,owner_id);
  insert into private.ads_launch_reservations(action_id,month,platform,daily_cents,days,committed_cents)
  values(aid,'2026-12','linkedin',1000,10,10000);
  select to_jsonb(r) into before_reservation from private.ads_launch_reservations r where r.action_id=aid;

  return query select throws_ok(format('select hub.close_intel_paid_video_release(%L,%L)',gen_random_uuid(),aid),'22023',null,'An unknown release is refused');
  update private.agent_actions set result='{"error":"linkedin_invalid_request","linkedin":{"method":"POST","status":400,"resource":"adCampaigns"}}' where id=aid;
  return query select throws_ok(format('select hub.close_intel_paid_video_release(%L,%L)',rid,aid),'55000',null,'Another refusal cannot be closed here');
  update private.agent_actions set result=refused,status='proposed' where id=aid;
  return query select throws_ok(format('select hub.close_intel_paid_video_release(%L,%L)',rid,aid),'55000',null,'A step that is not failed cannot be closed');
  update private.agent_actions set status='failed' where id=aid;
  select to_jsonb(a) into before_action from private.agent_actions a where a.id=aid;

  closed:=hub.close_intel_paid_video_release(rid,aid);
  return query select is(closed->>'already','false','The first close records the closure');
  return query select is(closed->>'linkedinCampaignId','915255634','The closure names the campaign made outside the Hub');
  return query select is((closed->'ownerReport'->>'spentCents')::int,4213,'The closure keeps what the owner read in Campaign Manager');
  return query select is(closed->'ownerReport'->>'status','PAUSED','The campaign was paused');
  return query select is(closed->>'closedBy',owner_id::text,'The real owner identity is recorded');
  return query select is(hub.close_intel_paid_video_release(rid,aid)->>'already','true','Closing again returns the same closure');
  return query select is((select count(*)::int from private.intel_paid_release_closures where release_id=rid),1,'One closure per release');
  return query select is((select count(*)::int from private.audit_events e where e.entity_id=aid and e.action='ads.intel_video_release_closed_outside_hub' and e.actor_id=owner_id),1,'The closure is audited once');
  return query select is((select to_jsonb(a) from private.agent_actions a where a.id=aid),before_action,'The refused step, its decision and result are unchanged');
  return query select is((select to_jsonb(r) from private.ads_launch_reservations r where r.action_id=aid),before_reservation,'The one December allocation stays reserved');
  return query select throws_ok(format('delete from private.ads_launch_reservations where action_id=%L',aid),'55000',null,'The allocation still cannot be released for another flight');

  return query select throws_ok(format('update private.agent_actions set status=''proposed'' where id=%L',aid),'55000',null,'A closed step cannot be returned for review');
  return query select throws_ok(format('update private.agent_actions set status=''approved'',decided_by=%L,decided_at=now() where id=%L',owner_id,aid),'55000',null,'A closed step cannot be approved');
  return query select throws_ok(format('update private.agent_actions set input=input||''{"scheduleHash":"x"}'' where id=%L',aid),'55000',null,'A closed step cannot take a new schedule');
  return query select lives_ok(format('update private.agent_actions set updated_at=now() where id=%L',aid),'Other bookkeeping on the step is unaffected');
  return query select throws_ok(format('select hub.review_intel_paid_video_step(%L,%L)',rid,aid),'55000',null,'Generic review is refused');
  return query select throws_ok(format('select hub.intel_paid_campaign_retry_review_context(%L,%L)',rid,aid),'55000',null,'The campaign retry is refused before LinkedIn is asked anything');
  return query select is((select count(*)::int from private.audit_events e where e.entity_id=aid and e.action='ads.intel_video_group_retire_requested'),0,'No request to delete the group is recorded');
  return query select throws_ok(format('update private.intel_paid_release_closures set owner_report=''{}'' where release_id=%L',rid),'55000',null,'The closure cannot be changed');
  return query select throws_ok(format('delete from private.intel_paid_release_closures where release_id=%L',rid),'55000',null,'The closure cannot be deleted');
  return query select is(hub.get_intel_paid_release_closure()->>'releaseId',rid::text,'The owner screen reads the closure');
  return query select is(private.agent_action_execution(aid),null::jsonb,'The closed step cannot execute');
end $test$;
select * from pg_temp.close_contract();
select * from finish();
rollback;
