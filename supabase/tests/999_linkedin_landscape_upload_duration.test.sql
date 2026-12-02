begin;
select plan(12);

insert into auth.users(id,email,is_anonymous)
values ('09990001-0000-4000-8000-000000000001','landscape-upload@test.invalid',false);
create temporary table landscape_fixture as
select decode('0000001866747970'||repeat('00',2048),'hex') bytes;

select is((select jsonb_array_length(private.creative_video_store_scoped(
  '09990001-0000-4000-8000-000000000001',array['linkedin.video_landscape'],'Synthetic 133-second flagship',bytes,
  133,1920,1080,true,'09990001-0000-4000-8000-000000000002','all_markets')->'assets') from landscape_fixture),
  1,'The existing scoped upload stores a 133-second landscape master');
select ok((select a.duration_seconds=133 and a.intel_video_scope='all_markets'
  and a.intel_video_sha256=f.sha256 and f.sha256=encode(sha256(x.bytes),'hex') and f.bytes=x.bytes
  from private.creative_assets a join private.creative_files f on f.asset_id=a.id
  join private.creative_briefs b on b.id=a.brief_id cross join landscape_fixture x
  where b.request_key='upload:09990001-0000-4000-8000-000000000002'),
  'Duration, audience attestation and the original bytes remain bound together');
select is((select private.creative_video_store_scoped(
  '09990001-0000-4000-8000-000000000001',array['linkedin.video_landscape'],'Synthetic 133-second flagship',bytes,
  133,1920,1080,true,'09990001-0000-4000-8000-000000000002','all_markets')->>'already' from landscape_fixture),
  'true','A retry retains the same exact scoped asset');
select lives_ok($sql$select private.creative_video_store_scoped(
  '09990001-0000-4000-8000-000000000001',array['linkedin.video_landscape'],'Synthetic boundary',bytes,
  180,1920,1080,true,gen_random_uuid(),'all_markets') from landscape_fixture$sql$,
  'LinkedIn landscape accepts the 180-second boundary');
select throws_ok($sql$select private.creative_video_store_scoped(
  '09990001-0000-4000-8000-000000000001',array['linkedin.video_landscape'],'Too long',bytes,
  180.01,1920,1080,true,gen_random_uuid(),'all_markets') from landscape_fixture$sql$,
  '22023',null,'The landscape exception stops at 180 seconds');
select throws_ok($sql$select private.creative_video_store_scoped(
  '09990001-0000-4000-8000-000000000001',array['meta.video_landscape'],'Meta too long',bytes,
  133,1920,1080,true,gen_random_uuid(),'all_markets') from landscape_fixture$sql$,
  '22023','The video does not fit meta.video_landscape.','Facebook landscape retains its 120-second limit');
select throws_ok($sql$select private.creative_video_store_scoped(
  '09990001-0000-4000-8000-000000000001',array['linkedin.video_landscape','meta.video_landscape'],'Mixed too long',bytes,
  133,1920,1080,true,gen_random_uuid(),'all_markets') from landscape_fixture$sql$,
  '22023','The video does not fit meta.video_landscape.','A long LinkedIn master cannot also register as Facebook creative');
select throws_ok($sql$select private.creative_video_store_scoped(
  '09990001-0000-4000-8000-000000000001',array['linkedin.video_vertical'],'Vertical too long',bytes,
  133,1080,1920,true,gen_random_uuid(),'all_markets') from landscape_fixture$sql$,
  '22023','The video does not fit linkedin.video_vertical.','Other LinkedIn placements retain their 120-second limit');
select throws_ok($sql$select private.creative_video_store_scoped(
  '09990001-0000-4000-8000-000000000001',array['meta.video_vertical'],'Reels too long',bytes,
  61,1080,1920,true,gen_random_uuid(),'all_markets') from landscape_fixture$sql$,
  '22023','The video does not fit meta.video_vertical.','Meta Reels retains its 60-second limit');
select throws_ok($sql$update private.creative_assets set platform='meta'
  where headline='Synthetic 133-second flagship'$sql$,'23514',null,'Stored long creative cannot change platform');
select throws_ok($sql$update private.creative_assets set height=1920
  where headline='Synthetic 133-second flagship'$sql$,'23514',null,'Stored long creative must retain the landscape dimensions');
select throws_ok($sql$update private.creative_assets set duration_seconds=180.01
  where headline='Synthetic 133-second flagship'$sql$,'23514',null,'The stored-asset constraint also enforces the ceiling');

select * from finish();
rollback;
