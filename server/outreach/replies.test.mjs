import { describe, expect, it, vi } from 'vitest';
import { coldEmailNote, emailText, greetingName, latestWords, outreachReplies, readThread, outreachGuardsFeature, replyHtml, replySchema, replyText, repliesFeature, signatureFor } from './replies.mjs';

const campaignId = '57f2418a-c125-4fdb-b26d-a3fd04ff4f38';
const inboundId = '0193aaaa-0000-7000-8000-000000000002';
const lead = 'nha@cedarwood.example.org';
const sentEmail = { id: '0193aaaa-0000-7000-8000-000000000001', ue_type: 1, timestamp_email: '2026-12-12T14:00:00Z', eaccount: 'kevin@trycaremetricintel.com',
  subject: 'one nursing home administrator to another',
  body: { html: '<div>Hi Michael,</div><div><br /></div><div>Want a free Blair County report? Just reply "yes" and I\'ll send it.</div><div>Kevin Deyarmin, ND, MSW, CHPCA, NCG<br />117 Jennings Rd, South Fork, PA 15956</div><div>Not a fit? Reply "no thanks" and I won\'t write again.</div>' } };
const inbound = (text, extra = {}) => ({ id: inboundId, ue_type: 2, timestamp_email: '2026-12-12T15:00:00Z', eaccount: 'kevin@trycaremetricintel.com',
  subject: 'Re: one nursing home administrator to another', is_auto_reply: 0,
  body: { text: `${text}\n\nOn Thu, Dec 12, 2026 at 9:00 AM Kevin Deyarmin <kevin@trycaremetricintel.com> wrote:\n> Want a free Blair County report?` }, ...extra });

function setup({ thread = [sentEmail, inbound('Yes please, send it.')], reading = {}, reportOk = true, reportStatus = 503, reportTimeout = false, textOn = true, status = 'auto_approved', context = {}, stopped = null, guard = true } = {}) {
  const claims = new Set();
  const store = {
    replyContext: vi.fn(async () => ({ launchId: 'l1', state: 'PA', segment: 'local', reportSent: false, target: null, ...context })),
    claimReport: vi.fn(async (email, state) => { const key = `${email}|${state}`; if (claims.has(key)) return false; claims.add(key); return true; }),
    releaseReport: vi.fn(async (email, state) => claims.delete(`${email}|${state}`)),
    event: vi.fn(async () => ({ target: null })),
    enqueueReply: vi.fn(async () => 'task-id'),
    emailStopped: vi.fn(async () => stopped),
  };
  const instantly = {
    configured: true, sent: [],
    emails: vi.fn(async () => structuredClone(thread)),
    lead: vi.fn(async () => ({ email: lead, first_name: 'MICHAEL', last_name: 'Lightner', company_name: 'Cedarwood Rehabilitation', payload: { county: 'Blair' } })),
    reply: vi.fn(async function (body) { this.sent.push(body); return { id: 'x' }; }),
  };
  const feed = { configured: true, counties: vi.fn(async () => ({ counties: [{ county_fips: '42013', county_name: 'Blair', state: 'PA' }, { county_fips: '42021', county_name: 'Cambria', state: 'PA' }] })) };
  const calls = [];
  const fetchImpl = vi.fn(async (url, init) => {
    calls.push([String(url), init]);
    if (reportTimeout && String(url).includes('county-report')) throw new DOMException('The operation timed out.', 'TimeoutError');
    return { ok: reportOk, status: reportOk ? 200 : reportStatus, body: null };
  });
  const model = { configured: true, run: vi.fn(async () => ({ outcome: 'ok', output: { intent: 'interested', objection: 'none', possiblePhi: false, needsOwner: false, nextStep: 'answer_only',
    reply: 'The county report is on its way from CareMetric Intel. Let me know if any question comes up when you read it.', wantsReport: true, reportCounty: '', ...reading } })) };
  const agents = { proposeAction: vi.fn(async () => ({ id: 'a1', status, created: true })) };
  const notifier = { sent: [], send: vi.fn(async function (message) { this.sent.push(message); return [{ channel: 'email', delivery: 'sent' }]; }) };
  const replies = outreachReplies({ instantly, store, feed, features: new Set(guard ? [repliesFeature, outreachGuardsFeature] : [repliesFeature]), fetchImpl, log: () => {} });
  const answer = replies.handler({ agents, notifier, model, customerTextToAi: textOn });
  const task = { id: 'task-1', agentKey: 'sales_executive', attempts: 1, payload: { lead, campaignId, emailId: inboundId, unibox: 'https://app.instantly.ai/app/unibox?thread=1' } };
  return { replies, answer: (over = {}) => answer({ ...task, ...over }), store, instantly, feed, calls, model, agents, notifier };
}

