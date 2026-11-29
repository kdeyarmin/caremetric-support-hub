/** Shared owner-alert serialization for Concierge, Sales and communication specialists.
 * All decision exceptions use the existing Concierge warning quota/rollup. The database
 * notifier owns channel-level idempotency: only definite failures may be retried.
 */
import { delivered } from '../notify.mjs';
import { easternDate, easternMidnight } from '../accounts/week.mjs';

const queues = new WeakMap();
export function serializeCommunicationAlert(store, send) {
  const previous = queues.get(store) ?? Promise.resolve();
  const turn = previous.then(send, send);
  queues.set(store, turn.catch(() => {}));
  return turn;
}

export function requireAlertDelivery(results) {
  if (results.some(item => item.delivery === 'failed'))
    throw Object.assign(new Error('The owner alert could not be delivered.'), { code: 'alert_not_delivered', transient: true });
  if (results.some(item => item.delivery === 'duplicate' && item.original === 'failed') && !results.some(delivered))
    throw Object.assign(new Error('The owner alert could not be delivered.'), { code: 'alert_not_delivered' });
  return results;
}

export async function boundedExceptionAlert({ store, notifier, task, snapshot, key, subject, body, attention = 'decision', now = () => new Date() }) {
  const prefix = 'concierge:warn:';
  const dedupeKey = prefix + key;
  return serializeCommunicationAlert(store, async () => {
    const day = easternDate(now());
    const since = task.budget?.dayStart ? new Date(task.budget.dayStart) : easternMidnight(day);
    const base = { severity: 'warning', attention, agentKey: task.agentKey, taskId: task.id, communicationReference: snapshot.reference };
    let results;
    try {
      const tried = await store.notificationCount({ prefix: dedupeKey, channel: 'email', since: new Date(0) }) > 0;
      if (!tried && await store.notificationCount({ prefix, channel: 'email', since }) >= 20) {
        results = await notifier.send({ severity: 'warning', attention: 'decision', agentKey: task.agentKey, taskId: task.id,
          subject: 'Many new messages today', body: 'More than 20 flagged messages have reached the Hub today, so they are no longer emailed one at a time.\n\nOpen Communications to see all of them.',
          dedupeKey: 'concierge:rollup:warning:' + day });
      } else {
        results = await notifier.send({ ...base, subject, body, dedupeKey });
      }
    } catch {
      // A database/transport exception is safe to retry under the same key; the notifier
      // never reopens a sent, pending or uncertain delivery.
      throw Object.assign(new Error('The owner alert could not be recorded.'), { code: 'alert_not_delivered', transient: true });
    }
    return requireAlertDelivery(results);
  });
}
