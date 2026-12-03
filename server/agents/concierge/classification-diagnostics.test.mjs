import assert from 'node:assert/strict';
import { it } from 'vitest';
import { categorize } from './rules.mjs';
import { triageHandler } from './triage.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const messageId = '22222222-2222-4222-8222-222222222222';
const canary = 'SYNTHETIC-CANARY-7f3a91';
const now = () => new Date('2026-12-02T17:00:00Z');

function fixture(body, { overrides = {}, acting = true, handoff = true, notice = null, extra = {} } = {}) {
  const effects = { handoffs: [], alerts: [], proposals: [], runs: [], logs: [] };
  const snapshot = {
    id, reference: 42, channel: 'email', status: 'new', inquiryType: 'unclassified', productSlug: 'carebase',
    subject: 'Question', canEmail: true, senderVerified: true, headMessageId: messageId,
    latestInboundId: messageId, answered: false, messages: [{ id: messageId, direction: 'inbound', at: '2026-12-02T16:55:00Z', body }],
    ...overrides,
  };
  const store = {
    communicationSnapshot: async () => snapshot, notificationCount: async () => 0,
    communicationReviewHandoff: async value => { effects.handoffs.push(value); return handoff; },
    communicationNoticeDisposition: async () => notice,
    startRun: async (...args) => { effects.runs.push(args); return 'run'; },
    finishRun: async (...args) => { effects.runs.push(args); },
    proposeAction: async value => { effects.proposals.push(value); return { created: true, status: 'proposed' }; },
  };
  const notifier = { send: async value => {
    effects.alerts.push(value);
    return (value.severity === 'urgent' ? ['sms', 'email'] : ['email']).map(channel => ({ channel, delivery: 'sent' }));
  } };
  const handler = triageHandler({ store, notifier, resolutionFirst: true, noticeDisposition: notice !== null,
    log: line => effects.logs.push(line), ...extra });
  const task = { id: 'task', agentKey: 'support_concierge', kind: 'concierge.communication', attempts: 1,
    payload: { communicationId: id, messageId }, agent: { autonomy: acting ? 'act' : 'propose', config: {} } };
  return { effects, run: async () => (await handler(task, { now })).result };
}

it('retains every winning billing rule on a nonurgent handoff without alerting or replying', async () => {
  const h = fixture('Please refund the invoice. ' + canary);
  const r = await h.run();
  assert.equal(r.category, 'billing');
  assert.deepEqual(r.rules, ['billing.refund', 'billing.invoice']);
  assert.equal(r.severity, 'warning');
  assert.equal(r.reviewCategory, 'billing');
  assert.equal(r.outcome, 'delegated');
  assert.deepEqual(r.delivery, []);
  assert.deepEqual(h.effects.handoffs, [{ id, messageId, agentKey: 'account_manager', category: 'billing' }]);
  assert.equal(h.effects.alerts.length, 0);
  assert.equal(h.effects.proposals.length, 0);
  assert.ok(!JSON.stringify([r, h.effects]).includes(canary));
});

it('keeps navigation and cancellation distinguishable during specialist routing', async () => {
  for (const [body, category, rule] of [
    ['Where can I view my invoice?', 'billing', 'billing.invoice'],
    ['Please cancel my subscription.', 'cancellation', 'cancellation.cancel'],
    ['I will cancel.', 'cancellation', 'cancellation.cancel_threat'],
  ]) {
    const h = fixture(body);
    const r = await h.run();
    assert.equal(r.reviewCategory, category);
    assert.deepEqual(r.rules, [rule]);
    assert.equal(r.severity, 'warning');
    assert.equal(h.effects.alerts.length, 0);
    assert.equal(h.effects.proposals.length, 0);
  }
});

it('keeps urgent outage delivery and rule IDs on a successful handoff', async () => {
  const h = fixture('Everything is down for every user.');
  const r = await h.run();
  assert.equal(r.agent, 'platform_engineer');
  assert.deepEqual(r.rules, ['outage.down_for_all', 'outage.site_down']);
  assert.equal(r.severity, 'urgent');
  assert.deepEqual(r.delivery, ['sms:sent', 'email:sent']);
  assert.equal(h.effects.alerts[0].attention, 'now');
  assert.equal(h.effects.proposals.length, 0);
});

it('preserves urgent security and legal priority over financial keywords', async () => {
  for (const [body, category, rule] of [
    ['My account was hacked. Refund my invoice.', 'security', 'security.hacked'],
    ['My attorney will contact you. Cancel my subscription.', 'legal', 'legal.counsel'],
  ]) {
    const h = fixture(body);
    const r = await h.run();
    assert.equal(r.category, category);
    assert.deepEqual(r.rules, [rule]);
    assert.equal(r.severity, 'urgent');
    assert.equal(h.effects.handoffs.length, 0);
    assert.equal(h.effects.proposals.length, 0);
    assert.equal(h.effects.alerts[0].attention, 'now');
  }
});

