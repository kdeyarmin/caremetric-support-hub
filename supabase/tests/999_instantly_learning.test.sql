begin;
select plan(5);

-- Each state launch campaign's state and kind of organization for the Monday scorecard (20261210140000_instantly_learning.sql).
select ok(has_function_privilege('hub_app_server', 'private.state_launch_campaign_map()', 'execute')
  and not has_function_privilege('authenticated', 'private.state_launch_campaign_map()', 'execute')
  and not has_function_privilege('anon', 'private.state_launch_campaign_map()', 'execute')
  and not has_function_privilege('service_role', 'private.state_launch_campaign_map()', 'execute'),
  'Only the Hub server reads the campaigns by state and kind of organization');
select throws_ok($$select private.state_launch_campaign_map()$$, '42501', null, 'It is read only on the Hub server''s connection');

create or replace function private.require_hub_app_server() returns void language plpgsql stable set search_path = '' as $$ begin return; end; $$;
delete from private.state_launch_targets;
delete from private.state_launches;

-- Texas built twice: the second launch reused the agency campaign and added an assisted living one.
insert into private.state_launches (id, state, status, stage, campaigns) values
  ('09990021-0000-4000-8000-0000000000aa', 'TX', 'launched', 'done',
   '{"agency": {"id": "01a22025-ddd5-70e2-97ec-decc9bca9484", "name": "Texas – agencies", "leads": 3, "started": true}, "bad": {"id": "not-a-campaign"}}'),
  ('09990021-0000-4000-8000-0000000000bb', 'TX', 'ready', 'done',
   '{"agency": {"id": "01a22025-ddd5-70e2-97ec-decc9bca9484", "name": "Texas – agencies", "leads": 1}, "residential": {"id": "01a22041-dcaa-750b-a51e-3c80d6742fbf", "name": "Texas – assisted living", "leads": 1}}');
insert into private.state_launch_targets (launch_id, ccn, setting, name, segment, status, email, campaign_id) values
  ('09990021-0000-4000-8000-0000000000aa', '450001', 'home_health', 'One', 'agency', 'added', 'one@one.org', '01a22025-ddd5-70e2-97ec-decc9bca9484'),
  ('09990021-0000-4000-8000-0000000000aa', '450002', 'home_health', 'Two', 'agency', 'bounced', 'two@two.org', '01a22025-ddd5-70e2-97ec-decc9bca9484'),
  ('09990021-0000-4000-8000-0000000000aa', '450003', 'hospice', 'Three', 'agency', 'replied', 'three@three.org', '01a22025-ddd5-70e2-97ec-decc9bca9484'),
  ('09990021-0000-4000-8000-0000000000aa', '450004', 'hospice', 'Four', 'agency', 'found', 'four@four.org', null);
insert into private.outreach_link_refs (ref, instantly_lead_id, email, campaign_id, state_code) values
  ('refOne0000000000aa', '00000000-0000-4000-8000-0000000000a1', 'one@one.org', '01a22025-ddd5-70e2-97ec-decc9bca9484', 'TX'),
  ('refThree000000000aa', '00000000-0000-4000-8000-0000000000a3', 'three@three.org', '01a22025-ddd5-70e2-97ec-decc9bca9484', 'TX');
insert into private.county_report_link_views (id, ref, viewed_at, viewed_hour) values
  (99021001, 'refOne0000000000aa', now(), date_trunc('hour', now())),
  (99021002, 'refOne0000000000aa', now() - interval '2 hours', date_trunc('hour', now() - interval '2 hours'));

select is(jsonb_array_length(private.state_launch_campaign_map()), 2, 'A campaign reused by a later launch is one row, and a malformed one none');
select is((select x from jsonb_array_elements(private.state_launch_campaign_map()) x where x ->> 'segment' = 'agency'),
  '{"id": "01a22025-ddd5-70e2-97ec-decc9bca9484", "state": "TX", "segment": "agency", "people": 3, "bounced": 1, "optedOut": 0, "reportOpeners": 1}'::jsonb,
  'The people added, those who bounced and the people who opened their report, each once');
select is((select x ->> 'people' from jsonb_array_elements(private.state_launch_campaign_map()) x where x ->> 'segment' = 'residential'), '0',
  'A campaign nobody was added to yet counts no one');

select * from finish();
rollback;
