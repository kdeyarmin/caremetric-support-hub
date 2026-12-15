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

/** The lines the sender wrote in a reply: everything above the first quoted line, "On ... wrote:", an Outlook header or a forward. */
function ownLines(text) {
  const lines = String(text ?? '').slice(0, 20_000).replace(/\r/g, '').split('\n');
  const kept = [];
  for (const line of lines) {
    if (/^\s*>/.test(line) || /^\s*on .{0,250}wrote\s*:?\s*$/i.test(line) || /^\s*-{2,}\s*(original|forwarded) message/i.test(line)
      || /^\s*begin forwarded message/i.test(line) || /^\s*from\s*:\s/i.test(line)) break;
    kept.push(line);
  }
  return kept;
}

/** The sender's own words in a reply, on one line. */
export function ownWords(text) {
  return ownLines(text).join('\n').replace(/\s+/g, ' ').trim();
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

const wordsOf = text => String(text ?? '').toLowerCase().replace(/[’]/g, "'").replace(/[^a-z' ]+/g, ' ').split(' ').filter(Boolean);

// What may follow a yes without being part of the answer: a sign-off ("Thanks,", "Best regards,"), a signature (a name, a title, the
// facility, an address, a telephone number) and the notices under it. Most people sign their replies, and "Yes please" over a signature
// was never read as a bare yes, so it got no report unless the AI team read it (review of the free reports, December 15, 2026). Only
// what reads as a signature is set aside: "Just Allegheny please", "Use jane@example.com", "Franklin County instead" or a question
// leaves the reply to be read first (Codex on kdeyarmin/caremetric-support-hub#495). A name of one word ("Jane") counts only under a
// sign-off, since a county may be written alone ("Allegheny").
const signOffWords = new Set(['thanks', 'thank', 'you', 'so', 'much', 'many', 'best', 'regards', 'kind', 'warm', 'warmest', 'sincerely',
  'cheers', 'respectfully', 'appreciate', 'appreciated', 'it', 'have', 'a', 'great', 'good', 'nice', 'day', 'week', 'weekend']);
const signatureNotice = /^(-{2,}|_{3,}|sent from my |get outlook for |confidential|this (e-?mail|message|communication|transmission)\b|(notice|caution|disclaimer)\s*:)/i;
const greeting = /^(hi|hello|hey|dear|good (morning|afternoon|evening))\b[^,!:?]{0,40}[,!:]\s*/i;
// Words that may ask for something, never part of a name, a title or a facility's name in a signature.
const askingWord = /\b(instead|but|also|other|another|county|counties|parish|borough|city|township|town|location|locations|office|offices|branch|different|rather|not|no|don'?t|can'?t|which|what|how|when|where|why|who|can|could|would|will|send|use|just|only|email|e-mail|mail|address|report|reports|need|want|please|our|my|we|us|me|is|are|if|or|too|again|more|here|there|this|that)\b/i;
const phoneLine = /^((phone|ph|tel|telephone|cell|mobile|office|direct|main|fax|[pcmoftd])\s*[.:]?\s*)?\+?1?[\s.-]*\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}(\s*(ext\.?|x)\s*\d{1,6})?$/i;
const streetLine = /^\d{1,6}\s+[A-Za-z0-9 .'#-]+?\b(st|street|rd|road|ave|avenue|blvd|boulevard|dr|drive|ln|lane|way|ct|court|pl|place|pike|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|route|rte|sq|square|trl|trail)\b\.?(\s*,?\s*(suite|ste|unit|#)\s*[\w-]+)?(\s*,\s*[A-Za-z .'-]+,?\s+[A-Z]{2}\.?\s+\d{5}(-\d{4})?)?\.?$/i;
const placeLine = /^([A-Za-z .'-]+,\s*[A-Z]{2}\.?\s+\d{5}(-\d{4})?|p\.?\s*o\.?\s*box\s+\d+)$/i;
const webLine = /^(https?:\/\/)?(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/[\w\-./?=&%#]*)?$/i;
const titleWords = new Set(['administrator', 'administrative', 'executive', 'director', 'manager', 'coordinator', 'liaison', 'owner', 'co-owner',
  'president', 'vice', 'vp', 'ceo', 'coo', 'cfo', 'cno', 'cmo', 'founder', 'partner', 'principal', 'chief', 'officer', 'nurse', 'nursing', 'rn', 'lpn',
  'don', 'adon', 'nha', 'lnha', 'admissions', 'admission', 'marketing', 'community', 'relations', 'business', 'development', 'clinical', 'operations',
  'regional', 'area', 'assistant', 'associate', 'senior', 'sr', 'of', 'and', '&', 'social', 'worker', 'services', 'care', 'health', 'home', 'hospice',
  'intake', 'medical', 'referral', 'referrals', 'outreach', 'sales', 'account', 'specialist', 'supervisor', 'head', 'general', 'human', 'resources',
  'finance', 'billing', 'quality', 'compliance', 'education', 'program', 'facility', 'life', 'enrichment', 'wellness', 'resident', 'family', 'the']);
const titleAnchor = /^(administrator|director|manager|coordinator|liaison|owner|co-owner|president|vp|ceo|coo|cfo|cno|cmo|founder|partner|principal|chief|officer|nurse|rn|lpn|don|adon|nha|lnha|supervisor|specialist|executive)$/;
const facilityWord = /^(nursing|rehabilitation|rehab|health|healthcare|hospice|home|homes|center|centre|manor|village|living|care|senior|seniors|residence|residences|commons|gardens|terrace|inc|llc|corp|corporation|group|services|agency|associates|ministries|hospital|medical|campus|community|communities|lodge|house|estates|pointe|heights|haven|retirement|assisted|skilled|transitional|therapy|wellness|partners|company)$/;
const connector = /^(of|the|at|and|&|on|in|for|de|la)$/;
const nameToken = /^([A-Z][a-z'’-]+|[A-Z][a-z]*[A-Z][a-z'’-]+|[A-Z]\.?)$/;
const credential = /^([A-Z]{2,6}|Ph\.?D\.?|M\.?D\.?|D\.?O\.?)$/;

const cleanWord = word => word.replace(/^[("'“]+|[)"'”.,;:!]+$/g, '');
const tokensOf = text => String(text ?? '').split(/\s+/).map(cleanWord).filter(Boolean);

function signaturePiece(piece, { single }) {
  const tokens = tokensOf(piece);
  if (!tokens.length) return true;
  if (askingWord.test(piece)) return false;
  if (tokens.every(token => credential.test(token))) return true;
  const lower = tokens.map(token => token.toLowerCase());
  if (lower.every(word => titleWords.has(word)) && lower.some(word => titleAnchor.test(word))) return true;
  if (tokens.every(token => nameToken.test(token) || connector.test(token) || /^&$/.test(token) || /^[A-Z0-9][\w'’.&-]*$/.test(token))
    && lower.some(word => facilityWord.test(word)) && !connector.test(lower[0])) return true;
  // A name: two to four capitalized words, or one under a sign-off.
  if (tokens.every(token => nameToken.test(token)) && tokens.length <= 4 && (tokens.length >= 2 || single)) return true;
  return false;
}

/** Whether a line after the yes reads as a signature line: nothing in it may ask for anything. */
function signatureLine(line, { sender, afterSignOff }) {
  const bare = line.trim();
  if (phoneLine.test(bare) || streetLine.test(bare) || placeLine.test(bare) || webLine.test(bare)) return true;
  const address = bare.replace(/^(e-?mail|e)\s*[.:]\s*/i, '');
  if (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(address)) return Boolean(sender) && address.toLowerCase() === sender;
  const segments = bare.split(/\s*[|•·]\s*/).filter(Boolean);
  return segments.length > 0 && segments.every(segment => {
    if (phoneLine.test(segment) || streetLine.test(segment) || placeLine.test(segment) || webLine.test(segment)) return true;
    const pieces = segment.split(/\s*,\s*/).filter(Boolean);
    return pieces.every(piece => signaturePiece(piece, { single: afterSignOff && segments.length === 1 && pieces.length === 1 }));
  });
}

/**
 * The answer a reply opens with when everything after it is a sign-off or a signature, else null. A greeting line ("Hi Kevin,") or
 * one before the answer on its line is left out. `sender` is the address the reply came from: a signature may carry it, and any
 * other address may be where they want the report sent.
 */
export function yesHead(text, { sender = null } = {}) {
  const from = sender ? String(sender).trim().toLowerCase() : null;
  const lines = ownLines(text).map(line => line.trim());
  let first = lines.findIndex(Boolean);
  if (first < 0) return null;
  if (greeting.test(lines[first]) && !lines[first].replace(greeting, '').trim()) {
    first = lines.findIndex((line, index) => index > first && line);
    if (first < 0) return null;
  }
  let afterSignOff = false;
  for (const line of lines.slice(first + 1)) {
    if (!line) continue;
    if (signatureNotice.test(line)) break;
    const words = wordsOf(line);
    if (words.length && words.every(word => bareYesWords.has(word) || signOffWords.has(word))) { afterSignOff = true; continue; }
    if (line.length > 80 || line.includes('?') || !signatureLine(line, { sender: from, afterSignOff })) return null;
    afterSignOff = false;
  }
  return lines[first].replace(greeting, '').trim() || null;
}

/** A yes to the county report with nothing else in it: the report on file may go before anything else reads the reply. */
export function plainYes(text, { sender = null } = {}) {
  // An opt-out or an automatic reply anywhere in the sender's words is never a yes.
  const whole = classifyReply(text);
  if (whole === 'no' || whole === 'auto') return false;
  const head = yesHead(text, { sender });
  if (!head || classifyReply(head) !== 'yes') return false;
  const words = wordsOf(head);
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
  const plain = kind === 'reply' && plainYes(reply, { sender: email });
  return { kind, email, campaign, campaignName: String(body.campaign_name ?? '').slice(0, 200), reply, at, unibox,
    answer: kind === 'reply' ? (plain ? 'yes' : classifyReply(reply)) : null, plainYes: plain };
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

/** Minutes before each further try at a county report Intel could not send for a reason that can pass: four tries in about three hours. */
export const reportRetryMinutes = Object.freeze([15, 60, 120]);

/**
 * Why Intel did not send a county report, in the owner's words, and whether asking again later may send it. A failed send used to
 * be left there, with the owner told to "send it from Intel" even for an address Intel never emails because it had opted out
 * (review of the free reports, December 15, 2026). Only what can pass is asked again: Intel unreachable or failing, or at a limit.
 */
export function reportProblem(why) {
  const reason = String(why ?? '');
  if (reason === 'suppressed' || reason === 'status_409') {
    return { retry: false, reason: 'report_suppressed', words: 'Intel won\'t email that address: it bounced, complained or unsubscribed from Intel\'s email before' };
  }
  if (reason === 'status_404') return { retry: false, reason: 'report_no_data', words: 'Intel has no data for their county yet, so there is no report to send' };
  if (reason === 'no_county' || reason === 'status_400') return { retry: false, reason: 'report_invalid', words: 'Intel did not accept their county or address' };
  if (reason === 'status_401' || reason === 'status_413') {
    return { retry: false, reason: 'report_refused', words: 'Intel refused the Hub\'s request (check HUB_INTEL_FEED_SECRET on the Hub service in Railway)' };
  }
  if (reason === 'status_429') return { retry: true, reason: 'report_failed', words: 'Intel\'s limit on county reports was reached' };
  return { retry: true, reason: 'report_failed', words: 'Intel could not be reached or could not send it' };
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
