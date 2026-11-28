begin;
select plan(8);

-- The outreach guards (20261129110000_outreach_guards.sql; Phase 1 review of 2026-11-28): the check an approved answer to an Instantly
-- reply asks before it is sent, the webhook event matched to its campaign's launch, the report claim given back, the domains a launch
-- used, and the Marketing Manager's cold email stopping for a facility on do-not-contact.
select ok((hub.get_backend_contract() -> 'features') ? 'platform.agents.outreach-guards.v1', 'The reply guard is declared');
select ok(has_function_privilege('hub_app_server', 'private.outreach_email_stopped(text)', 'execute')
  and not has_function_privilege('authenticated', 'private.outreach_email_stopped(text)', 'execute')
  and not has_function_privilege('anon', 'private.outreach_email_stopped(text)', 'execute')
  and not has_function_privilege('service_role', 'private.outreach_email_stopped(text)', 'execute'), 'Only the Hub server asks the reply guard');
select throws_ok($$select private.outreach_email_stopped('a@b.org')$$, '42501', null, 'The guard answers only on the Hub server''s connection');
select ok((select bool_and(has_function_privilege('hub_app_server', f, 'execute') and not has_function_privilege('authenticated', f, 'execute')
    and not has_function_privilege('anon', f, 'execute'))
  from unnest(array['private.state_launch_event(text,text,text)', 'private.state_launch_report_release(uuid)', 'private.state_launch_used_domains(uuid)']) f)
  and position('x.campaign_id = p_campaign' in pg_get_functiondef('private.state_launch_event(text,text,text)'::regprocedure)) > 0,
  'The launch guards are the Hub server''s alone, and a webhook event is matched only within its campaign''s launch');
select ok(position($q$n.kind = 'ccn'$q$ in pg_get_functiondef('private.growth_outreach_stopped(uuid)'::regprocedure)) > 0,
  'The Marketing Manager''s cold email stops for a facility on the do-not-contact list');

-- Supabase's test admin is not a superuser and cannot change session authorization (as in 136_instantly_replies).
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;
insert into private.email_suppressions (email_hash) values (private.email_hash('gone@suppressed.example.org'));
insert into private.outreach_do_not_contact (kind, value, reason, source) values
  ('email_hash', private.email_hash('no@listed.example.org'), 'opted_out', 'test'),
  ('domain', 'blocked.example.org', 'opted_out', 'test');
select is(private.outreach_email_stopped(' Gone@Suppressed.example.org '), 'suppressed', 'A suppressed address is stopped, whatever its case or spaces');
select is(array[private.outreach_email_stopped('no@listed.example.org'), private.outreach_email_stopped('anyone@blocked.example.org')],
  array['do_not_contact', 'do_not_contact'], 'An address or a domain on do-not-contact is stopped');
select is(private.outreach_email_stopped('fine@clear.example.org'), null, 'An address on neither list may be emailed');

select * from finish();
rollback;
