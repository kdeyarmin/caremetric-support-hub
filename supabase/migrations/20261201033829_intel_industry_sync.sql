-- Separate, versioned metadata receipts; no billing, growth events, contacts or sends.
CREATE TABLE private.intel_industry_profiles (
 issuer_id uuid NOT NULL,
 external_tenant_hash text NOT NULL,
 tenant_id uuid NOT NULL REFERENCES hub.tenants(id) ON DELETE CASCADE,
 segment text NOT NULL CHECK (segment IN ('home_health','hospice','skilled_nursing','personal_care','assisted_living','general','unspecified')),
 revision integer NOT NULL CHECK (revision>0),
 received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (issuer_id,external_tenant_hash),
 FOREIGN KEY (issuer_id,external_tenant_hash) REFERENCES private.federated_tenants(issuer_id,external_tenant_hash) ON DELETE CASCADE
);
CREATE INDEX intel_industry_profiles_tenant ON private.intel_industry_profiles(tenant_id);
ALTER TABLE private.intel_industry_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.intel_industry_profiles FROM public,anon,authenticated,service_role,hub_app_server;

CREATE FUNCTION private.intel_industry_receive(p_key_hash text,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE app jsonb; binding private.federated_tenants%rowtype; existing private.intel_industry_profiles%rowtype; v_revision integer; v_segment text;
BEGIN
 PERFORM private.require_hub_app_server();
 app:=private.billing_authenticate_app(p_key_hash);
 IF app IS NULL THEN RAISE EXCEPTION 'Application key required' USING ERRCODE='28000'; END IF;
 IF app->>'slug' IS DISTINCT FROM 'caremetric-intel' THEN RAISE EXCEPTION 'Unsupported application' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid industry profile' USING ERRCODE='22023'; END IF;
 IF (p_data - ARRAY['account','segment','revision']) <> '{}'::jsonb
  OR coalesce(p_data->>'account','') !~ '^[0-9a-f]{24}$'
  OR jsonb_typeof(p_data->'account') IS DISTINCT FROM 'string'
  OR jsonb_typeof(p_data->'segment') IS DISTINCT FROM 'string'
  OR coalesce(p_data->>'segment','') NOT IN ('home_health','hospice','skilled_nursing','personal_care','assisted_living','general','unspecified')
  OR jsonb_typeof(p_data->'revision') IS DISTINCT FROM 'number'
  OR coalesce(p_data->>'revision','') !~ '^[1-9][0-9]{0,9}$'
 THEN RAISE EXCEPTION 'Invalid industry profile' USING ERRCODE='22023'; END IF;
 IF (p_data->>'revision')::bigint>2147483647 THEN RAISE EXCEPTION 'Invalid industry revision' USING ERRCODE='22023'; END IF;
 v_revision:=(p_data->>'revision')::integer; v_segment:=p_data->>'segment';
 -- Lock the canonical binding, not a name, email, or an ID provided by a browser.
 SELECT t.* INTO binding FROM private.federated_tenants t JOIN private.federation_issuers f ON f.id=t.issuer_id
 WHERE f.product_id=(app->>'product_id')::uuid AND f.issuer=private.support_native_issuer('intel')
 AND t.external_tenant_hash=private.support_identity_hash(p_data->>'account') FOR UPDATE OF t;
 IF NOT FOUND OR binding.hub_tenant_id IS DISTINCT FROM private.billing_resolve_account((app->>'product_id')::uuid,p_data->>'account') THEN RAISE EXCEPTION 'Account not linked' USING ERRCODE='P0002'; END IF;
 IF NOT EXISTS(SELECT 1 FROM hub.tenants t JOIN private.billing_subscriptions s ON s.tenant_id=t.id
  WHERE t.id=binding.hub_tenant_id AND t.status='active' AND s.product_id=(app->>'product_id')::uuid
    AND s.status IN ('trialing','active','past_due') AND s.livemode=coalesce((SELECT livemode FROM private.billing_settings),s.livemode))
 THEN RAISE EXCEPTION 'Account not active' USING ERRCODE='P0002'; END IF;
 SELECT * INTO existing FROM private.intel_industry_profiles WHERE issuer_id=binding.issuer_id AND external_tenant_hash=binding.external_tenant_hash;
 IF FOUND THEN
  IF existing.tenant_id IS DISTINCT FROM binding.hub_tenant_id OR v_revision<existing.revision OR (v_revision=existing.revision AND v_segment IS DISTINCT FROM existing.segment)
  THEN RAISE EXCEPTION 'Industry profile revision conflict' USING ERRCODE='40001'; END IF;
  IF v_revision=existing.revision THEN RETURN jsonb_build_object('accepted',true,'revision',v_revision,'replay',true); END IF;
  UPDATE private.intel_industry_profiles SET segment=v_segment,revision=v_revision,received_at=now()
   WHERE issuer_id=binding.issuer_id AND external_tenant_hash=binding.external_tenant_hash;
 ELSE
  INSERT INTO private.intel_industry_profiles(issuer_id,external_tenant_hash,tenant_id,segment,revision)
  VALUES(binding.issuer_id,binding.external_tenant_hash,binding.hub_tenant_id,v_segment,v_revision);
 END IF;
 RETURN jsonb_build_object('accepted',true,'revision',v_revision,'replay',false);
END; $$;
REVOKE ALL ON FUNCTION private.intel_industry_receive(text,jsonb) FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.intel_industry_receive(text,jsonb) TO hub_app_server;

-- Preserve the existing Hub-entered industry. An unknown native selection does not override it.
-- An explicit multi/other selection, conflicting evidence, or conflicting linked profiles fall back to general.
CREATE FUNCTION private.intel_lifecycle_industry(p_tenant uuid,p_manual text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE manual text; native text; n integer; native_label text;
BEGIN
 manual:=CASE WHEN char_length(p_manual)<=180 THEN CASE
  WHEN regexp_replace(lower(btrim(p_manual)), '[-_[:space:]]+', ' ', 'g') IN ('hha','home health','home health agency','home health agencies','home healthcare','home healthcare agency','home health care','home health care agency') THEN 'home health'
  WHEN regexp_replace(lower(btrim(p_manual)), '[-_[:space:]]+', ' ', 'g') IN ('hospice','hospices','hospice agency','hospice agencies','hospice care') THEN 'hospice'
  WHEN regexp_replace(lower(btrim(p_manual)), '[-_[:space:]]+', ' ', 'g') IN ('snf','snfs','skilled nursing','skilled nursing facility','skilled nursing facilities','nursing home','nursing homes') THEN 'skilled nursing'
  WHEN regexp_replace(lower(btrim(p_manual)), '[-_[:space:]]+', ' ', 'g') IN ('personal care','personal care home','personal care homes','pchs') THEN 'personal care'
  WHEN regexp_replace(lower(btrim(p_manual)), '[-_[:space:]]+', ' ', 'g') IN ('alf','alfs','assisted living','assisted living facility','assisted living facilities','assisted living community','assisted living communities') THEN 'assisted living'
  ELSE NULL END ELSE NULL END;
 SELECT count(DISTINCT i.segment),min(i.segment) INTO n,native FROM private.intel_industry_profiles i
 JOIN private.federated_tenants t ON t.issuer_id=i.issuer_id AND t.external_tenant_hash=i.external_tenant_hash AND t.hub_tenant_id=i.tenant_id
 JOIN private.federation_issuers f ON f.id=t.issuer_id JOIN hub.products p ON p.id=f.product_id AND p.slug='caremetric-intel'
 WHERE i.tenant_id=p_tenant AND f.issuer=private.support_native_issuer('intel') AND i.segment<>'unspecified';
 -- Nonblank unrecognized manual evidence is ambiguous, not absent.
 IF nullif(btrim(p_manual),'') IS NOT NULL AND manual IS NULL THEN RETURN NULL; END IF;
 IF n=0 THEN RETURN manual; END IF;
 IF n<>1 OR native='general' THEN RETURN NULL; END IF;
 native_label:=replace(native,'_',' ');
 IF manual IS NOT NULL AND manual IS DISTINCT FROM native_label THEN RETURN NULL; END IF;
 RETURN native_label;
END; $$;
REVOKE ALL ON FUNCTION private.intel_lifecycle_industry(uuid,text) FROM public,anon,authenticated,service_role,hub_app_server;

create or replace function private.agent_lifecycle_json(p_limit integer, p_tenant text, p_product text, p_offset integer) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_live boolean;
begin
  select livemode into v_live from private.billing_settings;
  return (
    with live as (
      select distinct on (s.tenant_id, s.product_id) s.tenant_id, s.product_id, s.stripe_subscription_id, s.status, s.trial_start, s.trial_end,
        s.stripe_created, (s.cancel_at_period_end or s.cancel_at is not null) as cancelling
      from private.billing_subscriptions s
      join hub.tenants t on t.id = s.tenant_id and t.status = 'active'
      join hub.products p on p.id = s.product_id and p.status <> 'retired'
      where s.livemode and coalesce(v_live, true) and s.status in ('trialing', 'active', 'canceled', 'incomplete_expired', 'paused')
        and (p_tenant is null or t.slug = p_tenant) and (p_product is null or p.slug = p_product)
        and not exists (select 1 from private.growth_organizations g where g.tenant_id = s.tenant_id and g.internal)
        and not exists (select 1 from private.billing_customers bc where bc.tenant_id = s.tenant_id and not bc.deleted and bc.livemode and private.growth_internal_address(bc.email))
      order by s.tenant_id, s.product_id, s.stripe_created desc, s.stripe_subscription_id
    ), paid as (
      select l.*, (select min(i.stripe_created) from private.billing_invoices i
                   join private.billing_subscriptions hs on hs.stripe_subscription_id = i.stripe_subscription_id
                   where hs.tenant_id = l.tenant_id and hs.product_id = l.product_id and hs.livemode
                     and i.status = 'paid' and i.amount_paid > 0 and i.livemode) as first_paid_at
      from live l
    ), chosen as (
      select * from paid where status = 'trialing' or (status = 'active' and first_paid_at >= now() - interval '90 days')
        -- A plan being cancelled, however long it was paid for, and a trial that ended unpaid in the last 14 days.
        or (status in ('trialing', 'active') and cancelling)
        or (status in ('canceled', 'incomplete_expired', 'paused') and first_paid_at is null
            and trial_end is not null and trial_end <= now() and trial_end > now() - interval '14 days'
            -- The newest subscription of any status decides: one started since (incomplete, past due or unpaid included) means
            -- the customer came back, so the ended trial is not theirs to be asked about.
            and not exists (select 1 from private.billing_subscriptions n where n.tenant_id = paid.tenant_id and n.product_id = paid.product_id
              and n.livemode and n.stripe_subscription_id <> paid.stripe_subscription_id and n.stripe_created >= paid.stripe_created))
    ), contact as (
      -- The address is read only to say whether it is usable and whether it unsubscribed; it never leaves this statement.
      select c.tenant_id,
        btrim(c.email) ~ '^[^[:space:]@<>"]+@[^[:space:]@<>"]+\.[^[:space:]@<>"]+$' as usable,
        exists (select 1 from private.email_suppressions x where x.email_hash = private.email_hash(c.email)) as suppressed
      from private.billing_customers c
      where c.tenant_id in (select tenant_id from chosen) and not c.deleted and c.livemode
    ), activity as (
      -- Trial path: the product's own activity events for the account (never a heartbeat, which only says the product's worker ran).
      select ch.tenant_id, ch.product_id,
        max(e.occurred_at) filter (where e.kind in ('active', 'first_value')) as active_at,
        min(e.occurred_at) filter (where e.kind = 'first_value') as first_value_at,
        bool_or(e.kind = 'active' and e.facts ->> 'metric' = 'county_chosen') as county_chosen
      from chosen ch
      join hub.products p on p.id = ch.product_id
      join private.growth_organizations g on g.tenant_id = ch.tenant_id
      join private.customer_activity_events e on e.organization_id = g.id and e.product = p.slug
      group by ch.tenant_id, ch.product_id
    ), page as (
      select ch.stripe_created as created, t.slug as tenant, p.slug as product, jsonb_build_object(
        'tenant', t.slug, 'tenantName', t.name, 'product', p.slug, 'productName', p.name, 'status', ch.status,
        'industry', case when p.slug = 'caremetric-intel' then private.intel_lifecycle_industry(t.id,t.industry) else null end,
        'trialStart', ch.trial_start, 'trialEnd', ch.trial_end, 'created', ch.stripe_created, 'firstPaidAt', ch.first_paid_at,
        'cancelling', ch.cancelling,
        'hasEmail', coalesce(ct.usable, false),
        'suppressed', coalesce(ct.usable and ct.suppressed, false),
        'hasUsage', exists (select 1 from private.billing_usage_reports u where u.tenant_id = ch.tenant_id and u.product_id = ch.product_id and u.quantity > 0),
        'openUrgentCases', (select count(*) from hub.support_cases sc join hub.products cp on cp.id = sc.product_id and cp.status <> 'retired'
          where sc.tenant_id = ch.tenant_id and sc.status in ('open', 'in_progress', 'waiting_on_customer') and sc.priority in ('high', 'urgent')),
        -- Trial path facts.
        'cardConfirmedAt', (select gc.first_confirmed_at from private.growth_trial_cards gc where gc.stripe_subscription_id = ch.stripe_subscription_id),
        'activeAt', a.active_at, 'firstValueAt', a.first_value_at, 'countyChosen', coalesce(a.county_chosen, false),
        'emails', (select jsonb_object_agg(tpl, (select a2.status from private.agent_actions a2
              where a2.kind = 'email.send' and a2.input ->> 'periodKey' = 'account:' || tpl || ':' || t.slug || ':' || p.slug))
          from unnest(array['welcome', 'setup_nudge', 'trial_checkin', 'testimonial_ask', 'cancel_save', 'trial_ended',
            'card_reminder', 'midtrial_nudge', 'value_followup']) tpl)) as fact
      from chosen ch
      join hub.tenants t on t.id = ch.tenant_id
      join hub.products p on p.id = ch.product_id
      left join contact ct on ct.tenant_id = ch.tenant_id
      left join activity a on a.tenant_id = ch.tenant_id and a.product_id = ch.product_id
      order by ch.stripe_created desc, t.slug, p.slug
      offset p_offset limit p_limit
    )
    select jsonb_build_object(
      'generatedAt', now(),
      'mode', case when v_live is null then 'unverified' when v_live then 'live' else 'test' end,
      'total', (select count(*)::integer from chosen),
      'truncated', (select count(*) from chosen) > p_offset + p_limit,
      'accounts', coalesce((select jsonb_agg(page.fact order by page.created desc, page.tenant, page.product) from page), '[]'::jsonb)));
end;
$$;
revoke all on function private.agent_lifecycle_json(integer, text, text, integer) from public, anon, authenticated, service_role, hub_app_server;

-- Only advertise the additive contract after both the receiver and the private helper are installed.
DO $$ DECLARE contract jsonb:=hub.get_backend_contract(); role_name text; BEGIN
 IF (contract @> '{"api_version":4}'::jsonb) IS NOT TRUE THEN RAISE EXCEPTION 'Unexpected backend contract' USING ERRCODE='55000'; END IF;
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='private.intel_industry_profiles'::regclass)
 OR NOT has_function_privilege('hub_app_server','private.intel_industry_receive(text,jsonb)','execute')
 OR position('require_hub_app_server' IN pg_get_functiondef('private.intel_industry_receive(text,jsonb)'::regprocedure))=0
 THEN RAISE EXCEPTION 'Missing private industry receiver boundary' USING ERRCODE='55000'; END IF;
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','hub_app_server'] LOOP
  IF has_table_privilege(role_name,'private.intel_industry_profiles','select,insert,update,delete,truncate') OR has_function_privilege(role_name,'private.intel_lifecycle_industry(uuid,text)','execute') THEN RAISE EXCEPTION 'Industry metadata is not private'; END IF;
  IF role_name<>'hub_app_server' AND has_function_privilege(role_name,'private.intel_industry_receive(text,jsonb)','execute') THEN RAISE EXCEPTION 'Industry receiver is not server-only'; END IF;
 END LOOP;
 IF NOT (contract->'features' @> '["platform.agents.intel-industry-sync.v1"]'::jsonb) THEN
  contract:=jsonb_set(contract,'{features}',(contract->'features')||'["platform.agents.intel-industry-sync.v1"]'::jsonb);
 END IF;
 EXECUTE format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L','select '||quote_literal(contract::text)||'::jsonb');
END $$;
REVOKE ALL ON FUNCTION hub.get_backend_contract() FROM public;
GRANT EXECUTE ON FUNCTION hub.get_backend_contract() TO anon,authenticated;
