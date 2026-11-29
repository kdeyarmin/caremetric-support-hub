begin;
select plan(4);

-- An SMS code once per session before owner commands (20261129135000_command_step_up.sql; owner decision, November 29, 2026).
select has_column('private', 'sms_sessions', 'stepped_up_at', 'A session records when it confirmed a text code');
select ok(position($q$session.auth_method is distinct from 'sms' and session.stepped_up_at is null$q$ in pg_get_functiondef('hub.authorize_app_command()'::regprocedure)) > 0
    and position('P4031' in pg_get_functiondef('hub.authorize_app_command()'::regprocedure)) > 0,
  'A password session that has not confirmed a text code is refused a command');
select is((select count(*)::integer from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'hub' and p.proname in ('create_email_campaign', 'save_email_campaign', 'add_email_audience_page', 'cancel_email_campaign',
      'import_communications', 'save_phone_number')
      and position('hub.authorize_app_command()' in pg_get_functiondef(p.oid)) > 0
      and position('hub.authorize_app_admin()' in pg_get_functiondef(p.oid)) > 0), 6,
  'The six owner writes take the command gate, and keep the admin check their contracts read');
select ok(not has_column_privilege('authenticated', 'private.sms_sessions', 'stepped_up_at', 'UPDATE'),
  'A signed-in user cannot mark their own session confirmed');

select * from finish();
rollback;
