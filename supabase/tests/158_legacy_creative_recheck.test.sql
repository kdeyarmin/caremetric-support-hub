begin;
select plan(28);

select ok(has_function_privilege('hub_app_server','private.creative_legacy_reviews(integer,text[])','execute')
  and has_function_privilege('hub_app_server','private.creative_legacy_review_finish(uuid,uuid,timestamptz,text,jsonb)','execute')
  and not has_function_privilege('authenticated','private.creative_legacy_review_finish(uuid,uuid,timestamptz,text,jsonb)','execute')
  and not has_function_privilege('anon','private.creative_legacy_reviews(integer,text[])','execute')
  and not has_function_privilege('service_role','private.creative_legacy_reviews(integer,text[])','execute'),
  'Only the Hub server may read or reconcile legacy reviews');
select throws_ok($$select private.creative_legacy_reviews(2,array['caremetric-intel'])$$,'42501',null,'The reader enforces the real caller boundary');
select throws_ok($$select private.creative_legacy_review_finish(null,null,null,null,null)$$,'42501',null,'The writer enforces the real caller boundary');
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;

update private.agents set status='active',autonomy='act',config=config || '{"auto_approve_kinds":["creative.asset"]}'::jsonb where key='creative_director';
update private.agent_autonomy_steps set status='automatic',automatic_at=coalesce(automatic_at,now()) where category='creative_assets';
update private.hub_settings set value='true'::jsonb where key in ('creative.enabled','creative.vision_review');
update private.hub_settings set value='3'::jsonb where key='creative.vision_min_score';
update private.marketing_products set marketed=true where product='caremetric-intel';
insert into auth.users(id,email,is_anonymous) values('15600000-0000-4000-8000-000000000001','legacy-creative-test@test.invalid',false);
create temporary table legacy_fixture on commit drop as
select name,gen_random_uuid() as id,gen_random_uuid() as action_id,gen_random_uuid() as brief_id,
  decode('89504e470d0a1a0a0000000d494844520000043800000438' || repeat('00',30),'hex') as png,
  now()-interval '1 day' as original_updated,
  '{"version":"creative-compliance.5","verdict":"pass","reasons":[],"review":{"version":"creative-vision.2","score":3,"defects":[]}}'::jsonb as passed
from unnest(array['pass','block','changed','held','threshold','expired','decided','rejected','upload','hard']) name;
update legacy_fixture set passed=jsonb_set(passed,'{review}',passed->'review' || jsonb_build_object('contextVersion','legacy-drawn.1','fileSha256',encode(sha256(png),'hex')));
insert into private.creative_briefs(id,product,goal,audience,platforms,formats,source,status,request_key)
select brief_id,'caremetric-intel','Recheck an old ad','Healthcare executives',array['meta'],array['static'],
  case when name='upload' then 'upload' else 'social.plan' end,'done','test:legacy-recheck:'||id from legacy_fixture;
insert into private.agent_actions(id,agent_key,kind,target_kind,target_id,preview,input,status,expires_at,decided_by)
select action_id,'creative_director','creative.asset_review','creative_asset',id::text,'Legacy creative review','{}'::jsonb,
  case when name='decided' then 'approved' when name='rejected' then 'rejected' else 'proposed' end,
  case when name='expired' then now()-interval '1 minute' else now()+interval '1 day' end,
  case when name='decided' then '15600000-0000-4000-8000-000000000001'::uuid end from legacy_fixture;
insert into private.creative_assets(id,brief_id,product,platform,placement,kind,layout,width,height,variant_label,hook_type,
  headline,status,provider,compliance,action_id,content_type,file_bytes,updated_at)
select id,brief_id,'caremetric-intel','meta','meta.feed_square','static','headline',1080,1080,name,'proof',
  'Research your healthcare market','proposed',case when name='upload' then 'owner' else 'internal' end,
  jsonb_build_object('version','creative-compliance.4','verdict','warn','reasons',
    jsonb_build_array(jsonb_build_object('rule',case when name='hard' then 'vision_unreviewed' else 'platform' end,'level','warn','message','Old warning'))),
  action_id,'image/png',octet_length(png),original_updated from legacy_fixture;
insert into private.creative_files(product,kind,asset_id,content_type,bytes,sha256)
select 'caremetric-intel','asset',id,'image/png',png,encode(sha256(png),'hex') from legacy_fixture;

select throws_ok($$select private.creative_legacy_reviews(6,array['caremetric-intel'])$$,'22023',null,'Reading is bounded to five assets');
select is(jsonb_array_length(private.creative_legacy_reviews(5,array['caremetric-intel'])),5,'Only five untouched internal soft-warning reviews qualify');
select is(jsonb_array_length(private.creative_legacy_reviews(2,array['caremetric-intel'])),2,'The requested smaller batch is honored');
select is(jsonb_array_length(private.creative_legacy_reviews(5,array['carebase'])),0,'Unmarketed run products are not returned');
select ok(not exists(select 1 from jsonb_array_elements(private.creative_legacy_reviews(5,array['caremetric-intel'])) x
  join legacy_fixture f on f.id=(x->>'id')::uuid where f.name in ('expired','decided','rejected','upload','hard')),
  'Expired, owner-decided, owner-uploaded and unsafe legacy warnings never enter recheck');
select ok((select bool_and(x->>'fileSha256'=encode(sha256(f.png),'hex') and decode(x->>'fileBase64','base64')=f.png)
  from jsonb_array_elements(private.creative_legacy_reviews(5,array['caremetric-intel'])) x join legacy_fixture f on f.id=(x->>'id')::uuid),
  'The reader returns the original bytes and their verified checksum');

