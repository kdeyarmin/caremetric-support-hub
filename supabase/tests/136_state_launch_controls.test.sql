begin;
select plan(5);

-- State launch controls: the warm-up setting and the owner's pause and resume (20261128200000_state_launch_controls.sql).
select ok((hub.get_backend_contract() -> 'features') ? 'platform.agents.state-launch-controls.v1', 'The state launch controls are declared');
select ok(exists (select 1 from private.hub_settings where key = 'outreach.warmup_days' and kind = 'number' and value is null),
  'Days a mailbox warms up before Launch exists and keeps its default until the owner sets it');
select ok(not has_function_privilege('anon', 'hub.state_launch_campaign(uuid,text,text)', 'execute')
  and not has_function_privilege('service_role', 'hub.state_launch_campaign(uuid,text,text)', 'execute')
  and position('authorize_app_command' in pg_get_functiondef('hub.state_launch_campaign(uuid,text,text)'::regprocedure)) > 0,
  'Pausing or resuming a campaign needs the owner');
select ok(position('audit_events' in pg_get_functiondef('hub.state_launch_campaign(uuid,text,text)'::regprocedure)) > 0,
  'Each pause and resume is recorded');
select throws_ok($$select hub.state_launch_campaign((select id from private.state_launches where state = 'PA'), 'f00275f1-631f-4b7f-94e2-c121f78014a8', 'pause')$$,
  null, null, 'Nobody without an owner session can pause a campaign');

select * from finish();
rollback;
