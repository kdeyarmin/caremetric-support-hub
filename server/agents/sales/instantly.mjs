/**
 * Drafted answers to Instantly replies (docs/STATE_LAUNCHES.md, "Drafted answers"; 20261128210000_instantly_reply_drafts.sql). The owner
 * chose on 2026-11-28 to have the Sales Executive draft an answer to each prospect's reply to a state launch's cold email, for him to
 * approve and send from the Unibox thread. His rule for cold email stands: "Replies go to Kevin; he approves any answer". So:
 *
 * - `sales.instantly_reply` (one task per Instantly email, queued by the Marketing Manager's half-hourly read of the Unibox, outreach/
 *   replies.mjs): reads the email from Instantly, checks it still waits for an answer and the address may be written to, sends the
 *   prospect's own words, scrubbed, to the model with the Sales Executive's prompt, fact sheet and playbook (prompt.mjs) only while
 *   "Let agents send customer messages to the AI" is on, checks the draft as every sales draft is checked (check.mjs), and proposes it as
 *   an `instantly.reply` the owner approves. Anything the model routes to the owner, a reply that may carry identifiers, and a draft that
 *   fails a check get no draft: the owner already has the alert and the reminders.
 * - The `instantly.reply` executor: after the owner approves, it reads the thread again and sends nothing if it was answered meanwhile, the
 *   prospect wrote again (that reply gets its own draft), or the address went on the do-not-contact list; otherwise it answers in the
 *   thread from the mailbox that received the reply (POST /emails/reply). An answer the owner already sent is in the thread, so a retried
 *   action never sends twice.
 *
 * Nothing the prospect wrote is kept: the task result, the run summary and the owner's email carry the address, kinds and reasons only.
 * The draft itself is the action's preview, which the owner reads in full before approving.
 */
import { screenIdentifiers } from '../concierge/screen.mjs';
import { redact } from '../concierge/redact.mjs';
import { permanent } from '../tasks/shared.mjs';
import { marketedNow, markets } from '../marketing.mjs';
import { catalogBlocks } from '../content/features.mjs';
import { checkSalesReply, guideLinks, replyLinks, wordLimits } from './check.mjs';
import { buildUserMessage, responseSchema, salesPromptVersion, systemPrompt } from './prompt.mjs';
import { classifyReply, ownWords } from '../../outreach/webhook.mjs';
import { answeredIn } from '../../outreach/replies.mjs';
import { live } from '../../live.mjs';

export const instantlyRepliesFeature = 'platform.agents.instantly-replies.v1';
export const instantlyReplyKind = 'sales.instantly_reply';
const product = 'caremetric-intel';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const address = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/;
const readChars = 4000;
const modelAttempts = 3;
const efforts = new Set(['low', 'medium', 'high']);
const ownerOnly = new Set(['unsubscribe', 'not_interested', 'wrong_person', 'support']);
/** The owner's sign-off on a cold email answer, as his campaigns sign (without the "Dr." the local email leaves out). */
export const instantlySignature = 'Kevin Deyarmin\nFounder, CareMetric Intel';

const lower = value => String(value ?? '').trim().toLowerCase();
const timeOf = email => Date.parse(email?.timestamp_email ?? email?.timestamp_created ?? '');
export const instantlyDeclared = features => (features instanceof Set ? features.has(instantlyRepliesFeature) : Array.isArray(features) && features.includes(instantlyRepliesFeature));

/** The answer's subject: the reply's own, with "Re:" once. */
export function answerSubject(subject) {
  const text = String(subject ?? '').replace(/\s+/g, ' ').trim().slice(0, 280);
  return /^re:/i.test(text) ? text : `Re: ${text || 'your note'}`;
}

