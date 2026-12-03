begin;
select plan(38);

select ok((hub.get_backend_contract()->'features') ? 'platform.agents.creative-legacy-recheck.v2',
  'The corrected prompt and narrow recovery have a separate capability');
select ok(not has_function_privilege('hub_app_server','private.creative_legacy_context_matches(private.creative_assets,private.agent_actions,private.creative_briefs,private.creative_files)','execute')
  and not has_function_privilege('authenticated','private.creative_legacy_review_finish(uuid,uuid,timestamptz,text,jsonb)','execute')
  and has_function_privilege('hub_app_server','private.creative_legacy_review_defer(uuid,uuid,timestamptz,text,text)','execute')
  and not has_function_privilege('authenticated','private.creative_legacy_review_defer(uuid,uuid,timestamptz,text,text)','execute'),
  'Neither the recovery predicate nor writer broadens application privileges');
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;
update private.agents set status='active',autonomy='act',config=config || '{"auto_approve_kinds":["creative.asset"]}'::jsonb where key='creative_director';
update private.agent_autonomy_steps set status='automatic',automatic_at=coalesce(automatic_at,now()) where category='creative_assets';
update private.hub_settings set value='true'::jsonb where key in ('creative.enabled','creative.vision_review');
update private.hub_settings set value='3'::jsonb where key='creative.vision_min_score';
update private.marketing_products set marketed=true where product='caremetric-intel';
insert into auth.users(id,email,is_anonymous) values('15900000-0000-4000-8000-000000000001','legacy-context-test@test.invalid',false);
create temporary table context_fixture on commit drop as
select name,gen_random_uuid() as id,gen_random_uuid() as action_id,gen_random_uuid() as brief_id,
  decode('89504e470d0a1a0a0000000d494844520000043800000438' || repeat('00',30),'hex') as png,
  now()-interval '1 day' as reviewed_at,
  '{"version":"creative-compliance.4","verdict":"warn","reasons":[{"rule":"platform","level":"warn","message":"Old platform note"}]}'::jsonb as original,
  '{"version":"creative-compliance.5","verdict":"block","reasons":[{"rule":"vision_defect","level":"block","message":"Supporting trial text was missing from the prompt."}],"review":{"version":"creative-vision.2","score":3,"defects":[{"kind":"figure_mismatch","element":"body","where":"30-day trial"}]}}'::jsonb as blocked,
  '{"version":"creative-compliance.5","verdict":"pass","reasons":[],"review":{"version":"creative-vision.2","score":3,"defects":[],"contextVersion":"legacy-drawn.1"}}'::jsonb as passed
from unnest(array['pass','still_blocked','coded_block','score_two','unrelated','already_corrected','other_defect','wrong_hash','owner_decided','stale']) name;
update context_fixture set passed=jsonb_set(passed,'{review,fileSha256}',to_jsonb(encode(sha256(png),'hex')));
update context_fixture set blocked=jsonb_set(blocked,'{review,score}','2') where name='score_two';
update context_fixture set blocked=jsonb_set(blocked,'{review,contextVersion}','"legacy-drawn.1"') where name='already_corrected';
update context_fixture set blocked=jsonb_set(blocked,'{review,defects}',blocked->'review'->'defects'||'[{"kind":"text_overlap","element":"headline","where":"right edge"}]') where name='other_defect';
insert into private.creative_briefs(id,product,goal,audience,platforms,formats,source,status,request_key)
select brief_id,'caremetric-intel','Recover a contextless review','Healthcare executives',array['meta'],array['static'],
  'social.plan','done','test:legacy-context:'||id from context_fixture;
insert into private.agent_actions(id,agent_key,kind,target_kind,target_id,preview,input,status,expires_at,updated_at,decided_by,result)
select action_id,'creative_director','creative.asset_review','creative_asset',id::text,'Old reviewed creative','{}','rejected',now()+interval '1 day',reviewed_at,
  case when name='owner_decided' then '15900000-0000-4000-8000-000000000001'::uuid end,
  jsonb_build_object('superseded','creative_legacy_recheck','assetId',id,'fileSha256',case when name='wrong_hash' then repeat('0',64) else encode(sha256(png),'hex') end,
    'previousCompliance',original,'verdict','block') from context_fixture;
insert into private.creative_assets(id,brief_id,product,platform,placement,kind,layout,width,height,variant_label,hook_type,
  headline,status,provider,compliance,action_id,content_type,file_bytes,updated_at)
