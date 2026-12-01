-- Staged release SQL; test only in disposable database until reviewed/version-aligned.
CREATE FUNCTION private.intel_growth_evidence() RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('asOf',a.as_of,'attributionSince',a.since,'conversionSince',c.since,'attribution',a.audit,'conversion',c.audit)
 FROM (-- Read-only operator audit for #366. No identifiers, campaign strings, email addresses,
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
FROM bounds b CROSS JOIN totals t) a CROSS JOIN (WITH bounds AS (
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
    EXISTS(SELECT 1 FROM paid_receipts r WHERE r.tenant_id=c.tenant_id AND r.subscription_id=c.stripe_subscription_id
      AND r.occurred_at>=c.trial_start
      AND EXISTS(SELECT 1 FROM positive_invoices i WHERE i.tenant_id=c.tenant_id AND i.stripe_subscription_id=r.subscription_id
        AND i.stripe_created>=c.trial_start AND i.stripe_created<=r.occurred_at)
      AND NOT EXISTS(SELECT 1 FROM positive_invoices i WHERE i.tenant_id=c.tenant_id AND i.stripe_created<c.trial_start)
      AND NOT EXISTS(SELECT 1 FROM paid_receipts other WHERE other.tenant_id=c.tenant_id
        AND (other.occurred_at<c.trial_start OR (other.subscription_id<>r.subscription_id AND other.occurred_at<=r.occurred_at)))
      AND NOT EXISTS(SELECT 1 FROM positive_invoices i WHERE i.tenant_id=c.tenant_id
        AND i.stripe_subscription_id<>r.subscription_id AND i.stripe_created<=r.occurred_at)
    ) AS verified_same_trial_payment
  FROM cohort c
), classification AS (
  SELECT CASE WHEN NOT e.unique_trial OR e.trial_end IS NULL OR e.trial_end<=e.trial_start THEN 'indeterminate'
      WHEN e.trial_end<=b.as_of THEN 'elapsed' ELSE 'in_flight' END AS trial_window,
    CASE WHEN NOT e.unique_trial OR e.trial_end IS NULL OR e.trial_end<=e.trial_start THEN 'indeterminate'
      WHEN e.verified_same_trial_payment THEN 'verified_same_trial_payment'
      WHEN e.has_positive_invoice OR e.has_paid_receipt THEN 'unresolved_payment_evidence'
      ELSE 'no_observed_payment' END AS payment_evidence
  FROM evidence e CROSS JOIN bounds b
), totals AS (
  SELECT count(*) AS observed_first_trial_accounts,
    count(*) FILTER(WHERE trial_window='elapsed') AS elapsed,
    count(*) FILTER(WHERE trial_window='in_flight') AS in_flight,
    count(*) FILTER(WHERE trial_window='indeterminate') AS indeterminate,
    count(*) FILTER(WHERE payment_evidence='verified_same_trial_payment') AS verified_same_trial_payment,
    count(*) FILTER(WHERE payment_evidence='unresolved_payment_evidence') AS unresolved_payment_evidence,
    count(*) FILTER(WHERE payment_evidence='no_observed_payment') AS no_observed_payment,
    count(*) FILTER(WHERE trial_window='elapsed' AND payment_evidence='verified_same_trial_payment') AS elapsed_verified_payment,
    count(*) FILTER(WHERE trial_window='elapsed' AND payment_evidence='unresolved_payment_evidence') AS elapsed_unresolved_payment,
    count(*) FILTER(WHERE trial_window='elapsed' AND payment_evidence='no_observed_payment') AS elapsed_no_observed_payment
  FROM classification
)
SELECT b.as_of,b.since,
 CASE WHEN b.live AND b.coverage_known AND (SELECT count(*) FROM product)=1 THEN
 jsonb_build_object('state','observed','observedFirstTrialAccounts',t.observed_first_trial_accounts,
  'elapsed',t.elapsed,'inFlight',t.in_flight,'indeterminate',t.indeterminate,
  'verifiedSameTrialPayment',t.verified_same_trial_payment,'unresolvedPaymentEvidence',t.unresolved_payment_evidence,
  'noObservedPayment',t.no_observed_payment,'elapsedVerifiedPayment',t.elapsed_verified_payment,
  'elapsedUnresolvedPayment',t.elapsed_unresolved_payment,'elapsedNoObservedPayment',t.elapsed_no_observed_payment)
 ELSE jsonb_build_object('state','unavailable') END AS audit
FROM bounds b CROSS JOIN totals t) c;
$$;
REVOKE ALL ON FUNCTION private.intel_growth_evidence() FROM PUBLIC,anon,authenticated,service_role,hub_app_server;
CREATE OR REPLACE FUNCTION private.agent_lifecycle_snapshot(p_limit integer DEFAULT 200,p_tenant text DEFAULT NULL,p_product text DEFAULT NULL,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE snapshot jsonb;
BEGIN
  PERFORM private.require_hub_app_server();
  IF p_limit IS NULL OR p_limit<1 OR p_limit>500 THEN
    RAISE EXCEPTION 'Choose a limit between 1 and 500.' USING ERRCODE='22023';
  END IF;
  IF p_offset IS NULL OR p_offset<0 OR p_offset>10000 THEN
    RAISE EXCEPTION 'Choose an offset between 0 and 10000.' USING ERRCODE='22023';
  END IF;
  IF (p_tenant IS NOT NULL AND p_tenant !~ '^[a-z0-9]+(-[a-z0-9]+)*$') OR (p_product IS NOT NULL AND p_product !~ '^[a-z0-9]+(-[a-z0-9]+)*$') THEN
    RAISE EXCEPTION 'Choose an account and a product by their keys.' USING ERRCODE='22023';
  END IF;
  snapshot:=private.agent_lifecycle_json(p_limit,p_tenant,p_product,p_offset);
  -- Only the bounded Intel owner-analytics read receives the new aggregates.
  IF p_limit=200 AND p_tenant IS NULL AND p_product='caremetric-intel' AND p_offset=0 THEN
    snapshot:=snapshot || jsonb_build_object('intelGrowthEvidence',private.intel_growth_evidence());
  END IF;
  RETURN snapshot;
END;
$$;
DO $$ BEGIN
 IF NOT has_function_privilege('hub_app_server','private.agent_lifecycle_snapshot(integer,text,text,integer)','execute')
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r
   WHERE has_function_privilege(r,'private.agent_lifecycle_snapshot(integer,text,text,integer)','execute'))
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role','hub_app_server']) r
   WHERE has_function_privilege(r,'private.intel_growth_evidence()','execute'))
 THEN RAISE EXCEPTION 'Unexpected Intel analytics role boundary' USING ERRCODE='55000'; END IF;
END $$;