/** The whole answer the owner approves: a greeting with the lead's first name, the checked draft, and his sign-off. */
export function answerBody(firstName, reply) {
  const name = /^[\p{L}][\p{L}'’ -]{0,40}$/u.test(String(firstName ?? '').trim()) ? String(firstName).trim() : 'there';
  return `Hi ${name},\n\n${String(reply).trim()}\n\n${instantlySignature}`;
}

/** Why a thread no longer needs this answer, or null: answered from the Unibox since, or the prospect wrote again. */
export function threadMoved(thread, reply) {
  if (answeredIn(thread, reply)) return 'answered';
  const at = timeOf(reply);
  if ((Array.isArray(thread) ? thread : []).some(email => email?.id !== reply?.id && Number(email?.ue_type) === 2 && Number(email?.is_auto_reply) !== 1
    && Number.isFinite(at) && timeOf(email) > at)) return 'superseded';
  return null;
}

async function readThread(instantly, email, signal) {
  const query = email.thread_id ? { search: `thread:${email.thread_id}` } : { lead: lower(email.lead ?? email.from_address_email) };
  return (await instantly.emails({ ...query, sort_order: 'desc', limit: 20 }, { signal })).items;
}

/**
 * `instantly` is the state launches' Instantly client, `drafting` a function answering `{ model, guides? }` while prospect text may go
 * to the model (sales/index.mjs salesDraftingFor) or null, `blocked(email)` the database's do-not-contact read.
 */
export function instantlyReplyHandler({ store, instantly, drafting: draftingOption = null, blocked, notifier = null, marketed = null, log = line => console.warn(line) }) {
  async function tellOwner(task, lead, emailId) {
    if (!notifier) return null;
    try {
      const results = await notifier.send({ severity: 'info', attention: 'decision', subject: `Answer drafted for ${lead}`,
        body: `The Sales Executive drafted an answer to ${lead}'s reply in Instantly, from the fact sheet, the sales playbook and your published guides.\n\nOpen the AI team to read it and approve it: it then goes out from the mailbox they wrote to, in the same thread. Nothing has been sent.`,
        dedupeKey: `instantly:draft:${emailId}`, agentKey: task.agentKey, taskId: task.id });
      return results.map(item => `${item.channel}:${item.delivery}`).join(',');
    } catch {
      log(JSON.stringify({ event: 'hub_agent_instantly_draft_alert_unsent', task_id: task.id }));
      return 'unsent';
    }
  }

  return async function draft(task, { signal } = {}) {
    const payload = task.payload ?? {};
    if (!uuid.test(payload.emailId ?? '')) throw permanent('invalid_payload');
    const done = (outcome, extra = {}) => ({ result: { outcome, ...extra } });
    if (!instantly?.configured) return done('skipped', { reason: 'instantly_not_configured' });
    const allowed = live(draftingOption);
    const drafting = typeof allowed === 'function' ? allowed() : allowed;
    if (!drafting) return done('skipped', { reason: 'drafting_off' });
    if (!markets(await marketedNow(marketed), product)) return done('skipped', { reason: 'not_marketed' });

    const email = await instantly.email(payload.emailId, { signal });
    if (!email) return done('skipped', { reason: 'not_found' });
    const lead = lower(email.lead ?? email.from_address_email);
    if (!address.test(lead) || (email.ue_type != null && Number(email.ue_type) !== 2) || !email.campaign_id && !email.lead) return done('skipped', { reason: 'not_a_reply' });
    if (Number(email.is_auto_reply) === 1) return done('skipped', { reason: 'automatic', lead });
    const own = ownWords(String(email.body?.text ?? email.content_preview ?? ''));
    const answer = classifyReply(own);
    if (answer !== 'other') return done('skipped', { reason: answer === 'yes' ? 'yes_report' : answer === 'no' ? 'opted_out' : 'automatic', lead });
    if (own.length >= readChars) return done('skipped', { reason: 'unread', lead });
    const moved = threadMoved(await readThread(instantly, email, signal), email);
    if (moved) return done('skipped', { reason: moved, lead });
    const block = await blocked(lead);
    if (block) return done('skipped', { reason: block, lead });
    if (screenIdentifiers(`${email.subject ?? ''}\n${own}`).flagged) return done('owner', { reason: 'possible_identifiers', lead });

    const text = redact(own).text;
    if (text.length < 4) return done('skipped', { reason: 'no_text', lead });
    let guides = [];
    try { guides = guideLinks(await drafting.guides?.top?.(text, { productSlug: product }) ?? []); } catch { guides = []; }
    const effort = efforts.has(task.agent?.config?.effort) ? task.agent.config.effort : 'medium';
    let result;
    try {
      result = await drafting.model.run(task, {
        promptVersion: salesPromptVersion, system: [{ text: systemPrompt, cache: true }, ...catalogBlocks([product])], schema: responseSchema, effort, maxTokens: 3000,
        // A cold email's answer: CareMetric wrote first (the state launch), and this is the first answer in the thread.
        user: buildUserMessage({ product: 'CareMetric Intel', channel: 'email', stage: 'prospect', contacted: true, firstMessage: true, words: wordLimits.email,
          links: replyLinks(product), guides, text, history: [] }),
        describe: output => `Read an Instantly reply from ${lead}: ${output.intent}${output.needsOwner ? ', needs the owner' : ''}${output.possiblePhi ? ', possible identifiers' : ''}; next step ${output.nextStep}.`,
      }, { signal });
    } catch (error) {
      if (signal?.aborted || (error?.transient === true && (task.attempts ?? 1) < modelAttempts)) throw error;
      return done('owner', { reason: /^[a-z][a-z_]{0,59}$/.test(error?.code ?? '') ? error.code : 'ai_error', lead });
    }
    if (result.outcome === 'budget_exhausted') return done('owner', { reason: 'budget', lead });
    if (result.outcome === 'refused') return done('owner', { reason: 'refused', lead });
    const reading = result.output;
    if (reading.possiblePhi) return done('owner', { reason: 'possible_identifiers', lead, intent: reading.intent });
    if (ownerOnly.has(reading.intent) || reading.needsOwner || !String(reading.reply ?? '').trim()) return done('owner', { reason: 'needs_owner', lead, intent: reading.intent });
    const checked = checkSalesReply({ reply: reading.reply, product, route: 'email', guides, text, prospect: text });
    if (!checked.ok) return done('owner', { reason: `check_${checked.reason}`.slice(0, 60), lead, intent: reading.intent });

    const firstName = typeof instantly.leadFirstName === 'function' ? await instantly.leadFirstName(email.lead_id, { signal }) : '';
    const subject = answerSubject(email.subject);
    const body = answerBody(firstName, checked.reply);
    const eaccount = lower(email.eaccount);
    if (!address.test(eaccount)) return done('skipped', { reason: 'no_mailbox', lead });
    let proposal;
    try {
      // The target is the Instantly email, as an external email's is its request: the address is in the preview the owner reads.
      proposal = await store.proposeAction({ taskId: task.id, kind: 'instantly.reply', targetKind: 'instantly_email', targetId: payload.emailId,
        preview: `To: ${lead}\nSubject: ${subject}\n\n${body}`,
        input: { replyTo: payload.emailId, eaccount, lead, subject, body, threadId: email.thread_id ?? null, campaignId: email.campaign_id ?? null, intent: reading.intent,
          sources: ['CareMetric fact sheet', 'Sales playbook', ...guides.filter(guide => checked.reply.includes(guide.url)).map(guide => guide.label)].slice(0, 5) } });
    } catch (error) {
      if (error?.code === '42501') return done('skipped', { reason: 'observe_only', lead });
      throw error;
    }
    if (proposal?.created === false) return done('skipped', { reason: 'already_proposed', lead });
    const told = await tellOwner(task, lead, payload.emailId);
    // The task stays open until the owner decides and the answer is sent or refused (agent_close_task_if_settled).
    return { status: 'awaiting_approval', result: { outcome: 'proposed', lead, intent: reading.intent, told } };
  };
}

/**
 * The `instantly.reply` executor: the owner approved this exact text. Read the thread again, and send only if nothing changed; an answer
 * already in the thread (this one, from an earlier attempt, or the owner's own) means it is done.
 */
export function instantlyReplyExecutor({ instantly, blocked }) {
  return async ({ input }) => {
    if (!instantly?.configured) throw Object.assign(new Error('Instantly is not configured.'), { code: 'instantly_not_configured' });
    if (!uuid.test(input?.replyTo ?? '') || !address.test(input?.eaccount ?? '') || !address.test(input?.lead ?? '')) throw Object.assign(new Error('Invalid answer.'), { code: 'invalid_input' });
    const email = await instantly.email(input.replyTo);
    if (!email) throw Object.assign(new Error('Instantly no longer has the reply.'), { code: 'reply_gone' });
    const moved = threadMoved(await readThread(instantly, email), email);
    if (moved === 'answered') return { sent: false, reason: 'already_answered' };
    if (moved) throw Object.assign(new Error('The prospect wrote again; the new reply gets its own draft.'), { code: 'prospect_wrote_again' });
    const block = await blocked(input.lead);
    if (block) throw Object.assign(new Error('The address is on the do-not-contact list.'), { code: 'do_not_contact' });
    const sent = await instantly.reply({ replyTo: input.replyTo, eaccount: input.eaccount, subject: input.subject, text: input.body });
    return { sent: true, instantlyId: sent.id };
  };
}

/** The Sales Executive's handler and executor for Instantly replies, once the database declares them and Instantly is configured. */
export function instantlyReplyWork({ store, launches = null, features = null, model = null, customerTextToAi = false, guides = null, notifier = null, marketed = null, draftingFor, log }) {
  const instantly = launches?.instantly ?? null;
  if (!instantlyDeclared(features) || !instantly || typeof store?.instantlyReplyBlocked !== 'function') return { handlers: {}, executors: {} };
  const blocked = email => store.instantlyReplyBlocked(email);
  const drafting = () => { const allowed = draftingFor({ model, customerTextToAi: live(customerTextToAi) }); return allowed ? { ...allowed, guides } : null; };
  return {
    handlers: { [instantlyReplyKind]: instantlyReplyHandler({ store, instantly, drafting, blocked, notifier, marketed, log }) },
    executors: { 'instantly.reply': instantlyReplyExecutor({ instantly, blocked }) },
  };
}
