begin;
select no_plan();
select ok(hub.get_backend_contract()->'features' @> '["platform.agents.intel-organic-release.v1"]'::jsonb,'Organic release capability declared');
select ok(bool_and(relrowsecurity),'All release records have RLS') from pg_class where oid in
 ('private.intel_organic_release_catalog'::regclass,'private.intel_organic_destination_proofs'::regclass,'private.intel_organic_release_items'::regclass);
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','hub_app_server']) r
  cross join unnest(array['private.intel_organic_release_catalog','private.intel_organic_destination_proofs','private.intel_organic_release_items']) t
  where has_table_privilege(r,t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'No application role directly edits the release or evidence');
select ok(has_function_privilege('hub_app_server','private.intel_organic_destination_proof(uuid,jsonb)','execute')
  and not has_function_privilege('authenticated','private.intel_organic_destination_proof(uuid,jsonb)','execute'),'Only runtime can issue provider verification');
select ok(position('hub.authorize_app_command()' in pg_get_functiondef('hub.prepare_intel_organic_release(jsonb,uuid,text)'::regprocedure))>0,
  'Preparation independently requires the owner command session');
select throws_ok($$select private.intel_organic_destination_proof(gen_random_uuid(),'[]')$$,'42501',null,'A database client cannot invent destination verification');
select throws_ok($$select private.intel_organic_release_check(gen_random_uuid(),1)$$,'42501',null,'Release execution requires runtime session');
select throws_ok($$select hub.prepare_intel_organic_release('[]',gen_random_uuid(),'https://help.caremetric.ai')$$,'28000',null,'No owner session means no preparation');
select is((select count(*)::integer from private.intel_organic_release_catalog),8,'The release contains exactly eight videos');
select is((select sha256 from private.intel_organic_release_catalog where episode=4),
 'f603c675c2b726f9a21c932e4f53b184a94828c38185090900a0795abc45d47b','Launch video uses the independently reviewed hash');
select ok(position('6fecde562eac35074c882c509c15c14251f4f22f3bf71c5cbda832cc4b73b3ee' in
  pg_get_functiondef('private.creative_approved(text,text,integer)'::regprocedure))>0,'The unchanged website master is reserved from the generic planner too');

-- Functional fixtures live only inside this rolled-back isolated test. First check real authorization above,
-- then stub identity boundaries as in the existing paid-ledger test. The production operations stay unchanged.
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path='' as $$ begin return; end; $$;
create or replace function hub.authorize_app_command() returns jsonb
language sql stable set search_path='' as $$select '{"user_id":"09990002-0000-4000-8000-000000000001"}'::jsonb$$;
create or replace function hub.authorize_app_admin() returns jsonb
language sql stable set search_path='' as $$select '{"user_id":"09990002-0000-4000-8000-000000000001"}'::jsonb$$;
insert into auth.users(id,email,is_anonymous) values
 ('09990002-0000-4000-8000-000000000001','organic-release@test.invalid',false),
 ('09990002-0000-4000-8000-000000000002','other-owner@test.invalid',false);
update private.agents set status='active' where key='social_manager';
create temporary table original_policy as select autonomy,config from private.agents where key='social_manager';
create temporary table organic_bytes as select n episode,decode('0000001866747970'||lpad(to_hex(n),2,'0')||repeat('00',2048),'hex') bytes from generate_series(1,8) n;
-- Substitute synthetic bytes and relative dates only in this isolated fixture catalog; production hashes/dates are checked above and in the Node suite.
update private.intel_organic_release_catalog c set sha256=encode(sha256(f.bytes),'hex'),
  scheduled_for=case when c.episode=4 then null else now()+make_interval(days=>c.sequence*2) end from organic_bytes f where f.episode=c.episode;
do $$declare f record; begin
  for f in select * from organic_bytes loop
    perform private.creative_video_store_scoped('09990002-0000-4000-8000-000000000001',array['meta.video_vertical','linkedin.video_vertical'],
      'Synthetic episode '||f.episode,f.bytes,23,1080,1920,true,gen_random_uuid(),'all_markets');
  end loop;