select id,brief_id,'caremetric-intel','meta','meta.feed_square','static','headline',1080,1080,name,'proof','Research your market',
  'blocked','internal',blocked,null,'image/png',octet_length(png),reviewed_at from context_fixture;
insert into private.creative_files(product,kind,asset_id,content_type,bytes,sha256)
select 'caremetric-intel','asset',id,'image/png',png,encode(sha256(png),'hex') from context_fixture;
insert into private.audit_events(actor_id,action,entity_type,entity_id,created_at,metadata)
select null,'creative.legacy_rechecked','agent',id,reviewed_at,
  jsonb_build_object('actionId',action_id,'fileSha256',encode(sha256(png),'hex'),'from','proposed','to','blocked',
    'previousVersion','creative-compliance.4','version','creative-compliance.5','reviewScore',blocked->'review'->'score')
  from context_fixture where name<>'unrelated';
create temporary table original_context_actions on commit drop as
select x.id,x.status,x.result,x.updated_at,x.decided_by from private.agent_actions x join context_fixture f on f.action_id=x.id;

select is(jsonb_array_length(private.creative_legacy_reviews(5,array['caremetric-intel'])),4,
  'Only own unchanged contextless figure-mismatch blocks qualify; ordinary weak and defective blocks do not');
select ok((select bool_and(x->>'status'='blocked' and (x->>'legacyRecovery')::boolean
  and x->'compliance'=f.blocked and x->'previousCompliance'=f.original and x->>'actionId'=f.action_id::text)
  from jsonb_array_elements(private.creative_legacy_reviews(5,array['caremetric-intel'])) x join context_fixture f on f.id=(x->>'id')::uuid),
  'Recovery reports actual blocked state and immutable original provenance without rewinding either');
select ok((select (private.creative_legacy_review_defer(id,action_id,reviewed_at,encode(sha256(png),'hex'),'layout_context_unavailable')->>'deferred')::boolean
  from context_fixture where name='pass'),'An eligible recovery can defer without rewriting its source evidence');
