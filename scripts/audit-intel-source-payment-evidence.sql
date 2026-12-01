-- Read-only #366 matched cohort evidence; never expose account IDs, raw source labels or click IDs.
-- Payment evidence uses the reviewed 20261201065558_intel_growth_evidence.sql definition.
-- Click ID means recorded browser evidence, not provider-verified paid attribution.
-- A sent conversion is a signup submission, not a paid-customer conversion receipt.
WITH bounds AS (
  SELECT now() AS as_of, greatest(now()-interval '90 days',(SELECT started_at FROM private.growth_lifecycle_start)) AS since,
    coalesce((SELECT livemode FROM private.billing_settings),false) AS live,
    (SELECT started_at FROM private.growth_lifecycle_start) IS NOT NULL AS coverage_known
), product AS (
  SELECT id FROM hub.products WHERE slug='caremetric-intel' AND status<>'retired'
), eligible_subscriptions AS (
  SELECT s.tenant_id,s.stripe_subscription_id,s.product_id,s.trial_start,s.trial_end,s.stripe_created
  FROM private.billing_subscriptions s JOIN product p ON p.id=s.product_id CROSS JOIN bounds b
  WHERE b.live AND b.coverage_known AND s.livemode
    AND NOT EXISTS (SELECT 1 FROM private.growth_organizations g WHERE g.tenant_id=s.tenant_id AND g.internal)
    AND NOT EXISTS (SELECT 1 FROM private.billing_customers c WHERE c.tenant_id=s.tenant_id AND c.livemode AND NOT c.deleted AND private.growth_internal_address(c.email))
), first_trial AS (
  SELECT DISTINCT ON (tenant_id) tenant_id,stripe_subscription_id,product_id,trial_start,trial_end
  FROM eligible_subscriptions WHERE trial_start IS NOT NULL
  ORDER BY tenant_id,trial_start,stripe_created,stripe_subscription_id
), cohort AS (
  SELECT f.*, (SELECT count(*) FROM eligible_subscriptions s WHERE s.tenant_id=f.tenant_id AND s.trial_start=f.trial_start)=1 AS unique_trial
  FROM first_trial f CROSS JOIN bounds b WHERE f.trial_start>=b.since AND f.trial_start<=b.as_of
), positive_invoices AS (
  SELECT i.tenant_id,i.stripe_subscription_id,i.stripe_created
  FROM private.billing_invoices i JOIN eligible_subscriptions s
    ON s.stripe_subscription_id=i.stripe_subscription_id AND s.tenant_id=i.tenant_id
    AND coalesce(i.product_id,s.product_id)=s.product_id
  JOIN cohort c ON c.tenant_id=i.tenant_id CROSS JOIN bounds b
  WHERE i.livemode AND i.status='paid' AND i.amount_paid>0 AND i.stripe_created<=b.as_of
), paid_receipts AS (
  SELECT r.tenant_id,r.subscription_id,r.occurred_at
  FROM private.growth_billing_outbox r JOIN cohort c ON c.tenant_id=r.tenant_id CROSS JOIN bounds b
  WHERE r.product='caremetric-intel' AND r.kind='paid' AND r.processed_at IS NOT NULL
    AND r.processed_at<=b.as_of AND r.occurred_at<=b.as_of AND r.expired_at IS NULL
), evidence AS (
  SELECT c.tenant_id,c.trial_start,c.trial_end,c.unique_trial,
    EXISTS(SELECT 1 FROM positive_invoices i WHERE i.tenant_id=c.tenant_id) AS has_positive_invoice,
    EXISTS(SELECT 1 FROM paid_receipts r WHERE r.tenant_id=c.tenant_id) AS has_paid_receipt,
    (SELECT min(r.occurred_at) FROM paid_receipts r WHERE r.tenant_id=c.tenant_id AND r.subscription_id=c.stripe_subscription_id
      AND r.occurred_at>=c.trial_start
      AND EXISTS(SELECT 1 FROM positive_invoices i WHERE i.tenant_id=c.tenant_id AND i.stripe_subscription_id=r.subscription_id
        AND i.stripe_created>=c.trial_start AND i.stripe_created<=r.occurred_at)
      AND NOT EXISTS(SELECT 1 FROM positive_invoices i WHERE i.tenant_id=c.tenant_id AND i.stripe_created<c.trial_start)
      AND NOT EXISTS(SELECT 1 FROM paid_receipts other WHERE other.tenant_id=c.tenant_id
        AND (other.occurred_at<c.trial_start OR (other.subscription_id<>r.subscription_id AND other.occurred_at<=r.occurred_at)))
      AND NOT EXISTS(SELECT 1 FROM positive_invoices i WHERE i.tenant_id=c.tenant_id
        AND i.stripe_subscription_id<>r.subscription_id AND i.stripe_created<=r.occurred_at)
    ) AS verified_paid_at
  FROM cohort c
), classification AS (
  SELECT e.tenant_id,e.trial_start,e.verified_paid_at,CASE WHEN NOT e.unique_trial OR e.trial_end IS NULL OR e.trial_end<=e.trial_start THEN 'indeterminate'
      WHEN e.trial_end<=b.as_of THEN 'elapsed' ELSE 'in_flight' END AS trial_window,
    CASE WHEN NOT e.unique_trial OR e.trial_end IS NULL OR e.trial_end<=e.trial_start THEN 'indeterminate'
      WHEN e.verified_paid_at IS NOT NULL THEN 'verified_same_trial_payment'
      WHEN e.has_positive_invoice OR e.has_paid_receipt THEN 'unresolved_payment_evidence'
      ELSE 'no_observed_payment' END AS payment_evidence
  FROM evidence e CROSS JOIN bounds b
), lead_receipts AS (
  SELECT l.id,l.occurred_at,
    CASE WHEN l.external_id ~ '^[1-9][0-9]{0,9}$' THEN lpad(to_hex(l.external_id::bigint),24,'0') END AS account,
    (nullif(btrim(l.utm_source),'') IS NOT NULL OR nullif(btrim(l.utm_medium),'') IS NOT NULL
      OR nullif(btrim(l.utm_campaign),'') IS NOT NULL OR nullif(btrim(l.utm_term),'') IS NOT NULL
      OR nullif(btrim(l.utm_content),'') IS NOT NULL) AS utm_tag,
    nullif(btrim(l.click_ids->>'gclid'),'') IS NOT NULL AS google_click,
    nullif(btrim(l.click_ids->>'fbclid'),'') IS NOT NULL AS meta_click,
    nullif(btrim(l.click_ids->>'liFatId'),'') IS NOT NULL AS linkedin_click
  FROM private.leads l JOIN product p ON p.id=l.product_id CROSS JOIN bounds b
  WHERE b.live AND b.coverage_known AND l.source='intel' AND l.kind='trial_signup' AND NOT l.test
    AND l.occurred_at>=b.as_of-interval '90 days' AND l.occurred_at<=b.as_of AND l.received_at<=b.as_of
    AND l.contact_email IS NOT NULL AND NOT private.growth_internal_address(l.contact_email)
), mapped AS (
  SELECT l.*,private.billing_resolve_account(p.id,l.account) AS tenant_id
  FROM lead_receipts l CROSS JOIN product p WHERE l.account IS NOT NULL
), matches AS (
  SELECT c.*,b.as_of,
    (c.trial_window<>'indeterminate' AND c.trial_start>=b.as_of-interval '89 days'
     AND c.trial_start<=b.as_of-interval '24 hours') AS covered,
    (SELECT count(*) FROM mapped m WHERE m.tenant_id=c.tenant_id AND m.occurred_at BETWEEN c.trial_start-interval '24 hours' AND c.trial_start+interval '24 hours') AS matches,
    one.id AS lead_id,one.occurred_at AS lead_at,one.utm_tag,one.google_click,one.meta_click,one.linkedin_click
  FROM classification c CROSS JOIN bounds b
  LEFT JOIN LATERAL (
    SELECT m.id,m.occurred_at,m.utm_tag,m.google_click,m.meta_click,m.linkedin_click
    FROM mapped m WHERE m.tenant_id=c.tenant_id AND m.occurred_at BETWEEN c.trial_start-interval '24 hours' AND c.trial_start+interval '24 hours'
    ORDER BY m.occurred_at,m.id LIMIT 1
  ) one ON true
), buckets AS (
  SELECT m.*,
    CASE WHEN NOT covered THEN 'incomplete_window'
         WHEN matches=0 THEN 'no_signup_match' WHEN matches<>1 THEN 'ambiguous_signup'
         WHEN google_click::int+meta_click::int+linkedin_click::int>1 THEN 'multiple_click_ids'
         WHEN google_click THEN 'google_click_id' WHEN meta_click THEN 'meta_click_id' WHEN linkedin_click THEN 'linkedin_click_id'
         WHEN utm_tag THEN 'utm_only' ELSE 'unknown_source' END AS source_bucket
  FROM matches m
), source_groups AS (
  SELECT source_bucket,count(*) AS accounts,
    count(*) FILTER(WHERE trial_window='elapsed') AS elapsed,
    count(*) FILTER(WHERE trial_window='in_flight') AS in_flight,
    count(*) FILTER(WHERE trial_window='indeterminate') AS indeterminate,
    count(*) FILTER(WHERE payment_evidence='verified_same_trial_payment') AS paid_evidence,
    count(*) FILTER(WHERE payment_evidence='unresolved_payment_evidence') AS unresolved_payment,
    count(*) FILTER(WHERE payment_evidence='no_observed_payment') AS no_observed_payment,
    count(*) FILTER(WHERE payment_evidence='indeterminate') AS indeterminate_payment,
    count(*) FILTER(WHERE covered AND matches=1 AND payment_evidence='verified_same_trial_payment' AND verified_paid_at>=lead_at) AS paid_receipt_at_or_after_signup,
    count(*) FILTER(WHERE covered AND matches=1 AND payment_evidence='verified_same_trial_payment' AND verified_paid_at<lead_at) AS paid_receipt_before_signup,
    count(*) FILTER(WHERE source_bucket IN ('google_click_id','meta_click_id','linkedin_click_id')
      AND EXISTS(SELECT 1 FROM private.ads_conversions a WHERE a.lead_id=buckets.lead_id
        AND a.platform=replace(buckets.source_bucket,'_click_id','') AND a.status='sent'
        AND a.recorded_at>=buckets.lead_at AND a.recorded_at<=buckets.as_of)) AS signup_reported_to_platform
  FROM buckets GROUP BY source_bucket
), categories(source_bucket,sort_order) AS (VALUES
 ('google_click_id',1),('meta_click_id',2),('linkedin_click_id',3),('multiple_click_ids',4),('utm_only',5),
 ('unknown_source',6),('no_signup_match',7),('ambiguous_signup',8),('incomplete_window',9))
