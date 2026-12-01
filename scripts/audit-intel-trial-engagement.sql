-- Read-only aggregate audit of current external trial activity. No customer IDs or event data returned.
-- Heartbeats are transport evidence, not customer activity. Untyped active receipts cannot prove CRM usage.
WITH bounds AS (
 SELECT now() AS as_of,coalesce((SELECT livemode FROM private.billing_settings),false) AS live
), product AS (SELECT id FROM hub.products WHERE slug='caremetric-intel' AND status<>'retired'), newest AS (
 SELECT DISTINCT ON (s.tenant_id) s.tenant_id,s.status,s.trial_start,s.trial_end
 FROM private.billing_subscriptions s JOIN product p ON p.id=s.product_id JOIN hub.tenants t ON t.id=s.tenant_id AND t.status='active' CROSS JOIN bounds b
 WHERE b.live AND s.livemode
 AND NOT EXISTS (SELECT 1 FROM private.growth_organizations g WHERE g.tenant_id=s.tenant_id AND g.internal)
 AND NOT EXISTS (SELECT 1 FROM private.billing_customers c WHERE c.tenant_id=s.tenant_id AND c.livemode AND NOT c.deleted AND private.growth_internal_address(c.email))
 ORDER BY s.tenant_id,s.stripe_created DESC,s.stripe_subscription_id
), cohort AS (
 SELECT n.* FROM newest n CROSS JOIN bounds b WHERE n.status='trialing' AND n.trial_end>b.as_of
), events AS (
 SELECT c.tenant_id,e.kind,e.facts,e.occurred_at
 FROM cohort c JOIN private.growth_organizations g ON g.tenant_id=c.tenant_id AND NOT g.internal
 JOIN private.customer_activity_events e ON e.organization_id=g.id AND e.product='caremetric-intel' CROSS JOIN bounds b
 WHERE e.occurred_at>=c.trial_start AND e.occurred_at<=b.as_of AND e.kind IN ('heartbeat','active','first_value')
), classified AS (
 SELECT c.tenant_id,
 (c.trial_start IS NOT NULL AND c.trial_start<=b.as_of AND c.trial_start<c.trial_end) AS valid_window,
 COALESCE(bool_or(e.kind='heartbeat'),false) AS heartbeat,
 COALESCE(bool_or(e.kind='active' AND e.facts->>'metric'='county_chosen'),false) AS territory,
 COALESCE(bool_or(e.kind='active' AND e.facts->>'metric'='agency_saved'),false) AS agency,
 COALESCE(bool_or(e.kind='active' AND e.facts->>'metric'='activated'),false) AS activated,
 COALESCE(bool_or(e.kind IN ('active','first_value') AND e.facts->>'metric'='provider_lists' AND CASE WHEN jsonb_typeof(e.facts->'count')='number' THEN (e.facts->'count')::numeric>0 ELSE false END),false) AS populated_list,
 COALESCE(bool_or(e.kind='active' AND e.facts='{}'::jsonb),false) AS untyped_active,
 COALESCE(bool_or(e.kind='first_value' AND e.facts->>'metric'='provider_lists' AND CASE WHEN jsonb_typeof(e.facts->'count')='number' THEN (e.facts->'count')::numeric>0 ELSE false END),false) AS first_value,
 COALESCE(bool_or(e.kind IN ('active','first_value') AND e.occurred_at>=b.as_of-interval '7 days'),false) AS recent_any,
 COALESCE(bool_or(e.kind IN ('active','first_value') AND e.facts->>'metric'='provider_lists' AND CASE WHEN jsonb_typeof(e.facts->'count')='number' THEN (e.facts->'count')::numeric>0 ELSE false END AND e.occurred_at>=b.as_of-interval '7 days'),false) AS recent_list,
 COALESCE(bool_or(e.kind='active' AND e.facts='{}'::jsonb AND e.occurred_at>=b.as_of-interval '7 days'),false) AS recent_untyped,
 COALESCE(bool_or(e.kind IN ('active','first_value')),false) AS any_activity
 FROM cohort c CROSS JOIN bounds b LEFT JOIN events e ON e.tenant_id=c.tenant_id GROUP BY c.tenant_id,c.trial_start,c.trial_end,b.as_of
)
SELECT CASE WHEN b.live AND (SELECT count(*) FROM product)=1 THEN jsonb_build_object('state','observed','currentTrials',count(c.tenant_id),
'indeterminateWindows',count(*) FILTER(WHERE c.tenant_id IS NOT NULL AND valid_window IS NOT TRUE),
'heartbeatReceipts',count(*) FILTER(WHERE valid_window AND heartbeat),
'territoryReceipts',count(*) FILTER(WHERE valid_window AND territory),'agencySavedReceipts',count(*) FILTER(WHERE valid_window AND agency),'activationReceipts',count(*) FILTER(WHERE valid_window AND activated),
'populatedListReceipts',count(*) FILTER(WHERE valid_window AND populated_list),'untypedActivityReceipts',count(*) FILTER(WHERE valid_window AND untyped_active),'firstValueReceipts',count(*) FILTER(WHERE valid_window AND first_value),
'recentAnyActivity',count(*) FILTER(WHERE valid_window AND recent_any),'recentListActivity',count(*) FILTER(WHERE valid_window AND recent_list),'recentUntypedActivity',count(*) FILTER(WHERE valid_window AND recent_untyped),
'recentListOrUntypedActivity',count(*) FILTER(WHERE valid_window AND (recent_list OR recent_untyped)),
'heartbeatOnly',count(*) FILTER(WHERE valid_window AND heartbeat AND NOT any_activity)) ELSE jsonb_build_object('state','unavailable') END AS engagement
FROM bounds b LEFT JOIN classified c ON true GROUP BY b.live;
