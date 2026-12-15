/**
 * The AI team answers replies to the owner's Instantly campaigns (owner, 2026-11-28: "I don't want to do that. My ai workforce should
 * handle all of that"; 20261128200000_instantly_replies.sql; docs/STATE_LAUNCHES.md, "Replies").
 *
 * Instantly's webhook (launch.mjs `event`) turns every reply to a state launch's campaign, Pennsylvania's built by hand included, into the
 * Sales Executive's `outreach.reply` task while Settings → Customer growth → "Answer Instantly replies with the AI team" is on. The task:
 * 1. reads the thread in Instantly: the email the prospect sent, what CareMetric sent before it, and whether anyone has answered since
 *    (an answered email, an automatic reply or one not in Instantly yet is left alone, the last after a few tries);
 * 2. with the owner's switch for customer text on (Settings → AI team) and a model key, asks the model, with the Sales Executive's fact
 *    sheet and playbook and a note about the cold email (`coldEmailNote`), what they want and for an answer;
 * 3. "no thanks", "not interested" or "stop emailing me": the address, its business's domain and the facility go on the do-not-contact
 *    list, and nothing is sent;
 * 4. a request for the free county report: Intel emails the report for the lead's county (once per address and state), and the answer
 *    says it is on its way; if Intel cannot send it, nothing is sent and the owner is told;
 * 5. any other answer passes the Sales Executive's checks (check.mjs) or is not sent, then is proposed as an `outreach.reply` action. It
 *    has its own autonomy step, "Cold email replies": while it is automatic the answer goes out on its own, from the same mailbox in the same thread
 *    (`replyExecutor`), signed as the owner's campaign email was;
 * 6. the owner is told only what needs him: a negotiation, a contract, a security question, a complaint, anything the fact sheet does not
 *    answer, possible patient details, a report Intel could not send, or a draft the checks refused. An answer that went out is a line in
 *    the end-of-day summary.
 * Nothing here keeps the prospect's words: the task result and the owner's emails carry kinds, the prospect's name and the campaign.
 */
import { live } from '../live.mjs';
import { catalogBlocks } from '../agents/content/features.mjs';
import { redact } from '../agents/concierge/redact.mjs';
import { screenIdentifiers } from '../agents/concierge/screen.mjs';
import { checkSalesReply, guideLinks, replyLinks, wordLimits } from '../agents/sales/check.mjs';
import { buildUserMessage, responseSchema, salesPromptVersion, systemPrompt } from '../agents/sales/prompt.mjs';
import { permanent } from '../agents/tasks/shared.mjs';
import { greetingName } from '../greeting-name.mjs';
import { utmCampaigns } from './copy.mjs';
import { countyIndex, countyWord } from './segment.mjs';
import { properName } from './people.mjs';
import { plainYes, reportProblem, reportRetryMinutes, sendCountyReport } from './webhook.mjs';

export const repliesFeature = 'platform.agents.instantly-replies.v1';
// The outreach guards (20261129110000_outreach_guards.sql): the check an approved answer asks before it is sent, among others.
export const outreachGuardsFeature = 'platform.agents.outreach-guards.v1';
export const replyPromptVersion = `${salesPromptVersion}-cold.4`;
const product = 'caremetric-intel';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const emailPattern = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/;
const readChars = 4000;
const historyChars = 1200;
/** Tries before an email the webhook announced is given up as not in Instantly (two minutes apart). */
const lookups = 4;
const modelAttempts = 3;
const efforts = new Set(['low', 'medium', 'high']);
/** Instantly's email types: 1 sent by a campaign, 2 received, 3 sent by hand or through the API, 4 scheduled. */
const sentTypes = new Set([1, 3, 4]);

