-- The same acquisition evidence shown in the owner's Intel analytics dashboard.
-- Change the dates here for a historical comparison. end_day is exclusive.
WITH bounds AS (
  SELECT (now() AT TIME ZONE 'America/New_York')::date - 28 AS first_day,
         (now() AT TIME ZONE 'America/New_York')::date AS end_day
)
SELECT first_day, end_day-1 AS last_day, classified.*
FROM bounds CROSS JOIN LATERAL jsonb_to_record(private.intel_inbound_acquisition(
  first_day::timestamp AT TIME ZONE 'America/New_York', end_day::timestamp AT TIME ZONE 'America/New_York')) AS classified(
  report_requests bigint, internal_report_requests bigint, test_report_requests bigint, outside_report_requests bigint,
  outside_report_contacts bigint, report_requests_without_usable_email bigint, signup_form_receipts bigint,
  internal_billing_trial_accounts bigint, test_billing_trial_accounts bigint, outside_billing_trial_accounts bigint,
  trial_accounts_without_usable_contact bigint);
