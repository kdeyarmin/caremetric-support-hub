/**
 * `concierge.sweep`, every five minutes: find the conversations whose newest inbound message has
 * settled and nobody has answered, and give each message its own task (`concierge.communication`).
 * The sweep itself looks at no message text and calls no model. Each task's request key is the
 * message's id, so a message is triaged once however often the sweep sees it, and a customer's
 * next message gets a task of its own.
 */
import { conciergeSettings } from './settings.mjs';

const batch = 10;

export function sweepHandler({ store, alertTexts = false, recovery = false, junk = () => false }) {
  return async function sweep(task, { signal } = {}) {
    const settings = conciergeSettings(task.agent?.config);
    const pending = await store.conciergePending({
      // An inbound text is alerted even while texts are not triaged (platform.agents.support-truth.v1): nothing is sent back for it.
      limit: batch, settleSeconds: settings.settleSeconds, windowHours: settings.windowHours,
      channels: alertTexts && !settings.channels.includes('sms') ? [...settings.channels, 'sms'] : settings.channels,
    });
    let enqueued = 0;
    for (const item of pending) {
      if (signal?.aborted) throw Object.assign(new Error('The sweep was stopped.'), { code: 'task_timeout', transient: true });
      const id = await store.enqueue(task.agentKey, 'concierge.communication', `concierge:${item.messageId}`, {
        payload: { communicationId: item.id, messageId: item.messageId }, priority: 5, sourceKind: 'communication', sourceRef: `CM-${item.reference}`,
      });
      if (id) enqueued += 1;
    }
    // Keep the normal new-message batch first. The second, bounded batch recovers old inbox messages
    // only when the database has proved there is no earlier send/proposal/handoff to replay.
    if (!recovery || task.agent?.autonomy !== 'act') return { result: { pending: pending.length, enqueued } };
    if (typeof store.conciergeRecoveryPending !== 'function') throw new Error('Communications recovery is declared but unavailable.');
    const older = await store.conciergeRecoveryPending({ limit: batch, channels: alertTexts && !settings.channels.includes('sms') ? [...settings.channels, 'sms'] : settings.channels });
    let recovered = 0;
    for (const item of older) {
      if (signal?.aborted) throw Object.assign(new Error('The sweep was stopped.'), { code: 'task_timeout', transient: true });
      const key = item.previouslyTriaged ? `concierge-recovery:${item.messageId}` : `concierge:${item.messageId}`;
      const id = await store.enqueue(task.agentKey, 'concierge.communication', key, {
        payload: { communicationId: item.id, messageId: item.messageId }, priority: 6, sourceKind: 'communication', sourceRef: `CM-${item.reference}`,
      });
      if (id) recovered += 1;
    }
    // The inbox sort's backlog (platform.agents.communications-junk.v1): an open email conversation triaged without a sort has its newest
    // message read for junk once, while the owner lets customer text go to the model (`junk` is read for each sweep).
    let sortPending = 0;
    let sortQueued = 0;
    if (junk() === true) {
      if (typeof store.conciergeSortPending !== 'function') throw new Error('Communications junk sorting is declared but unavailable.');
      const unsorted = await store.conciergeSortPending({ limit: batch });
      sortPending = unsorted.length;
      for (const item of unsorted) {
        if (signal?.aborted) throw Object.assign(new Error('The sweep was stopped.'), { code: 'task_timeout', transient: true });
        const id = await store.enqueue(task.agentKey, 'concierge.communication', `concierge-sort:${item.messageId}`, {
          payload: { communicationId: item.id, messageId: item.messageId, sortOnly: true }, priority: 6, sourceKind: 'communication', sourceRef: `CM-${item.reference}`,
        });
        if (id) sortQueued += 1;
      }
    }
    if (typeof store.conciergeAckPending !== 'function') throw new Error('Acknowledgment follow-up is declared but unavailable.');
    const acknowledged = await store.conciergeAckPending({ limit: batch, channels: settings.channels });
    let followedUp = 0;
    for (const item of acknowledged) {
      if (signal?.aborted) throw Object.assign(new Error('The sweep was stopped.'), { code: 'task_timeout', transient: true });
      const sales = item.agentKey === 'sales_executive';
      if (!sales && item.agentKey !== 'support_concierge') continue;
      if (sales && !['carebase','caremetric-intel'].includes(item.product)) continue;
      const id = await store.enqueue(item.agentKey, sales ? 'sales.reply' : 'concierge.communication', `communication-followup:${item.messageId}`, {
        payload: { communicationId: item.id, messageId: item.messageId, ackFollowup: true, ...(sales ? { product: item.product } : {}) },
        priority: 5, sourceKind: 'communication', sourceRef: `CM-${item.reference}`,
      });
      if (id) followedUp += 1;
    }
    if (typeof store.communicationReconcilePending !== 'function') throw new Error('Communication reconciliation is declared but unavailable.');
    const reconciliation = await store.communicationReconcilePending({ limit: batch });
    let reconciled = 0;
    for (const item of reconciliation) {
      if (signal?.aborted) throw Object.assign(new Error('The sweep was stopped.'), { code: 'task_timeout', transient: true });
      const id = await store.enqueue(task.agentKey, 'communication.reconcile', `communication-reconcile:${item.messageId}`, {
        payload: { communicationId: item.id, messageId: item.messageId }, priority: 6, sourceKind: 'communication', sourceRef: `CM-${item.reference}`,
      });
      if (id) reconciled += 1;
    }
    return { result: { pending: pending.length, enqueued, recoveryPending: older.length, recovered, acknowledgmentPending: acknowledged.length, followedUp, reconciliationPending: reconciliation.length, reconciled,
      ...(sortPending > 0 ? { sortPending, sortQueued } : {}) } };
  };
}
