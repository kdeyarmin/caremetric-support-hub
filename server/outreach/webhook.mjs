/**
 * What Instantly tells the Hub about every campaign in the workspace, Pennsylvania's built by hand included (POST /api/growth/instantly;
 * docs/STATE_LAUNCHES.md, "Replies and opt-outs"). Instantly's webhook carries the header the Hub gave it when it subscribed, a key made
 * from the growth signing key (HUB_GROWTH_SIGNING_KEY), so no other secret is needed.
 *
 * - "no thanks", "not interested", "remove me" and the like, an unsubscribe, or a lead Instantly marks not interested: the address, its
 *   business's own domain and the facility go on the Hub's do-not-contact list, for good, across every campaign and the owner's own
 *   sequences.
 * - A bounce: the facility is marked bounced (Instantly stops the lead itself).
 * - "yes" to a state launch's email: Intel emails the free county report for the lead's county, once, and the owner is told. A "yes"
 *   to a campaign built by hand (Pennsylvania's) gets its report from that campaign's own Instantly workflow, and the owner is told.
 * - Any other reply, in any campaign of the workspace: the owner is told at once, for each reply, to answer it in Instantly's Unibox,
 *   and unanswered.mjs reminds him while it waits for an answer. The alert names the person and the campaign, never the reply's words
 *   (agents/notify.mjs: an alert never quotes what someone wrote to us).
 * - A lead Instantly marks interested: recorded; the reply that made it interested already told the owner.
 * Automatic replies (out of office, has left) and every other event are accepted and left alone.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const webhookHeader = 'x-caremetric-webhook-key';
export const countyReportUrl = 'https://www.caremetricintel.com/api/public/county-report';

/** The key Instantly's webhook carries, derived from the growth signing key; null without one. */
export const webhookKeyFor = signingKey => (typeof signingKey === 'string' && signingKey.length >= 32
  ? createHmac('sha256', signingKey).update('instantly:webhook').digest('hex') : null);

