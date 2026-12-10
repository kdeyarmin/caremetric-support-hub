begin;
select plan(5);

-- The end-of-day picture by state (20261210190000_state_launch_picture_states.sql).
select ok(has_function_privilege('hub_app_server', 'private.state_launch_picture()', 'execute')
  and not has_function_privilege('authenticated', 'private.state_launch_picture()', 'execute')
  and not has_function_privilege('anon', 'private.state_launch_picture()', 'execute'),
  'Only the Hub server reads the state-launch picture');

create or replace function private.require_hub_app_server() returns void language plpgsql stable set search_path = '' as $$ begin return; end; $$;
delete from private.state_launch_targets;
delete from private.state_launches;

-- Pennsylvania's first batch from before the team recorded each person (no targets), a later one with a person recorded, and a ready
-- batch whose agencies campaign was started and whose chains campaign was not.
insert into private.state_launches (id, state, status, stage, launched_at, summary, campaigns, created_at) values
  ('09990020-0000-4000-8000-0000000000aa', 'PA', 'launched', 'done', now() - interval '12 days', '{"leads": 573}',
   '{"agency": {"id": "f00275f1-631f-4b7f-94e2-c121f78014a8", "leads": 266, "started": true}, "snf": {"id": "d1dead79-7e80-44dd-850c-6c06fdb4732a", "leads": 216, "started": true}}',
   now() - interval '12 days'),
  ('09990020-0000-4000-8000-0000000000bb', 'PA', 'launched', 'done', now() - interval '2 days', '{"leads": 5}',
   '{"residential": {"id": "f2845b2e-27da-4783-9444-2d084a856245", "leads": 5, "started": true}}', now() - interval '2 days'),
  ('09990020-0000-4000-8000-0000000000cc', 'PA', 'ready', 'done', null, '{"leads": 7}',
   '{"agency": {"id": "d3aa243f-c4d0-4421-92d6-7234dd4dbf61", "leads": 3, "started": true}, "chain": {"id": "245a6e8d-2c09-4137-9f94-e2266ba364cf", "leads": 1}, "bad": {"id": "not an id", "started": true}}',
   now() - interval '1 day');
insert into private.state_launch_targets (launch_id, ccn, setting, name, segment, status, domain)
values ('09990020-0000-4000-8000-0000000000bb', '397001', 'home_health', 'Picture fixture', 'agency', 'added', 'picture-fixture.example.org');

select is((select x -> 'campaignIds' from jsonb_array_elements(private.state_launch_picture()) x where x ->> 'status' = 'launched' and (x ->> 'leads')::int = 573),
  '["f00275f1-631f-4b7f-94e2-c121f78014a8", "d1dead79-7e80-44dd-850c-6c06fdb4732a"]'::jsonb,
  'A launch gives the Instantly campaigns it started');
select is((select x -> 'campaignIds' from jsonb_array_elements(private.state_launch_picture()) x where x ->> 'status' = 'ready'),
  '["d3aa243f-c4d0-4421-92d6-7234dd4dbf61"]'::jsonb,
  'A ready batch gives only its started campaigns, and nothing that is not a campaign id');
select is((select string_agg(x ->> 'tracked', ',' order by (x ->> 'leads')::int) from jsonb_array_elements(private.state_launch_picture()) x where x ->> 'status' = 'launched'),
  'true,false', 'A launch says whether the team recorded the people it added');
select ok(position('autoWaiting' in pg_get_functiondef('private.state_launch_picture()'::regprocedure)) > 0
  and position('limit 40' in pg_get_functiondef('private.state_launch_picture()'::regprocedure)) > 0,
  'The picture still says why a batch waits, and lists up to 40 launches');

select * from finish();
rollback;