select is((select private.creative_legacy_review_finish(id,action_id,reviewed_at,encode(sha256(png),'hex'),passed#-'{review,contextVersion}')->>'reason'
  from context_fixture where name='pass'),'review_context_required','A contextless old worker cannot persist another vision decision');
select is((select private.creative_legacy_review_finish(id,action_id,reviewed_at,encode(sha256(png),'hex'),blocked)->>'reason'
  from context_fixture where name='pass'),'review_context_required','A contextless vision-only block is also refused safely');
select is((select private.creative_legacy_review_finish(id,action_id,reviewed_at,encode(sha256(png),'hex'),jsonb_set(passed,'{review,fileSha256}',to_jsonb(repeat('0',64))))->>'reason'
  from context_fixture where name='pass'),'review_context_required','The prompt evidence must identify the exact reviewed image');
select is((select private.creative_legacy_review_finish(id,action_id,reviewed_at,encode(sha256(png),'hex'),passed)->>'reason'
  from context_fixture where name='score_two'),'changed','A previously weak image cannot enter recovery');
select is((select private.creative_legacy_review_finish(id,action_id,reviewed_at,encode(sha256(png),'hex'),passed)->>'reason'
  from context_fixture where name='unrelated'),'changed','An unrelated blocked image without a matching source audit stays blocked');
select is((select private.creative_legacy_review_finish(id,action_id,reviewed_at,encode(sha256(png),'hex'),passed)->>'reason'
  from context_fixture where name='owner_decided'),'changed','An owner decision is never reinterpreted as the system defect');
update private.creative_assets a set updated_at=now() from context_fixture f where f.name='stale' and a.id=f.id;
select is((select private.creative_legacy_review_finish(id,action_id,reviewed_at,encode(sha256(png),'hex'),passed)->>'reason'
  from context_fixture where name='stale'),'changed','A changed asset no longer matches its source audit snapshot');
select is((select private.creative_legacy_review_finish(id,action_id,reviewed_at,encode(sha256(png),'hex'),passed)->>'status'
  from context_fixture where name='pass'),'ready','A fresh corrected passing review returns only to the normal proposal queue');
select ok((select a.status='ready' and a.action_id is null and a.public_token is null and a.approved_at is null
  from context_fixture f join private.creative_assets a on a.id=f.id where f.name='pass'),'Recovery neither approves nor publishes the image');
select is((select private.creative_legacy_review_finish(id,action_id,reviewed_at,encode(sha256(png),'hex'),
  jsonb_set(blocked,'{review}',(blocked->'review')||((passed->'review')-'defects')||jsonb_build_object('defects',blocked->'review'->'defects')))->>'status'
  from context_fixture where name='still_blocked'),'blocked','A figure mismatch confirmed with corrected context remains blocked');
select is((select private.creative_legacy_review_finish(id,action_id,reviewed_at,encode(sha256(png),'hex'),
  '{"version":"creative-compliance.5","verdict":"block","reasons":[{"rule":"offer_mismatch","level":"block","message":"The offer changed."}]}'::jsonb)->>'status'
  from context_fixture where name='coded_block'),'blocked','A current coded failure can block safely without paying for or inventing a vision review');
select is(jsonb_array_length(private.creative_legacy_reviews(5,array['caremetric-intel'])),0,
  'A corrected-context result is never rechecked repeatedly');
select is((select count(*)::int from private.audit_events e join context_fixture f on e.entity_id=f.id
  where e.action='creative.legacy_context_rechecked'),3,'Each completed recovery has a separate new audit record');
select is((select count(*)::int from private.audit_events e join context_fixture f on e.entity_id=f.id
  where e.action='creative.legacy_rechecked'),9,'Original source audit records are unchanged');
select ok(not exists(select 1 from original_context_actions o join private.agent_actions x on x.id=o.id
  where (x.status,x.result,x.updated_at,x.decided_by) is distinct from (o.status,o.result,o.updated_at,o.decided_by)),
  'Original rejected actions and their complete original evidence remain immutable');
select ok((select bool_and(a.status='blocked') from context_fixture f join private.creative_assets a on a.id=f.id
  where f.name in ('score_two','unrelated','already_corrected','other_defect','wrong_hash','owner_decided','stale')),
  'All excluded source records remain blocked');
select ok((select bool_and(f.bytes=c.png) from context_fixture c join private.creative_files f on f.asset_id=c.id),
  'Recovery never changes the original artwork bytes');

-- Six pending legacy images exercise the bounded batch: five bad local renders cannot monopolize it.
create temporary table defer_fixture on commit drop as
select n,gen_random_uuid() as id,gen_random_uuid() as action_id,gen_random_uuid() as brief_id,
  decode('89504e470d0a1a0a0000000d494844520000043800000438' || repeat('00',30),'hex') as png,
  now()-interval '1 day' as updated_at,
  '{"version":"creative-compliance.4","verdict":"warn","reasons":[{"rule":"platform","level":"warn"}]}'::jsonb as original
from generate_series(1,6) n;
insert into private.creative_briefs(id,product,goal,audience,platforms,formats,source,status,request_key)
select brief_id,'caremetric-intel','Test fair retries','Healthcare executives',array['meta'],array['static'],
  'social.plan','done','test:legacy-defer:'||id from defer_fixture;
insert into private.agent_actions(id,agent_key,kind,target_kind,target_id,preview,input,status,expires_at,updated_at)
select action_id,'creative_director','creative.asset_review','creative_asset',id::text,'Pending legacy review','{}','proposed',
  now()+interval '1 day',updated_at from defer_fixture;
insert into private.creative_assets(id,brief_id,product,platform,placement,kind,layout,width,height,variant_label,hook_type,
  headline,status,provider,compliance,action_id,content_type,file_bytes,updated_at,created_at)
select id,brief_id,'caremetric-intel','meta','meta.feed_square','static','headline',1080,1080,'defer-'||n,'proof','Test creative',
  'proposed','internal',original,action_id,'image/png',octet_length(png),updated_at,now()-interval '2 days'+n*interval '1 second' from defer_fixture;
insert into private.creative_files(product,kind,asset_id,content_type,bytes,sha256)
select 'caremetric-intel','asset',id,'image/png',png,encode(sha256(png),'hex') from defer_fixture;
create temporary table defer_originals on commit drop as
select f.id,to_jsonb(a) as asset,to_jsonb(x) as action,to_jsonb(b) as brief,to_jsonb(file) as file
from defer_fixture f join private.creative_assets a on a.id=f.id join private.agent_actions x on x.id=f.action_id
  join private.creative_briefs b on b.id=f.brief_id join private.creative_files file on file.asset_id=f.id;
select is(jsonb_array_length(private.creative_legacy_reviews(5,array['caremetric-intel'])),5,'The initial read still honors its five-image bound');
select ok((select bool_and((private.creative_legacy_review_defer(id,action_id,updated_at,encode(sha256(png),'hex'),
  'layout_context_changed')->>'deferred')::boolean) from defer_fixture where n<=5),'Five asset-specific failures receive bounded deferrals');
select is(private.creative_legacy_reviews(5,array['caremetric-intel'])->0->>'id',(select id::text from defer_fixture where n=6),
  'The sixth image becomes reachable on the next read');
select is(jsonb_array_length(private.creative_legacy_reviews(5,array['caremetric-intel'])),1,'The unchanged five snapshots remain in their cooldown');
select ok((select (private.creative_legacy_review_defer(id,action_id,updated_at,encode(sha256(png),'hex'),'file_unavailable')->>'alreadyDeferred')::boolean
  from defer_fixture where n=1) and (select count(*)=5 from private.audit_events e join defer_fixture f on f.id=e.entity_id
    where e.action='creative.legacy_deferred'),'Duplicate deferrals are idempotent within the same cooldown');
select ok(not exists(select 1 from defer_originals o join private.creative_assets a on a.id=o.id
  join private.agent_actions x on x.id=a.action_id join private.creative_briefs b on b.id=a.brief_id
  join private.creative_files f on f.asset_id=a.id where (to_jsonb(a),to_jsonb(x),to_jsonb(b),to_jsonb(f))
    is distinct from (o.asset,o.action,o.brief,o.file)), 'Deferring leaves complete asset, action, brief and artwork records unchanged');
select throws_ok(format('select private.creative_legacy_review_defer(%L,%L,%L,%L,%L)',id,action_id,updated_at,encode(sha256(png),'hex'),'budget_exhausted'),
  '22023','An unchanged legacy creative snapshot and an asset-specific retry reason are required.',
  'Shared model and budget failures cannot create asset deferrals') from defer_fixture where n=6;
select is((select private.creative_legacy_review_defer(id,action_id,updated_at+interval '1 second',encode(sha256(png),'hex'),'file_changed')->>'reason'
  from defer_fixture where n=6),'changed','A stale snapshot cannot defer current work');
select is((select private.creative_legacy_review_defer(id,action_id,updated_at,repeat('0',64),'file_changed')->>'reason'
  from defer_fixture where n=6),'changed','A different file hash cannot defer current work');
update private.hub_settings set value='false' where key='creative.vision_review';
select is((select private.creative_legacy_review_defer(id,action_id,updated_at,encode(sha256(png),'hex'),'file_changed')->>'reason'
  from defer_fixture where n=6),'automation_changed','Deferral honors the current vision and automation policy');
update private.hub_settings set value='true' where key='creative.vision_review';
-- Backdate only synthetic test audit rows to exercise elapsed cooldown and retry ordering.
update private.audit_events e set created_at=now()-interval '40 minutes'+f.n*interval '1 minute'
  from defer_fixture f where e.entity_id=f.id and e.action='creative.legacy_deferred';
select is(private.creative_legacy_reviews(5,array['caremetric-intel'])->0->>'id',(select id::text from defer_fixture where n=6),
  'Untouched work stays first even after every older failure has left cooldown');
select is(private.creative_legacy_reviews(5,array['caremetric-intel'])->1->>'id',(select id::text from defer_fixture where n=1),
  'Expired retries rotate by oldest matching deferral after untouched work');
select ok((select bool_and((private.creative_legacy_review_defer(id,action_id,updated_at,encode(sha256(png),'hex'),
  'file_unavailable')->>'deferred')::boolean) from defer_fixture),'Expired snapshots can receive another bounded retry');
update private.creative_assets a set updated_at=a.updated_at+interval '1 second' from defer_fixture f where f.n=1 and a.id=f.id;
select is(private.creative_legacy_reviews(5,array['caremetric-intel'])->0->>'id',(select id::text from defer_fixture where n=1),
  'A new asset snapshot is immediately eligible despite its old deferral');
update private.creative_files file set bytes=set_byte(file.bytes,30,1),sha256=encode(sha256(set_byte(file.bytes,30,1)),'hex')
  from defer_fixture f where f.n=2 and file.asset_id=f.id;
select ok(exists(select 1 from jsonb_array_elements(private.creative_legacy_reviews(5,array['caremetric-intel'])) item
  join defer_fixture f on f.id::text=item->>'id' where f.n=2),'Changed artwork with a valid new hash is immediately eligible');
select ok(not exists(select 1 from private.audit_events e join defer_fixture f on f.id=e.entity_id
  where e.action in ('creative.legacy_rechecked','creative.legacy_context_rechecked')),
  'Deferral audits never manufacture completed reviews or source provenance');

select * from finish();
rollback;