end $$;
create function pg_temp.organic_selection(p_platform text default 'facebook') returns jsonb language sql stable as $$
  select jsonb_agg(jsonb_build_object('episode',c.episode,'platform',p_platform,'assetId',a.id) order by c.sequence)
  from private.intel_organic_release_catalog c join private.creative_assets a on a.intel_video_sha256=c.sha256
  where a.platform=case when p_platform='linkedin' then 'linkedin' else 'meta' end;
$$;
create function pg_temp.organic_proof(p_actor uuid default '09990002-0000-4000-8000-000000000001') returns uuid language sql as $$
  select private.intel_organic_destination_proof(p_actor,'[{"platform":"facebook","destinationId":"921764454357420","verified":true}]');
$$;
create function pg_temp.organic_prepare() returns jsonb language sql as $$
  select hub.prepare_intel_organic_release(pg_temp.organic_selection(),pg_temp.organic_proof(),'https://help.caremetric.ai');
$$;

select throws_ok($$select private.intel_organic_destination_proof('09990002-0000-4000-8000-000000000001',
 '[{"platform":"linkedin","destinationId":"111034576","verified":true}]')$$,'22023',null,'Legacy Page cannot be verified as the Intel destination');
select throws_ok($$select hub.prepare_intel_organic_release(pg_temp.organic_selection(),
 pg_temp.organic_proof('09990002-0000-4000-8000-000000000002'),'https://help.caremetric.ai')$$,'55000',null,'Another owner cannot use the verification proof');
select throws_ok($$select hub.prepare_intel_organic_release(pg_temp.organic_selection()-0,pg_temp.organic_proof(),'https://help.caremetric.ai')$$,
 '22023',null,'A partial series cannot enter the exact release');
select is((pg_temp.organic_prepare()->>'created')::integer,8,'All eight exact posts are prepared atomically');
select ok((select bool_and(a.status='proposed' and a.decided_by is null) from private.intel_organic_release_items r join private.agent_actions a on a.id=r.action_id),
 'Preparation creates proposals only, even when autonomous posts are permitted');
select ok((select bool_and(a.autonomy=p.autonomy and a.config=p.config) from private.agents a cross join original_policy p where a.key='social_manager'),
 'Preparing the owner series does not change auto-approval policy');
select ok((select max(a.not_before)>now()+interval '8 days' and bool_and(a.expires_at=a.not_before+interval '2 days')
  from private.intel_organic_release_items r join private.agent_actions a on a.id=r.action_id),'The multiweek series retains bounded holds and expiry');
select is((pg_temp.organic_prepare()->>'created')::integer,0,'A retried request cannot duplicate any post');
select is((select count(*)::integer from private.intel_organic_release_items),8,'The duplicate request leaves eight ledger records');
select is(jsonb_array_length(private.creative_approved('caremetric-intel','meta',20)),0,'The weekly planner cannot pick these reserved exact files');
select throws_ok($$select hub.prepare_intel_organic_release(pg_temp.organic_selection(),
 (select proof_id from private.intel_organic_release_items limit 1),'https://help.caremetric.ai')$$,'55000',null,'A consumed destination proof cannot be replayed');

-- One schedule (20261205090000): waiting release posts are approved by the software only while the manager is trusted with posts.
update private.agents set autonomy='act', config=jsonb_set(config,'{auto_approve_kinds}','[]') where key='social_manager';
select is(private.intel_organic_release_on_its_own(),0,'Release posts keep waiting for the owner while posts are not handed over');
update private.agents set config=jsonb_set(config,'{auto_approve_kinds}','["social.post"]') where key='social_manager';
create temporary table tampered_action as select a.id,a.input from private.intel_organic_release_items r join private.agent_actions a on a.id=r.action_id where r.episode=8;
update private.agent_actions set input=jsonb_set(input,'{message}','"Copy nobody reviewed"') where id=(select id from tampered_action);
select is(private.intel_organic_release_on_its_own(),6,'Every waiting future release post with its exact copy publishes on its own');
select is((select string_agg(r.episode::text||':'||a.status,',' order by r.episode) from private.intel_organic_release_items r join private.agent_actions a on a.id=r.action_id),
 '1:auto_approved,2:auto_approved,3:auto_approved,4:proposed,5:auto_approved,6:auto_approved,7:auto_approved,8:proposed',
 'A post already due or whose copy changed is left for the owner');
