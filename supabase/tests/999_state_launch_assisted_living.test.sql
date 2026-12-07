begin;
select plan(8);

-- Assisted living homes in state launches (20261207020000_state_launch_assisted_living.sql, owner 2026-12-06).
select ok(has_function_privilege('hub_app_server', 'private.state_launch_covered(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.state_launch_covered(uuid)', 'execute')
  and not has_function_privilege('service_role', 'private.state_launch_covered(uuid)', 'execute')
  and not has_function_privilege('anon', 'private.state_launch_covered(uuid)', 'execute'),
  'Only the Hub server reads what earlier launches of a state covered');
select ok(position('require_hub_app_server' in pg_get_functiondef('private.state_launch_covered(uuid)'::regprocedure)) > 0,
  'Reading what a state covered requires the Hub server''s connection');

-- Stub only the session-user guard (as 115 does); the rollback restores it.
create or replace function private.require_hub_app_server() returns void language plpgsql stable set search_path = '' as $$ begin return; end; $$;
delete from private.state_launch_targets;
delete from private.state_launches;

-- Pennsylvania, built by hand with its five campaigns and launched; chosen again, it is open and building.
insert into private.state_launches (state, status, stage, campaigns, launched_at)
values ('PA', 'launched', 'done', '{"agency": {"id": "f00275f1-631f-4b7f-94e2-c121f78014a8"}, "snf": {"id": "d1dead79-7e80-44dd-850c-6c06fdb4732a"}}', now());
insert into private.state_launches (state, status, stage) values ('PA', 'building', 'gather');
insert into private.state_launches (state, status, stage, campaigns) values ('OH', 'cancelled', 'done', '{"residential": {"id": "x"}}');

select is(private.state_launch_covered((select id from private.state_launches where state = 'PA' and status = 'building')),
  '["agency", "snf"]'::jsonb, 'A state chosen again knows the campaigns its launched launch built');
select is(private.state_launch_covered((select id from private.state_launches where state = 'OH')), '[]'::jsonb,
  'A launch of another state, or one cancelled, covers nothing');

-- The new kinds and their campaign are accepted.
select lives_ok($$
  insert into private.state_launch_targets (launch_id, ccn, setting, name, segment)
  select id, 'L0000000A1', 'personal_care', 'Maple Ridge Personal Care Home', 'residential' from private.state_launches where state = 'PA' and status = 'building';
  insert into private.state_launch_targets (launch_id, ccn, setting, name, segment)
  select id, 'L0000000B2', 'assisted_living', 'Brook Hollow Assisted Living', 'residential' from private.state_launches where state = 'PA' and status = 'building'
$$, 'A personal care home and an assisted living home are launch facilities, in the residential campaign');
select throws_ok($$
  insert into private.state_launch_targets (launch_id, ccn, setting, name, segment)
  select id, 'L0000000C3', 'adult_day', 'Sunrise Adult Day', 'residential' from private.state_launches where state = 'PA' and status = 'building'
$$, '23514', null, 'Any other kind is refused');

-- Every kind gets its turn: one of each kind before a second of any, after the chains and the owner's local nursing homes.
insert into private.state_launch_targets (launch_id, ccn, setting, name, segment, size)
select l.id, v.ccn, v.setting, v.name, v.segment, v.size from private.state_launches l
cross join (values ('395001', 'nursing_home', 'Alpha Nursing', 'snf', 40), ('395002', 'nursing_home', 'Beta Nursing', 'snf', 50),
  ('395003', 'nursing_home', 'Gamma Nursing', 'snf', 60), ('397001', 'home_health', 'Delta Home Health', 'agency', 100),
  ('395004', 'nursing_home', 'Epsilon Care', 'chain', 300)) v(ccn, setting, name, segment, size)
where l.state = 'PA' and l.status = 'building';

select is((select jsonb_agg(p ->> 'setting') from jsonb_array_elements(private.state_launch_pending(
    (select id from private.state_launches where state = 'PA' and status = 'building'), 5)) p),
  '["nursing_home", "assisted_living", "home_health", "nursing_home", "personal_care"]'::jsonb,
  'The chain first, then one of each kind in turn');
select is((select jsonb_agg(p ->> 'name') from jsonb_array_elements(private.state_launch_pending(
    (select id from private.state_launches where state = 'PA' and status = 'building'), 7)) p) -> 6,
  '"Gamma Nursing"'::jsonb, 'Within a kind, smaller ones first');

select * from finish();
rollback;
