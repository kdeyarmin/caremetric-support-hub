begin;
select plan(9);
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
select * from finish();
rollback;
