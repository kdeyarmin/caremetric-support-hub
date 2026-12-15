/**
 * `concierge.communication`: one task per inbound message. It reads a minimal view of the
 * conversation (never contact details or internal notes), screens the message for personal
 * identifiers, categorizes it by word matching, and tells the owner: by text and email when it
 * looks urgent, by email otherwise. It calls no model and keeps no message text: the alert, the
 * run summary and the task result carry kinds, the channel, the product, the reference number and
 * how long ago the message arrived.
 *
 * For a plain question it also proposes a fixed reply for the owner to approve (see templates.mjs): an
 * acknowledgment, or a notice asking the sender to resend without the identifiers it carried. A prospect's
 * first message (a website lead, or a conversation filed as a sales or Advisors inquiry) is a sales inquiry, a
 * warning, and gets the sales acknowledgment instead (which offers no time to meet: CareMetric does no demos or meetings). Everything
 * else is the owner's to answer, and so is a follow-up in a thread the team already joined.
 *
 * When customer text to the model is switched on (see `drafting`), one more step may follow for a plain, first
 * question that is not flagged and matches a published guide: the scrubbed text and the guides go to the model, which
 * returns a second reading and a draft answer. The reading can only make the handling more careful (a later, louder
 * alert; a fixed notice about identifiers; no reply offered at all). The draft is offered to the owner only if every
 * check in draft.mjs passes, and otherwise the fixed acknowledgment is offered as before. A model that is unavailable,
 * over budget or unusable never leaves a message without its alert or its acknowledgment.
 *
 * Alerts are capped so that anyone who can write to the support address cannot flood the owner:
 * at most 20 individual emails a day for each level (after that, one rollup email for the day) and
 * at most three urgent texts an hour (after that, urgent alerts go by email only).
 */
import { minutesBetween, permanent, plural, recordRun } from '../tasks/shared.mjs';
import { checkDraft } from './draft.mjs';
import { alertWords, categoryWord, channelWord, decide, replyFor, replyRoute, salesConversation, severityRank } from './policy.mjs';
import { buildUserMessage, promptVersion, responseSchema, systemPrompt } from './prompt.mjs';
import { redact } from './redact.mjs';
import { messageProduct } from './product.mjs';
import { categorize } from './rules.mjs';
import { screenIdentifiers } from './screen.mjs';
import { conciergeSettings } from './settings.mjs';
import { replyBody } from './templates.mjs';
import { live } from '../../live.mjs';
import { serializeCommunicationAlert, requireAlertDelivery, boundedExceptionAlert } from './alerts.mjs';
import { routineNoAction, ownerException, specialistFor } from './resolution.mjs';
import { junkWords, sortEmail, sortPromptVersion } from './sort.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const dailyEmailCap = 20;
const hourlyTextCap = 3;
// How much of a message the snapshot returns, and so how much is screened and categorized. A message that fills it may be longer.
const readChars = 4000;
// How many of a thread's newest messages the backlog sort reads to find the sender's last one (the snapshot's own limit).
const sortReadBack = 10;
// A transient model failure is retried by the scheduler; from this attempt on the fixed acknowledgment is offered instead.
const modelAttempts = 3;
const efforts = new Set(['low', 'medium', 'high']);
const draftWords = {
  drafted: 'drafted reply proposed', no_answer: 'the guides do not answer it', owner_only: 'the model says it needs you', phi: 'the model found identifiers',
  refused: 'the model declined', budget: 'the model budget is used up', unavailable: 'the model was unavailable', no_guides: 'no guide matches', no_text: 'too little text to read',
};
const easternDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });

/**
 * Who wrote an email, from the snapshot's flags (20261117220000_email_review.sql); the address itself never reaches the Concierge.
 * `own_sender`: the Hub's own support sender or Reply-To, so the Hub's own email coming back (an alert, a lifecycle email to an account on
 * our own domain): neither alerted nor answered, so it can never loop. The others are alerted as before but offered no canned
 * acknowledgment, no drafted answer and no hand-over to the Sales Executive: `machine_sender` (noreply, donotreply, notifications...),
 * `answers_our_email` (an answer to an email the owner sent from the AI team page, such as CMS answering a question about its data) and
 * `internal_sender` (someone else on our own domain). In November G2's newsletter and CMS's answers were sent "Thank you for contacting
 * CareMetric Support…". A database without the flags reads null: every message is handled as before.
 */
export function senderKind(snapshot) {
  const sender = snapshot?.sender;
  if (!sender || typeof sender !== 'object') return null;
  if (sender.ours === true) return 'own_sender';
  if (sender.machine === true) return 'machine_sender';
  if (sender.answersOurEmail === true) return 'answers_our_email';
  if (sender.internal === true) return 'internal_sender';
  return null;
}

function skipReason(snapshot, payload, settings, { alertTexts = false, resolutionFirst = false } = {}) {
  if (!snapshot) return 'not_found';
  if (snapshot.status === 'closed') return 'closed';
  if (senderKind(snapshot) === 'own_sender' && !resolutionFirst) return 'own_sender';
  // A newer message arrived: it gets its own task once it has settled.
  if (snapshot.latestInboundId !== payload.messageId) return 'superseded';
  if (snapshot.answered && !(payload.ackFollowup === true && snapshot.ackFollowup?.agentKey === 'support_concierge')) return 'answered';
  // A text is alerted even while texts are not triaged (platform.agents.support-truth.v1); nothing is offered back for it.
  if (!settings.channels.includes(snapshot.channel) && !(alertTexts && snapshot.channel === 'sms')) return 'channel_off';
  return null;
}