SELECT b.as_of,b.since,CASE WHEN b.live AND b.coverage_known AND (SELECT count(*) FROM product)=1 THEN
 jsonb_build_object('state','observed','cohortAccounts',(SELECT count(*) FROM classification),
  'sources',(SELECT jsonb_agg(jsonb_build_object('source',v.source_bucket,'accounts',coalesce(g.accounts,0),
    'elapsed',coalesce(g.elapsed,0),'inFlight',coalesce(g.in_flight,0),'indeterminate',coalesce(g.indeterminate,0),
    'verifiedPaidEvidence',coalesce(g.paid_evidence,0),'unresolvedPayment',coalesce(g.unresolved_payment,0),
    'noObservedPayment',coalesce(g.no_observed_payment,0),'indeterminatePayment',coalesce(g.indeterminate_payment,0),
    'paidReceiptAtOrAfterSignup',coalesce(g.paid_receipt_at_or_after_signup,0),
    'paidReceiptBeforeSignup',coalesce(g.paid_receipt_before_signup,0),
    'signupReportedToPlatform',CASE WHEN v.source_bucket IN ('google_click_id','meta_click_id','linkedin_click_id')
      THEN coalesce(g.signup_reported_to_platform,0) ELSE NULL END) ORDER BY v.sort_order)
   FROM categories v LEFT JOIN source_groups g ON g.source_bucket=v.source_bucket))
 ELSE jsonb_build_object('state','unavailable') END AS evidence
FROM bounds b;
