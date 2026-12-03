// Runs the operator report's actual SELECT on parameterized synthetic rows in the existing
// disposable PostgreSQL CI environment. No real task table, communication, recipient, or message
// is read, and no database objects are created. The only SQL substitutions are the fixture CTE
// and its three relation references; the production query's projections and joins are unchanged.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function verifyClassificationReport(admin) {
  const source = await readFile(new URL('../docs/concierge-classification-report.sql', import.meta.url), 'utf8');
  const match = source.match(/\nBEGIN READ ONLY;\s*(WITH params AS \([\s\S]*?);\s*COMMIT;/);
  assert.ok(match, 'report must retain its read-only transaction and SELECT');
  const select = match[1];
  assert.equal((select.match(/private\.agent_tasks\b/g) ?? []).length, 3, 'only the three known task table references are replaced');
  assert.doesNotMatch(select.replaceAll('private.agent_tasks', ''), /\b(?:private|public|hub|auth)\s*\./i,
    'the report may not read additional application relations');
  const query = 'WITH fixture_tasks AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS task('
    + 'id uuid, agent_key text, kind text, request_key text, status text, created_at timestamptz, payload jsonb, result jsonb)), '
    + select.replace(/^WITH /, '').replaceAll('private.agent_tasks', 'fixture_tasks');

  const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const at = hours => new Date(Date.now() - hours * 3_600_000).toISOString();
  const tasks = [];
  const canary = 'SYNTHETIC-UNRECOGNIZED-RULE-CANARY';
  function task(message, result, {
    kind = 'concierge.communication', agent = 'support_concierge', status = 'done', hours = 24,
    requestKey = 'concierge:' + id(message), payload = { messageId: id(message) },
  } = {}) {
    tasks.push({ id: id(100 + tasks.length), agent_key: agent, kind, status,
      request_key: requestKey, created_at: at(hours), payload, result });
  }
  const delegated = (category, rules, agent = 'account_manager') => ({
    outcome: 'delegated', category, rules, agent, resolution: 'queued', delivery: [],
  });
  const review = (message, result, agent = 'account_manager') => task(message, result, {
    kind: 'communication.review', agent, requestKey: 'communication-review:' + id(message),
  });
  const guide = (message, result) => task(message, result, {
    kind: 'communication.billing_guide', requestKey: 'communication-billing-guide:' + id(message),
    status: 'awaiting_approval',
  });

  task(1, delegated('billing', ['billing.invoice', 'billing.refund', 'billing.invoice']));
  review(1, { resolution: 'exception', reason: 'billing_authority' });
  // One inbound has two intake receipts. Prefer the recorded rule array even if the legacy
  // receipt was created later; a recovery must not double count the message.
  task(2, delegated('billing', ['billing.invoice']), { hours: 25 });
  task(2, delegated('billing', undefined), { requestKey: 'concierge-recovery:' + id(2), hours: 24 });
  review(2, { resolution: 'queued', next: 'billing_guide' });
  guide(2, { reply: 'answer_proposed' });
  task(3, delegated('general', []));
  review(3, { resolution: 'exception', reason: 'vendor_finance_source' });
  task(4, { outcome: 'closed', category: 'billing', rules: ['billing.invoice'], resolution: 'no_action' });
  task(5, delegated('billing', undefined));
  task(6, { outcome: 'alerted', category: 'billing', ruleCategory: 'general', rules: [],
    resolution: 'exception', delivery: ['email:sent'] });
  task(7, { outcome: 'alerted', category: canary, rules: [canary, null, { text: canary }], delivery: null });
  task(8, { outcome: 'skipped', reason: 'auto_reply' });
  task(9, { outcome: 'skipped', category: 'auto_reply', rules: ['auto_reply'], resolution: 'no_action' });
  task(10, delegated('cancellation', ['cancellation.cancel']));
  task(11, { outcome: 'alerted', category: 'security', rules: ['security.hacked'], delivery: ['sms:sent', 'email:sent'] });
  task(12, delegated('billing', ['billing.payment']));
  review(12, { resolution: 'queued', next: 'billing_guide' });
  guide(12, { resolution: 'exception' });
  // Excluded inputs: old receipts, follow-ups, work not yet completed, and invalid/non-classified tasks.
  task(13, delegated('billing', ['billing.invoice']), { hours: 40 * 24 });
  task(14, delegated('billing', ['billing.invoice']), { payload: { messageId: id(14), ackFollowup: true } });
  task(15, delegated('billing', ['billing.invoice']), { status: 'failed' });
  task(16, delegated('billing', ['billing.invoice']), { status: 'running' });
  task(17, delegated('billing', ['billing.invoice']), { payload: { messageId: canary } });
  task(18, { outcome: 'skipped', reason: 'answered' });
  task(19, delegated('billing', ['billing.invoice']), { agent: 'account_manager' });
  // A specialist receipt for the wrong agent must not be attributed to the intake.
  review(10, { resolution: 'exception', reason: 'billing_identity' }, 'chief_of_staff');

  const client = await admin.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const report = async data => (await client.query(query, [JSON.stringify(data)])).rows;
    const output = await report(tasks);
    assert.doesNotMatch(JSON.stringify(output), /SYNTHETIC-UNRECOGNIZED-RULE-CANARY|00000000-0000-4000-8000-/);
    const pick = (category, rule = '[all_rules]') => {
      const entry = output.find(row => row.category === category && row.rule_id === rule);
      assert.ok(entry, category + ' / ' + rule);
      return Object.fromEntries(Object.entries(entry).filter(([key]) => !['category', 'rule_id'].includes(key))
        .map(([key, value]) => [key, Number(value)]));
    };
    const total = pick('[all_categories]');
    assert.deepEqual(total, {
      classified_messages: 12, missing_rule_receipts: 2, specialist_handoffs: 6,
      verified_no_action: 2, intake_exceptions: 1, intake_alert_receipts: 2,
      billing_navigation_queued: 2, specialist_exceptions: 2,
      billing_authority_or_identity_exceptions: 1, vendor_finance_exceptions: 1,
      specialist_no_disposition: 2, billing_guide_exceptions: 1, billing_guide_approval_proposed: 1,
    });
    assert.equal(pick('billing').classified_messages, 5);
    assert.equal(pick('billing', 'billing.invoice').classified_messages, 3);
    assert.equal(pick('billing', 'billing.refund').classified_messages, 1);
    assert.equal(pick('billing', '[unrecorded]').classified_messages, 1);
    assert.equal(pick('general', '[no_match]').classified_messages, 2);
    assert.equal(pick('general').vendor_finance_exceptions, 1);
    assert.equal(pick('unknown', '[unrecognized]').classified_messages, 1);
    assert.equal(pick('auto_reply').missing_rule_receipts, 1);
    assert.equal(pick('cancellation').specialist_no_disposition, 1);
    assert.equal(pick('security').intake_alert_receipts, 1);
    const empty = await report([]);
    assert.equal(empty.length, 1);
    assert.equal(empty[0].category, '[all_categories]');
    assert.equal(empty[0].rule_id, '[all_rules]');
    assert.ok(Object.entries(empty[0]).filter(([key]) => !['category', 'rule_id'].includes(key))
      .every(([, value]) => Number(value) === 0), 'empty cohort returns zero totals');
    console.log('Concierge classification report: synthetic PostgreSQL aggregation, privacy, legacy receipts, deduplication, joins and empty cohorts verified.');
  } finally {
    try { await client.query('ROLLBACK'); } finally { client.release(); }
  }
}
