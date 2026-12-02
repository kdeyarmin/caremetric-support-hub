-- Reviewed receiver-first schema. Native capture stays disabled behind its own rollout gates.
-- The separate guarded contract migration advertises this receiver only after verification.
CREATE TABLE private.intel_feature_evidence_config (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 installed_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp())
);
INSERT INTO private.intel_feature_evidence_config DEFAULT VALUES;
ALTER TABLE private.intel_feature_evidence_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.intel_feature_evidence_config FROM PUBLIC,anon,authenticated,service_role,hub_app_server;

CREATE TABLE private.intel_feature_evidence_days (
 issuer_id uuid NOT NULL,
 external_tenant_hash text NOT NULL,
 tenant_id uuid NOT NULL REFERENCES hub.tenants(id) ON DELETE CASCADE,
 metric text NOT NULL CHECK (metric IN ('report_generated','referral_research','crm_outreach_completed')),
 utc_day date NOT NULL,
 first_at timestamptz NOT NULL,
 last_at timestamptz NOT NULL,
 PRIMARY KEY(issuer_id,external_tenant_hash,metric,utc_day),
 FOREIGN KEY(issuer_id,external_tenant_hash) REFERENCES private.federated_tenants(issuer_id,external_tenant_hash) ON DELETE CASCADE,
 CHECK(first_at<=last_at AND (first_at AT TIME ZONE 'UTC')::date=utc_day AND (last_at AT TIME ZONE 'UTC')::date=utc_day)
);
CREATE INDEX intel_feature_evidence_tenant_day ON private.intel_feature_evidence_days(tenant_id,utc_day);
ALTER TABLE private.intel_feature_evidence_days ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.intel_feature_evidence_days FROM PUBLIC,anon,authenticated,service_role,hub_app_server;

