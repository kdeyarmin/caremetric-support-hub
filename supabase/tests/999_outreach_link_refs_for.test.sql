begin;
select plan(4);

select ok(has_function_privilege('hub_app_server', 'private.outreach_link_refs_for(jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'private.outreach_link_refs_for(jsonb)', 'execute')
  and not has_function_privilege('anon', 'private.outreach_link_refs_for(jsonb)', 'execute'),
  'Only the server reads the leads'' references');
select throws_ok($$select private.outreach_link_refs_for('[]'::jsonb)$$, '42501', null, 'Another session cannot read a reference');

create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;

insert into private.outreach_link_refs (ref, instantly_lead_id, email, campaign_id, campaign_name, state_code, county_fips) values
  ('rrrrrrrrrrrrrrrrrrrrr1', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', 'one@refs-for.example', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee9', 'TX owners', 'TX', '48029'),
  ('rrrrrrrrrrrrrrrrrrrrr2', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 'two@refs-for.example', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee9', 'TX owners', 'TX', null);

select is(private.outreach_link_refs_for(jsonb_build_array('EEEEEEEE-EEEE-4EEE-8EEE-EEEEEEEEEEE1', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2',
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3')),
  jsonb_build_object('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', 'rrrrrrrrrrrrrrrrrrrrr1', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 'rrrrrrrrrrrrrrrrrrrrr2'),
  'Each lead asked for comes back with its own reference; a lead without one is left out');
select throws_ok($$select private.outreach_link_refs_for('{}'::jsonb)$$, '22023', null, 'Only a list of leads is read');

select * from finish();
rollback;
