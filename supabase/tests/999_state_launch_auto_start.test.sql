begin;
select plan(17);

-- Later batches in a state already launched start on their own (20261210110000_state_launch_auto_start.sql; owner, 2026-12-09).
select ok(has_function_privilege('hub_app_server', 'private.state_launch_auto_candidate()', 'execute')
  and has_function_privilege('hub_app_server', 'private.state_launch_auto_start(uuid, text)', 'execute')
  and not has_function_privilege('authenticated', 'private.state_launch_auto_start(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'private.state_launch_auto_candidate()', 'execute'),
  'Only the Hub server starts a batch on its own');
select ok(not has_function_privilege('hub_app_server', 'private.state_launch_owner_launched(text)', 'execute')
  and not has_function_privilege('authenticated', 'private.state_launch_owner_launched(text)', 'execute'),
  'The rule is read only inside the functions that use it');
select throws_ok($$select private.state_launch_auto_start('09990019-0000-4000-8000-0000000000aa')$$, '42501', null,
  'A batch is started only on the Hub server''s connection');

create or replace function private.require_hub_app_server() returns void language plpgsql stable set search_path = '' as $$ begin return; end; $$;
update private.hub_settings set value = 'true'::jsonb where key = 'outreach.instantly';
delete from private.state_launch_targets;
delete from private.state_launches;

-- Texas was launched on the owner's word, recorded by an operator (no approver on the row, as from December 5 to 8); Nevada reached
-- launched without any approval on record.
insert into private.state_launches (id, state, status, stage, launched_at, campaigns) values
  ('09990019-0000-4000-8000-0000000000aa', 'TX', 'launched', 'done', '2026-12-07 16:33:00+00',
   '{"agency": {"id": "01a22025-ddd5-70e2-97ec-decc9bca9484", "name": "Texas – agencies", "leads": 40, "started": true}}'),
  ('09990019-0000-4000-8000-0000000000cc', 'NV', 'launched', 'done', '2026-12-08 10:00:00+00', '{}');
insert into private.audit_events (actor_id, action, entity_type, entity_id, metadata)
values (null, 'growth.state_launch_approved', 'state_launch', '09990019-0000-4000-8000-0000000000aa', '{"via": "operator", "state": "TX"}');
-- Texas chosen again: its assisted living homes, built and ready.
insert into private.state_launches (id, state, status, stage, ready_at, summary, campaigns) values
  ('09990019-0000-4000-8000-0000000000bb', 'TX', 'ready', 'done', now(), '{"leads": 12}',
   '{"residential": {"id": "01a22041-dcaa-750b-a51e-3c80d6742fbf", "name": "Texas – assisted living", "leads": 12}}');

select is(private.state_launch_auto_candidate() - 'waiting',
  '{"id": "09990019-0000-4000-8000-0000000000bb", "state": "TX", "leads": 12, "sending": ["01a22025-ddd5-70e2-97ec-decc9bca9484"]}'::jsonb,
  'The ready batch of a state the owner launched is offered, with the state''s campaigns already sending to check first');
select is(private.state_launch_auto_start('09990019-0000-4000-8000-0000000000bb', 'paused') ->> 'reason', 'paused',
  'A batch held back by a paused campaign is not started');
select is((select status || '/' || (progress ->> 'autoWaiting') from private.state_launches where id = '09990019-0000-4000-8000-0000000000bb'), 'ready/paused',
  'It stays ready, and why it waits is kept');
select ok((select (x ->> 'autoStart')::boolean and x ->> 'autoWaiting' = 'paused' and (x ->> 'waitingLeads')::integer = 12
  from jsonb_array_elements(private.state_launch_picture()) x where x ->> 'status' = 'ready'),
  'The end-of-day picture says it starts on its own and what it waits for');
select throws_ok($$select private.state_launch_auto_start('09990019-0000-4000-8000-0000000000bb', 'Paused!')$$, '22023', null,
  'A reason is one of the Hub''s own words');

select is(private.state_launch_auto_start('09990019-0000-4000-8000-0000000000bb'), '{"id": "09990019-0000-4000-8000-0000000000bb", "started": true, "status": "launching"}'::jsonb,
  'With nothing to wait for, the batch starts');
select is((select status || '/' || (progress ->> 'autoStarted') || '/' || coalesce(progress ->> 'autoWaiting', 'none') || '/' || coalesce(approved_by::text, 'none')
  from private.state_launches where id = '09990019-0000-4000-8000-0000000000bb'), 'launching/true/none/none',
  'It moves to launching as the Launch click would, with no approver recorded');
select is((select metadata ->> 'campaigns' from private.audit_events where action = 'growth.state_launch_auto_started'
  and entity_id = '09990019-0000-4000-8000-0000000000bb' and actor_id is null), '1', 'The start is audited, naming no person');
select is(private.state_launch_auto_start('09990019-0000-4000-8000-0000000000bb') ->> 'reason', 'not_ready', 'A batch already starting is not started twice');
select is(private.state_launch_auto_candidate(), null, 'Nothing else is offered');

-- A state never launched by the owner waits for his click.
update private.state_launches set status = 'launched', launched_at = now() where id = '09990019-0000-4000-8000-0000000000bb';
insert into private.state_launches (id, state, status, stage, ready_at, summary, campaigns) values
  ('09990019-0000-4000-8000-0000000000dd', 'NV', 'ready', 'done', now(), '{"leads": 5}',
   '{"snf": {"id": "01a22053-bc99-7100-b2a6-6290fcca0fdc", "name": "Nevada – nursing homes", "leads": 5}}');
select is(private.state_launch_auto_candidate(), null, 'A ready state with no launch the owner approved is not offered');
select is(private.state_launch_auto_start('09990019-0000-4000-8000-0000000000dd') ->> 'reason', 'new_state', 'and is not started');
select ok((select not (x ->> 'autoStart')::boolean from jsonb_array_elements(private.state_launch_picture()) x where x ->> 'state' = 'NV' and x ->> 'status' = 'ready'),
  'The picture keeps asking for its Launch click');

-- With "Build state launches in Instantly" off, nothing starts.
update private.state_launches set status = 'cancelled' where id = '09990019-0000-4000-8000-0000000000dd';
update private.state_launches set status = 'ready' where id = '09990019-0000-4000-8000-0000000000bb';
update private.hub_settings set value = 'false'::jsonb where key = 'outreach.instantly';
select is(private.state_launch_auto_start('09990019-0000-4000-8000-0000000000bb') ->> 'reason', 'switch_off', 'Nothing starts while the switch is off');

select * from finish();
rollback;