select is((select private.creative_legacy_review_finish(id,action_id,original_updated+interval '1 second',encode(sha256(png),'hex'),passed)->>'reason'
  from legacy_fixture where name='changed'),'changed','A stale asset snapshot is refused');
select is((select private.creative_legacy_review_finish(id,action_id,original_updated,repeat('0',64),jsonb_set(passed,'{review,fileSha256}',to_jsonb(repeat('0',64))))->>'reason'
  from legacy_fixture where name='changed'),'changed','A different file checksum is refused');
select is((select private.creative_legacy_review_finish(id,action_id,original_updated,encode(sha256(png),'hex'),passed)->>'reason'
  from legacy_fixture where name='decided'),'changed','The writer never overwrites an owner decision');
select is((select private.creative_legacy_review_finish(id,action_id,original_updated,encode(sha256(png),'hex'),passed)->>'reason'
  from legacy_fixture where name='expired'),'changed','The writer never resurrects an expired proposal');
select is((select private.creative_legacy_review_finish(id,action_id,original_updated,encode(sha256(png),'hex'),passed)->>'reason'
  from legacy_fixture where name='rejected'),'changed','The writer never resurrects a rejected proposal');
update private.hub_settings set value='false'::jsonb where key='creative.vision_review';
select is((select private.creative_legacy_review_finish(id,action_id,original_updated,encode(sha256(png),'hex'),passed)->>'reason'
  from legacy_fixture where name='held'),'automation_changed','Turning off image reviews during a run prevents reconciliation');
update private.hub_settings set value='true'::jsonb where key='creative.vision_review';
update private.marketing_products set marketed=false where product='caremetric-intel';
select is((select private.creative_legacy_review_finish(id,action_id,original_updated,encode(sha256(png),'hex'),passed)->>'reason'
  from legacy_fixture where name='held'),'automation_changed','Stopping product marketing during a run prevents reconciliation');
update private.marketing_products set marketed=true where product='caremetric-intel';
update private.agent_autonomy_steps set status='held' where category='creative_assets';
select is(jsonb_array_length(private.creative_legacy_reviews(5,array['caremetric-intel'])),0,'Keep approving closes the reader immediately');
select is((select private.creative_legacy_review_finish(id,action_id,original_updated,encode(sha256(png),'hex'),passed)->>'reason'
  from legacy_fixture where name='held'),'automation_changed','A concurrent hand-back to the owner closes the writer');
update private.agent_autonomy_steps set status='automatic',automatic_at=coalesce(automatic_at,now()) where category='creative_assets';
update private.hub_settings set value='4'::jsonb where key='creative.vision_min_score';
select is((select private.creative_legacy_review_finish(id,action_id,original_updated,encode(sha256(png),'hex'),passed)->>'reason'
  from legacy_fixture where name='threshold'),'review_threshold_changed','Raising the live minimum prevents an old passing score from proceeding');
update private.hub_settings set value='3'::jsonb where key='creative.vision_min_score';
select is((select private.creative_legacy_review_finish(id,action_id,original_updated,encode(sha256(png),'hex'),passed-'review')->>'reason'
  from legacy_fixture where name='pass'),'review_context_required','Passing requires a fresh image review, not a relabeled old warning');
select throws_ok($$select private.creative_legacy_review_finish(id,action_id,original_updated,encode(sha256(png),'hex'),
  jsonb_set(passed,'{review,defects}','[{"kind":"text_overlap","element":"headline","where":"headline"}]'::jsonb))
  from legacy_fixture where name='pass'$$,'22023',null,'A hard visual defect cannot be labeled passing');

select is((select private.creative_legacy_review_finish(id,action_id,original_updated,encode(sha256(png),'hex'),passed)->>'status'
  from legacy_fixture where name='pass'),'ready','Passing returns to normal proposals without approving or publishing');
select ok((select a.status='ready' and a.public_token is null and a.approved_at is null and a.action_id is null
  and x.status='rejected' and x.decided_by is null and x.decided_at is null
  from legacy_fixture f join private.creative_assets a on a.id=f.id join private.agent_actions x on x.id=f.action_id where f.name='pass'),
  'The old proposal is superseded without fabricating an owner decision or public token');
select is((select private.creative_legacy_review_finish(id,action_id,original_updated,encode(sha256(png),'hex'),passed)->>'changed'
  from legacy_fixture where name='pass'),'false','Repeating the completed review makes no second change');
select is((select private.creative_legacy_review_finish(id,action_id,original_updated,encode(sha256(png),'hex'),
  jsonb_set(jsonb_set(jsonb_set(passed,'{verdict}','"block"'),'{review,score}','2'),'{reasons}',
    '[{"rule":"vision_weak","level":"block","message":"Score 2 is below the minimum."}]')) ->> 'status'
  from legacy_fixture where name='block'),'blocked','A fresh score of two stays blocked');
select ok((select a.status='blocked' and a.public_token is null and a.action_id is null and f.bytes=z.png
  from legacy_fixture z join private.creative_assets a on a.id=z.id join private.creative_files f on f.asset_id=a.id where z.name='block'),
  'Blocked files stay private and are preserved for the audit');
select is((select count(*)::int from private.audit_events e join legacy_fixture f on e.entity_id=f.id
  where e.action='creative.legacy_rechecked'),2,'Only the two completed reviews are audited');
select ok((select bool_and(a.status='proposed') from legacy_fixture f join private.creative_assets a on a.id=f.id
  where f.name in ('expired','decided','rejected','upload','hard','changed','held','threshold')),'Every refused or excluded asset is unchanged');

select * from finish();
rollback;
