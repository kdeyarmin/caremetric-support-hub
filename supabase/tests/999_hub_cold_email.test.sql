begin;
select plan(5);

-- Settings → Customer growth → Hub cold email to prospects (20261206220000_hub_cold_email.sql, owner decision 2026-12-06).
select is((select kind from private.hub_settings where key = 'growth.hub_cold_email'), 'flag', 'The Hub cold email switch is a flag setting');
select ok(has_function_privilege('hub_app_server', 'private.growth_message_for_lead(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.growth_message_for_lead(uuid)', 'execute')
  and not has_function_privilege('service_role', 'private.growth_message_for_lead(uuid)', 'execute')
  and not has_function_privilege('anon', 'private.growth_message_for_lead(uuid)', 'execute'),
  'Only the server asks whether a growth email is a website lead''s');

-- Stub only the session-user guard (as 115 does); the rollback restores it.
create or replace function private.require_hub_app_server() returns void language plpgsql stable set search_path = '' as $$ begin return; end; $$;

insert into private.growth_organizations (id, name, domain) values ('c0100000-0000-4000-8000-000000000001', 'Known prospect', 'known-prospect.example.org');
-- A contact the Hub found as a prospect, who later asked for a county report: the contact keeps its source, the opportunity gets the lead.
insert into private.growth_contacts (id, organization_id, email, source_kind, eligibility)
  values ('c0200000-0000-4000-8000-000000000001', 'c0100000-0000-4000-8000-000000000001', 'director@known-prospect.example.org', 'enriched', 'permitted');
insert into private.growth_opportunities (id, organization_id, product, contact_id, stage, memory) values
  ('c0300000-0000-4000-8000-000000000001', 'c0100000-0000-4000-8000-000000000001', 'caremetric-intel', 'c0200000-0000-4000-8000-000000000001', 'qualified',
   jsonb_build_object('lead', jsonb_build_object('kind', 'county_report'))),
  ('c0300000-0000-4000-8000-000000000002', 'c0100000-0000-4000-8000-000000000001', 'carebase', 'c0200000-0000-4000-8000-000000000001', 'qualified', '{}'::jsonb);
insert into private.growth_messages (id, opportunity_id, contact_id, purpose, subject, body, opportunity_version, contact_version, policy_version, status, unsubscribe_hash) values
  ('c0400000-0000-4000-8000-000000000001', 'c0300000-0000-4000-8000-000000000001', 'c0200000-0000-4000-8000-000000000001', 'marketing', 'Synthetic', 'Synthetic', 1, 1, 1, 'proposed', 'cold-lead'),
  ('c0400000-0000-4000-8000-000000000002', 'c0300000-0000-4000-8000-000000000002', 'c0200000-0000-4000-8000-000000000001', 'marketing', 'Synthetic', 'Synthetic', 1, 1, 1, 'proposed', 'cold-prospect');

select is(private.growth_message_for_lead('c0400000-0000-4000-8000-000000000001'), true, 'An email to a known prospect who became a website lead is the lead''s');
select is(private.growth_message_for_lead('c0400000-0000-4000-8000-000000000002'), false, 'An email to a prospect with no lead is cold email');
select is(private.growth_message_for_lead(gen_random_uuid()), false, 'An unknown email is not a lead''s');

select * from finish();
rollback;
