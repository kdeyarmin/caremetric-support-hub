-- Staged SQL for disposable review only. Not a production migration.
-- The contract is deliberately not advertised until the receiver and native producers are verified.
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
 ORDER BY s.stripe_created DESC,s.stripe_subscription_id DESC LIMIT 1;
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
