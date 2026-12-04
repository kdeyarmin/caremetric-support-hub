import { describe, expect, it, vi } from 'vitest';
import { delivered, ownerNotifier, renderOwnerEmail } from './notify.mjs';

const origin = 'https://support-hub-web-production.up.railway.app';
const fixture = ({ duplicate = false, original = 'pending', sms = { configured: true }, email = { configured: true }, phone = '+12025550701', ownerEmail = 'owner@example.test' } = {}) => {
  const calls = [];
  const logs = [];
  const store = {
    notifyBegin: vi.fn(async input => { calls.push(`begin ${input.channel}`); return { id: `n-${input.channel}`, duplicate, status: original }; }),
    notifyFinish: vi.fn(async (id, delivery) => { calls.push(`finish ${id} ${delivery}`); }),
    ownerContact: vi.fn(async () => (phone ? { phone } : null)),
  };
  const senders = {
    sms: { ...sms, send: vi.fn(async () => { calls.push('send sms'); return { delivery: 'sent', id: 'SM1' }; }) },
    email: { ...email, send: vi.fn(async () => { calls.push('send email'); return { delivery: 'sent', id: 'SG1' }; }) },
  };
  return { store, senders, calls, logs, notifier: ownerNotifier({ store, sms: senders.sms, email: senders.email, ownerEmail, publicOrigin: origin, log: line => logs.push(line) }) };
};

