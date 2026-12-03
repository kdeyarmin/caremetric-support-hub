begin;
select plan(9);

-- Funnel review of December 3, 2026: the owner's own form submissions are tests, never prospects or counted leads.
select ok(exists (select 1 from pg_trigger where tgrelid = 'private.leads'::regclass and tgname = 'leads_mark_internal' and not tgisinternal),
  'Leads are checked for our own addresses as they are stored');
select ok(not has_function_privilege('hub_app_server', 'private.leads_mark_internal()', 'execute')
  and not has_function_privilege('authenticated', 'private.leads_mark_internal()', 'execute'), 'Only the trigger runs the check');
select ok(position('private.growth_internal_address(l.contact_email)' in pg_get_functiondef('private.growth_lead_capture(uuid)'::regprocedure)) > 0,
  'Capture refuses our own addresses');

create temporary table owner_lead_base (doc jsonb) on commit drop;
insert into owner_lead_base select jsonb_build_object('version', 1, 'source', 'intel', 'kind', 'county_report', 'externalId', 'owner-leads-test-1',
  'occurredAt', to_jsonb(now()), 'test', false, 'contact', jsonb_build_object('email', 'kevin@caremetricadvisors.com'),
  'details', jsonb_build_object('county', 'Cambria', 'state', 'PA'),
  'attribution', jsonb_build_object('utmSource', 'cold-email', 'utmMedium', 'email', 'utmCampaign', 'pa-starter'));

select lives_ok($$select private.lead_record('intel', (select doc from owner_lead_base))$$, 'A county report from a CareMetric address is recorded');
select is((select test from private.leads where source = 'intel' and external_id = 'owner-leads-test-1'), true, 'and stored as a test');
select lives_ok($$select private.lead_record('intel', (select doc || '{"externalId": "owner-leads-test-2", "contact": {"email": "director@valleyhospice.example"}}' from owner_lead_base))$$,
  'A county report from anyone else is recorded');
select is((select test from private.leads where source = 'intel' and external_id = 'owner-leads-test-2'), false, 'and is a lead, as before');

-- Recorded otherwise (an owner address set after the lead came in), capture still refuses it.
update private.leads set test = false where source = 'intel' and external_id = 'owner-leads-test-1';
-- Supabase's test admin is not a superuser and cannot change session authorization (as in 121_campaign_creative_validation);
-- the transaction-local stand-in is undone by the rollback.
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;
select is((select private.growth_lead_capture(id) ->> 'reason' from private.leads where source = 'intel' and external_id = 'owner-leads-test-1'), 'internal',
  'Capture refuses a lead from our own address');
select ok(not exists (select 1 from private.growth_contacts where email = 'kevin@caremetricadvisors.com' and source_kind = 'inbound'
  and organization_id in (select id from private.growth_organizations where not internal)), 'No prospect is made from our own address');

select * from finish();
rollback;
