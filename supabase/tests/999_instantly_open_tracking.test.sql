begin;
select plan(2);

-- Track opens in Instantly campaigns (20261208220000_instantly_open_tracking.sql).
select is((select kind from private.hub_settings where key = 'outreach.instantly_open_tracking'), 'flag',
  'Track opens in Instantly campaigns is a flag setting');
select ok(has_function_privilege('hub_app_server', 'private.state_launch_campaign_ids()', 'execute')
  and not has_function_privilege('authenticated', 'private.state_launch_campaign_ids()', 'execute')
  and not has_function_privilege('anon', 'private.state_launch_campaign_ids()', 'execute'),
  'Only the Hub server reads the campaigns it built');

select * from finish();
rollback;