const reportedFips = calls => calls.filter(([url]) => String(url).includes('county-report')).map(([, init]) => JSON.parse(init.body).county_fips);
// A later reply task that owes the report (replies.mjs reportFailed): its try and the county's code.
const owed = tries => ({ payload: { lead, campaignId, emailId: inboundId, unibox: 'https://app.instantly.ai/app/unibox?thread=1', reportRetry: tries, reportFips: '42013' } });

describe('the AI team answering Instantly replies', () => {
  it('emails the county report for a "yes", answers in the thread as the owner, and tells him only in the summary', async () => {
    const { answer, agents, calls, notifier, model } = setup();
    expect(await answer()).toEqual({ result: { outcome: 'answer_approved', intent: 'interested', report: 'sent', alert: 'email:sent' } });
    const report = calls.find(([url]) => url.includes('county-report'));
    expect(JSON.parse(report[1].body)).toMatchObject({ state: 'PA', county_fips: '42013', email: lead, attribution: { utmCampaign: 'pa-snf-local' } });
    const [proposal] = agents.proposeAction.mock.calls[0];
    expect(proposal).toMatchObject({ kind: 'outreach.reply', targetKind: 'instantly_email', targetId: inboundId,
      input: { emailId: inboundId, eaccount: 'kevin@trycaremetricintel.com', to: lead, subject: 'Re: one nursing home administrator to another', campaignId } });
    // The local nursing homes know him: no "Dr.".
    expect(proposal.input.body).toBe('Hi Michael,\n\nThe county report is on its way from CareMetric Intel. Let me know if any question comes up when you read it.\n\n'
      + 'Kevin Deyarmin, ND, MSW, CHPCA, NCG\nFounder, CareMetric Intel\nCareMetric Healthcare Advisors\n117 Jennings Rd, South Fork, PA 15956');
    expect(proposal.preview.startsWith(`To: ${lead}\nSubject: Re: one nursing home administrator to another\n\nHi Michael,`)).toBe(true);
    expect(notifier.sent).toEqual([expect.objectContaining({ attention: 'update', subject: 'Answered Michael Lightner (Cedarwood Rehabilitation)' })]);
    // The model reads the prospect's words only (the quoted email is cut), and CareMetric's email without its signature.
    const request = model.run.mock.calls[0][1];
    expect(request.user).toContain('<prospect_message>\nYes please, send it.\n</prospect_message>');
    expect(request.user).toContain('caremetric: Hi Michael,');
    expect(request.user).not.toContain('Jennings');
    expect(request.user).toContain('<cold_email>\ncounty: Blair\ncounty_report: not_sent\n</cold_email>');
    expect(request.system.map(block => block.text)).toContain(coldEmailNote);
    expect(request.schema).toBe(replySchema);
  });

  it('tells the model what the cold email offered and that no other discount exists, without a live value (it is cached)', () => {
    expect(coldEmailNote).toContain('free for 30 days, no credit card required');
    expect(coldEmailNote).toContain('Intel plans start at $99 per month');
    expect(coldEmailNote).toContain('There is no discount for more than one building');
    expect(coldEmailNote).not.toMatch(/\d\s?%|first \d+ (?:paid )?months/);
  });

  it('sends the report once per address and state', async () => {
    const { answer, calls, store } = setup({ context: { reportSent: true }, reading: { wantsReport: false, reply: 'The county report was emailed from CareMetric Intel. It may be in your spam folder.' } });
    expect((await answer()).result).toMatchObject({ outcome: 'answer_approved', report: null });
    expect(calls.filter(([url]) => url.includes('county-report'))).toHaveLength(0);
    expect(store.claimReport).not.toHaveBeenCalled();
  });

  it('puts a "not interested" on the do-not-contact list and sends nothing', async () => {
    const { answer, store, agents, calls } = setup({ thread: [sentEmail, inbound('We are all set, thanks.')], reading: { intent: 'not_interested', reply: '', wantsReport: false } });
    expect(await answer()).toEqual({ result: { outcome: 'opted_out', intent: 'not_interested' } });
    expect(store.event).toHaveBeenCalledWith(campaignId, lead, 'opted_out');
    expect(agents.proposeAction).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it('leaves a negotiation to the owner, with the report still sent for a yes', async () => {
    const { answer, agents, notifier } = setup({ reading: { intent: 'pricing', needsOwner: true, reply: '' } });
    expect((await answer()).result).toMatchObject({ outcome: 'owner', reason: 'needs_owner', report: 'sent' });
    expect(agents.proposeAction).not.toHaveBeenCalled();
    expect(notifier.sent[0]).toMatchObject({ attention: 'now', subject: 'Michael Lightner (Cedarwood Rehabilitation) needs your answer' });
    expect(notifier.sent[0].body).toContain('Intel did email them the free county report they asked for.');
    expect(notifier.sent[0].body).toContain('https://app.instantly.ai/app/unibox?thread=1');
  });

  it('sends nothing a check refuses', async () => {
    const { answer, agents, notifier } = setup({ reading: { wantsReport: false, reply: 'Happy to set up a quick demo call next week to walk you through it.' } });
    expect((await answer()).result).toMatchObject({ outcome: 'owner', reason: 'check_meeting_offer' });
    expect(agents.proposeAction).not.toHaveBeenCalled();
    expect(notifier.sent[0].attention).toBe('now');
  });

  // Review of the free reports, December 15, 2026: a report Intel could not send was left to the owner at once, as "send it from Intel".
  it('gives the report claim back and asks Intel again 15 minutes, an hour and two hours later before telling the owner', async () => {
    const { answer, store, agents, notifier } = setup({ reportOk: false });
    for (const [tries, minutes] of [[0, 15], [1, 60], [2, 120]]) {
      const before = Date.now();
      const outcome = await answer(tries ? owed(tries) : {});
      expect(outcome).toMatchObject({ result: { outcome: 'waiting', reason: 'report_retry', why: 'status_503' } });
      expect(outcome.status).toBeUndefined();
      const [key, next, dueAt] = store.enqueueReply.mock.calls.at(-1);
      expect(key).toBe(`outreach:reply:${inboundId}:report:${tries + 1}`);
      expect(next).toMatchObject({ lead, campaignId, emailId: inboundId, reportRetry: tries + 1, reportFips: '42013' });
      const wait = new Date(dueAt).getTime() - before;
      expect(wait).toBeGreaterThanOrEqual(minutes * 60_000);
      expect(wait).toBeLessThan(minutes * 60_000 + 5_000);
    }
    expect(notifier.sent).toHaveLength(0);
    expect((await answer(owed(3))).result).toMatchObject({ outcome: 'owner', reason: 'report_failed' });
    expect(store.enqueueReply).toHaveBeenCalledTimes(3);
    expect(notifier.sent.at(-1).body).toContain('also when asked again over a few hours');
    expect(notifier.sent.at(-1).body).toContain('Send it from Intel');
    expect(store.releaseReport).toHaveBeenCalledTimes(4);
    expect(store.releaseReport).toHaveBeenCalledWith(lead, 'PA');
    expect(agents.proposeAction).not.toHaveBeenCalled();
  });

  // Codex on #495: the retry re-ran the whole reply, so an email answered by hand in the meantime dropped the report without a word.
  it('sends the report a later try owes even when the email was answered by hand meanwhile, and answers nothing more', async () => {
    const answered = { id: '0193aaaa-0000-7000-8000-000000000003', ue_type: 3, timestamp_email: '2026-12-12T16:00:00Z', body: { text: 'Looking into it.' } };
    const { answer, calls, notifier, agents, model } = setup({ thread: [sentEmail, inbound('Yes please, send it.'), answered] });
    expect(await answer(owed(1))).toEqual({ result: { outcome: 'report_only', report: 'sent', alert: 'email:sent' } });
    expect(reportedFips(calls)).toEqual(['42013']);
    expect(notifier.sent.at(-1)).toMatchObject({ attention: 'update', subject: 'Michael Lightner (Cedarwood Rehabilitation) got the county report' });
    expect(model.run).not.toHaveBeenCalled();
    expect(agents.proposeAction).not.toHaveBeenCalled();
  });

  it('answers as usual once a later try sends the report to an email nobody answered', async () => {
    const { answer, calls, agents } = setup();
    expect((await answer(owed(2))).result).toMatchObject({ outcome: 'answer_approved', report: 'sent' });
    expect(reportedFips(calls)).toEqual(['42013']);
    expect(agents.proposeAction).toHaveBeenCalledTimes(1);
  });

  // Codex on #495: an address put on the do-not-contact list between tries got the report anyway.
  it('sends no report to an address on the do-not-contact list, on a later try or the first', async () => {
    const later = setup({ stopped: 'do_not_contact' });
    expect(await later.answer(owed(1))).toEqual({ result: { outcome: 'skipped', reason: 'do_not_contact' } });
    expect(later.calls.filter(([url]) => url.includes('county-report'))).toHaveLength(0);
    expect(later.store.claimReport).not.toHaveBeenCalled();
    const first = setup({ stopped: 'suppressed', textOn: false, context: { target: { county: 'Blair' } } });
    expect(await first.answer()).toEqual({ result: { outcome: 'skipped', reason: 'suppressed' } });
    expect(first.calls.filter(([url]) => url.includes('county-report'))).toHaveLength(0);
    expect(first.notifier.sent).toHaveLength(0);
  });

  it('does not ask again for an address Intel will not email, and never tells the owner to send it from Intel', async () => {
    const { answer, notifier, agents } = setup({ reportOk: false, reportStatus: 409 });
    expect((await answer({ attempts: 1 })).result).toMatchObject({ outcome: 'owner', reason: 'report_suppressed' });
    expect(notifier.sent.at(-1).body).toContain('Intel won\'t email that address');
    expect(notifier.sent.at(-1).body).not.toContain('Send it from Intel');
    expect(agents.proposeAction).not.toHaveBeenCalled();
    const none = setup({ reportOk: false, reportStatus: 404 });
    expect((await none.answer({ attempts: 1 })).result).toMatchObject({ outcome: 'owner', reason: 'report_no_data' });
    expect(none.notifier.sent.at(-1).body).not.toContain('Send it from Intel');
  });

  it('leaves an answered email, an automatic reply and a campaign no launch made alone', async () => {
    const answered = setup({ thread: [sentEmail, inbound('Yes'), { id: '0193aaaa-0000-7000-8000-000000000003', ue_type: 3, timestamp_email: '2026-12-12T16:00:00Z', body: { text: 'Sent.' } }] });
    expect(await answered.answer()).toEqual({ result: { outcome: 'skipped', reason: 'answered' } });
    const auto = setup({ thread: [sentEmail, inbound('Out of the office', { is_auto_reply: 1 })] });
    expect(await auto.answer()).toEqual({ result: { outcome: 'skipped', reason: 'auto_reply' } });
    const other = setup();
    other.store.replyContext.mockResolvedValueOnce(null);
    expect(await other.answer()).toEqual({ result: { outcome: 'skipped', reason: 'not_a_launch' } });
    expect(answered.model.run).not.toHaveBeenCalled();
  });

  it('waits for an email Instantly does not list yet, then gives up', async () => {
    const { answer } = setup({ thread: [sentEmail] });
    expect(await answer({ attempts: 1 })).toMatchObject({ status: 'queued', result: { outcome: 'waiting' } });
    expect(await answer({ attempts: 4 })).toEqual({ result: { outcome: 'skipped', reason: 'not_found' } });
  });

  it('asks the owner, without reading the message, when customer text may not go to the model or it may carry patient details', async () => {
    const off = setup({ textOn: false });
    expect((await off.answer()).result).toMatchObject({ outcome: 'owner', reason: 'off' });
    expect(off.model.run).not.toHaveBeenCalled();
    const phi = setup({ thread: [sentEmail, inbound('Resident DOB 01/02/1940, MRN 1234567, can you help?')] });
    expect((await phi.answer()).result).toMatchObject({ outcome: 'owner', reason: 'phi' });
    expect(phi.model.run).not.toHaveBeenCalled();
  });

  it('proposes the answer for the owner\'s approval while Cold email replies is not automatic', async () => {
    const { answer, notifier } = setup({ status: 'proposed' });
    expect((await answer()).result).toMatchObject({ outcome: 'answer_proposed' });
    expect(notifier.sent[0]).toMatchObject({ attention: 'decision', subject: 'Answer drafted for Michael Lightner (Cedarwood Rehabilitation)' });
  });
});

describe('sending an approved answer', () => {
  const execution = body => ({ id: 'a1', kind: 'outreach.reply', targetId: inboundId,
    input: { emailId: inboundId, eaccount: 'kevin@trycaremetricintel.com', to: lead, subject: 'Re: one nursing home administrator to another', body, campaignId } });

  it('answers in the thread from the mailbox the email reached', async () => {
    const { replies, instantly } = setup();
    expect(await replies.replyExecutor(execution('Hi Michael,\n\nSee https://www.caremetricintel.com/pricing.\n\nKevin'))).toEqual({ sent: true });
    expect(instantly.sent).toEqual([{ eaccount: 'kevin@trycaremetricintel.com', replyTo: inboundId, subject: 'Re: one nursing home administrator to another',
      text: 'Hi Michael,\n\nSee https://www.caremetricintel.com/pricing.\n\nKevin',
      html: '<div>Hi Michael,</div><div><br /></div><div>See <a href="https://www.caremetricintel.com/pricing">https://www.caremetricintel.com/pricing</a>.</div><div><br /></div><div>Kevin</div>', signal: undefined }]);
  });

  it('sends nothing when someone answered the email since, or the answer is not valid', async () => {
    const { replies, instantly } = setup({ thread: [sentEmail, inbound('Yes'), { id: '0193aaaa-0000-7000-8000-000000000003', ue_type: 3, timestamp_email: '2026-12-12T16:00:00Z', body: { text: 'Sent.' } }] });
    expect(await replies.replyExecutor(execution('Hi,\n\nThanks.'))).toEqual({ sent: false, reason: 'answered' });
    await expect(replies.replyExecutor({ ...execution('Hi'), targetId: '0193aaaa-0000-7000-8000-000000000009' })).rejects.toMatchObject({ code: 'invalid_reply' });
    expect(instantly.sent).toHaveLength(0);
  });
});

// Phase 1 review, November 28, 2026: with "Let agents send customer messages to the AI" off (its default), a "yes" got no report.
describe('a plain "yes" while the AI may not read the reply', () => {
  it('gets the county report first, and the owner is told it went with the answer left to them', async () => {
    const { answer, calls, notifier, model, store } = setup({ textOn: false, context: { target: { county: 'Blair', name: 'Cedarwood Rehabilitation' } } });
    const { result } = await answer();
    expect(result).toMatchObject({ outcome: 'owner', reason: 'off', report: 'sent' });
    expect(calls.filter(([url]) => String(url).includes('county-report'))).toHaveLength(1);
    expect(store.claimReport).toHaveBeenCalledWith(lead, 'PA');
    expect(model.run).not.toHaveBeenCalled();
    expect(notifier.sent.at(-1).body).toContain('Intel did email them the free county report they asked for.');
  });

  // Codex on #333: "Yes, please send Franklin County instead" got Blair's report first, and its claim kept Franklin's from going.
  it('sends nothing first for a yes that names another county, and leaves it to be read', async () => {
    const { answer, calls, store } = setup({ textOn: false, thread: [sentEmail, inbound('Yes, please send Franklin County instead')], context: { target: { county: 'Blair' } } });
    expect((await answer()).result).toMatchObject({ outcome: 'owner', reason: 'off' });
    expect(calls.filter(([url]) => String(url).includes('county-report'))).toHaveLength(0);
    expect(store.claimReport).not.toHaveBeenCalled();
  });

  // Review of the free reports, December 15, 2026: a launch writes "Orleans" for Orleans Parish, and Intel's feed names it whole, so a
  // "yes" from any Louisiana parish or Alaska borough found no county and got no report, without a word to anyone.
  it('sends the report for the county the launch wrote to, a parish included', async () => {
    const { answer, calls, instantly, feed } = setup({ textOn: false, context: { state: 'LA', target: { county: 'Orleans', countyFips: '22071', name: 'Crescent Manor' } } });
    instantly.lead.mockResolvedValue({ email: lead, first_name: 'Jane', payload: { county: 'Orleans' } });
    expect((await answer()).result).toMatchObject({ outcome: 'owner', reason: 'off', report: 'sent' });
    expect(reportedFips(calls)).toEqual(['22071']);
    expect(feed.counties).not.toHaveBeenCalled();
  });

  it('matches a county by name as the launch wrote it when the launch has no code for it', async () => {
    const { answer, calls, instantly, feed } = setup({ textOn: false, context: { state: 'LA', target: null } });
    instantly.lead.mockResolvedValue({ email: lead, first_name: 'Jane', payload: { county: 'Orleans' } });
    feed.counties.mockResolvedValue({ counties: [{ county_fips: '22051', county_name: 'Jefferson Parish', state: 'LA' }, { county_fips: '22071', county_name: 'Orleans Parish', state: 'LA' }] });
    expect((await answer()).result).toMatchObject({ report: 'sent' });
    expect(reportedFips(calls)).toEqual(['22071']);
  });

  // Cross-app contracts review of November 29, 2026, 5: Intel keeps working after the Hub stops waiting.
  it('keeps the claim on a report Intel did not answer for in time, and tells the owner it may be on its way', async () => {
    const { answer, store, notifier } = setup({ textOn: false, reportTimeout: true, context: { target: { county: 'Blair' } } });
    expect((await answer()).result).toMatchObject({ outcome: 'owner', reason: 'report_unconfirmed' });
    expect(store.releaseReport).not.toHaveBeenCalled();
    expect(notifier.sent.at(-1).body).toContain('may already be on its way');
  });

  it('asks Intel again for a plain "yes" whose report could not be sent, gives the claim back, and leaves it to the owner after the last try', async () => {
    const { answer, store, notifier, model } = setup({ textOn: false, reportOk: false, context: { target: { county: 'Blair' } } });
    expect(await answer()).toMatchObject({ result: { outcome: 'waiting', reason: 'report_retry' } });
    expect(store.enqueueReply).toHaveBeenCalledWith(`outreach:reply:${inboundId}:report:1`, expect.objectContaining({ reportRetry: 1, reportFips: '42013' }), expect.any(String));
    expect(store.releaseReport).toHaveBeenCalledWith(lead, 'PA');
    expect(notifier.sent).toHaveLength(0);
    expect((await answer(owed(3))).result).toMatchObject({ outcome: 'owner', reason: 'report_failed' });
    expect(notifier.sent.at(-1).body).toMatch(/Intel could not be reached or could not send it, also when asked again/);
    expect(model.run).not.toHaveBeenCalled();
  });

  it('tells the owner at once, in words that fit, when a plain "yes" is to an address Intel will not email', async () => {
    const { answer, notifier } = setup({ textOn: false, reportOk: false, reportStatus: 409, context: { target: { county: 'Blair' } } });
    expect((await answer({ attempts: 1 })).result).toMatchObject({ outcome: 'owner', reason: 'report_suppressed' });
    expect(notifier.sent.at(-1).body).toContain('bounced, complained or unsubscribed');
    expect(notifier.sent.at(-1).body).toContain('Answer them in Instantly.');
  });
});

// Phase 1 review, November 28, 2026: an answer approved after the prospect wrote "remove me" went out.
describe('an approved answer to someone who wrote again or opted out', () => {
  const execution = body => ({ id: 'a1', kind: 'outreach.reply', targetId: inboundId,
    input: { emailId: inboundId, eaccount: 'kevin@trycaremetricintel.com', to: lead, subject: 'Re: one nursing home administrator to another', body, campaignId } });

  it('is not sent when the prospect wrote again since the email it answers', async () => {
    const later = { id: '0193aaaa-0000-7000-8000-000000000004', ue_type: 2, timestamp_email: '2026-12-12T17:00:00Z', is_auto_reply: 0, body: { text: 'Please remove me.' } };
    const { replies, instantly, store } = setup({ thread: [sentEmail, inbound('What does it cost?'), later] });
    expect(await replies.replyExecutor(execution('Hi,\n\nIt is free.'))).toEqual({ sent: false, reason: 'superseded' });
    expect(instantly.sent).toHaveLength(0);
    expect(store.emailStopped).not.toHaveBeenCalled();
  });

  it('is not sent to an address that is suppressed or on do-not-contact, nor without the check deployed', async () => {
    for (const reason of ['suppressed', 'do_not_contact']) {
      const { replies, instantly, store } = setup({ stopped: reason });
      expect(await replies.replyExecutor(execution('Hi,\n\nIt is free.'))).toEqual({ sent: false, reason });
      expect(store.emailStopped).toHaveBeenCalledWith(lead);
      expect(instantly.sent).toHaveLength(0);
    }
    const { replies, instantly } = setup({ guard: false });
    expect(await replies.replyExecutor(execution('Hi,\n\nIt is free.'))).toEqual({ sent: false, reason: 'guard_unavailable' });
    expect(instantly.sent).toHaveLength(0);
  });
});

describe('handing replies to the Sales Executive', () => {
  const item = { kind: 'reply', email: lead, campaign: campaignId, reply: 'Yes' };

  it('enqueues one task per email Instantly reported, only while answering is on', async () => {
    const { replies, store } = setup();
    expect(await replies.received(item, { email_id: inboundId, email_account: 'Kevin@TryCareMetricIntel.com', unibox_url: 'https://app.instantly.ai/app/unibox?x=1' })).toBe(true);
    expect(store.enqueueReply).toHaveBeenCalledWith(`outreach:reply:${inboundId}`, { lead, campaignId, emailId: inboundId, unibox: 'https://app.instantly.ai/app/unibox?x=1',
      eaccount: 'kevin@trycaremetricintel.com' });
    expect(await replies.received({ ...item, kind: 'interested' }, {})).toBe(false);
    const off = outreachReplies({ instantly: { configured: true }, store, features: new Set([repliesFeature]), enabled: false });
    expect(await off.received(item, {})).toBe(false);
    const undeclared = outreachReplies({ instantly: { configured: true }, store, features: new Set() });
    expect(undeclared.on()).toBe(false);
  });
});

describe('the pieces of an answer', () => {
  it('reads a thread, the prospect\'s own words and CareMetric\'s HTML email', () => {
    expect(latestWords('Sure.\nThanks!\n\n-----Original Message-----\nFrom: Kevin')).toBe('Sure.\nThanks!');
    expect(emailText(sentEmail)).toContain('Want a free Blair County report?');
    const thread = readThread([inbound('Yes'), sentEmail]);
    expect(thread).toMatchObject({ answered: false, newer: false, answeredBefore: false });
    expect(thread.before.map(email => email.id)).toEqual([sentEmail.id]);
    expect(readThread([sentEmail])).toBeNull();
  });

  it('greets by first name and signs as the campaign did', () => {
    expect(greetingName('MICHAEL')).toBe('Michael');
    expect(greetingName('Mary Ann')).toBe('Mary');
    expect(greetingName('<b>')).toBeNull();
    expect(signatureFor('snf').startsWith('Kevin Deyarmin, ND, MSW, CHPCA, NCG')).toBe(true);
    expect(signatureFor('local')).toBe(signatureFor('agency'));
    expect(replyText({ firstName: null, reply: 'Thanks.', segment: 'agency' }).startsWith('Hi there,\n\nThanks.\n\nKevin Deyarmin, ND')).toBe(true);
    expect(replyHtml('A & B\nC')).toBe('<div>A &amp; B<br />C</div>');
  });
});
