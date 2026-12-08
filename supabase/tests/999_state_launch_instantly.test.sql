begin;
select plan(16);

-- Instantly's people search for the facilities Hunter could not place (20261208020000_state_launch_instantly.sql, owner 2026-12-08).
select is((select kind from private.hub_settings where key = 'outreach.instantly_lookups_per_month'), 'number',
  'Most Instantly email lookups a month is a number setting');
select ok(hub.get_backend_contract() -> 'features' ? 'platform.agents.state-launch-instantly.v1', 'The people search is declared');
select ok(has_function_privilege('hub_app_server', 'private.state_launch_instantly_used()', 'execute')
  and has_function_privilege('hub_app_server', 'private.state_launch_return_misses(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.state_launch_instantly_used()', 'execute')
  and not has_function_privilege('authenticated', 'private.state_launch_return_misses(uuid)', 'execute')
  and not has_function_privilege('service_role', 'private.state_launch_return_misses(uuid)', 'execute')
  and not has_function_privilege('anon', 'private.state_launch_return_misses(uuid)', 'execute'),
  'Only the Hub server counts the lookups and puts facilities back');
select ok(position('authorize_app_command' in pg_get_functiondef('hub.state_launch_instantly(uuid)'::regprocedure)) > 0
  and not has_function_privilege('anon', 'hub.state_launch_instantly(uuid)', 'execute')
  and not has_function_privilege('service_role', 'hub.state_launch_instantly(uuid)', 'execute'),
  'Find people with Instantly needs the owner');

-- Stub only the identity guards (as 999_intel_organic_release does); the rollback restores them.
create or replace function private.require_hub_app_server() returns void language plpgsql stable set search_path = '' as $$ begin return; end; $$;
create or replace function hub.authorize_app_command() returns jsonb
language sql stable set search_path = '' as $$ select '{"user_id":"09990003-0000-4000-8000-000000000001"}'::jsonb $$;
insert into auth.users (id, email, is_anonymous) values ('09990003-0000-4000-8000-000000000001', 'launch-owner@test.invalid', false);
delete from private.state_launch_targets;
delete from private.state_launches;

-- Pennsylvania's assisted living, launched with one person; Hunter missed two homes, and Instantly already missed a third.
insert into private.state_launches (id, state, status, stage, campaigns, progress, launched_at)
values ('09990003-0000-4000-8000-0000000000aa', 'PA', 'launched', 'done',
  '{"residential": {"id": "f2845b2e-27da-4783-9444-2d084a856245", "name": "Pennsylvania – Assisted living", "leads": 1, "started": true}}',
  '{"passSearches": 120, "found": 1, "notFound": 3}', '2026-12-08 01:49:01+00');
insert into private.state_launch_targets (launch_id, ccn, setting, name, segment, status, note) values
  ('09990003-0000-4000-8000-0000000000aa', 'L0000000A1', 'assisted_living', 'Providence Place Of Pottsville', 'residential', 'not_found', 'no_domain'),
  ('09990003-0000-4000-8000-0000000000aa', 'L0000000A2', 'assisted_living', 'Columbia Cottage Hanover', 'residential', 'not_found', 'site_unreadable'),
  ('09990003-0000-4000-8000-0000000000aa', 'L0000000A3', 'assisted_living', 'Rosecrest Residence', 'residential', 'not_found', 'instantly_none'),
  ('09990003-0000-4000-8000-0000000000aa', 'L0000000A4', 'assisted_living', 'Brook Hollow', 'residential', 'held', 'same_operator');

-- One state at a time: not while another is open.
insert into private.state_launches (id, state, status, stage) values ('09990003-0000-4000-8000-0000000000bb', 'TX', 'building', 'contacts');
select throws_ok($$ select hub.state_launch_instantly('09990003-0000-4000-8000-0000000000aa') $$, '40001', null, 'Not while another state is open');
update private.state_launches set status = 'cancelled' where id = '09990003-0000-4000-8000-0000000000bb';

select is((hub.state_launch_instantly('09990003-0000-4000-8000-0000000000aa') ->> 'facilities')::integer, 2,
  'The two homes Hunter missed are to look up again');
select is((select array_agg(note order by ccn) from private.state_launch_targets where status = 'pending'), array['no_domain', 'site_unreadable'],
  'They keep Hunter''s note, so the server asks Instantly about them alone');
select is((select status from private.state_launch_targets where ccn = 'L0000000A3'), 'not_found', 'A home Instantly already missed is not asked about again');
select is((select status || '/' || stage || '/' || (progress ->> 'passSearches') from private.state_launches where id = '09990003-0000-4000-8000-0000000000aa'),
  'building/contacts/0', 'The launch is built again');
select ok(exists (select 1 from private.audit_events where action = 'growth.state_launch_instantly' and metadata ->> 'was' = 'launched'), 'It is audited');
select is((private.state_launch_pending('09990003-0000-4000-8000-0000000000aa', 10) -> 0 ->> 'note') is not null, true, 'The server reads each facility''s note');

-- Instantly finds one; the month's lookups run out before the other, which goes back as Hunter left it.
select ok(private.state_launch_target_save((select id from private.state_launch_targets where ccn = 'L0000000A1'),
  '{"status":"found","email":"pdoe@providenceplace.org","domain":"providenceplace.org","personName":"Pat Doe","source":"instantly_search","searches":0}'),
  'A person Instantly found is saved');
select is(private.state_launch_instantly_used(), 1, 'One lookup counts this month');
select is(private.state_launch_return_misses('09990003-0000-4000-8000-0000000000aa'), 1, 'The home not asked about goes back');
select is((select status || '/' || note from private.state_launch_targets where ccn = 'L0000000A2'), 'not_found/site_unreadable', 'With Hunter''s note');

-- Its people join the campaign already sending, and the state is launched again, on the day it was first launched.
select ok(private.state_launch_save('09990003-0000-4000-8000-0000000000aa', '{"status":"launched","stage":"done"}')
  and (select launched_at = '2026-12-08 01:49:01+00' from private.state_launches where id = '09990003-0000-4000-8000-0000000000aa'),
  'A launch built again goes back to launched, keeping its first launch day');

select * from finish();
rollback;