it('never delegates sensitive or truncated billing messages or sends them to a model', async () => {
  for (const body of ['Invoice for MRN 1234567. ' + canary, 'Invoice. ' + 'x'.repeat(4000)]) {
    const h = fixture(body, { extra: { drafting: { model: { run: () => { throw Error('unexpected model call'); } } } } });
    const r = await h.run();
    assert.equal(r.category, 'billing');
    assert.deepEqual(r.rules, ['billing.invoice']);
    assert.equal(r.severity, 'warning');
    assert.equal(h.effects.handoffs.length, 0);
    assert.equal(h.effects.proposals.length, 0);
    assert.equal(h.effects.alerts.length, 1);
    assert.ok(!/1234567|SYNTHETIC-CANARY/.test(JSON.stringify([r, h.effects])));
  }
});

it('records vendor-finance routing independently of the lexical category', async () => {
  for (const [body, category, rules] of [
    ['Your monthly statement is ready.', 'general', []],
    ['Your invoice is ready.', 'billing', ['billing.invoice']],
  ]) {
    const h = fixture(body, { notice: 'vendor_finance', overrides: { sender: { machine: true } } });
    const r = await h.run();
    assert.equal(r.category, category);
    assert.deepEqual(r.rules, rules);
    assert.equal(r.reviewCategory, 'billing');
    assert.equal(r.agent, 'account_manager');
    assert.deepEqual(r.delivery, []);
    assert.equal(h.effects.proposals.length, 0);
  }
});

it('retains the matched rule and existing owner exception if a specialist refuses', async () => {
  const h = fixture('Where can I view my invoice?', { handoff: false });
  const r = await h.run();
  assert.equal(r.resolution, 'exception');
  assert.deepEqual(r.rules, ['billing.invoice']);
  assert.deepEqual(r.delivery, ['email:sent']);
  assert.equal(h.effects.proposals.length, 0);
});

it('records rule IDs on verified no-action closures and automatic replies', async () => {
  const h = fixture('Invoice information in a verified informational digest.', { notice: 'marketing_digest' });
  const r = await h.run();
  assert.equal(r.outcome, 'closed');
  assert.equal(r.resolution, 'no_action');
  assert.deepEqual(r.rules, ['billing.invoice']);
  assert.equal(h.effects.alerts.length, 0);
  for (const acting of [true, false]) {
    const a = fixture('I am currently out of the office.', { acting, overrides: { subject: 'Automatic reply: Hello', sender: { machine: true } } });
    const ar = await a.run();
    assert.equal(ar.outcome, 'skipped');
    assert.equal(ar.category, 'auto_reply');
    assert.deepEqual(ar.rules, ['auto_reply']);
    assert.equal(a.effects.alerts.length, 0);
  }
});

it('does not invent a classification for an already closed conversation', async () => {
  const h = fixture('Refund my invoice.', { overrides: { status: 'closed' } });
  const r = await h.run();
  assert.equal(r.reason, 'closed');
  assert.ok(!Object.hasOwn(r, 'rules'));
  assert.equal(h.effects.alerts.length, 0);
});

it('preserves the first rule category when the model raises the final category', async () => {
  const h = fixture('How do I export the roster?', { extra: { drafting: {
    guides: { top: async () => [{ title: 'Roster', body: 'Reviewed guide' }] },
    model: { run: async () => ({ outcome: 'completed', output: { category: 'billing', urgency: 'routine', possiblePhi: false } }) },
  } } });
  const r = await h.run();
  assert.equal(r.category, 'billing');
  assert.equal(r.ruleCategory, 'general');
  assert.deepEqual(r.rules, []);
  assert.equal(r.severity, 'warning');
  assert.equal(h.effects.proposals.length, 0);
});

it('preserves rule precedence, quoted text handling and trial disclosures', () => {
  const cases = [
    ['My account was hacked. Refund my invoice.', 'security', ['security.hacked']],
    ['Please cancel my subscription and refund my invoice.', 'cancellation', ['cancellation.cancel']],
    ['How do I export the roster?\n> Your invoice is ready.', 'general', []],
    ['A 30-day free trial with no credit card.', 'sales', ['sales.pricing']],
    ['No credit card needed to start. Refund my payment.', 'billing', ['billing.refund']],
  ];
  for (const [text, category, reasons] of cases) assert.deepEqual(categorize({ text }), { category, reasons });
});
