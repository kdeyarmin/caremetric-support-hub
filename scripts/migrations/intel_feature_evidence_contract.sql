-- STAGED DECLARATION ONLY. Apply after the reviewed receiver schema is installed
-- and verified, before the matching application release. The native sender
-- remains disabled until its own reviewed migration and rollout are verified.
-- No role, customer, billing, delivery, or tracking-permission changes.
DO $feature_contract$
DECLARE
 contract jsonb:=hub.get_backend_contract();
 feature constant text:='platform.agents.intel-feature-evidence.v1';
 role_name text;
 table_name text;
 receiver oid:=to_regprocedure('private.intel_feature_evidence_receive(text,jsonb)');
 snapshot oid:=to_regprocedure('private.intel_feature_evidence_snapshot()');
 wrapper oid:=to_regprocedure('private.agent_lifecycle_snapshot(integer,text,text,integer)');
 tab oid;
BEGIN
 IF (contract @> '{"api_version":4}'::jsonb) IS NOT TRUE
 OR jsonb_typeof(contract->'features') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'Unexpected backend contract' USING ERRCODE='55000'; END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(contract->'features') v WHERE jsonb_typeof(v)<>'string')
 OR (SELECT count(*) FROM jsonb_array_elements_text(contract->'features')) <>
    (SELECT count(DISTINCT v) FROM jsonb_array_elements_text(contract->'features') v)
 OR NOT (contract->'features' @> '["platform.agents.customer-growth.v1","platform.agents.intel-industry-sync.v1"]'::jsonb)
 THEN RAISE EXCEPTION 'Invalid feature contract prerequisites' USING ERRCODE='55000'; END IF;
 IF receiver IS NULL OR snapshot IS NULL OR wrapper IS NULL
 OR to_regclass('private.intel_feature_evidence_days') IS NULL
 OR to_regclass('private.intel_feature_evidence_config') IS NULL
 THEN RAISE EXCEPTION 'Feature evidence schema is not installed' USING ERRCODE='55000'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=receiver AND prosecdef AND proconfig @> ARRAY['search_path=""']
     AND position('PERFORM private.require_hub_app_server();' IN prosrc)>0)
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=snapshot AND NOT prosecdef AND proconfig @> ARRAY['search_path=""'])
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=wrapper AND prosecdef AND proconfig @> ARRAY['search_path=""']
     AND position('PERFORM private.require_hub_app_server();' IN prosrc)>0
     AND position('IF p_limit=200 AND p_tenant IS NULL AND p_product=''caremetric-intel'' AND p_offset=0 THEN' IN prosrc)>0
     AND position('private.intel_feature_evidence_snapshot()' IN prosrc)>0
     AND position('private.intel_growth_evidence()' IN prosrc)>0)
 THEN RAISE EXCEPTION 'Feature evidence service boundary is incomplete' USING ERRCODE='55000'; END IF;
 IF NOT has_function_privilege('hub_app_server',receiver,'execute')
 OR NOT has_function_privilege('hub_app_server',wrapper,'execute')
 THEN RAISE EXCEPTION 'Feature evidence service execution unavailable' USING ERRCODE='55000'; END IF;
 FOREACH table_name IN ARRAY ARRAY['private.intel_feature_evidence_days','private.intel_feature_evidence_config'] LOOP
  tab:=to_regclass(table_name);
  IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=tab AND relrowsecurity)
  THEN RAISE EXCEPTION 'Feature evidence private table lacks RLS' USING ERRCODE='55000'; END IF;
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','hub_app_server'] LOOP
   IF has_table_privilege(role_name,tab,'select,insert,update,delete,truncate,references,trigger')
   OR has_any_column_privilege(role_name,tab,'select,insert,update,references')
   THEN RAISE EXCEPTION 'Feature evidence has direct table or column access' USING ERRCODE='55000'; END IF;
  END LOOP;
 END LOOP;
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','hub_app_server'] LOOP
  IF has_function_privilege(role_name,snapshot,'execute')
  OR (role_name<>'hub_app_server' AND (has_function_privilege(role_name,receiver,'execute') OR has_function_privilege(role_name,wrapper,'execute')))
  THEN RAISE EXCEPTION 'Feature evidence is not restricted to the existing service boundary' USING ERRCODE='55000'; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM private.intel_feature_evidence_config WHERE singleton AND installed_at<=clock_timestamp())
 THEN RAISE EXCEPTION 'Feature evidence receiver watermark missing or invalid' USING ERRCODE='55000'; END IF;
 -- Preserve all existing metadata and ACLs. This optional feature never
 -- becomes a mandatory startup dependency for an older application image.
 IF NOT (contract->'features' @> jsonb_build_array(feature)) THEN
  contract:=jsonb_set(contract,'{features}',(contract->'features')||jsonb_build_array(feature));
  EXECUTE format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
     'select '||quote_literal(contract::text)||'::jsonb');
 END IF;
END $feature_contract$;
