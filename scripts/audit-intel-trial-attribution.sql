-- Read-only operator audit for #366. No identifiers, campaign strings, email addresses,
-- click IDs, or customer-level results leave the database. No new grants or writes.
-- Intel auth.ts forwards the decimal organization ID; hubBilling.ts defines its
-- canonical positive integer as 24-character lowercase hex. The existing billing
-- resolver is authoritative even when native federated sign-in is disabled.
-- Fixed lookback: 90 days of signup receipts. Match exactly one receipt within
-- +/-24h of a valid current trial start, only after both boundaries are observable.
-- A missing match is not organic traffic.
WITH bounds AS (
  SELECT now() AS as_of, now()-interval '90 days' AS since,
    coalesce((SELECT livemode FROM private.billing_settings),false) AS live
), product AS (
  SELECT id FROM hub.products WHERE slug='caremetric-intel' AND status<>'retired'
), newest AS (
  SELECT DISTINCT ON (s.tenant_id) s.tenant_id,s.status,s.trial_start,s.trial_end
  FROM private.billing_subscriptions s JOIN product p ON p.id=s.product_id
  JOIN hub.tenants t ON t.id=s.tenant_id AND t.status='active'
  CROSS JOIN bounds b
  WHERE b.live AND s.livemode
    AND NOT EXISTS (SELECT 1 FROM private.growth_organizations g WHERE g.tenant_id=s.tenant_id AND g.internal)
    AND NOT EXISTS (SELECT 1 FROM private.billing_customers c WHERE c.tenant_id=s.tenant_id AND c.livemode AND NOT c.deleted AND private.growth_internal_address(c.email))
  ORDER BY s.tenant_id,s.stripe_created DESC,s.stripe_subscription_id
), eligible AS (
  SELECT n.* FROM newest n CROSS JOIN bounds b
  WHERE n.status='trialing' AND n.trial_end>b.as_of
), native_leads AS (
  SELECT l.id,l.occurred_at,l.utm_source,l.utm_medium,l.utm_campaign,l.utm_term,l.utm_content,l.click_ids,
    CASE WHEN l.external_id ~ '^[1-9][0-9]{0,9}$'
      THEN lpad(to_hex(l.external_id::bigint),24,'0') END AS account
  FROM private.leads l JOIN product p ON p.id=l.product_id CROSS JOIN bounds b
  WHERE b.live AND l.source='intel' AND l.kind='trial_signup' AND NOT l.test
    AND l.occurred_at>=b.since AND l.occurred_at<=b.as_of
    AND l.contact_email IS NOT NULL AND NOT private.growth_internal_address(l.contact_email)
), mapped AS (
  SELECT l.*,private.billing_resolve_account(p.id,l.account) AS tenant_id
  FROM native_leads l CROSS JOIN product p WHERE l.account IS NOT NULL
), matches AS (
  SELECT e.tenant_id,
    (e.trial_start IS NOT NULL AND e.trial_start>=b.since+interval '24 hours'
      AND e.trial_start<=b.as_of-interval '24 hours' AND e.trial_start<e.trial_end) AS coverage,
    count(DISTINCT m.id) AS leads,
    bool_or(nullif(btrim(m.utm_source),'') IS NOT NULL
      OR nullif(btrim(m.utm_medium),'') IS NOT NULL
      OR nullif(btrim(m.utm_campaign),'') IS NOT NULL
      OR nullif(btrim(m.utm_term),'') IS NOT NULL
      OR nullif(btrim(m.utm_content),'') IS NOT NULL) AS utm_tag,
    bool_or(nullif(btrim(m.click_ids->>'gclid'),'') IS NOT NULL) AS google_click,
    bool_or(nullif(btrim(m.click_ids->>'fbclid'),'') IS NOT NULL) AS meta_click,
    bool_or(nullif(btrim(m.click_ids->>'liFatId'),'') IS NOT NULL) AS linkedin_click
  FROM eligible e CROSS JOIN bounds b LEFT JOIN mapped m ON m.tenant_id=e.tenant_id
    AND m.occurred_at BETWEEN e.trial_start-interval '24 hours' AND e.trial_start+interval '24 hours'
  GROUP BY e.tenant_id,e.trial_start,e.trial_end,b.as_of,b.since
), totals AS (
  SELECT count(*) AS current_trials,
    count(*) FILTER(WHERE coverage AND leads=1) AS unique_signup_matches,
    count(*) FILTER(WHERE coverage AND leads=0) AS unmatched,
    count(*) FILTER(WHERE coverage AND leads>1) AS ambiguous,
    count(*) FILTER(WHERE coverage IS NOT TRUE) AS insufficient_window,
    count(*) FILTER(WHERE coverage AND leads=1 AND (utm_tag OR google_click OR meta_click OR linkedin_click)) AS matches_with_recorded_tags,
    count(*) FILTER(WHERE coverage AND leads=1 AND NOT (utm_tag OR google_click OR meta_click OR linkedin_click)) AS matches_without_recorded_tags
  FROM matches
)
SELECT b.as_of,b.since,
  CASE WHEN b.live AND (SELECT count(*) FROM product)=1
    THEN jsonb_build_object('state','observed','currentTrials',t.current_trials,
      'uniqueSignupMatches',t.unique_signup_matches,'unmatched',t.unmatched,
      'ambiguous',t.ambiguous,'insufficientWindow',t.insufficient_window,
      'matchesWithRecordedTags',t.matches_with_recorded_tags,'matchesWithoutRecordedTags',t.matches_without_recorded_tags,
      'signupReceipts90d',(SELECT count(*) FROM native_leads),
      'resolvedSignupReceipts90d',(SELECT count(*) FROM mapped WHERE tenant_id IS NOT NULL))
    ELSE jsonb_build_object('state','unavailable') END AS audit
FROM bounds b CROSS JOIN totals t;