describe('owner notifier', () => {
  it('records a message before sending it and the outcome after', async () => {
    const { notifier, calls, senders } = fixture();
    const results = await notifier.send({ severity: 'warning', subject: 'Trial ending', body: 'Two trials end this week.', dedupeKey: 'k1', agentKey: 'chief_of_staff' });
    expect(results).toEqual([{ channel: 'email', delivery: 'sent' }]);
    expect(calls).toEqual(['begin email', 'send email', 'finish n-email sent']);
    expect(senders.email.send).toHaveBeenCalledWith('owner@example.test', 'Trial ending', { text: expect.any(String), html: expect.stringContaining('Trial ending') });
    expect(senders.sms.send).not.toHaveBeenCalled();
  });

  it('sends an urgent item by text and by email', async () => {
    const { notifier, senders, calls } = fixture();
    const results = await notifier.send({ severity: 'urgent', subject: 'Hub is down', body: 'The Hub probe failed twice.\n\nChecked at 07:05.', dedupeKey: 'k2' });
    expect(results).toEqual([{ channel: 'sms', delivery: 'sent' }, { channel: 'email', delivery: 'sent' }]);
    expect(senders.sms.send).toHaveBeenCalledWith('+12025550701', 'CareMetric: Hub is down. The Hub probe failed twice.');
    expect(calls.indexOf('send sms')).toBeGreaterThan(calls.indexOf('begin sms'));
  });

  it('emails the caller\'s own layout when it provides one, and stores the plain body', async () => {
    const { notifier, senders, store } = fixture();
    const blocks = [{ type: 'callout', tone: 'success', title: 'All clear.', text: 'Nothing needs you.' }, { type: 'details', rows: [['Runs', '12']] }];
    await notifier.send({ severity: 'info', subject: 'Brief', body: 'Nothing needs you.\n\nYesterday: 12 runs.', dedupeKey: 'k-blocks', blocks });
    const [, , content] = senders.email.send.mock.calls[0];
    expect(content.html).toContain('All clear.');
    expect(content.html).toContain('Runs');
    expect(content.text).toContain('Runs: 12');
    expect(store.notifyBegin).toHaveBeenCalledWith(expect.objectContaining({ body: 'Nothing needs you.\n\nYesterday: 12 runs.', channel: 'email' }));
  });

  it('refuses blocks that are not a non-empty list', async () => {
    const { notifier } = fixture();
    for (const blocks of [[], 'x', {}, 3]) {
      await expect(notifier.send({ severity: 'info', subject: 'S', body: 'B', dedupeKey: 'k-bad', blocks }), JSON.stringify(blocks)).rejects.toThrow(TypeError);
    }
  });

  it('records a text as failed, not unknown, when the number to text cannot be looked up, because nothing was sent', async () => {
    const { notifier, store, senders } = fixture();
    store.ownerContact.mockRejectedValue(new Error('database blip'));
    const results = await notifier.send({ severity: 'urgent', subject: 'Hub is down', body: 'The Hub probe failed twice.', dedupeKey: 'k-contact' });
    // The email still goes, and the failed text can be retried under the same key.
    expect(results).toEqual([{ channel: 'sms', delivery: 'failed' }, { channel: 'email', delivery: 'sent' }]);
    expect(senders.sms.send).not.toHaveBeenCalled();
    expect(store.notifyFinish).toHaveBeenCalledWith('n-sms', 'failed', null);
    // A text the provider was given and then threw on may have gone, so it stays unknown and is never resent.
    const sent = fixture();
    sent.senders.sms.send.mockRejectedValue(new Error('socket hang up'));
    expect(await sent.notifier.send({ severity: 'urgent', subject: 'Hub is down', body: 'The Hub probe failed twice.', dedupeKey: 'k-socket' })).toEqual([{ channel: 'sms', delivery: 'unknown' }, { channel: 'email', delivery: 'sent' }]);
  });

  it('keeps a text within two segments', async () => {
    const { notifier, senders } = fixture();
    await notifier.send({ severity: 'urgent', subject: 'S'.repeat(100), body: 'B'.repeat(900), dedupeKey: 'k3' });
    const [, text] = senders.sms.send.mock.calls[0];
    expect(text.length).toBeLessThanOrEqual(320);
    expect(text.endsWith('…')).toBe(true);
  });

  it('does not send a duplicate', async () => {
    const { notifier, senders, store } = fixture({ duplicate: true });
    expect(await notifier.send({ severity: 'urgent', subject: 'Hub is down', body: 'Down.', dedupeKey: 'k4' })).toEqual([{ channel: 'sms', delivery: 'duplicate', original: 'pending' }, { channel: 'email', delivery: 'duplicate', original: 'pending' }]);
    expect(senders.sms.send).not.toHaveBeenCalled();
    expect(senders.email.send).not.toHaveBeenCalled();
    expect(store.notifyFinish).not.toHaveBeenCalled();
  });

  it('says what became of the earlier attempt, so a repeat is not taken for a delivery', async () => {
    for (const [original, reached] of [['sent', true], ['pending', false], ['unknown', false], ['suppressed', false], ['failed', false]]) {
      const { notifier } = fixture({ duplicate: true, original });
      const results = await notifier.send({ severity: 'info', subject: 'Brief', body: 'Hello.', dedupeKey: `k-${original}` });
      expect(results, original).toEqual([{ channel: 'email', delivery: 'duplicate', original }]);
      expect(results.some(delivered), original).toBe(reached);
    }
    expect(delivered({ channel: 'email', delivery: 'sent' })).toBe(true);
    expect(delivered({ channel: 'email', delivery: 'failed' })).toBe(false);
    expect(delivered({ channel: 'email', delivery: 'duplicate' })).toBe(false);
    // Held for the end-of-day summary counts as delivered, now and on a repeat: the task that raised it is done.
    expect(delivered({ channel: 'email', delivery: 'held' })).toBe(true);
    expect(delivered({ channel: 'email', delivery: 'duplicate', original: 'held' })).toBe(true);
  });

  it('records a channel it cannot use as suppressed instead of failing', async () => {
    for (const [options, channel] of [
      [{ sms: { configured: false } }, 'sms'], [{ phone: null }, 'sms'], [{ email: { configured: false } }, 'email'], [{ ownerEmail: 'not-an-address' }, 'email'], [{ ownerEmail: null }, 'email'],
    ]) {
      const { notifier, store } = fixture(options);
      const results = await notifier.send({ severity: 'urgent', subject: 'Hub is down', body: 'Down.', dedupeKey: 'k5' });
      expect(results.find(result => result.channel === channel).delivery, JSON.stringify(options)).toBe('suppressed');
      expect(store.notifyFinish).toHaveBeenCalledWith(`n-${channel}`, 'suppressed', null);
    }
  });

  it('records what the provider said, and an exception as an unknown outcome', async () => {
    const failed = fixture();
    failed.senders.email.send.mockResolvedValue({ delivery: 'failed', id: null });
    expect(await failed.notifier.send({ subject: 'S', body: 'B', dedupeKey: 'k6' })).toEqual([{ channel: 'email', delivery: 'failed' }]);
    expect(failed.store.notifyFinish).toHaveBeenCalledWith('n-email', 'failed', null);
    const thrown = fixture();
    thrown.senders.email.send.mockRejectedValue(new Error('socket hang up'));
    expect(await thrown.notifier.send({ subject: 'S', body: 'B', dedupeKey: 'k7' })).toEqual([{ channel: 'email', delivery: 'unknown' }]);
  });

  it('does not fail the task when the outcome cannot be recorded', async () => {
    const { notifier, store, logs } = fixture();
    store.notifyFinish.mockRejectedValue(new Error('db down'));
    expect(await notifier.send({ subject: 'S', body: 'B', dedupeKey: 'k8' })).toEqual([{ channel: 'email', delivery: 'sent' }]);
    expect(JSON.parse(logs[0])).toEqual({ event: 'hub_agent_notification_unsettled', channel: 'email' });
  });

  it('refuses a malformed notification', async () => {
    const { notifier } = fixture();
    await expect(notifier.send({ severity: 'loud', subject: 'S', body: 'B', dedupeKey: 'k' })).rejects.toThrow(/severity/);
    await expect(notifier.send({ subject: 'S', body: 'B' })).rejects.toThrow(/dedupe key/);
    await expect(notifier.send({ subject: '', body: 'B', dedupeKey: 'k' })).rejects.toThrow(/subject/);
  });

  it('clips what it stores', async () => {
    const { notifier, store } = fixture();
    await notifier.send({ subject: 'S'.repeat(300), body: 'B'.repeat(5000), dedupeKey: 'k9' });
    const input = store.notifyBegin.mock.calls[0][0];
    expect(input.subject.length).toBe(200);
    expect(input.body.length).toBe(4000);
  });
});