/** What the model is told about the cold email, after the Sales Executive's own instructions. */
export const coldEmailNote = `This prospect is answering a cold email about CareMetric Intel that CareMetric's owner sent from his own mailbox. Your reply goes back in that same email thread under his name. A greeting and his signature are added for you, so write neither. They did not contact CareMetric first: never thank them for reaching out.

The user message also has a <cold_email> block, written by CareMetric, which you can trust:
- county: the county CareMetric's email offered them a free report on, or unknown.
- county_report: already_sent when they already have the free county report, otherwise not_sent.
The email they answered offered a free county report: the hospitals the county's residents use most, the physicians who see the most Medicare patients, and the county's largest nursing homes, home health agencies, hospices and, where the state lists them, personal care and assisted living homes. CareMetric Intel emails it as soon as you set wantsReport. In the reply call it "the county report" and never name the county, the facility or the person.
- Set wantsReport true when they ask for the report ("yes", "please send it", "sure") and county_report is not_sent. Write the reply as if it has just been emailed to them: say the county report is on its way from CareMetric Intel, without saying when it will arrive, and answer anything else they asked. Do not describe the report beyond the sentence above and never promise anything about it.
- When they name a county other than the one in <cold_email>, or the county is unknown and they name one, put that county's name (without the word County) in reportCounty; otherwise leave reportCounty empty. When the county is unknown and they did not name one, set wantsReport false and ask which county they would like.
- When county_report is already_sent and they ask for it, set wantsReport false and say it was emailed from CareMetric Intel and may be in their spam folder.
- Otherwise set wantsReport false. Never send the report to someone who did not ask for it.
A reply that only says no, not interested or stop gets no answer: set intent not_interested or unsubscribe and write no reply.

What the cold email offered, and all you may offer: Intel free for 30 days, no credit card required, and that plans start at $99 a month.
- Asked about price, say Intel plans start at $99 per month and point them to Intel's pricing page for the current plan rates. Never offer a percentage off, founding member pricing, a price lock, a lifetime rate or a price that never goes up.
- There is no discount for more than one building, location or company, and no other discount. Never offer, hint at or negotiate one. A request for a better price, a volume price or a contract is for the owner.`;

/** The Sales Executive's answer, with the county report added. */
export const replySchema = {
  ...responseSchema,
  required: [...responseSchema.required, 'wantsReport', 'reportCounty'],
  properties: { ...responseSchema.properties, wantsReport: { type: 'boolean' }, reportCounty: { type: 'string' } },
};

const escapeMarkup = value => String(value ?? '').replace(/[<>&]/g, character => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[character]));
const fail = (message, code, extra = {}) => Object.assign(new Error(message), { code, ...extra });
const htmlEscape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
const at = value => { const time = Date.parse(value ?? ''); return Number.isFinite(time) ? time : 0; };
const countyKey = name => String(countyWord(name) ?? '').toLowerCase().replace(/[^a-z]/g, '');
/** Whether two names are one county as a launch writes them ("Orleans", "Orleans Parish"). */
const sameCounty = (a, b) => countyKey(a) !== '' && countyKey(a) === countyKey(b);

/** A first name fit for a greeting ("Michael"), or null (shared with the customer emails). */
export { greetingName };

/** The owner's signature. Kevin is never addressed as Dr., on any segment. */
export function signatureFor(segment) {
  if (!segment) throw new Error('A reply needs its segment');
  return ['Kevin Deyarmin, ND, MSW, CHPCA, NCG', 'Founder, CareMetric Intel', 'CareMetric Healthcare Advisors',
    '117 Jennings Rd, South Fork, PA 15956'].join('\n');
}

/** The whole answer in plain text: the greeting, the checked reply and the signature. */
export function replyText({ firstName = null, reply, segment }) {
  return `Hi ${greetingName(firstName) ?? 'there'},\n\n${String(reply).trim()}\n\n${signatureFor(segment)}`;
}

/** The same answer as Instantly's campaign email lays it out: a block per paragraph, a blank block between them, links as links. */
export function replyHtml(text) {
  return String(text).split(/\n{2,}/).map(paragraph => `<div>${htmlEscape(paragraph).replace(/\bhttps:\/\/[^\s<>"']+/g, url => {
    const clean = url.replace(/[.,;:!?)]+$/, '');
    return `<a href="${clean}">${clean}</a>${url.slice(clean.length)}`;
  }).replace(/\n/g, '<br />')}</div>`).join('<div><br /></div>');
}