/**
 * `drafting` is `{ model, guides }` when customer text may go to the model (the owner's explicit switch, a model key
 * and the guide library), and null otherwise, which keeps the handler exactly as it is without a model.
 */
export function triageHandler({ store, notifier, drafting: draftingOption = null, answers = false, sales = false, truth = false, firstReplies = false, resolutionFirst = false, noticeDisposition = false, junkSort = false, acknowledge = () => false, log = line => console.warn(line) }) {
  // `drafting` may be a function (the owner's switch in Settings), read once per message.
  // Whether this alert has been tried before in a channel: its key already has a row there. A refused try counts toward the caps like any
  // other, so a retry has to resume the alert under its own key and channels instead of being judged by the caps again, which would turn it
  // into an email-only alert or a rollup because of itself.
  const tried = async (key, channel) => await store.notificationCount({ prefix: key, channel, since: new Date(0) }) > 0;

  async function deliverAlert({ task, snapshot, payload, words, severity, now }) {
    const day = easternDate.format(now());
    const dayStart = task.budget?.dayStart ? new Date(task.budget.dayStart) : new Date(now().getTime() - 24 * 3_600_000);
    // An urgent message reaches the owner at once (and by text). Any other new message waits for the end-of-day summary with the approval
    // requests, unless the owner wants those right away (owner decision 2026-11-18); its reply is counted there under Needs you.
    const base = { subject: words.subject, body: words.body, agentKey: task.agentKey, taskId: task.id, communicationReference: snapshot.reference,
      attention: severity === 'urgent' ? 'now' : 'decision' };
    const rollup = level => notifier.send({
      severity: 'warning', subject: 'Many new messages today',
      body: `More than ${dailyEmailCap} ${{ urgent: 'urgent', warning: 'flagged', info: 'new' }[level]} messages have reached the Hub today, so they are no longer emailed one at a time.\n\nOpen Communications to see all of them.`,
      dedupeKey: `concierge:rollup:${level}:${day}`, agentKey: task.agentKey, taskId: task.id, attention: level === 'urgent' ? 'now' : 'decision',
    });
    if (severity === 'urgent') {
      const urgentKey = `concierge:urgent:${snapshot.id}:${day}`;
      const [textTried, emailTried] = await Promise.all([tried(urgentKey, 'sms'), tried(urgentKey, 'email')]);
      if (textTried || emailTried) return notifier.send({ ...base, severity: textTried ? 'urgent' : 'warning', dedupeKey: urgentKey });
      const [texts, emails] = await Promise.all([
        store.notificationCount({ prefix: 'concierge:urgent:', channel: 'sms', since: new Date(now().getTime() - 3_600_000) }),
        store.notificationCount({ prefix: 'concierge:urgent:', channel: 'email', since: dayStart }),
      ]);
      if (emails >= dailyEmailCap) return rollup('urgent');
      // Past the hourly limit on texts, an urgent alert still goes by email.
      return notifier.send({ ...base, severity: texts >= hourlyTextCap ? 'warning' : 'urgent', dedupeKey: urgentKey });
    }
    const prefix = payload.ackFollowup === true ? (severity === 'warning' ? 'concierge:followup:warn:' : 'concierge:followup:new:') : (severity === 'warning' ? 'concierge:warn:' : 'concierge:new:');
    const key = `${prefix}${payload.messageId}`;
    if (await tried(key, 'email')) return notifier.send({ ...base, severity, dedupeKey: key });
    if (await store.notificationCount({ prefix, channel: 'email', since: dayStart }) >= dailyEmailCap) return rollup(severity);
    return notifier.send({ ...base, severity, dedupeKey: key });
  }

  // The caps are a count followed by a send, and up to three tasks run at once in this process: left alone, each would read the same
  // count and all would send. Alerts go one at a time through the counting and the sending, so the caps say what they mean.
  const sendAlert = input => serializeCommunicationAlert(store, () => deliverAlert(input));

  /**
   * One call to the model for a message that qualifies (the caller decides that). Returns what happened as a `state` and what
   * it means for the handling, never any text: drafted (with the checked draft), rejected (a check failed: `reason`),
   * no_answer, owner_only, phi, refused, budget, unavailable, no_guides or no_text. A transient failure early on is thrown so the
   * scheduler retries it; any other failure ends in `unavailable`, and the fixed acknowledgment is offered instead.
   */
  async function askModel({ task, snapshot, inbound, route, signal, drafting, product = { slug: snapshot.productSlug ?? null, source: null } }) {
    const prior=drafting.followups?(snapshot.messages??[]).filter(m=>m.id!==inbound.id).slice(-2):[];
    if(prior.some(m=>m.body.length>=readChars))return {state:'unavailable',reason:'thread_truncated'};
    if(prior.some(m=>screenIdentifiers(m.body).flagged))return {state:'phi',phi:true};
    if(prior.some(m=>{const c=categorize({text:m.body}).category;return c && c!=='general' && c!=='sales';}))return {state:'owner_only'};
    const history=prior.map(m=>({direction:m.direction,text:redact(m.body,{limit:1000}).text}));
    const text = redact(inbound.body);
    if (text.text.length < 8) return { state: 'no_text' };
    const subject = snapshot.channel === 'email' && snapshot.subject ? redact(snapshot.subject, { limit: 300 }).text : null;
    // The alert is already sent: whatever goes wrong here, the message still gets its acknowledgment.
    let guides = [];
    // With the support truth feature a conversation with no product reads every product's guides (knowledge.mjs); since the Nov 24
    // follow-up, one whose product the sender or the message gave reads that product's (product.mjs).
    try { guides = await drafting.guides.top(`${subject ?? ''} ${text.text}`, { productSlug: product.slug, ...(truth ? { anyProduct: true } : {}) }); } catch { return { state: 'no_guides' }; }
    if (!Array.isArray(guides) || guides.length === 0) return { state: 'no_guides' };
    // An answer a customer reads, and the reading that decides whether it may be sent: the top tier, at high effort unless the agent's
    // own setting says otherwise.
    const effort = efforts.has(task.agent?.config?.effort) ? task.agent.config.effort : 'high';
    let result;
    try {
      result = await drafting.model.run(task, {
        promptVersion, system: [{ text: systemPrompt, cache: true }], schema: responseSchema, effort, tier: 'quality', maxTokens: 4000,
        user: buildUserMessage({ channel: snapshot.channel, productSlug: product.slug, productSource: product.source, inboundCount: snapshot.inboundCount ?? 1, subject, text: text.text, guides, history }),
        describe: output => `Read CM-${snapshot.reference} (${channelWord(snapshot.channel)}): ${categoryWord(output.category)}, ${output.urgency}${output.possiblePhi ? ', possible identifiers' : ''}; ${plural(output.citations.length, 'guide')} cited.`,
      }, { signal });
    } catch (error) {
      if (signal?.aborted || (error?.transient === true && (task.attempts ?? 1) < modelAttempts)) throw error;
      return { state: 'unavailable', reason: /^[a-z][a-z_]{0,59}$/.test(error?.code ?? '') ? error.code : 'ai_error' };
    }
    if (result.outcome === 'budget_exhausted') return { state: 'budget' };
    if (result.outcome === 'refused') return { state: 'refused' };
    const reading = result.output;
    // The model's reading can only add caution: an ordinary question it calls urgent or a sale is recorded as that.
    let category = reading.category;
    if (category === 'general' && reading.inquiryType === 'sales') category = 'sales';
    if (category === 'general' && reading.urgency === 'urgent') category = 'urgent';
    // How pressing the message is stays separate from what it is about: a billing question that cannot wait is still urgent.
    const found = { category: category === 'general' ? null : category, phi: reading.possiblePhi === true, urgent: reading.urgency === 'urgent' };
    if (found.phi) return { state: 'phi', ...found };
    if (category !== 'general') return { state: 'owner_only', ...found };
    if (reading.needsOwner || !reading.canAnswerFromGuides || !reading.reply.trim()) return { state: 'no_answer', ...found };
    // The model saw the subject as well as the body, so a name or a quotation taken from either is caught.
    const checked = checkDraft({ reply: reading.reply, citations: reading.citations, guides, text: [subject,text.text,...history.map(m=>m.text)].filter(Boolean).join('\n'), route });
    if (!checked.ok) return { state: 'rejected', reason: checked.reason, ...found };
    return { state: 'drafted', draft: { ...checked, sources: checked.citations.map(id => guides[Number(id.slice(1)) - 1].title) }, ...found };
  }

  // The owner approves the exact text. A fixed template is written here from words that repeat nothing the customer wrote; a draft was
  // checked in draft.mjs and is shown to the owner as it will be sent.
  async function proposeReply({ task, snapshot, category, phi, unread = false, draft = null, productSlug = snapshot.productSlug }) {
    // A message too long to have been screened is the owner's to read and answer.
    if (unread) return { reply: 'owner_only' };
    // A machine, a colleague or someone answering the owner's own email is not a customer to acknowledge (senderKind above).
    const notCustomer = senderKind(snapshot);
    if (notCustomer) return { reply: notCustomer };
    const template = draft ? 'drafted' : replyFor({ category, phi, productSlug, inquiryType: snapshot.inquiryType, sourceSystem: snapshot.sourceSystem ?? null });
    if (!template) return { reply: 'owner_only' };
    if ((snapshot.outboundCount ?? 0) > 0 && !draft) return { reply: 'follow_up', template };
    if (task.agent?.autonomy === 'observe') return { reply: 'observe_only', template };
    const route = replyRoute(snapshot);
    if (!route) return { reply: 'no_route', template };
    const body = draft ? draft.body : replyBody(template, route);
    try {
      // A drafted answer that cites the guides, for a message with no identifier, going back by email or chat, is an answer: it can go
      // out without the owner's session (approved by them, or automatically once they hand answers over). Everything else is a reply.
      // By email only to a sender whose address was verified (snapshot.senderVerified; agents review A3, November 29, 2026): a forged
      // From or a website form's typed address gets a reply the owner sends. The database refuses the rest anyway.
      const answer = answers && Boolean(draft) && !phi && Array.isArray(draft.sources) && draft.sources.length >= 1 && draft.sources.length <= 5
        && (route === 'chat' || (route === 'email' && snapshot.senderVerified === true));
      // The standard acknowledgment, by email or chat, to a person, while the owner's switch is on and the Concierge acts: it can go out
      // without the owner's session (platform.agents.support-truth.v1). The database admits exactly that text and nothing else. By
      // email, to a verified email sender or a website form's address.
      const acknowledgment = !answer && !draft && !phi && template === 'standard'
        && (route === 'chat' || (route === 'email' && (snapshot.senderVerified === true || snapshot.channel === 'web_form')))
        && task.agent?.autonomy === 'act' && truth && acknowledge() === true;
      const kind = answer ? 'communication.answer' : acknowledgment ? 'communication.acknowledge' : 'communication.reply';
      const proposal = await store.proposeAction({
        taskId: task.id, kind, targetKind: 'communication', targetId: `CM-${snapshot.reference}`, preview: body,
        input: {
          communicationId: snapshot.id, reference: snapshot.reference, channel: snapshot.channel, route, basedOnMessageId: snapshot.headMessageId,
          body, classification: { category, phi, ...(draft ? { drafted: true } : {}) }, template, ...(draft ? { sources: draft.sources } : {}),
        },
      });
      if (proposal.created === false) return { reply: 'already_proposed', template, existingStatus: proposal.status };
      if (answer) return { reply: proposal.status === 'auto_approved' ? 'answer_approved' : 'answer_proposed', template };
      if (acknowledgment) return { reply: proposal.status === 'auto_approved' ? 'acknowledgment_approved' : 'proposed', template };
      return { reply: 'proposed', template };
    } catch (error) {
      if (error?.code === '42501') return { reply: 'observe_only', template };
      throw error;
    }
  }

  // One alert, counted and sent in turn. A definite failure ends the attempt, before anything else is done, so the retry starts clean.
  async function tellOwner(input) {
    const results = await sendAlert(input);
    requireAlertDelivery(results);
    return results.map(item => `${item.channel}:${item.delivery}`);
  }

  const stopped = () => Object.assign(new Error('The task was stopped.'), { code: 'task_timeout', transient: true });

  /**
   * The inbox sort (sort.mjs, 20261215120000_communications_junk.sql): for an email whose sender CareMetric has no relationship with,
   * the model says whether it is junk, and the database closes a junk conversation with a note, never a reply. Returns `closed` (the
   * task's result) when it closed, and `sort`, the model's answer, when the model gave one; a sort that could not run leaves the
   * message to be handled as before, and the sweep's backlog pass reads it once more later.
   */
  async function readForJunk({ task, snapshot, inbound, signal, drafting }) {
    if (typeof store.communicationJunkEligible !== 'function' || typeof store.communicationJunkDisposition !== 'function') {
      throw new Error('Communications junk sorting is declared but unavailable.');
    }
    if (signal?.aborted) throw stopped();
    if (await store.communicationJunkEligible({ id: snapshot.id, messageId: inbound.id }) !== true) return { sort: null };
    const sorted = await sortEmail({ model: drafting.model, task, snapshot, body: inbound.body, signal, attempts: modelAttempts });
    if (signal?.aborted) throw stopped();
    if (sorted.state === 'keep') return { sort: sorted.unsure ? 'junk_unsure' : sorted.kind };
    if (sorted.state !== 'junk') return { sort: null, unsorted: sorted.state };
    const closed = await store.communicationJunkDisposition({ id: snapshot.id, messageId: inbound.id, taskId: task.id, attempt: task.attempts, kind: sorted.junkKind });
    // The database re-checks everything under this task's lease; a refusal leaves the message to the usual handling.
    if (closed !== sorted.junkKind) return { sort: 'junk_kept' };
    await recordRun({ store, log }, task, { promptVersion: sortPromptVersion, summary: `CM-${snapshot.reference}: closed as junk (${junkWords[sorted.junkKind]}); no reply sent.` });
    return { sort: 'junk', closed: { outcome: 'closed', reference: snapshot.reference, resolution: 'no_action', reason: 'junk', junk: sorted.junkKind } };
  }

  /**
   * `concierge-sort:<message>` (the sweep's backlog pass): an open email conversation the Concierge triaged without a sort is read
   * for junk once, and nothing else: no alert, no reply, no proposal.
   */
  async function sortOnly(task, { signal, drafting, settings }) {
    const payload = task.payload;
    if (!junkSort || task.agent?.autonomy !== 'act' || !drafting || !settings.channels.includes('email')) {
      return { result: { outcome: 'skipped', reason: 'sort_not_authorized' } };
    }
    // The backlog's messages were often answered already (an acknowledgment, or a reply the owner approved), so the newest message in
    // the thread is ours: read back as far as the snapshot allows to find the sender's own.
    const snapshot = await store.communicationSnapshot({ id: payload.communicationId, messages: sortReadBack, chars: readChars });
    if (!snapshot) return { result: { outcome: 'skipped', reason: 'not_found' } };
    const skip = snapshot.status === 'closed' ? 'closed' : snapshot.latestInboundId !== payload.messageId ? 'superseded' : snapshot.channel !== 'email' ? 'not_email' : null;
    if (skip) return { result: { outcome: 'skipped', reason: skip, reference: snapshot.reference } };
    const inbound = (snapshot.messages ?? []).find(message => message.id === snapshot.latestInboundId);
    if (!inbound) return { result: { outcome: 'skipped', reason: 'no_message', reference: snapshot.reference } };
    // A message with something like a personal identifier never goes to the model.
    if (screenIdentifiers(`${snapshot.subject ?? ''}\n${inbound.body}`).flagged) return { result: { outcome: 'skipped', reason: 'identifiers', reference: snapshot.reference } };
    const junk = await readForJunk({ task, snapshot, inbound, signal, drafting });
    if (junk.closed) return { result: { ...junk.closed, sort: junk.sort } };
    return { result: { outcome: 'kept', reference: snapshot.reference, ...(junk.sort ? { sort: junk.sort } : {}), ...(junk.unsorted ? { unsorted: junk.unsorted } : {}) } };
  }

  // The sort's answer is added to whatever the triage returns, so the backlog pass never reads the same message twice.
  async function communication(task, options = {}) {
    const sorted = { value: null };
    const out = await triage(task, options, sorted);
    return sorted.value && out?.result && !('sort' in out.result) ? { ...out, result: { ...out.result, sort: sorted.value } } : out;
  }

  async function triage(task, { now = () => new Date(), signal } = {}, sorted = { value: null }) {
    const drafting = live(draftingOption);
    const payload = task.payload ?? {};
    if (!uuid.test(payload.communicationId ?? '') || !uuid.test(payload.messageId ?? '')) throw permanent('invalid_payload');
    const settings = conciergeSettings(task.agent?.config);
    if (payload.sortOnly === true) return sortOnly(task, { signal, drafting, settings });
    const followup = payload.ackFollowup === true;
    if (followup && (!resolutionFirst || task.agent?.autonomy !== 'act')) return { result: { outcome: 'skipped', reason: 'followup_not_authorized' } };
    const snapshot = followup
      ? await store.communicationFollowupSnapshot({ id: payload.communicationId, messageId: payload.messageId })
      : await store.communicationSnapshot({ id: payload.communicationId, messages: drafting?.followups ? 3 : 1, chars: readChars });
    if (followup && snapshot?.ackFollowup?.agentKey !== 'support_concierge') return { result: { outcome: 'skipped', reason: 'followup_no_longer_eligible' } };
    const skip = skipReason(snapshot, payload, settings, { alertTexts: truth, resolutionFirst: resolutionFirst && task.agent?.autonomy === 'act' });
    if (skip) return { result: { outcome: 'skipped', reason: skip, reference: snapshot?.reference ?? null } };
    // A persisted follow-up proposal is a notification-only continuation. Never call the
    // model or propose again on this path, even if settings or model output changed.
    const followupAlert = words => boundedExceptionAlert({ store, notifier, task, snapshot, now,
      key: `concierge-followup:${payload.messageId}`, ...words });
    if (followup && snapshot.ackFollowup.approvalAlertTaskId) {
      if (snapshot.ackFollowup.approvalAlertTaskId !== task.id)
        return { result: { outcome: 'skipped', reason: 'followup_no_longer_eligible' } };
      if (signal?.aborted) throw Object.assign(new Error('The task was stopped.'), { code: 'task_timeout', transient: true });
      const results = await followupAlert({ subject: `CM-${snapshot.reference}: AI workforce needs a decision`,
        body: 'The Support Concierge prepared a follow-up reply awaiting the existing approval policy. Review the stored proposal; no delivery is claimed.' });
      return { status: 'awaiting_approval', result: { outcome: 'alerted', reference: snapshot.reference,
        reply: 'already_proposed', resolution: 'exception', delivery: results.map(item => `${item.channel}:${item.delivery}`) } };
    }
    const inbound = (snapshot.messages ?? []).find(message => message.id === snapshot.latestInboundId);
    if (!inbound) return { result: { outcome: 'skipped', reason: 'no_message', reference: snapshot.reference } };

    // Both checks read the original text; neither keeps any of it.
    const screen = screenIdentifiers(`${snapshot.subject ?? ''}\n${inbound.body}`);
    const read = categorize({ text: inbound.body, subject: snapshot.subject });
    // A customer whose account is in a trial or paying (the snapshot's flags, platform.agents.support-truth.v1) asking about "the trial"
    // or "signing up" is asking for help, not buying: their question stays support, so it can be answered.
    const customer = truth && (snapshot.account?.trialing === true || snapshot.account?.paying === true);
    const matched = customer && read.category === 'sales' ? { category: 'general', reasons: ['sales.customer_account'] } : read;
    // A prospect's message is a sales inquiry whatever its words say: a demo request may read only "Please contact me".
    const prospect = matched.category === 'general' && salesConversation({ sourceSystem: snapshot.sourceSystem ?? null, inquiryType: snapshot.inquiryType });
    const ruleCategory = prospect ? 'sales' : matched.category;
    const reasons = prospect ? ['sales.conversation'] : matched.reasons;
    // Retain the same fixed, text-free IDs on every completed classification path.
    const classified = { category: ruleCategory, rules: reasons };
    let { severity } = decide({ category: ruleCategory, phi: screen.flagged });
    // Only the first readChars characters were screened and categorized. A message that fills them may say more, so it is never
    // quieter than a warning, and nothing is offered to the customer or sent to the model for it: not even one that opens like an
    // automatic reply, because its unread end could hold anything.
    const unread = inbound.body.length >= readChars;
    const actsForResolution = resolutionFirst && task.agent?.autonomy === 'act';
    let vendorFinance = false;
    // A message longer than readChars is offered too: the database reads all of it and closes a long one only as a bulk promotion.
    if (actsForResolution && noticeDisposition && !followup && !screen.flagged && severity !== 'urgent'
        && settings.channels.includes(snapshot.channel) && snapshot.channel === 'email' && snapshot.senderVerified === true) {
      if (typeof store.communicationNoticeDisposition !== 'function') throw new Error('Communications notices declared but unavailable.');
      if (signal?.aborted) throw Object.assign(new Error('The task was stopped.'), { code: 'task_timeout', transient: true });
      const disposition = await store.communicationNoticeDisposition({ id: snapshot.id, messageId: inbound.id, taskId: task.id, attempt: task.attempts });
      // Every answer but vendor_finance (and none) means the database closed the conversation with a note and an audit receipt
      // (20261130023609_communications_notices.sql, 20261204130000_self_closing_notices.sql). A kind this server does not name is
      // still closed: nothing more is proposed or sent for it.
      if (typeof disposition === 'string' && disposition !== '' && disposition !== 'vendor_finance') {
        await recordRun({ store, log }, task, { promptVersion: 'communication.notice.1', summary: `CM-${snapshot.reference}: verified informational notice closed; no external response.` });
        return { result: { outcome: 'closed', reference: snapshot.reference, resolution: 'no_action', reason: disposition, ...classified } };
      }
      vendorFinance = disposition === 'vendor_finance';
    }
    // Before anything is sent, proposed, handed over or alerted, the model reads an email from a sender CareMetric has no relationship
    // with and junk is closed (sort.mjs). A legal matter or an outage report keeps its immediate path whoever sent it.
    if (junkSort && actsForResolution && drafting && !followup && !screen.flagged && !unread && !vendorFinance && snapshot.channel === 'email'
        && settings.channels.includes('email') && !['legal', 'outage'].includes(ruleCategory)) {
      const junk = await readForJunk({ task, snapshot, inbound, signal, drafting });
      sorted.value = junk.sort;
      if (junk.closed) return { result: { ...junk.closed, ...classified } };
    }
    if (severity === null && !unread) {
      if (!actsForResolution) return { result: { outcome: 'skipped', reason: ruleCategory, reference: snapshot.reference, ...classified } };
      if (routineNoAction({ snapshot, body: inbound.body, category: ruleCategory, reasons, flagged: screen.flagged, unread })) {
        await recordRun({ store, log }, task, { promptVersion: 'rules.1', summary: `CM-${snapshot.reference}: verified routine automatic reply; no response required.` });
        return { result: { outcome: 'skipped', reason: ruleCategory, reference: snapshot.reference, resolution: 'no_action', ...classified } };
      }
      // Delivery failures, uncertain machine mail and sensitive automatic notices must not silently disappear.
      severity = 'warning';
    }
    if (severity === null || (unread && severityRank[severity] < severityRank.warning)) severity = 'warning';
    // A verified automated notice (a noreply or notifications address) whose only security words are general ones in its body ("phishing",
    // "breach", "malware") is not texted: it waits for the end-of-day email like any other warning. Microsoft's notice of December 9
    // retiring SMS sign-in ("phishing-resistant protection", "SMS and voice are vulnerable to phishing") texted the owner at 8:33 PM.
    // A subject that reads as a security, legal or outage matter, or a concrete event (someone signed in, a key rotated, unauthorized
    // access, suspicious activity), is still urgent, and so is anything a person wrote. Decided after the notice disposition above, so
    // such a notice is never closed unread: the owner is still told.
    const vendorAdvice = severity === 'urgent' && ruleCategory === 'security' && reasons.length > 0 && reasons.every(reason => reason === 'security.hacked')
      && snapshot.channel === 'email' && snapshot.senderVerified === true && snapshot.sender?.machine === true
      && !['security', 'legal', 'outage'].includes(categorize({ text: '', subject: snapshot.subject }).category);
    if (vendorAdvice) severity = 'warning';

    // An internal specialist gets only the communication and inbound IDs. Legal, security,
    // urgent and sensitive notices retain the existing immediate alert path.
    const specialist = actsForResolution && !followup && !screen.flagged && !unread && typeof store.communicationReviewHandoff === 'function'
      ? specialistFor({ category: ruleCategory, sender: senderKind(snapshot), channel: snapshot.channel,
        channelEnabled: settings.channels.includes(snapshot.channel), route: replyRoute(snapshot), vendorFinance }) : null;
    let delegated = false;
    if (specialist) {
      if (signal?.aborted) throw Object.assign(new Error('The task was stopped.'), { code: 'task_timeout', transient: true });
      delegated = await store.communicationReviewHandoff({ id: snapshot.id, messageId: inbound.id, ...specialist }) === true;
      if (delegated && severity !== 'urgent') {
        await recordRun({ store, log }, task, { promptVersion: 'rules.1', summary: `CM-${snapshot.reference}: delegated to ${specialist.agentKey} for ${specialist.category} review.` });
        return { result: { outcome: 'delegated', reference: snapshot.reference, ...classified, severity, resolution: 'queued', agent: specialist.agentKey, reviewCategory: specialist.category, delivery: [] } };
      }
    }
    const minutes = minutesBetween(inbound.at, now());
    const alert = alertWords({ category: ruleCategory, phi: screen.flagged, severity, channel: snapshot.channel, productSlug: snapshot.productSlug, reference: snapshot.reference, minutes, unread, vendorAdvice });
    // An acting team tries to resolve a routine message before asking the owner. Urgent, sensitive,
    // truncated and unsupported-channel messages retain their immediate existing safety path.
    const deferOwner = actsForResolution && severity !== 'urgent' && !vendorAdvice && !screen.flagged && !unread && settings.channels.includes(snapshot.channel);
    let ownerAlerted = !deferOwner;
    const delivery = ownerAlerted ? await tellOwner({ task, snapshot, payload, words: alert, severity, now }) : [];

    if (delegated) return { result: { outcome: 'delegated', reference: snapshot.reference, ...classified, severity, resolution: 'queued', agent: specialist.agentKey, reviewCategory: specialist.category, delivery } };

    // A text while texts are not triaged: the owner has the alert, and nothing is offered back by text.
    if (!settings.channels.includes(snapshot.channel)) {
      await recordRun({ store, log }, task, {
        promptVersion: 'rules.1',
        summary: `Alerted CM-${snapshot.reference} (${channelWord(snapshot.channel)}): ${categoryWord(ruleCategory)}; ${severity} alert (${delivery.join(', ')}); texts are not answered automatically.`,
      });
      return { result: { outcome: 'alerted', reference: snapshot.reference, channel: snapshot.channel, product: snapshot.productSlug ?? null, category: ruleCategory,
        phi: screen.flagged, severity, delivery, reply: 'text_alert_only', screen: screen.kinds, rules: reasons } };
    }

    // A CareBase or Intel prospect's message (a website lead, a sales inquiry or a reply to the Marketing Manager's outreach) goes to the
    // Sales Executive when the owner has it working: it drafts the answer from the fact sheet, or offers the same acknowledgment. The
    // alert above has already gone out; a message with identifiers, one too long to have been read, or one about billing, a cancellation,
    // an outage, security or a legal matter stays here. The database decides whether the message is a prospect's (private.sales_handoff).
    const notCustomer = senderKind(snapshot);
    if (!followup && sales && !notCustomer && !screen.flagged && !unread && ['general', 'sales'].includes(ruleCategory) && snapshot.inquiryType !== 'billing' && replyRoute(snapshot) !== null) {
      const handed = await store.salesHandoff({ communicationId: snapshot.id, messageId: inbound.id });
      if (handed?.handoff === true) {
        await recordRun({ store, log }, task, {
          promptVersion: 'rules.1',
          summary: `Triaged CM-${snapshot.reference} (${channelWord(snapshot.channel)}): ${categoryWord(ruleCategory)}; ${severity} alert (${delivery.join(', ')}); handed to the Sales Executive.`,
        });
        return {
          result: {
            outcome: 'alerted', reference: snapshot.reference, channel: snapshot.channel, product: snapshot.productSlug ?? null, category: ruleCategory, phi: false,
            severity, delivery, reply: 'sales_handoff', screen: screen.kinds, rules: reasons, ...(handed.product ? { salesProduct: handed.product } : {}),
          },
        };
      }
    }

    // Ordinary product questions may use reviewed guides, including bounded follow-ups when the growth feature is present.
    // Pricing, cancellation, incidents and identifiers remain owner-only; the existing customer-text opt-in still applies.
    let category = ruleCategory;
    let phi = screen.flagged;
    let asked = null;
    const route = replyRoute(snapshot);
    // The product the answer is about (the Nov 24 follow-up, platform.agents.first-replies.v1): the conversation's, else the one the
    // sender already uses or asked about (the snapshot's senderProduct), else the one the message names (product.mjs). Only the slug and
    // where it came from are kept. The owner's alert above still names the conversation's own product.
    const product = firstReplies ? messageProduct({ productSlug: snapshot.productSlug, senderProduct: snapshot.senderProduct, subject: snapshot.subject, body: inbound.body })
      : { slug: snapshot.productSlug ?? null, source: snapshot.productSlug ? 'conversation' : null };
    const inferred = firstReplies && product.slug && product.source !== 'conversation' ? { inferredProduct: product.slug, productFrom: product.source } : {};
    const eligible = drafting && !notCustomer && !screen.flagged && !unread && route !== null && task.agent?.autonomy !== 'observe'
      && (followup || drafting.followups || ((snapshot.inboundCount ?? 1) === 1 && (snapshot.outboundCount ?? 0) === 0))
      && (replyFor({ category: ruleCategory, phi: false, productSlug: product.slug, inquiryType: snapshot.inquiryType, sourceSystem: snapshot.sourceSystem ?? null }) === 'standard'
        || (drafting.followups && matched.category==='general' && ['carebase','caremetric-intel'].includes(snapshot.productSlug) && snapshot.inquiryType==='sales'));
    if (eligible) {
      asked = await askModel({ task, snapshot, inbound, route, signal, drafting: followup ? { ...drafting, followups: true } : drafting, product });
      // The scheduler has stopped waiting for this task: nothing more is sent or proposed from here.
      if (signal?.aborted) throw Object.assign(new Error('The task was stopped.'), { code: 'task_timeout', transient: true });
      if (asked.category) category = asked.category;
      if (asked.phi) phi = true;
      const reread = decide({ category, phi, urgent: asked.urgent === true }).severity;
      if (severityRank[reread] > severityRank[severity]) {
        const louder = alertWords({ category, phi, severity: reread, channel: snapshot.channel, productSlug: snapshot.productSlug, reference: snapshot.reference, minutes, source: 'model' });
        if (!deferOwner || reread === 'urgent' || phi) {
          delivery.push(...(await tellOwner({ task, snapshot, payload, words: louder, severity: reread, now })));
          ownerAlerted = true;
        }
        severity = reread;
      }
    }

    // A model that declined saw something its provider objected to: a person should read it, so nothing is offered automatically.
    const proposal = asked?.state === 'refused' ? { reply: 'model_refused' } : followup && !asked?.draft ? { reply: 'follow_up' } : await proposeReply({ task, snapshot, category, phi, unread, draft: asked?.draft ?? null, productSlug: product.slug });
    // An approved answer is queued, not delivered yet. The overdue watcher reports stalled delivery.
    // An acknowledgment alone is not a resolution; missing guidance or required authority is a specific exception.
    // A stored proposal does not prove the exception alert was delivered. In particular,
    // fixed acknowledgments and supervised drafts still need the same idempotent alert on retry.
    const existingApprovedAnswer = proposal.reply === 'already_proposed' && proposal.template === 'drafted'
      && ['auto_approved', 'approved', 'executing', 'executed'].includes(proposal.existingStatus);
    if (deferOwner && !ownerAlerted && proposal.reply !== 'answer_approved' && !existingApprovedAnswer) {
      const reason = ownerException({ reply: proposal.reply, draft: asked?.state, category, channel: snapshot.channel,
        senderVerified: snapshot.senderVerified, template: proposal.template });
      const words = { subject: `CM-${snapshot.reference}: AI workforce needs a decision`,
        body: `The Support Concierge reviewed CM-${snapshot.reference}. ${reason} Open the AI team or Communications for this specific exception; routine messages remain the team's responsibility.` };
      delivery.push(...(followup ? (await followupAlert(words)).map(item => `${item.channel}:${item.delivery}`)
        : await tellOwner({ task, snapshot, payload, words, severity, now })));
    }
    // An answer waits like a reply: for the owner during the supervised week, or for the drain that sends it once approved on its own.
    const proposed = ['proposed', 'already_proposed', 'answer_proposed', 'answer_approved', 'acknowledgment_approved'].includes(proposal.reply);
    const proposedWords = proposal.reply === 'answer_approved' ? 'drafted answer approved to send'
      : proposal.reply === 'acknowledgment_approved' ? 'acknowledgment approved to send'
      : proposal.reply === 'answer_proposed' ? 'drafted answer'
      : { drafted: 'drafted reply', phi: 'identifier notice', sales: 'sales acknowledgment' }[proposal.template] ?? 'acknowledgment';
    const modelWords = asked && asked.state !== 'drafted' ? `; ${asked.state === 'rejected' ? `draft not used (${asked.reason.replaceAll('_', ' ')})` : asked.state === 'unavailable' ? `the model was unavailable (${asked.reason.replaceAll('_', ' ')})` : draftWords[asked.state]}` : '';
    await recordRun({ store, log }, task, {
      promptVersion: 'rules.1',
      summary: `Triaged CM-${snapshot.reference} (${channelWord(snapshot.channel)}): ${categoryWord(category)}${phi ? ', identifiers found' : ''}; ${severity} alert (${delivery.join(', ')})${proposed ? `; ${proposedWords}${['answer_approved', 'acknowledgment_approved'].includes(proposal.reply) ? '' : ' proposed'}` : ''}${modelWords}.`,
    });
    return {
      // A proposed reply keeps the task open until the owner approves or rejects it.
      status: proposed ? 'awaiting_approval' : 'done',
      result: {
        outcome: 'alerted', reference: snapshot.reference, channel: snapshot.channel, product: snapshot.productSlug ?? null, category, phi,
        severity, delivery, reply: proposal.reply, ...(proposal.template ? { template: proposal.template } : {}), screen: screen.kinds, rules: reasons,
        ...(actsForResolution ? { resolution: proposal.reply === 'answer_approved' || proposal.reply === 'already_proposed' ? 'queued' : 'exception' } : {}),
        ...(category !== ruleCategory ? { ruleCategory } : {}),
        ...(unread ? { unread: true } : {}), ...inferred,
        ...(asked ? { draft: asked.state, ...(asked.reason ? { draftReason: asked.reason } : {}) } : {}),
      },
    };
  }

  return communication;
}