describe('the end-of-day summary (owner decision 2026-11-18)', () => {
  const holding = (hold, over = {}) => {
    const made = fixture(over);
    made.store.notifyHold = vi.fn(async (id, attention) => { made.calls.push(`hold ${id} ${attention}`); return 'held'; });
    made.notifier = ownerNotifier({ store: made.store, sms: made.senders.sms, email: made.senders.email, ownerEmail: 'owner@example.test', publicOrigin: origin, hold, log: line => made.logs.push(line) });
    return made;
  };

  it('holds news for the summary instead of emailing it, and says so', async () => {
    const hold = vi.fn(attention => attention === 'update');
    const { notifier, calls, senders } = holding(hold);
    const results = await notifier.send({ severity: 'info', subject: 'Social media weekly', body: 'Three posts.', dedupeKey: 'k-weekly', attention: 'update' });
    expect(results).toEqual([{ channel: 'email', delivery: 'held' }]);
    expect(results.some(delivered)).toBe(true);
    expect(calls).toEqual(['begin email', 'hold n-email update']);
    expect(senders.email.send).not.toHaveBeenCalled();
    expect(hold).toHaveBeenCalledWith('update');
  });

  it('waits for a hold check that answers later, and sends when it fails', async () => {
    const later = holding(async attention => attention === 'update');
    expect(await later.notifier.send({ severity: 'info', subject: 'FYI', body: 'News.', dedupeKey: 'k-async', attention: 'update' })).toEqual([{ channel: 'email', delivery: 'held' }]);
    const failing = holding(async () => { throw new Error('database blip'); });
    expect(await failing.notifier.send({ severity: 'info', subject: 'FYI', body: 'News.', dedupeKey: 'k-async-2', attention: 'update' })).toEqual([{ channel: 'email', delivery: 'sent' }]);
  });

  it('emails at once what cannot wait, and anything the owner has not chosen to hold', async () => {
    const { notifier, senders, store } = holding(attention => attention !== 'now');
    expect(await notifier.send({ severity: 'warning', subject: 'Still unanswered after 4 hours: contact CM-1201', body: 'Waiting.', dedupeKey: 'k-now', attention: 'now' }))
      .toEqual([{ channel: 'email', delivery: 'sent' }]);
    // An urgent alert is never held, whatever it says about itself: text and email go at once.
    expect(await notifier.send({ severity: 'urgent', subject: 'Hub is down', body: 'Down.', dedupeKey: 'k-urgent', attention: 'update' }))
      .toEqual([{ channel: 'sms', delivery: 'sent' }, { channel: 'email', delivery: 'sent' }]);
    expect(store.notifyHold).not.toHaveBeenCalled();
    expect(senders.email.send).toHaveBeenCalledTimes(2);
    // An approval request is held only while the owner holds decisions too.
    const approvals = holding(attention => attention === 'update');
    expect(await approvals.notifier.send({ severity: 'info', subject: 'Social plan: 4 posts to approve', body: 'Four posts.', dedupeKey: 'k-plan', attention: 'decision' }))
      .toEqual([{ channel: 'email', delivery: 'sent' }]);
  });

  it('reads a message that does not say: a warning goes now, other news waits', async () => {
    const { notifier, store } = holding(() => true);
    expect(await notifier.send({ severity: 'warning', subject: 'Check this', body: 'Look.', dedupeKey: 'k-w' })).toEqual([{ channel: 'email', delivery: 'sent' }]);
    expect(await notifier.send({ severity: 'info', subject: 'FYI', body: 'News.', dedupeKey: 'k-i' })).toEqual([{ channel: 'email', delivery: 'held' }]);
    expect(store.notifyHold).toHaveBeenCalledWith('n-email', 'update');
    await expect(notifier.send({ severity: 'info', subject: 'S', body: 'B', dedupeKey: 'k-bad', attention: 'later' })).rejects.toThrow(TypeError);
  });

  it('sends as before when nothing holds: no setting, a store that cannot hold, or a setting that cannot be read', async () => {
    const plain = fixture();
    expect(await plain.notifier.send({ severity: 'info', subject: 'FYI', body: 'News.', dedupeKey: 'k-1', attention: 'update' })).toEqual([{ channel: 'email', delivery: 'sent' }]);
    const unable = fixture();
    const notifier = ownerNotifier({ store: unable.store, sms: unable.senders.sms, email: unable.senders.email, ownerEmail: 'owner@example.test', publicOrigin: origin, hold: () => true });
    expect(await notifier.send({ severity: 'info', subject: 'FYI', body: 'News.', dedupeKey: 'k-2', attention: 'update' })).toEqual([{ channel: 'email', delivery: 'sent' }]);
    const broken = holding(() => { throw new Error('settings unread'); });
    expect(await broken.notifier.send({ severity: 'info', subject: 'FYI', body: 'News.', dedupeKey: 'k-3', attention: 'update' })).toEqual([{ channel: 'email', delivery: 'sent' }]);
  });

  it('finds a held message on a repeat and never sends it, and sends nothing when it cannot record the hold', async () => {
    const again = holding(() => true, { duplicate: true, original: 'held' });
    const results = await again.notifier.send({ severity: 'info', subject: 'FYI', body: 'News.', dedupeKey: 'k-again', attention: 'update' });
    expect(results).toEqual([{ channel: 'email', delivery: 'duplicate', original: 'held' }]);
    expect(results.some(delivered)).toBe(true);
    expect(again.senders.email.send).not.toHaveBeenCalled();
    const unrecorded = holding(() => true);
    unrecorded.store.notifyHold.mockRejectedValue(new Error('database blip'));
    expect(await unrecorded.notifier.send({ severity: 'info', subject: 'FYI', body: 'News.', dedupeKey: 'k-blip', attention: 'update' })).toEqual([{ channel: 'email', delivery: 'unknown' }]);
    expect(unrecorded.senders.email.send).not.toHaveBeenCalled();
    expect(unrecorded.logs).toEqual([JSON.stringify({ event: 'hub_agent_notification_unheld', channel: 'email' })]);
  });
});

