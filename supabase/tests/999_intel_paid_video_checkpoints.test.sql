begin;
select plan(43);
select ok(hub.get_backend_contract()->'features' @> '["platform.agents.intel-paid-video-ledger.v1"]'::jsonb,'Ledger capability declared');
select ok(has_function_privilege('hub_app_server','private.intel_paid_video_receipts(uuid,integer)','execute'),'Runtime may inspect receipts');
select ok(not bool_or(has_function_privilege(r,'private.intel_paid_video_receipts(uuid,integer)','execute')),'Client roles cannot inspect receipts')
from unnest(array['anon','authenticated','service_role']) r;
select throws_ok($sql$select private.intel_paid_video_receipts(gen_random_uuid(),1)$sql$,'42501',null,'Receipt read checks runtime session');
select ok((select relrowsecurity from pg_class where oid='private.intel_paid_video_checkpoints'::regclass), 'Checkpoint ledger has RLS');
select ok(not bool_or(has_table_privilege(r,'private.intel_paid_video_checkpoints','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')), 'No application role can read or mutate the ledger directly')
from unnest(array['anon','authenticated','service_role','hub_app_server']) r;
select ok(has_function_privilege('hub_app_server','private.intel_paid_video_checkpoint(uuid,integer,jsonb)','execute'), 'Only the Hub runtime may attempt a checkpoint');
select ok(not bool_or(has_function_privilege(r,'private.intel_paid_video_checkpoint(uuid,integer,jsonb)','execute')), 'Client roles cannot execute checkpoints')
from unnest(array['anon','authenticated','service_role']) r;
select ok(not bool_or(has_function_privilege(r,'private.intel_paid_video_previous(text)','execute')), 'The stage lookup is private')
from unnest(array['anon','authenticated','service_role','hub_app_server']) r;
select is(private.intel_paid_video_previous('video_upload_attempted'),'new','Upload begins the sequence');
select is(private.intel_paid_video_previous('campaign_create_attempted'),'group_created','Group receipt precedes campaign creation');
select is(private.intel_paid_video_previous('video_creative_created'),'video_creative_create_attempted','Creative receipt requires intent');
select is(private.intel_paid_video_previous('activate'),null::text,'No activation stage is provided');

-- Exercise the real ledger with a synthetic MP4 and action inside this rolled-back test.
-- The test database administrator cannot change session_user to hub_app_server.
-- As in 140_outreach_guards.test.sql, check the real session guard first, then
-- replace ONLY the session-user guard inside the transaction for functional tests.
select throws_ok($sql$select private.intel_paid_video_checkpoint(gen_random_uuid(),1,'{}'::jsonb)$sql$,
  '42501',null,'A non-runtime connection cannot append a receipt');
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $fn$ begin return; end; $fn$;

insert into auth.users(id,email,is_anonymous) values ('09990000-0000-4000-8000-000000000001','video-checkpoints@test.invalid',false);
-- Seed only the ledger prerequisites; this test does not exercise the upload validator.
insert into private.creative_briefs (id,product,goal,audience,platforms,formats,video_lengths,source,status,request_key,created_by)
values ('09990000-0000-4000-8000-000000000002','caremetric-intel','Synthetic fixture only','All markets',array['linkedin'],array['video'],array[]::text[],
  'upload','done','upload:09990000-0000-4000-8000-000000000002','09990000-0000-4000-8000-000000000001');
insert into private.creative_assets (id,brief_id,product,platform,placement,kind,layout,width,height,duration_seconds,variant_label,hook_type,headline,provider,status,compliance,public_token,content_type,file_bytes,approved_at,intel_video_scope,intel_video_sha256)
select '09990000-0000-4000-8000-000000000004','09990000-0000-4000-8000-000000000002','caremetric-intel','linkedin','linkedin.video_vertical',
  'video','screenshot',1080,1920,30,'Synthetic fixture','demo','Synthetic fixture','owner','approved',
  '{"verdict":"pass","source":"owner_upload","attested":true}'::jsonb,private.creative_token(),'video/mp4',octet_length(bytes),now(),'all_markets',encode(sha256(bytes),'hex')
from (select decode('0000001866747970'||repeat('00',2048),'hex') bytes) fixture;
insert into private.creative_files (product,kind,asset_id,content_type,bytes,sha256,label,phi_free_attested,created_by)
select 'caremetric-intel','asset','09990000-0000-4000-8000-000000000004','video/mp4',bytes,encode(sha256(bytes),'hex'),'Synthetic fixture',true,'09990000-0000-4000-8000-000000000001'
from (select decode('0000001866747970'||repeat('00',2048),'hex') bytes) fixture;
select private.agent_autonomy_apply('ad_campaigns','automatic',null,'pgtap');
update private.agents set status='active' where key='social_manager';
update private.hub_settings set value='10000'::jsonb where key='ads.monthly_budget_cents';

insert into private.agent_actions(id,agent_key,kind,target_kind,target_id,preview,status,executions,executing_at,input)
select '09990000-0000-4000-8000-000000000003','social_manager','social.campaign_create','social_item',
  'linkedin:caremetric-intel:2026-12','Synthetic checkpoint action','executing',1,now(),
  jsonb_build_object('platform','linkedin','product','caremetric-intel','linkedinAudience','pa-healthcare-executive-marketing-v1',
    'paidVideo',jsonb_build_object('identity','561614589:147049306','assetId',a.id,'sha256',a.intel_video_sha256,
      'link','https://www.caremetricintel.com/test-fixture','cta','SIGN_UP','title','Synthetic title','message','Synthetic copy',
      'startAt','2026-12-02T15:00:00Z','endAt','2026-12-12T15:00:00Z'))
