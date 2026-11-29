begin;
select plan(3);

-- Bulk email puts back what it claimed and didn't try when the email service refuses everything (20261129121000_bulk_email_release.sql).
select ok((hub.get_backend_contract() -> 'features') ? 'support.bulk-email-release.v1', 'Putting back claimed bulk email is declared');
select ok(has_function_privilege('hub_app_server', 'private.release_email_recipients(uuid[])', 'execute')
  and not has_function_privilege('authenticated', 'private.release_email_recipients(uuid[])', 'execute')
  and not has_function_privilege('anon', 'private.release_email_recipients(uuid[])', 'execute')
  and not has_function_privilege('service_role', 'private.release_email_recipients(uuid[])', 'execute'), 'Only the Hub server puts messages back');
select throws_ok($$select private.release_email_recipients(array[gen_random_uuid()])$$, '42501', null,
  'It runs only on the Hub server''s own connection');

select * from finish();
rollback;
