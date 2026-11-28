import { describe, expect, it, vi } from 'vitest';
import { answerBody, answerSubject, instantlyReplyExecutor, instantlyReplyHandler, instantlyReplyWork, instantlySignature, threadMoved } from './instantly.mjs';
import { replyLinks } from './check.mjs';

const emailId = '01a22349-5d29-709a-acb2-b4572decf858';
const reply = (fields = {}) => ({ id: emailId, thread_id: '11111111-2222-4333-8444-555555555555', ue_type: 2, is_auto_reply: 0, lead: 'jane@valleyhospice.com',
  lead_id: '01a22349-5d29-709a-acb2-b458f5a8b9dc', campaign_id: 'f00275f1-631f-4b7f-94e2-c121f78014a8', eaccount: 'kevin@getcaremetricintel.com',
  subject: 'Re: the tool I wished I\'d had', timestamp_email: '2026-12-02T15:00:00.000Z',
  body: { text: 'What does this do for a small agency?\n\nOn Tue, Dec 1, 2026 Kevin Deyarmin wrote:\n> Want a free Summit County report?' }, ...fields });
const draftText = `Thanks for writing back. CareMetric Intel shows every potential referral source in your territory and how the agencies around you compare, so your marketers know who to see next.\n\nThe free trial is the easiest way to see it on your own county:\n${replyLinks('caremetric-intel')[0].url}`;
const reading = (fields = {}) => ({ intent: 'question', objection: 'none', possiblePhi: false, needsOwner: false, nextStep: 'start_trial', reply: draftText, ...fields });

function instantlyFake({ email = reply(), thread = null, firstName = 'Jane' } = {}) {
  return { configured: true, sent: [],
    email: vi.fn(async () => email),
    emails: vi.fn(async () => ({ items: thread ?? [email], next: null })),
    leadFirstName: vi.fn(async () => firstName),
    async reply(args) { this.sent.push(args); return { id: 'sent-1' }; } };
}
function setup({ instantly = instantlyFake(), output = reading(), blocked = null, drafting = true } = {}) {
  const store = { proposeAction: vi.fn(async () => ({ id: 'a-1', status: 'proposed', created: true })) };
  const model = { configured: true, run: vi.fn(async () => ({ outcome: 'completed', output })) };
  const notifier = { send: vi.fn(async () => [{ channel: 'email', delivery: 'sent' }]) };
  const handler = instantlyReplyHandler({ store, instantly, drafting: () => (drafting ? { model } : null), blocked: async () => blocked, notifier, marketed: ['caremetric-intel'] });
  const run = () => handler({ id: 't-1', agentKey: 'sales_executive', payload: { emailId }, attempts: 1, agent: { config: {} } });
  return { store, model, notifier, instantly, run };
}

describe('the answer the owner approves', () => {
  it('greets the lead by first name, keeps the thread\'s subject and signs as the owner', () => {
    expect(answerSubject('Re: the tool I wished I\'d had')).toBe('Re: the tool I wished I\'d had');
    expect(answerSubject('pricing question')).toBe('Re: pricing question');
    expect(answerBody('Jane', 'Thanks.')).toBe(`Hi Jane,\n\nThanks.\n\n${instantlySignature}`);
    expect(answerBody('', 'Thanks.').startsWith('Hi there,')).toBe(true);
    expect(answerBody('<b>x</b>', 'Thanks.').startsWith('Hi there,')).toBe(true);
  });

  it('knows when the thread moved on: answered from the Unibox, or the prospect wrote again', () => {
    const r = reply();
    expect(threadMoved([r], r)).toBeNull();
    expect(threadMoved([{ id: 'x', ue_type: 3, timestamp_email: '2026-12-02T16:00:00.000Z' }, r], r)).toBe('answered');
    expect(threadMoved([{ id: 'y', ue_type: 2, timestamp_email: '2026-12-02T17:00:00.000Z' }, r], r)).toBe('superseded');
    expect(threadMoved([{ id: 'z', ue_type: 2, is_auto_reply: 1, timestamp_email: '2026-12-02T17:00:00.000Z' }, r], r)).toBeNull();
  });
});

