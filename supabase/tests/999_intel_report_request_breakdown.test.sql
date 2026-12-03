begin;
select plan(8);

-- A fixed period keeps these receipts separate from every live customer and other test.
insert into private.leads
  (product_id, source, kind, external_id, occurred_at, contact_email, test, utm_source, utm_medium)
select p.id, 'intel', f.kind, 'analytics-breakdown-' || f.n,
       '2001-02-03 12:00Z'::timestamptz, f.email, f.flagged, f.source, f.medium
from hub.products p cross join (values
  (1, 'county_report', 'analyst@caremetricintel.com', true, null, null),
  (2, 'county_report', 'operator@qa.clinic', true, null, null),
  (3, 'county_report', 'operator@clinic.invalid', false, null, null),
  (4, 'county_report', 'visitor@qa.clinic', false, 'caremetric_qa', 'verification'),
  (5, 'county_report', 'prospect@clinic.fixture', false, null, null),
  (6, 'county_report', 'prospect@clinic.fixture', false, null, null),
  (7, 'county_report', null, false, null, null),
  (8, 'trial_signup', 'qa@qa.clinic', true, null, null),
  (9, 'trial_signup', 'prospect@clinic.fixture', false, null, null)
) f(n, kind, email, flagged, source, medium)
where p.slug = 'caremetric-intel';

create temporary table report_breakdown_result on commit drop as
select private.intel_inbound_acquisition('2001-02-03 00:00Z', '2001-02-04 00:00Z') as summary;

select is((summary->>'report_requests')::int, 7, 'Every county report receipt is included in the breakdown') from report_breakdown_result;
select is((summary->>'internal_report_requests')::int, 1, 'A flagged staff receipt counts as internal') from report_breakdown_result;
select is((summary->>'test_report_requests')::int, 3, 'Manual test, reserved domain and QA campaign each count as tests') from report_breakdown_result;
select is((summary->>'outside_report_requests')::int, 2, 'Both genuine submissions count as outside requests') from report_breakdown_result;
select is((summary->>'outside_report_contacts')::int, 1, 'The same outside contact counts once') from report_breakdown_result;
select is((summary->>'report_requests_without_usable_email')::int, 1, 'A missing email remains unclassified') from report_breakdown_result;
select is((summary->>'signup_form_receipts')::int, 1, 'The existing non-test signup-form count is preserved') from report_breakdown_result;
select ok(not has_function_privilege('authenticated','private.intel_inbound_acquisition(timestamptz,timestamptz)','execute'),
          'Only the existing authorized reader can reach the aggregate');

select * from finish();
rollback;
