/**
 * A second, role-specific, read-only pass on a message the Concierge could not settle.
 * The task holds only IDs and a fixed category. No customer text is sent to a model, URL,
 * owner notification or task receipt. Never change a subscription or restart a service.
 */
import { permanent, recordRun } from '../tasks/shared.mjs';
import { boundedExceptionAlert } from './alerts.mjs';
import { checkTarget, rateLimited } from '../tasks/probe.mjs';
import { categorize } from './rules.mjs';
import { screenIdentifiers } from './screen.mjs';
import { replyRoute } from './policy.mjs';
import { wrapReply } from './templates.mjs';

const feature = 'platform.agents.communications-resolution.v1';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const allowed = {
  account_manager: ['billing','cancellation'],
  platform_engineer: ['outage'],
  chief_of_staff: ['business_notice'],
  support_concierge: ['channel_review'],
};
const billingProducts = new Set(['carebase','breathe','caremetric-intel']);
const guideTitle = 'Plans, add-ons, invoices, and payments';
const guideText = 'Open Plans & add-ons in Customer center and select the connected application. Use Invoices & payments to update shared payment details or pay an open invoice in Stripe.';
const billingKinds = {
  invoice: /^(?:hi[,.!]?\s+|hello[,.!]?\s+)?(?:how|where) (?:can|do) (?:i|we) (?:find|view|open|access|pay) (?:(?:my|our|an|the) )?(?:open )?invoices?[?.!]?$/i,
  payment: /^(?:hi[,.!]?\s+|hello[,.!]?\s+)?(?:how|where) (?:can|do) (?:i|we) (?:update|change|manage) (?:(?:my|our|the) )?(?:shared )?(?:payment (?:method|details)|credit card)[?.!]?$/i,
};

/** An exact, simple navigation question, not an account-specific issue or financial instruction. */
export function billingNavigation(snapshot, inbound) {
  if (!snapshot || snapshot.answered || !billingProducts.has(snapshot.productSlug) || !inbound?.body || inbound.body.length > 180
      || (snapshot.channel !== 'chat' && !(snapshot.channel === 'email' && snapshot.senderVerified === true))
      || Object.values(snapshot.sender ?? {}).some(value => value === true)
      || screenIdentifiers(`${snapshot.subject ?? ''}\n${inbound.body}`).flagged) return false;
  const reading = categorize({ text: inbound.body, subject: snapshot.subject });
  if (reading.category !== 'billing') return false;
  const text = inbound.body.trim().replace(/\s+/g, ' ');
  return Object.values(billingKinds).some(pattern => pattern.test(text));
}

/** The approved guide must still be published for this particular product and contain both steps. */
async function publishedBillingGuide(guides, productSlug) {
  if (typeof guides?.top !== 'function') return null;
  const found = await guides.top('Plans add-ons invoices payments update shared payment details pay an open invoice', { productSlug });
  return (Array.isArray(found) ? found : []).find(g => g.title === guideTitle && /Open Plans & add-ons in Customer center/i.test(g.body ?? '')
    && /Use Invoices & payments to update shared payment details or pay an open invoice in Stripe/i.test(g.body ?? '')) ?? null;
}

