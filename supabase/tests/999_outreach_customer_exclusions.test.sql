begin;
select plan(11);

-- Cold email never reaches customers, trial users or our own organizations (20261205170000_outreach_customer_exclusions.sql).
select ok((select bool_and(not has_function_privilege(r, f, 'execute'))
  from unnest(array['private.outreach_exclusions()', 'private.outreach_personal_domain(text)', 'private.outreach_sender_domain(text)']) f,
       unnest(array['anon', 'authenticated', 'service_role', 'hub_app_server']) r), 'The exclusion list is internal to the database');
select ok(position('private.outreach_exclusions()' in pg_get_functiondef('private.outreach_block_next(integer)'::regprocedure)) > 0
  and position('private.outreach_exclusions()' in pg_get_functiondef('private.state_launch_leads(uuid)'::regprocedure)) > 0
  -- The Marketing Manager's cold email asks one domain at a time (20261206020000_outreach_excluded_domain.sql).
  and position('private.outreach_excluded_domain(' in pg_get_functiondef('private.growth_outreach_stopped(uuid)'::regprocedure)) > 0,
  'Instantly''s blocklist, a state launch''s build and the Marketing Manager''s cold email all read it');
select ok(pg_get_constraintdef((select oid from pg_constraint where conrelid = 'private.instantly_blocks'::regclass and conname = 'instantly_blocks_reason_check'))
  like '%customer%internal%', 'Instantly''s blocklist records customers and our own organizations');

select is(array[private.outreach_personal_domain('gmail.com'), private.outreach_personal_domain('ptd.net'), private.outreach_personal_domain('roadrunner.rr.com'),
  private.outreach_personal_domain('customer-1.invalid'), private.outreach_personal_domain('valleyhospice.org')], array[true, true, true, true, false],
  'A mail service, an internet provider or a placeholder domain is never one business');

update private.hub_settings set value = '["kevin@sendingdomain.example.com"]'::jsonb where key = 'outreach.instantly_senders';
select ok(private.growth_internal_address('test@sendingdomain.example.com') and private.growth_internal_address('a@caremetricintel.com')
  and not private.growth_internal_address('someone@gmail.com') and not private.growth_internal_address('director@valleyhospice.example.org'),
  'A sending mailbox''s domain is ours; a mail service and a prospect are not');

-- A trial user's own address and business domain are excluded; a free mail domain never is.
create temporary table exclusion_lead (doc jsonb) on commit drop;
insert into exclusion_lead select jsonb_build_object('version', 1, 'source', 'intel', 'kind', 'trial_signup', 'externalId', 'exclusions-test-1',
  'occurredAt', to_jsonb(now()), 'test', false, 'contact', jsonb_build_object('email', 'manager@ridgehomehealth.example.org'),
  'details', jsonb_build_object('plan', 'starter'));
select lives_ok($$select private.lead_record('intel', (select doc from exclusion_lead))$$, 'A trial sign-up is recorded');
select lives_ok($$select private.lead_record('intel', (select doc || '{"externalId": "exclusions-test-2", "contact": {"email": "owner.agency@gmail.com"}}' from exclusion_lead))$$,
  'A trial sign-up from free mail is recorded');
select ok(exists (select 1 from private.outreach_exclusions() where kind = 'email' and value = 'manager@ridgehomehealth.example.org' and reason = 'customer')
  and exists (select 1 from private.outreach_exclusions() where kind = 'domain' and value = 'ridgehomehealth.example.org' and reason = 'customer'),
  'A trial user and their business domain are left alone');
select ok(exists (select 1 from private.outreach_exclusions() where kind = 'email' and value = 'owner.agency@gmail.com')
  and not exists (select 1 from private.outreach_exclusions() where kind = 'domain' and value = 'gmail.com'),
  'A trial user on free mail is left alone without blocking the mail service');
select ok(not exists (select 1 from private.outreach_exclusions() where kind = 'domain' and value = 'sendingdomain.example.com'),
  'A sending mailbox''s domain never goes on Instantly''s blocklist');

-- Supabase's test admin is not a superuser and cannot change session authorization (as in 136_instantly_replies).
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;
select lives_ok($$select private.outreach_block_next(50)$$, 'The blocklist feed runs with the exclusions');

select * from finish();
rollback;
