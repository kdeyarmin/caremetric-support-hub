begin;
select plan(4);

-- Customer emails greet the reader by first name (20261211010000_lifecycle_greeting_name.sql).
select ok(position('from private.leads l' in pg_get_functiondef('private.agent_lifecycle_begin_send(uuid,integer,text)'::regprocedure)) > 0
  and position('''name'', v_name' in pg_get_functiondef('private.agent_lifecycle_begin_send(uuid,integer,text)'::regprocedure)) > 0,
  'Beginning a customer email send hands over the sign-up name beside the address');
select ok(position('(l.kind = ''trial_signup'') desc' in pg_get_functiondef('private.agent_lifecycle_begin_send(uuid,integer,text)'::regprocedure)) > 0,
  'The name typed at the trial sign-up comes first');
-- The checks it held before still hold.
select ok(position('growth_internal_address' in pg_get_functiondef('private.agent_lifecycle_begin_send(uuid,integer,text)'::regprocedure)) > 0
  and position('email_suppressions' in pg_get_functiondef('private.agent_lifecycle_begin_send(uuid,integer,text)'::regprocedure)) > 0
  and pg_get_functiondef('private.agent_lifecycle_begin_send(uuid,integer,text)'::regprocedure) ~ 'from private\.agents where key = v_action\.agent_key for share',
  'Internal addresses, unsubscribes and a paused Account Manager still stop a send');
select ok(has_function_privilege('hub_app_server', 'private.agent_lifecycle_begin_send(uuid,integer,text)', 'execute')
  and not has_function_privilege('authenticated', 'private.agent_lifecycle_begin_send(uuid,integer,text)', 'execute')
  and not has_function_privilege('service_role', 'private.agent_lifecycle_begin_send(uuid,integer,text)', 'execute'),
  'Only the Hub server begins a customer email send');

select * from finish();
rollback;