CREATE FUNCTION private.intel_feature_evidence_receive(p_key_hash text,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE app jsonb; binding private.federated_tenants%rowtype; sub private.billing_subscriptions%rowtype;
 v_at timestamptz; v_installed timestamptz; v_now timestamptz:=clock_timestamp(); v_metric text; v_changed integer;
BEGIN
 PERFORM private.require_hub_app_server();
 app:=private.billing_authenticate_app(p_key_hash);
 IF app IS NULL THEN RAISE EXCEPTION 'Application key required' USING ERRCODE='28000'; END IF;
 IF app->>'slug' IS DISTINCT FROM 'caremetric-intel' THEN RAISE EXCEPTION 'Unsupported application' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid feature evidence' USING ERRCODE='22023'; END IF;
 IF (p_data - ARRAY['account','metric','occurredAt']) <> '{}'::jsonb
  OR jsonb_typeof(p_data->'account') IS DISTINCT FROM 'string'
  OR coalesce(p_data->>'account','') !~ '^[0-9a-f]{24}$'
  OR p_data->>'account'=repeat('0',24)
  OR jsonb_typeof(p_data->'metric') IS DISTINCT FROM 'string'
  OR coalesce(p_data->>'metric','') NOT IN ('report_generated','referral_research','crm_outreach_completed')
  OR jsonb_typeof(p_data->'occurredAt') IS DISTINCT FROM 'string'
  OR coalesce(p_data->>'occurredAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
 THEN RAISE EXCEPTION 'Invalid feature evidence' USING ERRCODE='22023'; END IF;
 BEGIN v_at:=(p_data->>'occurredAt')::timestamptz;
 EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
  RAISE EXCEPTION 'Invalid feature evidence' USING ERRCODE='22023';
 END;
 IF to_char(v_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') IS DISTINCT FROM p_data->>'occurredAt' THEN
  RAISE EXCEPTION 'Invalid feature evidence' USING ERRCODE='22023';
 END IF;
 SELECT installed_at INTO v_installed FROM private.intel_feature_evidence_config WHERE singleton;
 -- No historical reconstruction, future events, or unbounded delayed traffic.
 IF v_installed IS NULL THEN RAISE EXCEPTION 'Receiver unavailable' USING ERRCODE='P0002'; END IF;
 IF v_at<v_installed OR v_at>v_now OR v_at<v_now-interval '7 days' THEN
  RAISE EXCEPTION 'Invalid feature evidence time' USING ERRCODE='22023';
 END IF;
 v_metric:=p_data->>'metric';
 SELECT t.* INTO binding FROM private.federated_tenants t JOIN private.federation_issuers f ON f.id=t.issuer_id
 WHERE f.product_id=(app->>'product_id')::uuid AND f.issuer=private.support_native_issuer('intel')
 AND t.external_tenant_hash=private.support_identity_hash(p_data->>'account') FOR UPDATE OF t;
 IF NOT FOUND OR binding.hub_tenant_id IS DISTINCT FROM private.billing_resolve_account((app->>'product_id')::uuid,p_data->>'account') THEN
  RAISE EXCEPTION 'Account not linked' USING ERRCODE='P0002';
 END IF;
 IF (SELECT livemode FROM private.billing_settings) IS DISTINCT FROM true
 OR NOT EXISTS(SELECT 1 FROM hub.tenants t WHERE t.id=binding.hub_tenant_id AND t.status='active')
 THEN RAISE EXCEPTION 'Account not active' USING ERRCODE='P0002'; END IF;
 SELECT s.* INTO sub FROM private.billing_subscriptions s
 WHERE s.tenant_id=binding.hub_tenant_id AND s.product_id=(app->>'product_id')::uuid AND s.livemode
 -- Match the existing Owner Analytics current-trial cohort tie-breaker.
 ORDER BY s.stripe_created DESC,s.stripe_subscription_id ASC LIMIT 1;
 IF NOT FOUND OR sub.status NOT IN ('trialing','active') OR sub.stripe_created IS NULL OR v_at<sub.stripe_created
 OR (sub.status='trialing' AND (sub.trial_start IS NULL OR sub.trial_end IS NULL OR v_at<sub.trial_start OR v_at>=sub.trial_end OR v_now>=sub.trial_end))
 THEN RAISE EXCEPTION 'Account not active' USING ERRCODE='P0002'; END IF;
 -- Known internal customers must never enter the external evidence ledger.
 IF EXISTS(SELECT 1 FROM private.growth_organizations g WHERE g.tenant_id=binding.hub_tenant_id AND g.internal)
 OR EXISTS(SELECT 1 FROM private.billing_customers c WHERE c.tenant_id=binding.hub_tenant_id AND c.livemode AND NOT c.deleted AND private.growth_internal_address(c.email))
 THEN RETURN jsonb_build_object('accepted',true,'recorded',false); END IF;
 IF EXISTS(SELECT 1 FROM private.intel_feature_evidence_days e WHERE e.issuer_id=binding.issuer_id AND e.external_tenant_hash=binding.external_tenant_hash AND e.tenant_id IS DISTINCT FROM binding.hub_tenant_id)
 THEN RAISE EXCEPTION 'Account binding conflict' USING ERRCODE='40001'; END IF;
 -- At most one row per canonical binding, metric, and UTC day. Retrying or reordering cannot inflate distinct-account counts.
 INSERT INTO private.intel_feature_evidence_days AS e(issuer_id,external_tenant_hash,tenant_id,metric,utc_day,first_at,last_at)
 VALUES(binding.issuer_id,binding.external_tenant_hash,binding.hub_tenant_id,v_metric,(v_at AT TIME ZONE 'UTC')::date,v_at,v_at)
 ON CONFLICT (issuer_id,external_tenant_hash,metric,utc_day) DO UPDATE
 SET first_at=least(e.first_at,excluded.first_at),last_at=greatest(e.last_at,excluded.last_at)
 WHERE excluded.first_at<e.first_at OR excluded.last_at>e.last_at;
 GET DIAGNOSTICS v_changed=ROW_COUNT;
 RETURN jsonb_build_object('accepted',true,'recorded',v_changed=1);
END; $$;
REVOKE ALL ON FUNCTION private.intel_feature_evidence_receive(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.intel_feature_evidence_receive(text,jsonb) TO hub_app_server;
-- Native producer completion and external-user/demo/test exclusion remain independently required.
-- The installed_at watermark is receiver availability only, never proof of native coverage.

-- Owner aggregate building block, intentionally not exposed through the owner snapshot yet.
-- No activation or complete-coverage claim: the unobserved complement remains unknown
-- even when the receiver is installed. Count only actual timestamp endpoints within
-- the present trial, not an inferred interval between two daily observations.
CREATE FUNCTION private.intel_feature_evidence_snapshot() RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH bounds AS (
  SELECT now() AS as_of,
   (SELECT installed_at FROM private.intel_feature_evidence_config WHERE singleton) AS installed_at,
   coalesce((SELECT livemode FROM private.billing_settings),false) AS live
 ), product AS (
  SELECT id FROM hub.products WHERE slug='caremetric-intel' AND status<>'retired'
 ), newest AS (
  SELECT DISTINCT ON (s.tenant_id) s.tenant_id,s.status,s.trial_start,s.trial_end
  FROM private.billing_subscriptions s JOIN product p ON p.id=s.product_id
  JOIN hub.tenants t ON t.id=s.tenant_id AND t.status='active' CROSS JOIN bounds b
  WHERE b.live AND s.livemode
   AND NOT EXISTS (SELECT 1 FROM private.growth_organizations g WHERE g.tenant_id=s.tenant_id AND g.internal)
   AND NOT EXISTS (SELECT 1 FROM private.billing_customers c WHERE c.tenant_id=s.tenant_id AND c.livemode AND NOT c.deleted AND private.growth_internal_address(c.email))
  ORDER BY s.tenant_id,s.stripe_created DESC,s.stripe_subscription_id ASC
 ), cohort AS (
  SELECT n.*, (n.trial_start IS NOT NULL AND n.trial_start<=b.as_of AND n.trial_start<n.trial_end) AS valid_window
  FROM newest n CROSS JOIN bounds b WHERE n.status='trialing' AND n.trial_end>b.as_of
 ), valid_receipts AS (
  SELECT DISTINCT c.tenant_id,e.metric,
   (e.first_at BETWEEN greatest(c.trial_start,b.installed_at,b.as_of-interval '7 days') AND b.as_of
    OR e.last_at BETWEEN greatest(c.trial_start,b.installed_at,b.as_of-interval '7 days') AND b.as_of) AS recent
  FROM cohort c JOIN private.intel_feature_evidence_days e ON e.tenant_id=c.tenant_id
  JOIN private.federated_tenants t ON t.issuer_id=e.issuer_id AND t.external_tenant_hash=e.external_tenant_hash AND t.hub_tenant_id=c.tenant_id
  JOIN private.federation_issuers f ON f.id=t.issuer_id AND f.issuer=private.support_native_issuer('intel')
  JOIN product p ON p.id=f.product_id CROSS JOIN bounds b
  WHERE c.valid_window AND b.installed_at IS NOT NULL
   AND e.utc_day >= (greatest(c.trial_start,b.installed_at) AT TIME ZONE 'UTC')::date
   AND e.utc_day <= (b.as_of AT TIME ZONE 'UTC')::date
   AND (e.first_at BETWEEN greatest(c.trial_start,b.installed_at) AND b.as_of
        OR e.last_at BETWEEN greatest(c.trial_start,b.installed_at) AND b.as_of)
 ), totals AS (
  SELECT count(*) AS n,count(*) FILTER(WHERE valid_window IS NOT TRUE) AS indeterminate FROM cohort
 ), metrics(metric,sort_order) AS (VALUES ('report_generated',1),('referral_research',2),('crm_outreach_completed',3))
 SELECT CASE WHEN b.live AND b.installed_at IS NOT NULL AND b.installed_at<=b.as_of AND (SELECT count(*) FROM product)=1
 THEN jsonb_build_object('state','receipts_only','asOf',b.as_of,'receiverInstalledAt',b.installed_at,
  'currentTrials',t.n,'indeterminateWindows',t.indeterminate,
  'anyObservedAccounts',(SELECT count(DISTINCT tenant_id) FROM valid_receipts),
  'anyUnknownAccounts',t.n-(SELECT count(DISTINCT tenant_id) FROM valid_receipts),
  'recentObservedAccounts',(SELECT count(DISTINCT tenant_id) FROM valid_receipts WHERE recent),
  'recentUnknownAccounts',t.n-(SELECT count(DISTINCT tenant_id) FROM valid_receipts WHERE recent),
  'metrics',(SELECT jsonb_agg(jsonb_build_object('metric',m.metric,
    'observedAccounts',(SELECT count(DISTINCT tenant_id) FROM valid_receipts v WHERE v.metric=m.metric),
    'unknownAccounts',t.n-(SELECT count(DISTINCT tenant_id) FROM valid_receipts v WHERE v.metric=m.metric),
    'recentObservedAccounts',(SELECT count(DISTINCT tenant_id) FROM valid_receipts v WHERE v.metric=m.metric AND v.recent),
    'recentUnknownAccounts',t.n-(SELECT count(DISTINCT tenant_id) FROM valid_receipts v WHERE v.metric=m.metric AND v.recent))
    ORDER BY m.sort_order) FROM metrics m))
 ELSE jsonb_build_object('state','unavailable') END
 FROM bounds b CROSS JOIN totals t;
$$;
REVOKE ALL ON FUNCTION private.intel_feature_evidence_snapshot() FROM PUBLIC,anon,authenticated,service_role,hub_app_server;

-- Add the receipt-only aggregate to the exact existing owner analytics request.
-- Refuse drift rather than replace a newer lifecycle implementation or widen its scope.
DO $feature_owner_scope$
DECLARE prior_body text; definition text; expected text:=$expected$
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
$expected$;
BEGIN
 SELECT prosrc,pg_get_functiondef(oid) INTO prior_body,definition FROM pg_proc
 WHERE oid='private.agent_lifecycle_snapshot(integer,text,text,integer)'::regprocedure;
 IF prior_body IS DISTINCT FROM expected THEN
   RAISE EXCEPTION 'Owner lifecycle snapshot changed; reconcile feature integration' USING ERRCODE='55000';
 END IF;
 IF NOT has_function_privilege('hub_app_server','private.agent_lifecycle_snapshot(integer,text,text,integer)','execute')
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r
   WHERE has_function_privilege(r,'private.agent_lifecycle_snapshot(integer,text,text,integer)','execute'))
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role','hub_app_server']) r
   WHERE has_function_privilege(r,'private.intel_feature_evidence_snapshot()','execute'))
 THEN RAISE EXCEPTION 'Unexpected feature analytics role boundary' USING ERRCODE='55000'; END IF;
 EXECUTE replace(definition,prior_body,$replacement$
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
    snapshot:=snapshot || jsonb_build_object('intelFeatureEvidence',private.intel_feature_evidence_snapshot());
  END IF;
  RETURN snapshot;
END;
$replacement$);
 IF (SELECT prosrc FROM pg_proc WHERE oid='private.agent_lifecycle_snapshot(integer,text,text,integer)'::regprocedure)
    IS DISTINCT FROM $replacement$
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
    snapshot:=snapshot || jsonb_build_object('intelFeatureEvidence',private.intel_feature_evidence_snapshot());
  END IF;
  RETURN snapshot;
END;
$replacement$
 THEN RAISE EXCEPTION 'Feature owner snapshot integration did not apply' USING ERRCODE='55000'; END IF;
END $feature_owner_scope$;
