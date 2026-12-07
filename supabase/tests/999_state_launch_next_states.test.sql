begin;
select plan(11);

-- Settings → Customer growth → States to build next (20261207010000_state_launch_next_states.sql, owner 2026-12-06).
select is((select kind from private.hub_settings where key = 'outreach.next_states'), 'list', 'States to build next is a list setting');
select is((select kind from private.hub_settings where key = 'outreach.auto_next_state'), 'flag', 'Build the next state on its own is a flag setting');
select ok(has_function_privilege('hub_app_server', 'private.state_launch_auto_request(jsonb, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'private.state_launch_auto_request(jsonb, jsonb)', 'execute')
  and not has_function_privilege('service_role', 'private.state_launch_auto_request(jsonb, jsonb)', 'execute')
  and not has_function_privilege('anon', 'private.state_launch_auto_request(jsonb, jsonb)', 'execute'),
  'Only the Hub server queues the next state on its own');

-- Stub only the session-user guard (as 115 does); the rollback restores it.
create or replace function private.require_hub_app_server() returns void language plpgsql stable set search_path = '' as $$ begin return; end; $$;
-- A clean slate of launches inside the test, with Pennsylvania launched as in production.
delete from private.state_launch_targets;
delete from private.state_launches;
insert into private.state_launches (state, status, stage, launched_at) values ('PA', 'launched', 'done', now());

update private.hub_settings set value = 'false'::jsonb where key = 'outreach.instantly';
select is(private.state_launch_auto_request('["TX","FL"]', '["TX","FL"]'), '{"off": true}'::jsonb, 'Nothing is queued while state launches are off');
update private.hub_settings set value = 'true'::jsonb where key = 'outreach.instantly';
-- The owner's switch, turned off, stops it; not set is the server's default (on).
update private.hub_settings set value = 'false'::jsonb where key = 'outreach.auto_next_state';
select is(private.state_launch_auto_request('["TX","FL"]', '["TX","FL"]'), '{"off": true}'::jsonb, 'Nothing is queued once the owner turns the switch off');
update private.hub_settings set value = null where key = 'outreach.auto_next_state';

-- Texas is listed first but Intel has not verified it: Florida, the next verified state, is queued, and the request is audited as automatic.
select is((private.state_launch_auto_request('["TX","FL","CA"]', '["CA","FL"]') ->> 'state'), 'FL', 'The first listed state Intel verified is queued, in the list''s order');
select is((select status from private.state_launches where state = 'FL'), 'queued', 'The state is queued, to be built like one the owner chose');
select ok(exists (select 1 from private.audit_events where action = 'growth.state_launch_requested' and actor_id is null
  and metadata ->> 'state' = 'FL' and (metadata ->> 'auto')::boolean), 'The automatic request is audited as such');

select is(private.state_launch_auto_request('["TX","FL","CA"]', '["CA","FL"]'), '{"open": "FL"}'::jsonb, 'One state at a time: nothing more while Florida is open');

-- Florida is cancelled by the owner: it is never queued again on its own, and Pennsylvania (launched) is skipped too.
update private.state_launches set status = 'cancelled', cancelled_at = now() where state = 'FL';
select is((private.state_launch_auto_request('["PA","FL","CA"]', '["PA","FL","CA"]') ->> 'state'), 'CA', 'A state that already had a launch is skipped');
update private.state_launches set status = 'launched', launched_at = now() where state = 'CA';
select is(private.state_launch_auto_request('["PA","FL","CA"]', '["PA","FL","CA"]'), '{"left": 0}'::jsonb, 'Every listed state had a launch: nothing is left');

select * from finish();
rollback;