describe('the Sales Executive\'s draft for an Instantly reply', () => {
  it('sends the prospect\'s own words to the model, checks the draft and proposes it for the owner', async () => {
    const { store, model, notifier, run } = setup();
    expect(await run()).toMatchObject({ status: 'awaiting_approval', result: { outcome: 'proposed', lead: 'jane@valleyhospice.com', intent: 'question' } });
    const sent = model.run.mock.calls[0][1].user;
    expect(sent).toContain('What does this do for a small agency?');
    expect(sent).not.toContain('Want a free Summit County report');
    const proposal = store.proposeAction.mock.calls[0][0];
    expect(proposal).toMatchObject({ kind: 'instantly.reply', targetKind: 'instantly_email', targetId: emailId,
      input: { replyTo: emailId, eaccount: 'kevin@getcaremetricintel.com', lead: 'jane@valleyhospice.com', subject: 'Re: the tool I wished I\'d had' } });
    expect(proposal.input.body.startsWith('Hi Jane,\n\nThanks for writing back.')).toBe(true);
    expect(proposal.input.body).toContain('utm_campaign=sales-intel');
    expect(proposal.input.body.endsWith(instantlySignature)).toBe(true);
    expect(proposal.preview).toBe(`To: jane@valleyhospice.com\nSubject: ${proposal.input.subject}\n\n${proposal.input.body}`);
    expect(notifier.send.mock.calls[0][0]).toMatchObject({ subject: 'Answer drafted for jane@valleyhospice.com', attention: 'decision', dedupeKey: `instantly:draft:${emailId}` });
    expect(JSON.stringify(notifier.send.mock.calls[0][0])).not.toContain('small agency');
  });

  it('drafts nothing while customer text may not go to the model', async () => {
    const { store, model, run } = setup({ drafting: false });
    expect((await run()).result).toEqual({ outcome: 'skipped', reason: 'drafting_off' });
    expect(model.run).not.toHaveBeenCalled();
    expect(store.proposeAction).not.toHaveBeenCalled();
  });

  it('leaves a "no thanks", a "yes", an automatic reply, an answered thread and a blocked address alone', async () => {
    const cases = [
      [{ instantly: instantlyFake({ email: reply({ body: { text: 'No thanks' } }) }) }, 'opted_out'],
      [{ instantly: instantlyFake({ email: reply({ body: { text: 'Yes please' } }) }) }, 'yes_report'],
      [{ instantly: instantlyFake({ email: reply({ is_auto_reply: 1 }) }) }, 'automatic'],
      [{ instantly: instantlyFake({ thread: [{ id: 'x', ue_type: 3, timestamp_email: '2026-12-02T16:00:00.000Z' }, reply()] }) }, 'answered'],
      [{ blocked: 'do_not_contact' }, 'do_not_contact'],
    ];
    for (const [options, reason] of cases) {
      const { store, model, run } = setup(options);
      expect((await run()).result, reason).toMatchObject({ outcome: 'skipped', reason });
      expect(model.run).not.toHaveBeenCalled();
      expect(store.proposeAction).not.toHaveBeenCalled();
    }
  });

  it('leaves to the owner what the model routes to him, a possible identifier and a draft that fails a check', async () => {
    for (const [output, reason] of [[reading({ needsOwner: true, reply: '' }), 'needs_owner'], [reading({ possiblePhi: true, reply: '' }), 'possible_identifiers'],
      [reading({ intent: 'unsubscribe', reply: '' }), 'needs_owner'], [reading({ reply: 'Happy to hop on a call next week to walk you through it.' }), 'check_meeting_offer']]) {
      const { store, run } = setup({ output });
      expect((await run()).result, reason).toMatchObject({ outcome: 'owner', reason });
      expect(store.proposeAction).not.toHaveBeenCalled();
    }
    const { model, run } = setup({ instantly: instantlyFake({ email: reply({ body: { text: 'Our resident John Smith, DOB 04/12/1941, needs a bed.' } }) }) });
    expect((await run()).result).toMatchObject({ outcome: 'owner', reason: 'possible_identifiers' });
    expect(model.run).not.toHaveBeenCalled();
  });
});

describe('sending the answer the owner approved', () => {
  const input = { replyTo: emailId, eaccount: 'kevin@getcaremetricintel.com', lead: 'jane@valleyhospice.com', subject: 'Re: hello', body: `Hi Jane,\n\nThanks.\n\n${instantlySignature}` };

  it('answers in the thread from the mailbox that received the reply', async () => {
    const instantly = instantlyFake();
    expect(await instantlyReplyExecutor({ instantly, blocked: async () => null })({ input })).toEqual({ sent: true, instantlyId: 'sent-1' });
    expect(instantly.sent).toEqual([{ replyTo: emailId, eaccount: 'kevin@getcaremetricintel.com', subject: 'Re: hello', text: input.body }]);
  });

  it('never sends twice, nor after the prospect wrote again or went on the do-not-contact list', async () => {
    const answered = instantlyFake({ thread: [{ id: 'x', ue_type: 3, timestamp_email: '2026-12-02T16:00:00.000Z' }, reply()] });
    expect(await instantlyReplyExecutor({ instantly: answered, blocked: async () => null })({ input })).toEqual({ sent: false, reason: 'already_answered' });
    expect(answered.sent).toEqual([]);
    const again = instantlyFake({ thread: [{ id: 'y', ue_type: 2, timestamp_email: '2026-12-03T09:00:00.000Z' }, reply()] });
    await expect(instantlyReplyExecutor({ instantly: again, blocked: async () => null })({ input })).rejects.toMatchObject({ code: 'prospect_wrote_again' });
    await expect(instantlyReplyExecutor({ instantly: instantlyFake(), blocked: async () => 'do_not_contact' })({ input })).rejects.toMatchObject({ code: 'do_not_contact' });
    await expect(instantlyReplyExecutor({ instantly: instantlyFake(), blocked: async () => null })({ input: { ...input, lead: 'not an address' } })).rejects.toMatchObject({ code: 'invalid_input' });
  });
});

describe('when the work registers', () => {
  it('only with the feature declared, Instantly and the do-not-contact read', () => {
    const store = { instantlyReplyBlocked: async () => null };
    const launches = { instantly: instantlyFake() };
    const draftingFor = () => null;
    expect(instantlyReplyWork({ store, launches, features: new Set(), draftingFor })).toEqual({ handlers: {}, executors: {} });
    expect(instantlyReplyWork({ store: {}, launches, features: new Set(['platform.agents.instantly-replies.v1']), draftingFor })).toEqual({ handlers: {}, executors: {} });
    const work = instantlyReplyWork({ store, launches, features: new Set(['platform.agents.instantly-replies.v1']), draftingFor });
    expect(Object.keys(work.handlers)).toEqual(['sales.instantly_reply']);
    expect(Object.keys(work.executors)).toEqual(['instantly.reply']);
  });
});