describe('owner email', () => {
  it('sends a real conversation link and a copyable fallback in both email formats', async () => {
    const { notifier, senders } = fixture();
    await notifier.send({ subject: 'New email: CM-1002', body: 'Open CM-1002 in Communications.', dedupeKey: 'conversation-link', communicationReference: 1002 });
    const [, , content] = senders.email.send.mock.calls[0];
    const url = `${origin}/communications?status=all&search=CM-1002`;
    expect(content.html).toContain(`href="${url.replace('&', '&amp;')}"`);
    expect(content.html).toContain('Open CM-1002 in Communications</a>');
    // Both the heading and prose reference are explicit links, rather than iOS flight-code detections.
    expect(content.html.match(/>CM-1002<\/a>/g)).toHaveLength(2);
    expect(content.html).toContain('copy this link into your browser');
    expect(content.text).toContain(url);
    expect(content.html).toContain(`href="${origin}/admin/team"`);
  });

  it('does not fabricate conversation links without a valid reference and HTTPS origin', () => {
    for (const communicationReference of [null, '', 0, '1002&other=value', '<script>']) {
      expect(renderOwnerEmail({ subject: 'Alert', body: 'Hello', publicOrigin: origin, communicationReference }).html).not.toContain('/communications?');
    }
    expect(renderOwnerEmail({ subject: 'Alert', body: 'Hello', publicOrigin: 'http://localhost', communicationReference: 1002 }).html).not.toContain('/communications?');
    const email = renderOwnerEmail({ subject: 'Alert', body: 'Hello', publicOrigin: `${origin}/`, communicationReference: '1002' });
    expect(email.text).toContain(`${origin}/communications?status=all&search=CM-1002`);
  });

  it('keeps linked warning copy escaped', () => {
    const email = renderOwnerEmail({ subject: 'CM-1002 <script>', body: 'CM-1002 <img src=x>', severity: 'warning', publicOrigin: origin, communicationReference: 1002 });
    expect(email.html.match(/>CM-1002<\/a>/g)).toHaveLength(2);
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('<img');
    expect(email.html).toContain('&lt;img src=x&gt;');
  });

  it('keeps a list of references on separate lines', () => {
    const email = renderOwnerEmail({ subject: '2 exceptions', severity: 'warning', publicOrigin: origin,
      body: 'Review these.\n\n- #1078, email, one <b>\n- #1079, email, two' });
    expect(email.html).toContain('- #1078, email, one &lt;b&gt;<br>- #1079, email, two');
    expect(email.html).not.toContain('<b>');
    expect(email.text).toContain('- #1078, email, one <b>\n- #1079, email, two');
  });

  it('marks what needs attention and links to the Team screen', () => {
    const urgent = renderOwnerEmail({ subject: 'Hub is down', body: 'The Hub probe failed twice.\n\nWe will keep checking.', severity: 'urgent', publicOrigin: origin });
    expect(urgent.html).toContain('Needs your attention');
    expect(urgent.html).toContain(`${origin}/admin/team`);
    expect(urgent.text).toContain('The Hub probe failed twice.');
    expect(urgent.text).toContain('We will keep checking.');
    const info = renderOwnerEmail({ subject: 'Morning brief', body: 'All quiet.', publicOrigin: origin });
    expect(info.html).not.toContain('Needs your attention');
  });

  it('escapes anything that could be markup and drops a link it cannot make safe', () => {
    const email = renderOwnerEmail({ subject: '<script>alert(1)</script>', body: 'Body <b>bold</b>', publicOrigin: 'http://localhost:8080' });
    expect(email.html).not.toContain('<script>alert(1)</script>');
    expect(email.html).toContain('&lt;script&gt;');
    expect(email.html).not.toContain('/admin/team');
  });
});
