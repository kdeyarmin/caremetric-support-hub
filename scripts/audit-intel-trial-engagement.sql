-- #366: current external trial engagement receipts, not a complete usage census.
-- Aggregate only; no tenant identifiers, contact data, provider identifiers or writes.
-- Mirrors #369's latest-live-subscription eligibility. Restrict evidence to the
-- authenticated native account path (not legacy, outbound marketing report views,
-- billing events, or heartbeat). Source is prospective, not historical.
WITH bounds AS (
 SELECT now() AS as_of,now()-interval '90 days' AS since,
   coalesce((SELECT livemode FROM private.billing_settings),false) AS live
), product AS (
 SELECT id FROM hub.products WHERE slug='caremetric-intel' AND status<>'retired'
), newest AS (
 SELECT DISTINCT ON(s.tenant_id) s.tenant_id,s.status,s.trial_start,s.trial_end
 FROM private.billing_subscriptions s JOIN product p ON p.id=s.product_id
 JOIN hub.tenants t ON t.id=s.tenant_id AND t.status='active' CROSS JOIN bounds b
 WHERE b.live AND s.livemode
   AND NOT EXISTS(SELECT 1 FROM private.growth_organizations g WHERE g.tenant_id=s.tenant_id AND g.internal)
   AND NOT EXISTS(SELECT 1 FROM private.billing_customers c WHERE c.tenant_id=s.tenant_id AND c.livemode AND NOT c.deleted AND private.growth_internal_address(c.email))
 ORDER BY s.tenant_id,s.stripe_created DESC,s.stripe_subscription_id
), eligible AS (
 SELECT n.*,coalesce(n.trial_start<=b.as_of AND n.trial_start<n.trial_end,false) AS valid_window
 FROM newest n CROSS JOIN bounds b WHERE n.status='trialing' AND n.trial_end>b.as_of
), receipts AS (
 SELECT t.tenant_id,t.valid_window,t.trial_start,
   coalesce(bool_or(e.kind='active' AND e.facts IN ('{"metric":"county_chosen"}'::jsonb,'{"metric":"agency_saved"}'::jsonb,'{"metric":"activated"}'::jsonb)),false) AS setup_receipt,
   coalesce(bool_or(e.kind IN ('active','first_value') AND e.facts='{"metric":"provider_lists","count":1}'::jsonb),false) AS list_receipt,
   coalesce(bool_or(e.kind IN ('active','first_value') AND e.facts='{"metric":"provider_lists","count":1}'::jsonb AND e.occurred_at>=b.as_of-interval '7 days'),false) AS recent_list_receipt,
   coalesce(bool_or(e.kind='active' AND e.facts='{}'::jsonb),false) AS unclassified_receipt,
   coalesce(bool_or(e.kind='heartbeat'),false) AS heartbeat_receipt
 FROM eligible t CROSS JOIN bounds b
 LEFT JOIN private.growth_organizations g ON g.tenant_id=t.tenant_id AND NOT g.internal
 LEFT JOIN private.customer_activity_events e ON e.organization_id=g.id AND e.product='caremetric-intel'
   AND t.valid_window AND e.occurred_at>=greatest(t.trial_start,b.since) AND e.occurred_at<=b.as_of
   AND e.event_key ~ '^native:[0-9a-f]{24}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 GROUP BY t.tenant_id,t.valid_window,t.trial_start
), totals AS (
 SELECT count(*) AS current_trials,
   count(*) FILTER(WHERE NOT valid_window) AS unknown_window,
   count(*) FILTER(WHERE valid_window AND trial_start<b.since) AS starts_before_lookback,
   count(*) FILTER(WHERE valid_window AND setup_receipt) AS setup_accounts,
   count(*) FILTER(WHERE valid_window AND list_receipt) AS list_accounts,
   count(*) FILTER(WHERE valid_window AND recent_list_receipt) AS recent_list_accounts,
   count(*) FILTER(WHERE valid_window AND unclassified_receipt) AS unclassified_accounts,
   count(*) FILTER(WHERE valid_window AND heartbeat_receipt) AS heartbeat_accounts,
   count(*) FILTER(WHERE valid_window AND NOT list_receipt AND NOT unclassified_receipt AND setup_receipt) AS setup_only_accounts,
   count(*) FILTER(WHERE valid_window AND NOT list_receipt AND NOT unclassified_receipt AND NOT setup_receipt) AS no_observed_customer_receipt
 FROM receipts CROSS JOIN bounds b
)
SELECT b.as_of,b.since,
 CASE WHEN b.live AND (SELECT count(*) FROM product)=1 THEN jsonb_build_object(
  'state','observed_receipts','currentTrials',t.current_trials,'unknownTrialWindow',t.unknown_window,
  'startsBeforeLookback',t.starts_before_lookback,'setupReceiptAccounts',t.setup_accounts,
  'providerListReceiptAccounts',t.list_accounts,'recentProviderListReceiptAccounts7d',t.recent_list_accounts,
  'unclassifiedActivityReceiptAccounts',t.unclassified_accounts,'heartbeatReceiptAccounts',t.heartbeat_accounts,
  'setupOnlyReceiptAccounts',t.setup_only_accounts,'noObservedCustomerReceiptAccounts',t.no_observed_customer_receipt,
  'reportCompletionAccounts',null,'crmCompletionAccounts',null,'referralDiscoveryCompletionAccounts',null,
  'completeFeatureCoverage',false)
 ELSE jsonb_build_object('state','unavailable') END AS audit
FROM bounds b CROSS JOIN totals t;