from private.creative_assets a join private.creative_briefs b on b.id=a.brief_id
where b.request_key='upload:09990000-0000-4000-8000-000000000002';
insert into private.ads_launch_reservations(action_id,month,platform,daily_cents,days,committed_cents)
values('09990000-0000-4000-8000-000000000003','2026-12','linkedin',1000,10,10000);

select is(private.intel_paid_video_receipts('09990000-0000-4000-8000-000000000003',2),null::jsonb,'Receipt read refuses stale execution');
select is(private.intel_paid_video_receipts('09990000-0000-4000-8000-000000000003',1),'[]'::jsonb,'Authorized empty ledger is distinct from refusal');

-- The same fixture derives event values from the approved action. Override individual fields
-- only for deliberate negative cases. No provider requests are made by this test.
create function pg_temp.video_event(p_stage text) returns jsonb language sql stable as $fn$
  select jsonb_build_object('stage',p_stage,'identity',v->>'identity') ||
    case when p_stage like 'video_upload_%' or p_stage like 'video_finalize%' then
      jsonb_build_object('sha256',v->>'sha256') ||
      case when p_stage='video_upload_attempted' then '{}'::jsonb else jsonb_build_object('videoId','urn:li:video:synthetic') end
    else jsonb_build_object('startAt',v->>'startAt','endAt',v->>'endAt') ||
      case when p_stage='group_create_attempted' then '{}'::jsonb else jsonb_build_object('campaignGroupId','701') end ||
      case when p_stage in ('campaign_created','video_creative_create_attempted','video_creative_created') then jsonb_build_object('campaignId','702') else '{}'::jsonb end ||
      case when p_stage like 'video_creative_%' then jsonb_build_object('videoId','urn:li:video:synthetic',
        'sha256',v->>'sha256','link',v->>'link','cta',v->>'cta','title',v->>'title','message',v->>'message') else '{}'::jsonb end ||
      case when p_stage='video_creative_created' then jsonb_build_object('creativeId','703') else '{}'::jsonb end
    end
  from (select input->'paidVideo' v from private.agent_actions where id='09990000-0000-4000-8000-000000000003') a;
$fn$;
create function pg_temp.record_video(p_stage text,p_overrides jsonb default '{}'::jsonb,p_execution integer default 1) returns boolean
language sql as $fn$
  select private.intel_paid_video_checkpoint('09990000-0000-4000-8000-000000000003',p_execution,
    pg_temp.video_event(p_stage)||p_overrides);
$fn$;

select is(pg_temp.record_video('activate'),false,'Activation is not a checkpoint');
select is(pg_temp.record_video('video_upload_attempted','{}',2),false,'Stale execution cannot record intent');
select is(pg_temp.record_video('video_upload_attempted','{"identity":"559389115:111034576"}'),false,'Other paid identity is refused');

-- The exact December calendar restriction remains real, not mocked. Later CI runs
-- verify the month-over refusal and skip the December-only positive sequence.
select * from skip('December 2026-only positive flight sequence',23)
where to_char(now() at time zone 'America/New_York','YYYY-MM') <> '2026-12';
select is(pg_temp.record_video('video_creative_created'),false,'Out-of-order receipt refused')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('video_upload_attempted','{"sha256":"wrong"}'),false,'Different file hash refused')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('video_upload_attempted','{"uploadUrl":"https://test.invalid"}'),false,'Unknown provider response fields refused')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('video_upload_attempted'),true,'Upload intent accepted once')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('video_upload_attempted'),false,'Upload intent replay refused')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select throws_ok($sql$delete from private.ads_launch_reservations where action_id='09990000-0000-4000-8000-000000000003'$sql$,
  '23503',null,'Uncertain provider work prevents release of the reserved budget')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('video_upload_initialized'),true,'Exact upload provider ID recorded')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('video_finalize_attempted','{"videoId":"urn:li:video:other"}'),false,'Wrong media cannot be finalized')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('video_finalize_attempted'),true,'Finalization intent recorded')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('video_finalized'),true,'Finalization receipt recorded')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('group_create_attempted','{"endAt":"2026-12-13T15:00:00Z"}'),false,'Different flight dates refused')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('group_create_attempted'),true,'Group intent recorded')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('group_created'),true,'Group receipt recorded')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('campaign_create_attempted','{"campaignGroupId":"999"}'),false,'Wrong group refused')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('campaign_create_attempted'),true,'Campaign intent recorded')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('campaign_created'),true,'Campaign receipt recorded')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('video_creative_create_attempted','{"link":"https://www.caremetricintel.com/other"}'),false,'Wrong destination refused')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('video_creative_create_attempted'),true,'Creative intent recorded')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('video_creative_created'),true,'Creative receipt recorded')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('video_creative_created'),false,'Creative receipt replay refused')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is((select count(*)::integer from private.intel_paid_video_checkpoints where action_id='09990000-0000-4000-8000-000000000003'),
  10,'All ten accepted stages persisted, no rejected stages inserted')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is((select count(distinct binding_hash)::integer from private.intel_paid_video_checkpoints where action_id='09990000-0000-4000-8000-000000000003'),
  1,'All stages bound to the same immutable action')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(jsonb_array_length(private.intel_paid_video_receipts('09990000-0000-4000-8000-000000000003',1)),10,'Authorized read returns complete immutable receipt sequence')
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select * from skip('Month-over rejection covered only outside the flight month',1)
where to_char(now() at time zone 'America/New_York','YYYY-MM')='2026-12';
select is(pg_temp.record_video('video_upload_attempted'),false,'An expired December flight cannot start')
where to_char(now() at time zone 'America/New_York','YYYY-MM')<>'2026-12';

select * from finish();
rollback;
