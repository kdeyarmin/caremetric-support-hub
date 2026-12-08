begin;
select plan(3);

-- Personal care homes and the fewest beds a home needs (20261208080000_state_launch_personal_care.sql, owner 2026-12-08).
select is((select kind from private.hub_settings where key = 'outreach.residential_min_beds'), 'number',
  'Fewest beds for a home to be looked up is a number setting');

delete from private.state_launch_targets;
delete from private.state_launches;
insert into private.state_launches (id, state, status, stage)
values ('09990004-0000-4000-8000-0000000000aa', 'PA', 'building', 'contacts');

select lives_ok($$
  insert into private.state_launch_targets (launch_id, ccn, setting, name, segment, status, size)
  values ('09990004-0000-4000-8000-0000000000aa', 'L0000000P1', 'personal_care', 'Maple Manor', 'personal_care', 'pending', 64)
$$, 'A personal care home goes in a campaign of its own');
select throws_ok($$
  insert into private.state_launch_targets (launch_id, ccn, setting, name, segment, status)
  values ('09990004-0000-4000-8000-0000000000aa', 'L0000000P2', 'personal_care', 'Oak House', 'homes', 'pending')
$$, '23514', null, 'No other campaign is accepted');

select * from finish();
rollback;
