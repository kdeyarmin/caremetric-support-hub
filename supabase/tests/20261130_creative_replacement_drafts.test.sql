begin;
select plan(12);

select ok(has_function_privilege('authenticated','hub.stage_creative_replacements(jsonb,boolean)','execute')
  and not has_function_privilege('anon','hub.stage_creative_replacements(jsonb,boolean)','execute'),
  'Only a signed-in owner command can stage replacement artwork');
select ok(not has_function_privilege('authenticated','private.creative_stage_replacements(uuid,jsonb,boolean)','execute')
  and not has_function_privilege('hub_app_server','private.creative_stage_replacements(uuid,jsonb,boolean)','execute'),
  'The private writer is not directly callable by application roles');

set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000ba","role":"authenticated","sms_session_id":"00000000-0000-4000-8000-0000000000bb"}';
select throws_ok($$select hub.stage_creative_replacements('[]'::jsonb,true)$$,'28000',null,'A forged session cannot import');
reset request.jwt.claims;

insert into auth.users(id,email,is_anonymous) values ('00000000-0000-4000-8000-0000000000bc','replacement-owner@test.invalid',false);
insert into private.creative_briefs(id,product,goal,audience,platforms,formats,source,status,request_key,created_by)
values('00000000-0000-4000-8000-0000000000bd','caremetric-intel','Old asset','Healthcare executives',array['meta'],array['static'],'owner','done','test:replacement-original','00000000-0000-4000-8000-0000000000bc');
insert into private.creative_assets(id,brief_id,product,platform,placement,kind,layout,width,height,variant_label,hook_type,headline,status)
values('00000000-0000-4000-8000-0000000000be','00000000-0000-4000-8000-0000000000bd','caremetric-intel','meta','meta.feed_portrait','static','headline',1080,1350,'Original','proof','Old headline','rejected'),
('00000000-0000-4000-8000-0000000000bf','00000000-0000-4000-8000-0000000000bd','caremetric-intel','meta','meta.feed_portrait','static','headline',1080,1350,'Other original','proof','Other headline','rejected');
-- SQL validates header/dimensions and the checksum; the server checks PNG/MP4 before passing this data.
create temporary table replacement_input as
select jsonb_build_array(jsonb_build_object(
  'originalAssetId','00000000-0000-4000-8000-0000000000be','placement','meta.feed_portrait','width',1080,'height',1350,
  'contentType','image/png','headline','Research your healthcare market','primaryText','CareMetric Intel helps healthcare teams research their markets.',
  'description','','cta','Start free trial','destination','https://www.caremetricintel.com/','altText','Healthcare market research advertisement.',
  'captions','','durationSeconds',null,'sha256',encode(sha256(png),'hex'),'data',encode(png,'base64'),'compliance',jsonb_build_object('verdict','pass'))) as payload
from (select decode('89504e470d0a1a0a0000000d494844520000043800000546' || repeat('00',30),'hex') as png) f;

select throws_ok($$select private.creative_stage_replacements('00000000-0000-4000-8000-0000000000bc',payload,false) from replacement_input$$,'22023',null,'Owner privacy attestation is required');
select throws_ok($$select private.creative_stage_replacements('00000000-0000-4000-8000-0000000000bc',payload || jsonb_build_array(jsonb_set(jsonb_set(payload->0,'{originalAssetId}','"00000000-0000-4000-8000-0000000000bf"'),'{sha256}',to_jsonb(repeat('0',64)))),true) from replacement_input$$,'22023',null,'A corrupted later file aborts the whole batch');
select is((select count(*)::int from private.creative_briefs where parent_asset_id in ('00000000-0000-4000-8000-0000000000be','00000000-0000-4000-8000-0000000000bf')),0,'No partially imported brief survives');
create temporary table replacement_result as select private.creative_stage_replacements('00000000-0000-4000-8000-0000000000bc',payload,true) as receipt from replacement_input;
select is((select receipt->'assets'->0->>'status' from replacement_result),'ready','Replacement is unapproved and ready for review');
select ok((select a.status='ready' and a.public_token is null and a.approved_at is null and a.compliance->>'verdict'='warn'
  from private.creative_assets a join replacement_result r on a.id=(r.receipt->'assets'->0->>'id')::uuid),'Even a supplied pass becomes a mandatory manual-review warning');
select ok((select position('utm_content='||a.id::text in a.landing_url)>0 and position('00000000-0000-4000-8000-0000000000be' in a.landing_url)=0
  from private.creative_assets a join replacement_result r on a.id=(r.receipt->'assets'->0->>'id')::uuid),'Tracking belongs to the new asset, not the original');
select is((select status||':'||headline from private.creative_assets where id='00000000-0000-4000-8000-0000000000be'),'rejected:Old headline','Original record is unchanged');
select is((select private.creative_stage_replacements('00000000-0000-4000-8000-0000000000bc',payload,true)->'assets'->0->>'already' from replacement_input),'true','Identical retry does not duplicate');
select throws_ok($$select private.creative_stage_replacements('00000000-0000-4000-8000-0000000000bc',jsonb_set(payload,'{0,headline}','"Changed copy"'),true) from replacement_input$$,'55000',null,'A competing replacement cannot overwrite or duplicate the pending review');

select * from finish();
rollback;
