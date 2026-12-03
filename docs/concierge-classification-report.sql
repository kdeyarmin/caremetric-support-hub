-- Optional operator report. Review first; not a migration and not a scheduled job.
-- Run only from the existing authorized, read-only database context.
-- No message table, contact address, subject, body, matched text or identifiers are returned.
-- For clean post-release measurement, replace the cohort start below with the later of
-- the deployment timestamp and the rolling 30-day window. Old receipts can lack rules
-- and, before this patch, can lack the original category after model escalation.
BEGIN READ ONLY;

WITH params AS (
  SELECT now() - interval '30 days' AS since
), intake_candidates AS (
  SELECT t.payload->>'messageId' AS message_id, t.result, t.created_at, t.id
  FROM private.agent_tasks AS t CROSS JOIN params AS p
  WHERE t.agent_key = 'support_concierge'
    AND t.kind = 'concierge.communication'
    AND t.created_at >= p.since
    AND t.status IN ('done', 'awaiting_approval')
    AND coalesce(t.payload->>'ackFollowup', 'false') <> 'true'
    AND t.payload->>'messageId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND jsonb_typeof(t.result) = 'object'
    AND (t.result ? 'category' OR t.result->>'reason' = 'auto_reply')
), intake AS (
  -- One classified receipt per original inbound message; recovery tasks do not inflate counts.
  -- Prefer a receipt with recorded rule IDs, then the most recent classified receipt.
  SELECT DISTINCT ON (message_id) message_id, result
  FROM intake_candidates
  ORDER BY message_id,
    (CASE WHEN jsonb_typeof(result->'rules') = 'array' THEN 1 ELSE 0 END) DESC,
    created_at DESC, id DESC
), receipts AS (
  SELECT i.message_id, i.result,
    CASE
      WHEN coalesce(i.result->>'ruleCategory', i.result->>'category') IN
        ('security','legal','outage','cancellation','billing','sales','general','auto_reply','urgent')
      THEN coalesce(i.result->>'ruleCategory', i.result->>'category')
      WHEN i.result->>'reason' = 'auto_reply' THEN 'auto_reply'
      ELSE 'unknown'
    END AS rule_category,
    review.result AS specialist_result,
    guide.result AS guide_result
  FROM intake AS i
  LEFT JOIN LATERAL (
    SELECT t.result
    FROM private.agent_tasks AS t
    WHERE i.result->>'outcome' = 'delegated'
      AND t.kind = 'communication.review'
      AND t.request_key = 'communication-review:' || i.message_id
      AND t.agent_key = i.result->>'agent'
      AND t.payload->>'messageId' = i.message_id
    ORDER BY t.created_at DESC, t.id DESC LIMIT 1
  ) AS review ON true
  LEFT JOIN LATERAL (
    SELECT t.result
    FROM private.agent_tasks AS t
    WHERE review.result->>'next' = 'billing_guide'
      AND t.agent_key = 'support_concierge'
      AND t.kind = 'communication.billing_guide'
      AND t.request_key = 'communication-billing-guide:' || i.message_id
      AND t.payload->>'messageId' = i.message_id
    ORDER BY t.created_at DESC, t.id DESC LIMIT 1
  ) AS guide ON true
), expanded AS (
  SELECT r.*,
    CASE WHEN rule.value IN (
      'security.credential_change','security.hacked','security.unauthorized','security.someone_in_account','security.suspicious',
      'legal.counsel','legal.hipaa','legal.regulator',
      'outage.outage','outage.down_for_all','outage.nobody_can','outage.nobody_can_positive','outage.site_down',
      'cancellation.cancel','cancellation.cancel_service','cancellation.cancel_threat','cancellation.switching',
      'billing.refund','billing.charged','billing.payment','billing.invoice',
      'sales.pricing','sales.consulting','sales.customer_account','sales.conversation',
      'empty','auto_reply','bounce','[no_match]','[unrecorded]'
    ) THEN rule.value ELSE '[unrecognized]' END AS rule_id
  FROM receipts AS r
  CROSS JOIN LATERAL jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(r.result->'rules') = 'array' THEN
      CASE WHEN jsonb_array_length(r.result->'rules') = 0 THEN '["[no_match]"]'::jsonb ELSE r.result->'rules' END
    ELSE '["[unrecorded]"]'::jsonb END
  ) AS rule(value)
)
SELECT CASE WHEN grouping(rule_category) = 1 THEN '[all_categories]' ELSE rule_category END AS category,
  CASE WHEN grouping(rule_id) = 1 THEN '[all_rules]' ELSE rule_id END AS rule_id,
  count(DISTINCT message_id) AS classified_messages,
  count(DISTINCT message_id) FILTER (WHERE rule_id = '[unrecorded]') AS missing_rule_receipts,
  count(DISTINCT message_id) FILTER (WHERE result->>'outcome' = 'delegated') AS specialist_handoffs,
  count(DISTINCT message_id) FILTER (WHERE result->>'resolution' = 'no_action') AS verified_no_action,
  count(DISTINCT message_id) FILTER (WHERE result->>'resolution' = 'exception') AS intake_exceptions,
  count(DISTINCT message_id) FILTER (WHERE CASE WHEN jsonb_typeof(result->'delivery') = 'array'
    THEN jsonb_array_length(result->'delivery') > 0 ELSE false END) AS intake_alert_receipts,
  count(DISTINCT message_id) FILTER (WHERE specialist_result->>'resolution' = 'queued'
    AND specialist_result->>'next' = 'billing_guide') AS billing_navigation_queued,
  count(DISTINCT message_id) FILTER (WHERE specialist_result->>'resolution' = 'exception') AS specialist_exceptions,
  count(DISTINCT message_id) FILTER (WHERE specialist_result->>'reason' IN ('billing_authority','billing_identity')) AS billing_authority_or_identity_exceptions,
  count(DISTINCT message_id) FILTER (WHERE specialist_result->>'reason' = 'vendor_finance_source') AS vendor_finance_exceptions,
  count(DISTINCT message_id) FILTER (WHERE result->>'outcome' = 'delegated'
    AND coalesce(specialist_result->>'resolution', '') NOT IN ('queued','exception')) AS specialist_no_disposition,
  count(DISTINCT message_id) FILTER (WHERE guide_result->>'resolution' = 'exception') AS billing_guide_exceptions,
  count(DISTINCT message_id) FILTER (WHERE guide_result->>'reply' = 'answer_proposed') AS billing_guide_approval_proposed
FROM expanded
GROUP BY GROUPING SETS ((rule_category, rule_id), (rule_category), ())
ORDER BY grouping(rule_category) DESC, category, grouping(rule_id) DESC, rule_id;

COMMIT;

-- Interpret carefully: a message may match several rule IDs. Never add per-rule rows to
-- get a unique message count; use the category/all-rules and all-categories/all-rules rows.
-- An alert receipt can represent a held, duplicate, suppressed or other disposition; it
-- is not proof that the owner received an individual email or SMS. A navigation task
-- queued is not proof of customer delivery. Missing specialist disposition is not a
-- false positive (it may be pending, superseded, disabled or failed).
-- The report identifies candidate unnecessary routing; a confirmed false-positive
-- rate requires independent authorized adjudication. No automatic rule changes follow.
