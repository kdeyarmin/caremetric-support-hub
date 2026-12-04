begin;
select plan(7);

-- Issue #368: Intel leads from an ad or social link that names no creative asset are counted, as the link names them, and only once.
select ok((select p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false) from pg_proc p
    where p.oid = 'private.creative_intel_campaign_leads(timestamptz,timestamptz)'::regprocedure)
  and has_function_privilege('hub_app_server', 'private.creative_intel_campaign_leads(timestamptz,timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'private.creative_intel_campaign_leads(timestamptz,timestamptz)', 'execute')
  and not has_function_privilege('anon', 'private.creative_intel_campaign_leads(timestamptz,timestamptz)', 'execute')
  and not has_function_privilege('service_role', 'private.creative_intel_campaign_leads(timestamptz,timestamptz)', 'execute'),
  'Counting campaign leads is a Hub-server-only security definer');
select throws_ok($$select private.creative_intel_campaign_leads(now() - interval '7 days', now())$$, '42501', null, 'Any other session is refused');

-- Supabase's test admin is not a superuser and cannot change session authorization (as in 121_campaign_creative_validation);
-- the transaction-local stand-in is undone by the rollback.
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;

insert into private.creative_briefs (id, product, goal, audience, platforms, formats, source, request_key)
values ('0368aaaa-0000-4000-8000-000000000001', 'caremetric-intel', 'Drive reports', 'Agency owners', array['linkedin'], array['static'], 'owner', 'pgtap-368');
insert into private.creative_assets (id, brief_id, product, platform, placement, kind, layout, width, height, variant_label, hook_type, headline) values
  ('0368bbbb-0000-4000-8000-000000000001', '0368aaaa-0000-4000-8000-000000000001', 'caremetric-intel', 'linkedin', 'linkedin.feed_square', 'static', 'headline', 1080, 1080, 'A', 'proof', 'Named');

insert into private.leads (source, kind, external_id, occurred_at, contact_email, test, utm_source, utm_medium, utm_campaign, utm_content) values
  ('intel', 'trial_signup', 'pgtap-368-1', now(), 'one@valley368.example', false, 'LinkedIn', 'paid_social', 'pgtap-368-video', null),
  ('intel', 'county_report', 'pgtap-368-2', now(), 'two@valley368.example', false, 'linkedin', 'paid_social', 'pgtap-368-video', null),
  ('intel', 'trial_signup', 'pgtap-368-3', now(), 'three@valley368.example', false, 'facebook', 'social', 'pgtap-368-organic', 'not-an-asset'),
  -- Not counted: a test lead, a lead from email, a lead with no campaign, a CareBase lead, and one from last month.
  ('intel', 'trial_signup', 'pgtap-368-4', now(), 'four@valley368.example', true, 'linkedin', 'paid_social', 'pgtap-368-video', null),
  ('intel', 'trial_signup', 'pgtap-368-5', now(), 'five@valley368.example', false, 'caremetric', 'email', 'pgtap-368-email', null),
  ('intel', 'trial_signup', 'pgtap-368-6', now(), 'six@valley368.example', false, 'linkedin', 'paid_social', null, null),
  ('carebase', 'trial_signup', 'pgtap-368-7', now(), 'seven@valley368.example', false, 'linkedin', 'paid_social', 'pgtap-368-video', null);
insert into private.leads (source, kind, external_id, occurred_at, contact_email, test, utm_source, utm_medium, utm_campaign, created_at) values
  ('intel', 'trial_signup', 'pgtap-368-8', now() - interval '40 days', 'eight@valley368.example', false, 'linkedin', 'paid_social', 'pgtap-368-video', now() - interval '40 days');

create temporary table campaign_leads_368 on commit drop as
  select private.creative_intel_campaign_leads(now() - interval '1 hour', now() + interval '1 hour') as doc;
select is((select jsonb_path_query_array(doc, '$.groups[*] ? (@.campaign starts with "pgtap-368") ') from campaign_leads_368),
  '[{"source": "linkedin", "medium": "paid_social", "campaign": "pgtap-368-video", "content": null, "leads": 2, "trials": 1},
    {"source": "facebook", "medium": "social", "campaign": "pgtap-368-organic", "content": "not-an-asset", "leads": 1, "trials": 1}]'::jsonb,
  'Intel leads from an ad or social link are grouped as their link names them; test, email, unnamed, CareBase and old leads are not');
select ok((select (doc ->> 'leads')::integer >= 3 and (doc ->> 'trials')::integer >= 2 from campaign_leads_368), 'The totals count them');

-- A lead whose utm_content names a creative asset (in any letter case) is counted under that asset, never here.
update private.leads set utm_content = '0368BBBB-0000-4000-8000-000000000001' where external_id = 'pgtap-368-3';
select ok(not (private.creative_intel_campaign_leads(now() - interval '1 hour', now() + interval '1 hour') -> 'groups') @> '[{"campaign": "pgtap-368-organic"}]'::jsonb
    and private.creative_leads(now() - interval '1 hour', now() + interval '1 hour') @> '[{"assetId": "0368bbbb-0000-4000-8000-000000000001", "leads": 1}]'::jsonb,
  'A lead that names an asset is left to the asset''s own count');

select throws_ok($$select private.creative_intel_campaign_leads(now(), now() - interval '1 day')$$, '22023', null, 'A window that ends before it starts is refused');
select throws_ok($$select private.creative_intel_campaign_leads(now() - interval '60 days', now())$$, '22023', null, 'A window longer than a month is refused');

select * from finish();
rollback;
