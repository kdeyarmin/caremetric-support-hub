begin;
select plan(2);

-- The end-of-day picture of state launches (20261208210000_state_launch_picture.sql).
select ok(has_function_privilege('hub_app_server', 'private.state_launch_picture()', 'execute')
  and not has_function_privilege('authenticated', 'private.state_launch_picture()', 'execute')
  and not has_function_privilege('anon', 'private.state_launch_picture()', 'execute'),
  'Only the Hub server reads the state-launch picture');
select ok(position('require_hub_app_server' in pg_get_functiondef('private.state_launch_picture()'::regprocedure)) > 0,
  'The picture checks it is the Hub server');

select * from finish();
rollback;