export function communicationReviewHandlers({ store, notifier, features = null, targets = [], fetchImpl = fetch, guides = null, log = line => console.warn(line) }) {
  if (!(features?.has?.(feature) || (Array.isArray(features) && features.includes(feature)))) return {};
  const notices = features?.has?.('platform.agents.communications-notices.v1') || (Array.isArray(features) && features.includes('platform.agents.communications-notices.v1'));
  const read = async task => {
    const payload = task.payload ?? {};
    if (!uuid.test(payload.communicationId ?? '') || !uuid.test(payload.messageId ?? '')) throw permanent('invalid_payload');
    const snapshot = await store.communicationSnapshot({ id: payload.communicationId, messages: 1, chars: 4000 });
    if (!snapshot || snapshot.status === 'closed' || snapshot.answered || snapshot.latestInboundId !== payload.messageId) return null;
    const inbound = snapshot.messages?.find(item => item.id === payload.messageId);
    if (!inbound) return null;
    return { snapshot, inbound, payload };
  };
  const notify = (task, snapshot, reason, detail, attention = 'decision') => boundedExceptionAlert({
    store, notifier, task, snapshot, key: `review:${task.id}:${reason}`, subject: `CM-${snapshot.reference}: specialist review`, body: detail, attention,
  });
  async function exception(task, snapshot, reason, detail, attention = 'decision', facts = {}) {
    await notify(task, snapshot, reason, detail, attention);
    await recordRun({ store, log }, task, { promptVersion: 'communication.review.1', summary: `CM-${snapshot.reference}: ${reason}.` });
    return { result: { resolution: 'exception', reason, reference: snapshot.reference, ...facts } };
  }
  const interrupted = signal => { if (signal?.aborted) throw Object.assign(new Error('The task was stopped.'), { code: 'task_timeout', transient: true }); };

  async function review(task, { signal } = {}) {
    const category = task.payload?.category;
    if (!allowed[task.agentKey]?.includes(category)) throw permanent('invalid_payload');
    if (task.agent?.autonomy !== 'act') return { result: { resolution: 'exception', reason: 'workforce_disabled' } };
    const context = await read(task);
    if (!context) return { result: { skipped: 'superseded_or_closed' } };
    const { snapshot, inbound, payload } = context;
    interrupted(signal);
    if (inbound.body.length >= 4000 || screenIdentifiers(`${snapshot.subject ?? ''}\n${inbound.body}`).flagged)
      return exception(task, snapshot, 'sensitive_review', 'The specialist stopped because the message may contain private identifiers or was truncated. No external response or account change was made.');
    if (category === 'billing' || category === 'cancellation') {
      if (category === 'billing' && notices && snapshot.senderVerified === true && typeof store.communicationNoticeDisposition === 'function'
          && await store.communicationNoticeDisposition({ id: snapshot.id, messageId: inbound.id, taskId: null }) === 'vendor_finance') {
        return exception(task, snapshot, 'vendor_finance_source',
          'The Account Manager identified an authenticated vendor financial notice. Reconcile against the authorized vendor ledger or finance feed. No expense, payment, refund or paid status was recorded from the email alone.', 'update');
      }
      if (category === 'billing' && billingNavigation(snapshot, inbound) && await publishedBillingGuide(guides, snapshot.productSlug)) {
        interrupted(signal);
        // The Account Manager does not acquire communication.answer permission. Only the already-authorized
        // Concierge can execute the public guide reply, through the standard approval and delivery checks.
        await store.enqueue('support_concierge', 'communication.billing_guide', `communication-billing-guide:${payload.messageId}`, {
          payload: { communicationId: payload.communicationId, messageId: payload.messageId }, priority: 3,
          sourceKind: 'communication', sourceRef: `CM-${snapshot.reference}`,
        });
        return { result: { resolution: 'queued', reference: snapshot.reference, next: 'billing_guide' } };
      }
      const known = snapshot.channel === 'email' && snapshot.senderVerified === true && (snapshot.account?.paying === true || snapshot.account?.trialing === true);
      return exception(task, snapshot, known ? 'billing_authority' : 'billing_identity',
        known ? 'The Account Manager checked the billing mirror and found a current customer relationship. The request requires account-specific verification or an authorized billing decision. No financial action was taken.'
          : 'The Account Manager checked the available identity and account flags. It could not establish both a verified sender and a current account relationship. No financial action or account disclosure was made.');
    }
    if (category === 'outage') {
      const key = snapshot.productSlug === 'caremetric-intel' ? 'intel' : snapshot.productSlug;
      const target = targets.find(t => t.key === key);
      let facts = { probe: 'unavailable' };
      let detail = 'The Engineer has no confirmed health endpoint for this product; the customer report needs case-specific diagnostics.';
      if (target) {
        const check = await checkTarget(target, { fetchImpl, signal });
        interrupted(signal);
        facts = { probe: rateLimited(check) ? 'rate_limited' : check.ok ? 'healthy' : 'unhealthy', statusCode: check.statusCode };
        detail = check.ok ? 'The Engineer checked the product health endpoint and it responded. This does not resolve a reported user-specific problem; further authenticated diagnostics may be needed.'
          : rateLimited(check) ? 'The Engineer attempted a health check but was rate-limited; availability is unconfirmed.'
            : 'The Engineer checked the product health endpoint and did not get a healthy response. Remediation requires a further authorized investigation.';
      }
      return exception(task, snapshot, 'incident_diagnostics', detail + ' No restart or deployment was performed.', 'update', facts);
    }
    if (category === 'business_notice') {
      const verified = snapshot.senderVerified === true;
      return exception(task, snapshot, 'vendor_action',
        verified ? 'The Chief of Staff reviewed the correspondence. It is not a routine customer request and there is no authorized, verified automatic action for this notice. Inspect the specific business item before accepting terms, paying, changing credentials, or responding.'
          : 'The Chief of Staff reviewed the correspondence but could not verify the sending identity. No link, attachment, credential request, or third-party action was followed.');
    }
    return exception(task, snapshot, 'channel_review', 'The Concierge checked the contact route. This conversation has no authorized automatic delivery path for a substantive response. No message or telephone call was sent.');
  }

  async function billingGuide(task, { signal } = {}) {
    if (task.agentKey !== 'support_concierge' || task.agent?.autonomy !== 'act') return { result: { resolution: 'exception', reason: 'workforce_disabled' } };
    const context = await read(task);
    if (!context) return { result: { skipped: 'superseded_or_closed' } };
    const { snapshot, inbound } = context;
    if (!billingNavigation(snapshot, inbound) || !await publishedBillingGuide(guides, snapshot.productSlug))
      return exception(task, snapshot, 'knowledge_or_draft_blocker', 'The approved billing guide or safe navigation criteria no longer match. No billing response was sent.');
    interrupted(signal);
    const route = replyRoute(snapshot);
    if (!['email','chat'].includes(route)) return exception(task, snapshot, 'channel_review', 'No authorized email or chat route remains for this reply.');
    const body = wrapReply(guideText, route);
    const proposal = await store.proposeAction({ taskId: task.id, kind: 'communication.answer', targetKind: 'communication', targetId: `CM-${snapshot.reference}`, preview: body,
      input: { communicationId: snapshot.id, reference: snapshot.reference, channel: snapshot.channel, route, basedOnMessageId: snapshot.headMessageId,
        body, classification: { category: 'general', phi: false, drafted: true }, template: 'drafted', sources: [guideTitle] } });
    if (proposal.created === false) {
      if (proposal.status === 'proposed') await notify(task, snapshot, 'approval_required', 'The Concierge prepared the published, read-only billing navigation answer. This response awaits the existing approval policy; no billing change was made.');
      return { result: { resolution: 'queued', reference: snapshot.reference, reply: 'already_proposed' } };
    }
    if (proposal.status !== 'auto_approved') {
      await notify(task, snapshot, 'approval_required', 'The Concierge prepared the published, read-only billing navigation answer. This response awaits the existing approval policy; no billing change was made.');
    }
    return { status: 'awaiting_approval', result: { resolution: 'queued', reference: snapshot.reference, reply: proposal.status === 'auto_approved' ? 'answer_approved' : 'answer_proposed' } };
  }
  async function reconcile(task, { signal } = {}) {
    if (task.agentKey !== 'support_concierge' || task.agent?.autonomy !== 'act')
      return { result: { resolution: 'exception', reason: 'workforce_disabled' } };
    const payload = task.payload ?? {};
    if (!uuid.test(payload.communicationId ?? '') || !uuid.test(payload.messageId ?? '')) throw permanent('invalid_payload');
    const context = await store.communicationReconcileSnapshot({ id: payload.communicationId, messageId: payload.messageId });
    if (!context) return { result: { skipped: 'superseded_or_resolved' } };
    const reasons = {
      previously_rejected: 'An earlier proposed reply was rejected. Do not replay it.',
      approval_expired: 'An earlier approval expired. Do not replay it.',
      approval_required: 'An existing response requires its original authorization.',
      delivery_uncertain: 'A prior send is unconfirmed. Confirm delivery with the provider before any resend.',
      delivery_failed: 'A prior response failed. The original delivery needs reconciliation before a new reply.',
      staff_note_review: 'Staff recorded an internal note; confirm its disposition before contacting the customer.',
      ack_sender_unverified: 'Only an acknowledgment was sent; the historical email sender cannot be authenticated. Do not send another message without verified identity.',
      aged_backlog: 'The conversation exceeds the automatic send-recovery window. Review its current relevance without automatically contacting the sender.',
      prior_action_review: 'A previous executed action prevents automatic replay; the conversation still needs a disposition.',
    };
    if (!Object.hasOwn(reasons, context.reason)) throw permanent('invalid_reconciliation_reason');
    interrupted(signal);
    // Reconciliation is deliberately internal: no proposeAction, provider call, or per-item owner
    // alert. The durable exception is included in the existing periodic owner summary.
    await recordRun({ store, log }, task, {
      promptVersion: 'communication.reconcile.1',
      summary: `CM-${context.reference}: ${context.reason}.`,
    });
    return { result: { resolution: 'exception', reason: context.reason, reference: context.reference, nextStep: reasons[context.reason] } };
  }
  return { 'communication.review': review, 'communication.billing_guide': billingGuide, 'communication.reconcile': reconcile };
}
