begin;
select plan(4);

-- Sign-in records are kept only as long as something reads them (20261129134000_signin_cleanup.sql; Phase 1 review, batch 5).
select ok(exists (select 1 from pg_index where indrelid = 'private.sms_challenges'::regclass
    and indexrelid = 'private.sms_challenge_created'::regclass and indkey::text = (select attnum::text from pg_attribute
      where attrelid = 'private.sms_challenges'::regclass and attname = 'created_at')),
  'The SMS limiter''s window is served by an index on created_at');
select ok((select p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false) from pg_proc p where p.oid = 'private.signin_cleanup()'::regprocedure),
  'The cleanup is a security definer with a pinned empty search path');
select ok(has_function_privilege('hub_app_server', 'private.signin_cleanup()', 'execute')
  and not bool_or(has_function_privilege(role_name, 'private.signin_cleanup()', 'execute')),
  'Only the Hub server runs it')
from unnest(array['public', 'anon', 'authenticated', 'service_role']) role_name;
select throws_ok('select private.signin_cleanup()', '42501', 'Application server required.', 'Every other session user is refused');

select * from finish();
rollback;