select ok((select bool_and(a.decided_by is null) from private.intel_organic_release_items r join private.agent_actions a on a.id=r.action_id),'No owner decision is invented');
select is((select count(*)::integer from private.audit_events where action='social.release.auto_approved'),6,'Each change is audited');
select is(private.intel_organic_release_on_its_own(),0,'Running it again changes nothing');
select ok(not has_function_privilege('hub_app_server','private.intel_organic_release_on_its_own()','execute')
  and not has_function_privilege('authenticated','private.intel_organic_release_on_its_own()','execute'),'Only the database owner can run the hand-over');
update private.agent_actions a set input=t.input from tampered_action t where a.id=t.id;
update private.agents a set autonomy=p.autonomy, config=p.config from original_policy p where a.key='social_manager';

create temporary table launch_action as select a.id,a.input,a.expires_at from private.intel_organic_release_items r join private.agent_actions a on a.id=r.action_id where r.episode=4;
select is((select hub.decide_agent_action(id,'approve')->>'status' from launch_action),'approved','Normal owner decision approves the launch action');
select is((select private.agent_action_execution(id)->>'kind' from launch_action),'social.post','Normal execution path claims the action');
select is((select private.intel_organic_release_check(id,1)->>'ready' from launch_action),'true','Exact owner-approved launch is ready');
select throws_ok($$select private.intel_organic_release_check(id,2) from launch_action$$,'55000',null,'A stale execution cannot publish');
update private.agent_actions set input=jsonb_set(input,'{destinationId}','"111034576"') where id=(select id from launch_action);
select throws_ok($$select private.intel_organic_release_check(id,1) from launch_action$$,'55000',null,'Destination substitution is refused');
update private.agent_actions a set input=f.input from launch_action f where a.id=f.id;
update private.creative_files set bytes=bytes||decode('00','hex') where asset_id=(select asset_id from private.intel_organic_release_items where episode=4);
select throws_ok($$select private.intel_organic_release_check(id,1) from launch_action$$,'55000',null,'Changed actual bytes are refused even if recorded hash is left unchanged');
update private.creative_files f set bytes=b.bytes from organic_bytes b,private.intel_organic_release_items r where r.episode=b.episode and f.asset_id=r.asset_id;
update private.agent_actions set expires_at=now()-interval '1 second' where id=(select id from launch_action);
select throws_ok($$select private.intel_organic_release_check(id,1) from launch_action$$,'55000',null,'An expired owner approval cannot publish');
update private.agent_actions a set expires_at=f.expires_at from launch_action f where a.id=f.id;
update private.agents set status='paused' where key='social_manager';
select is((select private.intel_organic_release_check(id,1)->>'ready' from launch_action),'false','Pausing the manager holds this release');
update private.agents set status='active' where key='social_manager';
-- The software's approval publishes it only while the Social Media Manager is acting and trusted with social posts.
update private.agent_actions set decided_by=null, decided_at=null where id=(select id from launch_action);
update private.agents set autonomy='act', config=jsonb_set(config,'{auto_approve_kinds}','["social.post"]') where key='social_manager';
select is((select private.intel_organic_release_check(id,1)->>'ready' from launch_action),'true','A software-approved release post is ready while posts are handed over');
update private.agents set config=jsonb_set(config,'{auto_approve_kinds}','["social.reply"]') where key='social_manager';
select throws_ok($$select private.intel_organic_release_check(id,1) from launch_action$$,'55000',null,'Keep approving holds every software-approved release post');
update private.agents set autonomy='propose', config=jsonb_set(config,'{auto_approve_kinds}','["social.post"]') where key='social_manager';
select throws_ok($$select private.intel_organic_release_check(id,1) from launch_action$$,'55000',null,'A manager set to propose only cannot publish one');
update private.agents a set autonomy=p.autonomy, config=p.config from original_policy p where a.key='social_manager';
update private.agent_actions set status='failed',result='{"error":"social_unconfirmed"}' where id=(select id from launch_action);
select is((pg_temp.organic_prepare()->>'created')::integer,0,'An uncertain failed publication is never automatically reposted');

select * from finish();
rollback;