export function keyMatches(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

/** The sender's own words in a reply: everything above the first quoted line, "On ... wrote:", an Outlook header or a forward. */
export function ownWords(text) {
  const lines = String(text ?? '').slice(0, 20_000).replace(/\r/g, '').split('\n');
  const kept = [];
  for (const line of lines) {
    if (/^\s*>/.test(line) || /^\s*on .{0,250}wrote\s*:?\s*$/i.test(line) || /^\s*-{2,}\s*(original|forwarded) message/i.test(line)
      || /^\s*begin forwarded message/i.test(line) || /^\s*from\s*:\s/i.test(line)) break;
    kept.push(line);
  }
  return kept.join('\n').replace(/\s+/g, ' ').trim();
}

/** 'no' for an opt-out, 'yes' for a short yes to the county report, 'auto' for an automatic reply, else 'other'. */
export function classifyReply(text) {
  const words = ownWords(text).toLowerCase();
  if (!words) return 'other';
  // A notice that the person has gone ("As of March 2025 Cathy Milligan retired from Park of the Palms. ... please update your contact")
  // is automatic too: nobody there reads an answer (December 8, 2026: one was listed as waiting for the owner twice a day).
  if (/\b(out of (the )?office|automatic reply|auto-?reply|autoreply|on (vacation|leave|holiday)|away from (the|my) (office|desk)|limited access to (e-?mail|my email)|no longer (with|employed|at|works? (at|for|here))|has left (the|our) (company|organization|facility|agency|practice)|retired from|(has|have) retired|please update your (contact|records))\b/.test(words)) return 'auto';
  if (/\b(no thanks|no thank you|not interested|unsubscribe|remove me|take me off|stop (emailing|e-mailing|contacting|sending)|do not (email|contact)|don'?t (email|contact)|please remove|opt(ed)? out)\b/.test(words)
    || /^(no|nope|stop|remove)[.!]*$/.test(words)) return 'no';
  if (words.length <= 160 && /^(yes|yes please|yes,? please|sure|sure thing|ok(ay)?|yep|yeah|please( do)?|please send( it)?|send( it)?( please)?|i('| woul)d (like|love) (it|one|that|the report)|absolutely|definitely)\b/.test(words)
    && !/\b(not|no|don'?t|isn'?t|wasn'?t)\b/.test(words)) return 'yes';
  return 'other';
}

// The words a bare yes to the county report is made of ("Yes please!", "Sure, send it, thanks"). A reply with any other word
// ("Yes, please send Franklin County instead", "yes but for our other location") may ask for something else, so the report is
// not sent for the county on file before the reply is read (Codex on kdeyarmin/caremetric-support-hub#333, November 29, 2026).
const bareYesWords = new Set(['yes', 'please', 'sure', 'thing', 'ok', 'okay', 'yep', 'yeah', 'do', 'send', 'it', 'absolutely', 'definitely',
  'thanks', 'thank', 'you', 'so', 'much', 'i', "i'd", 'id', 'would', 'like', 'love', 'that', 'one', 'the', 'report', 'great', 'sounds', 'good']);

/** A yes to the county report with nothing else in it: the report on file may go before anything else reads the reply. */
export function plainYes(text) {
  if (classifyReply(text) !== 'yes') return false;
  const words = ownWords(text).toLowerCase().replace(/[’]/g, "'").replace(/[^a-z' ]+/g, ' ').split(' ').filter(Boolean);
  return words.length > 0 && words.length <= 12 && words.every(word => bareYesWords.has(word));
}

const kinds = { reply_received: 'reply', lead_unsubscribed: 'opted_out', lead_not_interested: 'opted_out', email_bounced: 'bounced',
  lead_interested: 'interested', lead_wrong_person: 'reply' };

/** Instantly's event as the Hub reads it, or null for one it leaves alone. */
export function readEvent(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const kind = kinds[body.event_type];
  const email = String(body.lead_email ?? '').trim().toLowerCase();
  if (!kind || !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email) || email.length > 320) return null;
  const campaign = /^[0-9a-f-]{36}$/.test(String(body.campaign_id ?? '')) ? body.campaign_id : null;
  const reply = String(body.reply_text ?? body.reply_text_snippet ?? '').slice(0, 20_000);
  const at = typeof body.timestamp === 'string' && Number.isFinite(Date.parse(body.timestamp)) ? new Date(body.timestamp).toISOString() : null;
  // Instantly's own link to the thread ("for reply events"), kept only when it is Instantly's app.
  const unibox = typeof body.unibox_url === 'string' && /^https:\/\/app\.instantly\.ai\/[\w\-./?=&%#:]*$/.test(body.unibox_url) && body.unibox_url.length <= 500
    ? body.unibox_url : null;
  return { kind, email, campaign, campaignName: String(body.campaign_name ?? '').slice(0, 200), reply, at, unibox,
    answer: kind === 'reply' ? classifyReply(reply) : null, plainYes: kind === 'reply' && plainYes(reply) };
}

/**
 * One key per reply, so every reply alerts the owner once (a second question in the same thread is a new alert) and a webhook Instantly
 * delivers twice is still one. Instantly's payload has no event id: the key is the address, the campaign, the event's time and the
 * reply's own words.
 */
export function replyKey(item) {
  return createHash('sha256').update([item?.email ?? '', item?.campaign ?? '', item?.at ?? '', ownWords(item?.reply ?? '').slice(0, 2000)].join('\n'))
    .digest('hex').slice(0, 24);
}

/**
 * Asks Intel to email the county report to the person who said yes. { sent: true } or { sent: false, why }. With Intel's feed (`feed`,
 * growth/intel-feed.mjs) it asks through the signed route, which has the Hub's own caps; the public form's endpoint allows each caller
 * five an hour, and every request comes from this one server, so the sixth yes in an hour got no report. The public endpoint is used
 * only when the feed is not set up or Intel's release has no signed route yet.
 */
export async function sendCountyReport({ state, countyFips, email, utmCampaign, fetchImpl = globalThis.fetch, signal, feed = null } = {}) {
  if (!/^[A-Z]{2}$/.test(state ?? '') || !/^\d{5}$/.test(countyFips ?? '')) return { sent: false, why: 'no_county' };
  const attribution = { utmSource: 'cold-email', utmMedium: 'email', utmCampaign, utmContent: 'reply-yes' };
  if (typeof feed?.countyReport === 'function') {
    const answer = await feed.countyReport({ state, countyFips, email, attribution, signal });
    if (!answer?.missing) return answer;
  }
  let response;
  try {
    response = await fetchImpl(countyReportUrl, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'CareMetric-Hub/1.0 (+https://help.caremetric.ai)' },
      body: JSON.stringify({ state, county_fips: countyFips, email, attribution }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000) });
  } catch (error) {
    if (signal?.aborted) throw error;
    // Gave up waiting: the report may have gone (as server/growth/intel-feed.mjs countyReport).
    if (error?.name === 'TimeoutError') return { sent: false, why: 'unconfirmed', uncertain: true };
    return { sent: false, why: 'unreachable' };
  }
  await response.body?.cancel?.().catch(() => {});
  return response.ok ? { sent: true } : { sent: false, why: `status_${response.status}` };
}
