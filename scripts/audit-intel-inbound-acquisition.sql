-- Weekly owner review. The default window is the last 28 complete Eastern calendar days.
-- For a historical read, replace the two dates in bounds. The end date is exclusive.
-- Each result is an independent count. No contact or tenant identifiers are returned.
WITH bounds AS (
  SELECT (now() AT TIME ZONE 'America/New_York')::date - 28 AS first_day,
         (now() AT TIME ZONE 'America/New_York')::date AS end_day
), period AS (
  SELECT *, first_day::timestamp AT TIME ZONE 'America/New_York' AS start_at,
         end_day::timestamp AT TIME ZONE 'America/New_York' AS end_at FROM bounds
), product AS (
  SELECT id FROM hub.products WHERE slug = 'caremetric-intel' AND status <> 'retired'
), contact_rules AS (
  SELECT '(^|[.])(invalid|test|example|localhost|example[.](com|org|net))$'::text AS reserved_domain
), receipts AS (
  SELECT l.kind, lower(nullif(btrim(l.contact_email), '')) AS email,
         split_part(lower(btrim(l.contact_email)), '@', 2) ~ k.reserved_domain
           OR (coalesce(l.utm_source, '') = 'caremetric_qa' AND coalesce(l.utm_medium, '') = 'verification') AS known_test,
         private.growth_internal_address(l.contact_email) OR EXISTS (
           SELECT 1 FROM private.growth_contacts c
           JOIN private.growth_organizations o ON o.id = c.organization_id AND o.internal
           WHERE lower(c.email) = lower(btrim(l.contact_email))
         ) AS known_internal
  FROM private.leads l JOIN product p ON p.id = l.product_id CROSS JOIN period w CROSS JOIN contact_rules k
  WHERE l.kind IN ('county_report', 'trial_signup') AND NOT l.test
    AND l.occurred_at >= w.start_at AND l.occurred_at < w.end_at
), reports AS (
  SELECT count(*) FILTER (WHERE kind = 'county_report') AS report_requests,
         count(*) FILTER (WHERE kind = 'county_report' AND known_internal) AS internal_report_requests,
         count(*) FILTER (WHERE kind = 'county_report' AND known_test AND NOT known_internal) AS test_report_requests,
         count(DISTINCT email) FILTER (WHERE kind = 'county_report' AND NOT known_internal AND NOT known_test
           AND email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$') AS outside_report_contacts,
         count(*) FILTER (WHERE kind = 'county_report' AND NOT known_internal AND NOT known_test
           AND (email IS NULL OR email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$')) AS report_requests_without_usable_email,
         count(*) FILTER (WHERE kind = 'trial_signup') AS signup_form_receipts
  FROM receipts
), trial_accounts AS (
  SELECT s.tenant_id,
         EXISTS (SELECT 1 FROM private.growth_organizations o WHERE o.tenant_id = s.tenant_id AND o.internal)
         OR bool_or(coalesce(private.growth_internal_address(c.email),false)) AS known_internal,
         bool_or(coalesce(split_part(lower(btrim(c.email)), '@', 2) ~ k.reserved_domain,false) OR EXISTS (
           SELECT 1 FROM private.leads l WHERE l.product_id = s.product_id AND l.kind = 'trial_signup'
             AND (l.test OR (l.utm_source = 'caremetric_qa' AND l.utm_medium = 'verification'))
             AND lower(btrim(l.contact_email)) = lower(btrim(c.email))
         )) AS known_test,
         bool_or(lower(btrim(c.email)) ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$') AS usable_billing_contact
  FROM private.billing_subscriptions s JOIN product p ON p.id = s.product_id
  CROSS JOIN period w CROSS JOIN contact_rules k LEFT JOIN private.billing_customers c
    ON c.tenant_id = s.tenant_id AND c.stripe_customer_id = s.stripe_customer_id AND c.livemode AND NOT c.deleted
  WHERE s.livemode AND s.trial_start >= w.start_at AND s.trial_start < w.end_at AND s.trial_end > s.trial_start
  GROUP BY s.tenant_id
), trials AS (
  SELECT count(*) FILTER (WHERE known_internal) AS internal_billing_trial_accounts,
         count(*) FILTER (WHERE NOT known_internal AND known_test) AS test_billing_trial_accounts,
         count(*) FILTER (WHERE NOT known_internal AND NOT known_test AND usable_billing_contact) AS outside_billing_trial_accounts,
         count(*) FILTER (WHERE NOT known_internal AND NOT known_test AND usable_billing_contact IS NOT TRUE) AS trial_accounts_without_usable_contact
  FROM trial_accounts
)
SELECT w.first_day, w.end_day - 1 AS last_day, r.*,
       CASE WHEN b.livemode THEN t.internal_billing_trial_accounts END AS internal_billing_trial_accounts,
       CASE WHEN b.livemode THEN t.test_billing_trial_accounts END AS test_billing_trial_accounts,
       CASE WHEN b.livemode THEN t.outside_billing_trial_accounts END AS outside_billing_trial_accounts,
       CASE WHEN b.livemode THEN t.trial_accounts_without_usable_contact END AS trial_accounts_without_usable_contact
FROM period w CROSS JOIN reports r CROSS JOIN trials t
LEFT JOIN private.billing_settings b ON true WHERE (SELECT count(*) FROM product) = 1;
