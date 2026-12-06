begin;
select plan(8);

-- The growth sweeps ask one domain at a time instead of building the whole exclusion list for every prospect
-- (20261206020000_outreach_excluded_domain.sql; every growth.pipeline and growth.success sweep timed out from 2026-12-05).
select ok((select bool_and(not has_function_privilege(r, 'private.outreach_excluded_domain(text)', 'execute'))
  from unnest(array['anon', 'authenticated', 'service_role', 'hub_app_server']) r), 'The one-domain check is internal to the database');
select ok(position('private.outreach_exclusions()' in pg_get_functiondef('private.growth_outreach_stopped(uuid)'::regprocedure)) = 0
  and position('private.outreach_excluded_domain(g.domain)' in pg_get_functiondef('private.growth_outreach_stopped(uuid)'::regprocedure)) > 0,
  'A prospect''s cold email check no longer builds the whole exclusion list');

-- One of each kind of exclusion, and the domains around them.
update private.hub_settings set value = '["kevin@sendingdomain.example.com"]'::jsonb where key = 'outreach.instantly_senders';
create temporary table excluded_lead (doc jsonb) on commit drop;
insert into excluded_lead select jsonb_build_object('version', 1, 'source', 'intel', 'kind', 'trial_signup', 'externalId', 'excluded-domain-1',
  'occurredAt', to_jsonb(now()), 'test', false, 'contact', jsonb_build_object('email', 'Manager@RidgeHomeHealth.example.org'),
  'details', jsonb_build_object('plan', 'starter'));
select private.lead_record('intel', (select doc from excluded_lead));
select private.lead_record('intel', (select doc || '{"externalId": "excluded-domain-2", "contact": {"email": "owner.agency@gmail.com"}}' from excluded_lead));
select private.lead_record('intel', (select doc || '{"externalId": "excluded-domain-3", "test": true, "contact": {"email": "qa@caremetricintel.com"}}' from excluded_lead));
select private.lead_record('intel', (select doc || '{"externalId": "excluded-domain-4", "test": true, "contact": {"email": "kevin@sendingdomain.example.com"}}' from excluded_lead));
insert into private.growth_organizations (name, domain, internal) values ('Our own test organization', 'ourowntest.example.org', true);
insert into private.growth_organizations (name, domain) values ('Ridge Home Health', 'ridgehomehealth.example.org'), ('Valley Hospice', 'valleyhospice.example.org');

select is(array[private.outreach_excluded_domain('ridgehomehealth.example.org'), private.outreach_excluded_domain('RidgeHomeHealth.example.org'),
  private.outreach_excluded_domain('caremetricintel.com'), private.outreach_excluded_domain('ourowntest.example.org')], array[true, true, true, true],
  'A trial user''s business domain (in any case), our own domain and an internal organization are excluded');
select is(array[private.outreach_excluded_domain('gmail.com'), private.outreach_excluded_domain('sendingdomain.example.com'),
  private.outreach_excluded_domain('valleyhospice.example.org'), private.outreach_excluded_domain(''), private.outreach_excluded_domain(null)],
  array[false, false, false, false, false], 'A mail service, a sending mailbox''s domain, a prospect and no domain are not');

-- The same answer as the whole list, for every domain the database holds and a few more.
select is((select count(*) from (
    select dom from (
      select domain as dom from private.growth_organizations
      union select split_part(lower(btrim(email)), '@', 2) from private.billing_customers
      union select split_part(lower(btrim(contact_email)), '@', 2) from private.leads where contact_email is not null
      union select value from private.outreach_exclusions() where kind = 'domain'
      union select upper(value) from private.outreach_exclusions() where kind = 'domain'
      union select unnest(array['gmail.com', 'sendingdomain.example.com', '', null])) c
    where private.outreach_excluded_domain(c.dom)
      is distinct from exists (select 1 from private.outreach_exclusions() e where e.kind = 'domain' and e.value = lower(c.dom))) m),
  0::bigint, 'The one-domain check agrees with private.outreach_exclusions() on every domain');

select ok(private.growth_outreach_stopped((select id from private.growth_organizations where domain = 'ridgehomehealth.example.org'))
  and not private.growth_outreach_stopped((select id from private.growth_organizations where domain = 'valleyhospice.example.org')),
  'Cold email still stops for a trial user''s organization and not for a prospect');

-- It is fast enough to ask for every prospect: 200 checks well inside a second (the list took about 140 ms a check in production).
create temporary table excluded_timing (started timestamptz, finished timestamptz) on commit drop;
insert into excluded_timing (started) values (clock_timestamp());
select count(*) from (select private.outreach_excluded_domain(g.domain || '') from private.growth_organizations g, generate_series(1, 200) i
  where g.domain = 'valleyhospice.example.org') q;
update excluded_timing set finished = clock_timestamp();
select ok((select finished - started from excluded_timing) < interval '1 second', 'Two hundred checks take less than a second');

select lives_ok($$select private.growth_outreach_stopped(id) from private.growth_organizations$$, 'Every organization can be checked');

select * from finish();
rollback;
