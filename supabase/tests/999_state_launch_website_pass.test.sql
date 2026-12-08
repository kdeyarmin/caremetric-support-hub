begin;
select plan(10);

-- The website pass (20261208180000_state_launch_website_pass.sql).
select is((select kind from private.hub_settings where key = 'outreach.website_pass'), 'flag', 'The website pass is a flag setting');
select ok(has_function_privilege('hub_app_server', 'private.state_launch_website_open()', 'execute')
  and not has_function_privilege('authenticated', 'private.state_launch_website_queue(uuid, boolean)', 'execute')
  and not has_function_privilege('anon', 'private.state_launch_website_open()', 'execute'),
  'Only the Hub server opens the pass on its own');
select ok(position('authorize_app_command' in pg_get_functiondef('hub.state_launch_websites(uuid)'::regprocedure)) > 0
  and not has_function_privilege('anon', 'hub.state_launch_websites(uuid)', 'execute'),
  'Look up websites needs the owner');

create or replace function private.require_hub_app_server() returns void language plpgsql stable set search_path = '' as $$ begin return; end; $$;
create or replace function hub.authorize_app_command() returns jsonb
language sql stable set search_path = '' as $$ select '{"user_id":"09990018-0000-4000-8000-000000000001"}'::jsonb $$;
insert into auth.users (id, email, is_anonymous) values ('09990018-0000-4000-8000-000000000001', 'website-pass@test.invalid', false);
delete from private.state_launch_targets;
delete from private.state_launches;

insert into private.state_launches (id, state, status, stage, launched_at) values
  ('09990018-0000-4000-8000-0000000000aa', 'TX', 'launched', 'done', '2026-12-07 12:00:00+00'),
  ('09990018-0000-4000-8000-0000000000bb', 'FL', 'launched', 'done', '2026-12-07 18:00:00+00');
insert into private.state_launch_targets (launch_id, ccn, setting, name, segment, chain_name, chain_size, status, note) values
  ('09990018-0000-4000-8000-0000000000aa', '450001', 'nursing_home', 'Life Care Center', 'chain', 'Life Care', 30, 'held', 'same_chain'),
  ('09990018-0000-4000-8000-0000000000aa', '450002', 'home_health', 'Valley Home Health', 'agency', null, null, 'not_found', 'no_domain'),
  ('09990018-0000-4000-8000-0000000000aa', '450003', 'home_health', 'Kept Agency', 'agency', null, null, 'added', null),
  ('09990018-0000-4000-8000-0000000000aa', '450004', 'home_health', 'No Title Home Health', 'agency', null, null, 'not_found', 'no_person'),
  ('09990018-0000-4000-8000-0000000000aa', '450005', 'home_health', 'Low Yield Agency', 'agency', null, null, 'held', 'hunter_low_yield'),
  ('09990018-0000-4000-8000-0000000000bb', '100001', 'assisted_living', 'Quiet Pines', 'residential', null, null, 'not_found', 'no_domain');

select is((private.state_launch_website_open() ->> 'state'), 'TX', 'The oldest launched state is opened');
select is((select segment || '/' || note from private.state_launch_targets where ccn = '450001'), 'snf/website_pass',
  'A chain building left out is looked up as its own nursing home');
select is((select status from private.state_launch_targets where ccn = '450003'), 'added', 'A person already in a campaign stays');
select is((select status || '/' || note from private.state_launch_targets where ccn = '450004'), 'pending/website_pass',
  'A facility whose website named nobody who decides is looked up again');
select is((select status || '/' || note from private.state_launch_targets where ccn = '450005'), 'held/hunter_low_yield',
  'A state where Hunter finds almost no one stays held');
select is(private.state_launch_website_open(), null, 'Nothing else opens while that state is being built');

update private.state_launches set status = 'launched', stage = 'done' where id = '09990018-0000-4000-8000-0000000000aa';
update private.state_launch_targets set status = 'not_found', note = 'site_found', domain = 'valley.example' where ccn = '450002';
select hub.state_launch_websites('09990018-0000-4000-8000-0000000000aa');
select is((select status || '/' || note from private.state_launch_targets where ccn = '450002'), 'pending/site_found',
  'Look up websites again keeps a saved domain for Hunter');

select * from finish();
rollback;
