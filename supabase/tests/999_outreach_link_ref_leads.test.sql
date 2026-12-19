begin;
select plan(4);

select ok(has_function_privilege('hub_app_server', 'private.outreach_link_ref_leads(jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'private.outreach_link_ref_leads(jsonb)', 'execute')
  and not has_function_privilege('anon', 'private.outreach_link_ref_leads(jsonb)', 'execute')
  and not has_function_privilege('service_role', 'private.outreach_link_ref_leads(jsonb)', 'execute'),
  'Only the server reads the lead behind a reference');
select throws_ok($$select private.outreach_link_ref_leads('[]'::jsonb)$$, '42501', null, 'Another session cannot read a reference''s lead');

create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;

insert into private.outreach_link_refs (ref, instantly_lead_id, email, campaign_id, campaign_name, state_code, county_fips) values
  ('sssssssssssssssssssss1', 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 'one@ref-leads.example', 'dddddddd-dddd-4ddd-8ddd-ddddddddddd9', 'TX owners', 'TX', '48029');

select is(private.outreach_link_ref_leads(jsonb_build_array('sssssssssssssssssssss1', 'sssssssssssssssssssss2')),
  jsonb_build_object('sssssssssssssssssssss1', jsonb_build_object('lead', 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 'email', 'one@ref-leads.example',
    'campaign', 'dddddddd-dddd-4ddd-8ddd-ddddddddddd9')),
  'Each reference asked for comes back with its lead, address and campaign; an unknown one is left out');
select throws_ok($$select private.outreach_link_ref_leads('{}'::jsonb)$$, '22023', null, 'Only a list of references is read');

select * from finish();
rollback;