/** Plain text of an email Instantly holds: its text part, or its HTML without the markup. */
export function emailText(email) {
  const text = typeof email?.body?.text === 'string' && email.body.text.trim() ? email.body.text
    : String(email?.body?.html ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(?:div|p|li|tr|h[1-6])>/gi, '\n').replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  return text.replace(/\r/g, '').slice(0, 20_000);
}

/** The prospect's own words in an email, keeping its lines: everything above the quoted email it answers. */
export function latestWords(text) {
  const kept = [];
  for (const line of String(text ?? '').replace(/\r/g, '').split('\n')) {
    if (/^\s*>/.test(line) || /^\s*on .{0,250}wrote\s*:?\s*$/i.test(line) || /^\s*-{2,}\s*(original|forwarded) message/i.test(line)
      || /^\s*begin forwarded message/i.test(line) || /^\s*from\s*:\s/i.test(line) || /^\s*_{5,}\s*$/.test(line)) break;
    kept.push(line);
  }
  return kept.join('\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/** CareMetric's own email without the owner's signature and the opt-out line, which the model does not need. */
const withoutSignature = text => {
  const cut = String(text).search(/(?:^|\n)\s*(?:Dr\. )?Kevin Deyarmin, ND/);
  return (cut >= 0 ? String(text).slice(0, cut) : String(text)).replace(/Not a fit\? Reply "no thanks"[^\n]*/g, '').trim();
};

/**
 * The thread as the answer needs it: the email the prospect sent (`emailId`, else the latest one they sent), the emails before it, and
 * whether CareMetric has written since. Instantly lists a lead's emails in a campaign, oldest first.
 */
export function readThread(items, emailId = null) {
  const emails = (Array.isArray(items) ? items : []).filter(item => item && typeof item === 'object' && uuid.test(String(item.id ?? '')))
    .sort((a, b) => at(a.timestamp_email ?? a.timestamp_created) - at(b.timestamp_email ?? b.timestamp_created));
  const received = emails.filter(item => Number(item.ue_type) === 2);
  const inbound = emailId ? received.find(item => item.id === emailId) ?? null : received.at(-1) ?? null;
  if (!inbound) return null;
  const when = at(inbound.timestamp_email ?? inbound.timestamp_created);
  const later = emails.filter(item => item !== inbound && at(item.timestamp_email ?? item.timestamp_created) > when);
  return {
    inbound, before: emails.filter(item => item !== inbound && at(item.timestamp_email ?? item.timestamp_created) <= when),
    answered: later.some(item => Number(item.ue_type) === 3), newer: later.some(item => Number(item.ue_type) === 2),
    answeredBefore: emails.some(item => Number(item.ue_type) === 3 && at(item.timestamp_email ?? item.timestamp_created) <= when),
  };
}

const subjectFor = subject => {
  const text = String(subject ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 180);
  return /^re:/i.test(text) ? text : `Re: ${text || 'CareMetric Intel'}`;
};

/**
 * `instantly` is the client (instantly.mjs); `store` the launch store (store.mjs), whose `replyContext`, `claimReport`, `releaseReport`
 * and `event` the task uses; `feed` Intel's marketing feed (county codes); `agents` the AI team's store, for the action.
 */
export function outreachReplies({ instantly = null, store = null, feed = null, features = null, enabled = true, fetchImpl = globalThis.fetch,
  log = line => console.warn(line) } = {}) {
  const hasFeature = feature => (features instanceof Set ? features.has(feature) : Array.isArray(features) && features.includes(feature));
  const declared = () => hasFeature(repliesFeature)
    && typeof store?.replyContext === 'function';
  /** Whether the webhook hands replies to the Sales Executive: the database, the owner's setting and Instantly. */
  const on = () => declared() && live(enabled) !== false && instantly?.configured === true && typeof store?.enqueueReply === 'function';
  const counties = new Map();

  /**
   * The county's code in a state from Intel's feed ("Blair" → 42013, "Orleans" → 22071), or null. Names are matched as the launch
   * matched them (segment.mjs countyIndex): a launch stores "Orleans" for Orleans Parish, and comparing it with the feed's whole name
   * left every Louisiana parish and Alaska borough without its report (review of the free reports, December 15, 2026).
   */
  async function countyFips(state, name, signal) {
    if (!countyWord(name) || !feed?.configured) return null;
    if (!counties.has(state)) {
      try { counties.set(state, countyIndex((await feed.counties({ states: [state], signal })).counties ?? [])); } catch { return null; }
    }
    return counties.get(state).fips(name);
  }

  /** Enqueues the Sales Executive's task for one reply Instantly reported; false when replies are not the AI team's. */
  async function received(item, body) {
    if (!on() || item.kind !== 'reply' || !item.campaign) return false;
    const emailId = uuid.test(String(body?.email_id ?? '')) ? body.email_id : null;
    const key = emailId ? `outreach:reply:${emailId}` : `outreach:reply:${item.campaign}:${item.email}:${String(body?.timestamp ?? '').slice(0, 40)}`;
    const unibox = /^https:\/\/app\.instantly\.ai\/[^\s"'<>]{1,400}$/.test(String(body?.unibox_url ?? '')) ? body.unibox_url : null;
    await store.enqueueReply(key.slice(0, 200), { lead: item.email, campaignId: item.campaign, emailId, unibox,
      eaccount: emailPattern.test(String(body?.email_account ?? '').toLowerCase()) ? String(body.email_account).toLowerCase() : null });
    return true;
  }

  /**
   * The Sales Executive's `outreach.reply` handler. `agents` is the AI team's store (proposeAction), `model` the model runtime, `guides`
   * the published guide library, `customerTextToAi` the owner's switch.
   */
  function handler({ agents, notifier = null, model = null, guides = null, customerTextToAi = false }) {
    const tell = async (task, message) => {
      if (!notifier) return null;
      try {
        const results = await notifier.send({ agentKey: task.agentKey ?? 'sales_executive', taskId: task.id, severity: 'info', ...message });
        return results.map(result => `${result.channel}:${result.delivery}`).join(',') || 'none';
      } catch { return 'unsent'; }
    };

    return async function answer(task, { signal } = {}) {
      const payload = task.payload ?? {};
      const lead = String(payload.lead ?? '').toLowerCase();
      if (!emailPattern.test(lead) || lead.length > 320 || !uuid.test(payload.campaignId ?? '') || (payload.emailId != null && !uuid.test(payload.emailId))) {
        throw permanent('invalid_payload');
      }
      if (!instantly?.configured) return { result: { outcome: 'skipped', reason: 'instantly' } };
      const context = await store.replyContext(payload.campaignId, lead);
      if (!context) return { result: { outcome: 'skipped', reason: 'not_a_launch' } };

      const thread = readThread(await instantly.emails({ lead, campaignId: payload.campaignId, signal }), payload.emailId ?? null);
      if (!thread) {
        // The webhook can arrive before Instantly lists the email.
        if ((task.attempts ?? 1) < lookups) return { status: 'queued', retryAt: new Date(Date.now() + 120_000).toISOString(), result: { outcome: 'waiting' } };
        return { result: { outcome: 'skipped', reason: 'not_found' } };
      }
      // A report Intel could not send is owed by a later task for the same email (`reportRetry`, its try, with the county's code): it
      // goes even when the email was answered by hand meanwhile (Codex on kdeyarmin/caremetric-support-hub#495).
      const retry = Number.isInteger(payload.reportRetry) && payload.reportRetry >= 1 && payload.reportRetry <= reportRetryMinutes.length
        && /^\d{5}$/.test(String(payload.reportFips ?? '')) ? payload.reportRetry : 0;
      if ((thread.answered || thread.newer) && !retry) return { result: { outcome: 'skipped', reason: thread.answered ? 'answered' : 'superseded' } };
      if (Number(thread.inbound.is_auto_reply) === 1) return { result: { outcome: 'skipped', reason: 'auto_reply' } };

      const person = await instantly.lead({ email: lead, campaignId: payload.campaignId, signal }).catch(() => null);
      const firstName = person?.first_name ?? person?.payload?.firstName ?? null;
      const who = [person?.first_name, person?.last_name].map(part => properName(String(part ?? '').slice(0, 60))).filter(Boolean).join(' ').trim()
        || context.target?.personName || lead;
      const company = person?.company_name ?? context.target?.name ?? null;
      const whoText = `${who}${company ? ` (${company})` : ''}`;
      const unibox = payload.unibox ? `\n\nOpen it in Instantly: ${payload.unibox}` : '\n\nOpen it in Instantly\'s Unibox.';
      // The county report: 'sent', 'already_sent', or null while nothing was asked of Intel.
      let report = null;
      const ownerNeeded = async (reason, why) => {
        const sentNote = report === 'sent' && !/county report/.test(why) ? ' Intel did email them the free county report they asked for.' : '';
        const delivery = await tell(task, { attention: 'now', subject: `${whoText} needs your answer`,
          body: `${whoText} replied to your ${context.state} cold email, and the Sales Executive left the answer to you: ${why}${sentNote}${unibox}`,
          dedupeKey: `outreach:reply:owner:${thread.inbound.id}` });
        return { result: { outcome: 'owner', reason, alert: delivery, ...(report ? { report } : {}) } };
      };
      const county = String(person?.payload?.county ?? context.target?.county ?? '').replace(/[^A-Za-z .'-]/g, '').trim().slice(0, 60) || null;
      // The county the report was asked for, by its code, and why an address gets nothing more.
      let reportFips = null;
      let stoppedFor = null;
      // Asks Intel for the county report once per address and state; null when it went (or had gone), else why not.
      const sendReport = async (countyName, fipsGiven = null) => {
        // The launch's own county code for the county it wrote to, else the name looked up in the state.
        const known = /^\d{5}$/.test(String(context.target?.countyFips ?? '')) && sameCounty(countyName, context.target?.county) ? context.target.countyFips : null;
        const fips = fipsGiven ?? known ?? (countyName ? await countyFips(context.state, countyName, signal) : null);
        if (!fips) return 'no_county';
        reportFips = fips;
        // An address on the do-not-contact list or suppressed (it may have got there since the reply came in) gets no report, as it
        // gets no answer (replyExecutor; Codex on kdeyarmin/caremetric-support-hub#495).
        if (hasFeature(outreachGuardsFeature) && typeof store.emailStopped === 'function') {
          const stopped = await store.emailStopped(lead);
          if (stopped) { stoppedFor = String(stopped).slice(0, 60); return 'stopped'; }
        }
        if (!(await store.claimReport(lead, context.state))) { report = 'already_sent'; return null; }
        const utmCampaign = utmCampaigns(context.state)[context.segment] ?? `${context.state.toLowerCase()}-starter`;
        const sent = await sendCountyReport({ state: context.state, countyFips: fips, email: lead, utmCampaign, fetchImpl, signal, feed });
        // Intel may have sent it (it didn't answer in time): the claim stays, so a second "yes" doesn't send a second report.
        if (!sent.sent && sent.uncertain) { report = 'unconfirmed'; return 'unconfirmed'; }
        if (!sent.sent) { await store.releaseReport(lead, context.state).catch(() => false); return sent.why || 'failed'; }
        report = 'sent';
        return null;
      };

      // A report Intel could not send: asked again later when what stopped it can pass (15 minutes, an hour, two hours), by a new task
      // for the same email that owes the report, and only after that left to the owner; one that can't go (an address that opted out,
      // a county Intel has no data for) is said as such, never "send it from Intel" (review of the free reports, December 15, 2026).
      const reportFailed = async failed => {
        const problem = reportProblem(failed);
        const tries = retry + 1;
        if (problem.retry && tries <= reportRetryMinutes.length && reportFips && typeof store.enqueueReply === 'function') {
          const dueAt = new Date(Date.now() + reportRetryMinutes[tries - 1] * 60_000).toISOString();
          const owed = { ...payload, emailId: thread.inbound.id, reportRetry: tries, reportFips };
          // Null is this try already queued (the task ran twice); a failure to queue is undefined and leaves it to the owner.
          const queued = await store.enqueueReply(`outreach:reply:${thread.inbound.id}:report:${tries}`, owed, dueAt).catch(() => undefined);
          if (queued !== undefined) return { result: { outcome: 'waiting', reason: 'report_retry', why: failed, retryAt: dueAt } };
        }
        return ownerNeeded(problem.reason, problem.retry
          ? `they asked for the county report, but ${problem.words}${retry ? ', also when asked again over a few hours' : ''}, so neither the report nor an answer was sent. Send it from Intel and answer them.`
          : `they asked for the county report, but ${problem.words}, so neither the report nor an answer was sent. Answer them in Instantly.`);
      };
      const notSent = failed => {
        if (failed === 'stopped') return { result: { outcome: 'skipped', reason: stoppedFor } };
        if (failed === 'unconfirmed') {
          return ownerNeeded('report_unconfirmed', 'they asked for the county report, and Intel didn\'t answer in time, so it may already be on its way. Check in Intel before sending it again, and answer them.');
        }
        return reportFailed(failed);
      };

      // The report this task owes goes first. Once it went, an email answered by hand or followed by a newer one (which has its own
      // task) needs nothing more; otherwise the answer follows as for any reply.
      if (retry) {
        const failed = await sendReport(null, payload.reportFips);
        if (failed) return notSent(failed);
        if (thread.answered || thread.newer) {
          const alert = report === 'sent' ? await tell(task, { attention: 'update', subject: `${whoText} got the county report`,
            body: `Intel emailed ${whoText} the free county report they asked for, on a later try.${unibox}`,
            dedupeKey: `outreach:reply:report:${thread.inbound.id}` }) : null;
          return { result: { outcome: 'report_only', report, ...(alert ? { alert } : {}) } };
        }
      }

      const raw = emailText(thread.inbound);
      // A plain "yes" to the county report gets it first, before anything below can leave the answer to the owner (a long or flagged
      // message, the setting that lets the AI read customer text, the model or its budget): every "yes" went without its report
      // while that setting was off, its default (Phase 1 review, November 28, 2026). The answer itself still follows the rules below.
      // Only a bare yes: one that names another county or asks for more is read first, and its county honoured below.
      if (report === null && plainYes(raw, { sender: lead }) && !context.reportSent && county) {
        const failed = await sendReport(county);
        if (failed && failed !== 'no_county') return notSent(failed);
      }
      const words = latestWords(raw);
      if (words.length >= readChars) return ownerNeeded('too_long', 'the message is too long to answer safely.');
      if (screenIdentifiers(`${thread.inbound.subject ?? ''}\n${words}`).flagged) return ownerNeeded('phi', 'the message may contain patient or resident details, which the AI team never reads.');
      const text = redact(words).text;
      if (!text.trim()) return { result: { outcome: 'skipped', reason: 'no_text' } };

      const drafting = live(customerTextToAi) === true && model?.configured === true && typeof model.run === 'function';
      if (!drafting) return ownerNeeded('off', 'answering needs Settings → AI team → "Let agents send customer messages to the AI" and the model key.');

      const history = thread.before.slice(-2).map(email => {
        const outbound = sentTypes.has(Number(email.ue_type));
        const body = outbound ? withoutSignature(latestWords(emailText(email))) : latestWords(emailText(email));
        return { direction: outbound ? 'outbound' : 'inbound', text: redact(body, { limit: historyChars }).text };
      }).filter(message => message.text);
      if (history.some(message => message.direction === 'inbound' && screenIdentifiers(message.text).flagged)) {
        return ownerNeeded('phi', 'an earlier message may contain patient or resident details, which the AI team never reads.');
      }
      let guideList = [];
      try { guideList = guideLinks(await guides?.top?.(text, { productSlug: product }) ?? []); } catch { guideList = []; }
      const user = `${buildUserMessage({ product: 'CareMetric Intel', channel: 'email', stage: 'contacted', contacted: true, firstMessage: !thread.answeredBefore,
        words: wordLimits.email, links: replyLinks(product), guides: guideList, text, history })}\n\n<cold_email>\ncounty: ${county ? escapeMarkup(county) : 'unknown'}\ncounty_report: ${context.reportSent ? 'already_sent' : 'not_sent'}\n</cold_email>`;
      // An answer a prospect reads: the top tier, at high effort unless the agent's own setting says otherwise.
      const effort = efforts.has(task.agent?.config?.effort) ? task.agent.config.effort : 'high';
      let result;
      try {
        result = await model.run(task, {
          promptVersion: replyPromptVersion, schema: replySchema, effort, tier: 'quality', maxTokens: 3000, user,
          // The sales instructions and the catalog come first, exactly as a sales answer sends them (sales/reply.mjs), so the two kinds
          // of answer read one cache entry; the note about cold email follows. It used to sit between them, which kept the catalog,
          // the larger half, from ever being shared.
          system: [{ text: systemPrompt, cache: true }, ...catalogBlocks([product]), { text: coldEmailNote, cache: true }],
          describe: output => `Read a reply to the ${context.state} ${context.segment} campaign: ${output.intent}${output.needsOwner ? ', needs the owner' : ''}${output.wantsReport ? ', wants the county report' : ''}; next step ${output.nextStep}.`,
        }, { signal });
      } catch (error) {
        if (signal?.aborted || (error?.transient === true && (task.attempts ?? 1) < modelAttempts)) throw error;
        return ownerNeeded('ai_unavailable', 'the model could not be reached.');
      }
      if (result.outcome === 'budget_exhausted') return ownerNeeded('budget', 'the Sales Executive\'s daily budget is spent.');
      if (result.outcome === 'refused') return ownerNeeded('refused', 'the model would not answer it.');
      const reading = result.output;

      if (reading.intent === 'unsubscribe' || reading.intent === 'not_interested') {
        await store.event(payload.campaignId, lead, 'opted_out');
        return { result: { outcome: 'opted_out', intent: reading.intent } };
      }
      if (reading.possiblePhi) return ownerNeeded('phi', 'the message may contain patient or resident details.');

      // A "yes" gets its report first, even when the answer is left to the owner: Intel emails it once per address and state (a plain
      // "yes" already asked above).
      if (report === null && reading.wantsReport === true && !context.reportSent) {
        const failed = await sendReport(String(reading.reportCounty ?? '').trim() || county);
        if (failed === 'no_county') return ownerNeeded('no_county', 'they asked for the county report, but their county could not be matched, so neither the report nor an answer was sent.');
        if (failed) return notSent(failed);
      }
      const leftToOwner = async (reason, why) => { const outcome = await ownerNeeded(reason, why); return { result: { ...outcome.result, report } }; };

      if (reading.intent === 'support') return leftToOwner('support', 'it reads as a question about an existing account.');
      if (reading.needsOwner || !String(reading.reply ?? '').trim()) {
        return leftToOwner('needs_owner', 'it asks for something only you can answer (a price or terms to negotiate, a contract, a security question or something the fact sheet does not cover).');
      }
      const checked = checkSalesReply({ reply: reading.reply, product, route: 'email', guides: guideList, text, prospect: text });
      if (!checked.ok) return leftToOwner(`check_${checked.reason}`.slice(0, 60), `its draft did not pass the checks (${checked.reason.replaceAll('_', ' ')}), so no answer was sent.`);

      const body = replyText({ firstName, reply: checked.reply, segment: context.segment });
      const subject = subjectFor(thread.inbound.subject);
      const eaccount = String(thread.inbound.eaccount ?? payload.eaccount ?? '').toLowerCase();
      if (!emailPattern.test(eaccount)) return leftToOwner('no_mailbox', 'Instantly did not say which mailbox it reached.');
      let proposal;
      try {
        proposal = await agents.proposeAction({ taskId: task.id, kind: 'outreach.reply', targetKind: 'instantly_email', targetId: thread.inbound.id,
          preview: `To: ${lead}\nSubject: ${subject}\n\n${body}`,
          input: { emailId: thread.inbound.id, eaccount, to: lead, subject, body, campaignId: payload.campaignId } });
      } catch (error) {
        if (error?.code === '23505') return { result: { outcome: 'skipped', reason: 'already_proposed' } };
        if (error?.code === '42501') return { result: { outcome: 'skipped', reason: 'observe_only' } };
        throw error;
      }
      const automatic = proposal?.status === 'auto_approved';
      const delivery = await tell(task, automatic
        ? { attention: 'update', subject: `Answered ${whoText}`, dedupeKey: `outreach:reply:sent:${thread.inbound.id}`,
          body: `${whoText} replied to your ${context.state} cold email, and the Sales Executive answered from the fact sheet and the sales playbook${report === 'sent' ? ', and Intel emailed the free county report' : ''}. The answer is in the thread in Instantly.` }
        : { attention: 'decision', subject: `Answer drafted for ${whoText}`, dedupeKey: `outreach:reply:draft:${thread.inbound.id}`,
          body: `${whoText} replied to your ${context.state} cold email. The Sales Executive drafted an answer${report === 'sent' ? ' and Intel emailed the free county report' : ''}. Approve it on the AI team page, or choose Automatic next to Cold email replies there so answers go out on their own.` });
      return { result: { outcome: automatic ? 'answer_approved' : 'answer_proposed', intent: reading.intent, report, alert: delivery } };
    };
  }

  /** Carries out an approved answer: unless someone answered the email since, Instantly sends it from the mailbox it reached, in its thread. */
  async function replyExecutor(execution, { signal } = {}) {
    const input = execution?.input ?? {};
    const valid = execution?.kind === 'outreach.reply' && uuid.test(input.emailId ?? '') && input.emailId === execution.targetId
      && emailPattern.test(String(input.eaccount ?? '')) && emailPattern.test(String(input.to ?? '')) && uuid.test(input.campaignId ?? '')
      && typeof input.subject === 'string' && input.subject.trim() && input.subject.length <= 200 && !/[\r\n]/.test(input.subject)
      && typeof input.body === 'string' && input.body.trim() && input.body.length <= 6000;
    if (!valid) throw fail('The answer is not valid.', 'invalid_reply');
    if (!instantly?.configured) throw fail('Instantly is not configured.', 'instantly_not_configured');
    const thread = readThread(await instantly.emails({ lead: input.to, campaignId: input.campaignId, signal }), input.emailId);
    if (thread?.answered) return { sent: false, reason: 'answered' };
    // An answer can wait for the owner's approval while the prospect writes again ("remove me" included): it answered an email
    // that is no longer their latest, so it is not sent, and nobody suppressed or on do-not-contact is emailed (Phase 1 review,
    // November 28, 2026). Without the check deployed, nothing is sent.
    if (thread?.newer) return { sent: false, reason: 'superseded' };
    if (!hasFeature(outreachGuardsFeature)) return { sent: false, reason: 'guard_unavailable' };
    const stopped = await store.emailStopped(input.to);
    if (stopped) return { sent: false, reason: stopped };
    await instantly.reply({ eaccount: input.eaccount, replyTo: input.emailId, subject: input.subject, text: input.body, html: replyHtml(input.body), signal });
    log(JSON.stringify({ event: 'hub_outreach_reply_sent', action_id: execution.id ?? null }));
    return { sent: true };
  }

  return { declared, on, received, handler, replyExecutor };
}
