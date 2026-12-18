/**
 * The owner's cold email copy for a state launch (docs/STATE_LAUNCHES.md): seven sequences, one per kind of organization, as Instantly
 * `sequences` arrays. Only each link's utm_campaign names the state ("oh-snf"); the campaigns in Instantly carry this copy (copy.test.mjs
 * pins Pennsylvania's to fixtures/pa-*.json).
 *
 * The owner's rules for this copy: his own voice and story; his signature, never "Dr." (Kevin Deyarmin, ND, MSW, CHPCA, NCG);
 * never a telephone number (his cell phone is never used on anything); the trial is 30 days free with no credit card. Intel plans
 * start at $99 a month. Instantly fills {{firstName}}, {{place}}, {{companyName}} and {{report_path}} (the lead's
 * own part of its county report link, county-link.mjs) from each lead, and in the home health and hospice owners' first email
 * {{report_lead}}, {{report_url}} and {{report_tail}} (its report offer, agency-report.mjs). {{place}} is the reader's county named whole
 * ("Cambria County", "Orleans Parish", "Richmond City": places.mjs placeName). The copy wrote "{{county}} County" until December 15,
 * 2026, and the campaigns built before then keep it: their leads have `county` and no `place`, and every lead added since has both, so
 * each campaign reads as it did (legacyCopy turns this copy back into theirs, for the backfills that match it).
 *
 * Rewritten reader-first on 2026-12-10 at the owner's request ("professional, compelling, and speak almost personally to the prospective
 * customers"), after 398 emails of the December 9 wording drew no reply: each first email opens with a question about the reader's own
 * county, the owner's story follows in a sentence or two, and its one ask is the free county report, described as Intel draws it (the
 * hospitals residents use most, the physicians who see the most Medicare patients, the largest providers of each kind; never "every").
 * The second email offers the report again and the third the trial, the starting price and an easy reply. Since December 18, 2026 the
 * first and second emails also close with one line naming the free 30-day trial (TRIAL_LINE; owner: every Intel email names it). No email refers to an
 * earlier one, so a lead part-way through a sequence when the copy changes still reads it sensibly. A lead with no first name is
 * greeted "Hi there," (Instantly's fallback, help.instantly.ai "How to Use Spintax?").
 *
 * Only offers Intel's catalog publishes (owner, 2026-12-05): no discount for more than one building, because none exists. "Plans start
 * at $99 a month" is Local's permanent price. Team is $199 a month and Multi-state is $499 a month. There is no introductory year, and
 * each plan's price includes its marketers, with no per-marketer fee. Never a percentage off, and never "Dr."
 */

const SIG = '<div>Kevin Deyarmin, ND, MSW, CHPCA, NCG<br />Founder, CareMetric Intel<br />'
  + 'CareMetric Healthcare Advisors<br />117 Jennings Rd, South Fork, PA 15956</div>';
const OPT = '<div>Not a fit? Reply "no thanks" and I won\'t write again.</div>';
const BR = '<div><br /></div>';
// A lead Instantly holds no first name for reads "Hi there," instead of "Hi ," (owner, 2026-12-10).
const HI = 'Hi {{firstName | there}},';

function body(paras) {
  const out = [];
  for (const p of [HI, ...paras]) out.push(`<div>${p}</div>`, BR);
  out.push(SIG, BR, OPT);
  return out.join('');
}

/** The reader's county named whole, as each lead's `place` holds it (places.mjs placeName). */
export const PLACE = '{{place}}';
/** `text` as the copy wrote it before {{place}}: "{{county}} County", which the campaigns built before December 15, 2026 carry. */
export const legacyText = text => String(text ?? '').replaceAll(PLACE, '{{county}} County');
/** `sequences` with every subject and body as the copy wrote it before {{place}} (legacyText), every other field as it was. */
export function legacyCopy(sequences) {
  if (!Array.isArray(sequences)) return sequences;
  return sequences.map(sequence => (!Array.isArray(sequence?.steps) ? sequence : { ...sequence, steps: sequence.steps.map(step => (
    !Array.isArray(step?.variants) ? step : { ...step, variants: step.variants.map(variant => ({ ...variant,
      ...(typeof variant?.subject === 'string' ? { subject: legacyText(variant.subject) } : {}),
      ...(typeof variant?.body === 'string' ? { body: legacyText(variant.body) } : {}) })) })) }));
}

const link = (campaign, content, text = 'caremetricintel.com') => '<a href="https://www.caremetricintel.com/login?signup=true&amp;utm_source=cold-email'
  + `&amp;utm_medium=email&amp;utm_campaign=${campaign}&amp;utm_content=${content}">${text}</a>`;

/**
 * One Instantly sequence from steps of [day, subject, body], where `day` is the day of the lead's sequence its email goes out (day 1 is
 * the first email).
 *
 * Instantly's `delay` on a step is the wait after that step, before the next email: its API reads "The delay value before sending the
 * NEXT email", and its help "the delay configured under Step 1 determines when Step 2 is sent"
 * (https://help.instantly.ai/en/articles/7916860-time-to-wait-between-steps). The copy names days so it reads as a prospect gets it, and
 * this turns them into Instantly's waits. Until 2026-12-06 the steps held 0, 3 and 5 as if each were the wait before its own email, which
 * would have sent the second email right after the first (days 1, 1 and 4, not 1, 4 and 9); nothing had gone out. The last email has
 * nothing after it, so its wait repeats the gap before it: a step added after it later never starts at 0, which Instantly sends at once.
 */
const seq = (...steps) => [{ steps: steps.map(([day, subject, text], i) => {
  const next = steps[i + 1]?.[0];
  const before = steps[i - 1]?.[0];
  if (!Number.isInteger(day) || day < 1 || (before !== undefined && day <= before)) throw new Error('Each email\'s day comes after the one before');
  const delay = next !== undefined ? next - day : before !== undefined ? day - before : 1;
  return { type: 'email', delay, variants: [{ subject, body: text }] };
}) }];

// Every caremetricintel.com the copy names is a link tagged with its campaign and email (utm_content e3-trial, e3-pilot), so a trial
// started from it is counted for it: as plain text the address was linked by mail clients without tags, and those trials arrived as
// unknown (owner request, 2026-12-06).
const STARTING = 'Plans start at $99 a month.';
const trial = (utm, who = 'it') => `You can try ${who} on {{place}} free for 30 days, no credit card required: ${link(utm, 'e3-trial')}. ${STARTING}`;
/**
 * The trial in the first and second emails too (owner, 2026-12-18: "FIX" to "the trial only in email 3", and his rule that every Intel
 * marketing email names the free 30-day trial with no credit card). One line after the email's own ask, its link tagged e1-trial or
 * e2-trial so a trial started from it is credited to that email. The report stays each first email's main ask.
 */
const TRIAL_LINE = (utm, content, place = PLACE) => `You can also try CareMetric Intel on ${place} free for 30 days, no credit card required: ${link(utm, content)}.`;
// The reader's county report is one click away beside "reply yes" (owner, 2026-12-08: "add a link to the email to their county report in
// addition to replying yes ... so they can at least click on it if they don't want to send an email"). The address is fixed here and
// {{report_path}} is each lead's own part (county-link.mjs): its county's PDF on Intel, or the free report form when a lead has none.
const REPORT_LINK = text => `<a href="https://www.caremetricintel.com/county-report{{report_path}}">${text}</a>`;
const REPORT_AGAIN = `The free {{place}} report is still yours if you want it. Just reply "yes" or ${REPORT_LINK('open it here')}.`;
const LAST = 'Last note from me.';
const QUESTION = "Or reply here with any question and I'll answer it.";
const PRIVATE_SNF = 'Your data stays private. No other facility or agency, mine included, can see it.';
const PRIVATE_CORP = 'Your data stays private. No other company, mine included, can see it.';
// What the free county report holds, as Intel's report draws it (2026-12-04): the hospitals residents use most, the physicians with the
// most Medicare patients, and the largest providers of each kind located in the county (ten of each, never "every").
const reportHolds = largest => `It shows the hospitals residents use most, the physicians who see the most Medicare patients, and the county's largest ${largest}.`;
const REPORT_SNF = reportHolds('nursing homes, home health agencies and hospices');
export const REPORT_AGENCY = reportHolds('agencies, hospices and nursing homes');
/** The "reply yes" sentence before its link, as the first emails have it. */
export const REPLY_YES = 'Just reply "yes" and I\'ll send it, or';
const OFFER = `${REPLY_YES} ${REPORT_LINK('open it here')}.`;
/**
 * The home health and hospice owners' first email offers each reader's own report (owner, 2026-12-13, "Do 1": send home health and
 * hospice agencies their own report, not their county's). The words around the link and the link are the lead's own variables
 * (agency-report.mjs `reportOffer`): an agency Intel draws a report for is asked where it ranks among the county's agencies and linked to
 * that report, with "reply yes" still bringing the county report; any other lead reads, and is linked, exactly as before. Both versions
 * of the first email carry it, so the county-fact test (withCountyFact) still compares only the opening.
 */
export const REPORT_OFFER = '{{report_lead}} <a href="{{report_url}}">open it here</a>{{report_tail}}';
/** The paragraph the home health and hospice owners' first email had before REPORT_OFFER, and has now (agency-report.mjs rewrites it). */
export const agencyOffer = Object.freeze({ before: `Want a free {{county}} County report? ${REPORT_AGENCY} ${OFFER}`, now: REPORT_OFFER });
/**
 * The two "reply yes" sentences as campaigns built before the link have them, and as the copy had them for those campaigns: report-links.mjs
 * brings their first and second emails up to it (owner, 2026-12-08, asked whether the running campaigns should get the link too: "yes"),
 * and the tests read the old copy back through them. Their leads have no `place`, so the sentence they take names "{{county}} County".
 */
export const reportSentences = Object.freeze({
  offer: Object.freeze({ before: 'Just reply "yes" and I\'ll send it.', now: OFFER }),
  again: Object.freeze({ before: 'The free {{county}} County report is still yours if you want it. Just reply "yes."', now: legacyText(REPORT_AGAIN) }),
});
// The slipping-source alert and the outcomes packet (Intel's Referral scorecard), as Intel's feature facts state them.
const SLIPPING = who => `CareMetric Intel flags the referral sources that are slipping, so your ${who} know who to see next.`;
const PACKET = 'When a hospital asks why it should send you patients, it builds a one-page outcomes packet for its case managers.';
// Field work without reports: the spoken debrief proposes the visit note, and calls, referrals and expenses land in one place.
const NO_REPORTS = 'Your liaisons can log a visit by simply saying what happened, and you see every call, referral and expense without asking anyone for a report.';
// Intel's competitor watch: a competitor's star rating or owner changing, or a new provider opening nearby.
const WATCH = "tells you when a competitor's star rating or owner changes or a new provider opens nearby.";

/**
 * Each first email's opening question, by segment (the local nursing homes' is the nursing homes'). Named here so version B of the first
 * email (withCountyFact) can open with the reader's county fact instead, in a campaign built before {{place}} too (legacyText).
 */
export const FIRST_QUESTIONS = Object.freeze({
  agency: 'When a new marketer starts with you, how do they know which physicians and hospitals in {{place}} to see first?',
  snf: "Do you know which hospitals {{place}}'s residents use most, and how your building compares with the nursing homes around it?",
  chain: 'Can you see what every liaison in your buildings did this week without asking anyone for a report?',
  regional: 'With more than one building, how do you find out what each liaison did this week without chasing a report at every location?',
  residential: 'When an apartment opens up, who in {{place}} do you call first?',
  personal_care: 'When a bed opens up, who in {{place}} do you call first?',
});

/**
 * The first email's version B (owner, 2026-12-13, "yes" to opening each cold email with one real fact from the reader's county): the
 * same email, its opening question led by the lead's `{{county_fact}}` (county-fact.mjs: the hospital its county's residents use most,
 * else its Medicare beneficiaries aged 85 and over). A nursing home's question loses the half the fact now answers. Version A stays the
 * owner's own, so Instantly sends each version to half the leads and the two can be compared.
 */
export const COUNTY_FACT = '{{county_fact}}';
const factOpening = question => ([FIRST_QUESTIONS.snf, legacyText(FIRST_QUESTIONS.snf)].includes(question)
  ? `${COUNTY_FACT} Do you know how your building compares with the nursing homes around it?` : `${COUNTY_FACT} ${question}`);

/**
 * `sequences` with version B added to the first email, every other field and word as it was. Unchanged when the first email already has
 * a version with the county fact, or opens with none of FIRST_QUESTIONS (a campaign written before 2026-12-10, or the owner's own).
 */
export function withCountyFact(sequences) {
  if (!Array.isArray(sequences) || !sequences.length) return sequences;
  const [first, ...rest] = sequences;
  const [step, ...steps] = Array.isArray(first?.steps) ? first.steps : [];
  const variants = Array.isArray(step?.variants) ? step.variants : [];
  if (!variants.length || variants.some(variant => String(variant?.body ?? '').includes(COUNTY_FACT))) return sequences;
  const original = variants[0];
  const question = Object.values(FIRST_QUESTIONS).flatMap(text => [text, legacyText(text)])
    .find(text => String(original?.body ?? '').includes(`<div>${text}</div>`));
  if (!question) return sequences;
  const factual = { ...original, body: original.body.replace(`<div>${question}</div>`, `<div>${factOpening(question)}</div>`) };
  return [{ ...first, steps: [{ ...step, variants: [...variants, factual] }, ...steps] }, ...rest];
}

/** Whether `sequences`' first email has version B ('with'), could take it ('ready'), or neither ('other'). */
export function countyFactCopy(sequences) {
  const first = Array.isArray(sequences) ? sequences[0]?.steps?.[0] : null;
  if ((first?.variants ?? []).some(variant => String(variant?.body ?? '').includes(COUNTY_FACT))) return 'with';
  return withCountyFact(sequences) !== sequences ? 'ready' : 'other';
}

/** The utm_campaign of each segment's links in `state` ("pa-starter", "oh-snf", ...). */
export function utmCampaigns(state) {
  const code = String(state ?? '').trim().toLowerCase();
  if (!/^[a-z]{2}$/.test(code)) throw Object.assign(new Error('A state is two letters'), { code: 'state' });
  return { agency: `${code}-starter`, snf: `${code}-snf`, local: `${code}-snf-local`, chain: `${code}-chain`, regional: `${code}-regional`,
    residential: `${code}-assisted-living`, personal_care: `${code}-personal-care` };
}

// Home health and hospice owners. The words fit a hospice as well as an agency: both are in this campaign.
const agency = utm => seq(
  [1, 'referral sources in {{place}}', body([
    FIRST_QUESTIONS.agency,
    "I'm COO of a home health and hospice agency, and for almost 20 years in post-acute care I never had a good answer. So I built CareMetric Intel. "
      + 'It ranks the physicians in your counties for home health and hospice outreach and shows where you rank among the agencies serving them.',
    REPORT_OFFER,
    TRIAL_LINE(utm, 'e1-trial'),
  ])],
  [4, '', body([
    "Most agencies know their top referral sources. Fewer know which physicians in their counties they should be seeing and aren't.",
    'CareMetric Intel ranks the physicians in your counties for home health and hospice outreach, so a new marketer starts on day one with a ranked list instead of guessing. '
      + 'It is built with our proprietary formulas using CMS data.',
    REPORT_AGAIN, TRIAL_LINE(utm, 'e2-trial')])],
  [9, '', body([LAST,
    `The referral source that quietly stops sending patients is usually the one nobody notices until census drops. ${SLIPPING('marketers')}`,
    trial(utm),
    'Your data stays private. No other agency, mine included, can see it.',
    QUESTION])],
);

// Skilled nursing administrators, and the owner's local ones (an opener). The signature never says Dr.
const nursingHome = (utm, { opener = null } = {}) => {
  const first = [
    FIRST_QUESTIONS.snf,
    'I started my career in a nursing home, first in sales and marketing and then as administrator, and I always wanted that picture. '
      + "Today I'm COO of a home health and hospice agency, and I built CareMetric Intel to get it. "
      + 'It ranks the nursing homes around you on star ratings, staffing, inspections and Medicare share.',
    `Want a free {{place}} report? ${REPORT_SNF} ${OFFER}`,
    TRIAL_LINE(utm, 'e1-trial'),
  ];
  if (opener) first.unshift(opener);
  return seq(
    [1, 'one nursing home administrator to another', body(first)],
    [4, '', body([
      'One thing I learned as an administrator: the case manager who quietly stops sending you patients is usually the one nobody notices until census drops.',
      `${SLIPPING('liaisons')} ${PACKET}`,
      REPORT_AGAIN, TRIAL_LINE(utm, 'e2-trial')])],
    [9, '', body([LAST,
      `${NO_REPORTS} CareMetric Intel also ${WATCH}`,
      trial(utm), PRIVATE_SNF, QUESTION])],
  );
};
const LOCAL_OPENER = "We may already know each other. I've worked alongside the nursing homes in our area for years through hospice and home health, and I wanted you to hear about this from me directly.";

// Corporate: large chains (many buildings, usually in several states).
const chain = utm => seq(
  [1, 'one view of every liaison', body([
    FIRST_QUESTIONS.chain,
    "I couldn't, in almost 20 years from nursing home administrator to hospice Executive Director to COO of a home health and hospice agency. So I built CareMetric Intel. "
      + "Leadership gets one view of every liaison's calls, referrals and expenses, and each building sees how it compares with the nursing homes it competes against.",
    `Want a free {{place}} report, where {{companyName}} has a building? ${REPORT_SNF} ${OFFER}`,
    TRIAL_LINE(utm, 'e1-trial'),
  ])],
  [4, '', body([
    'One thing I learned managing marketing teams: the referral source that quietly stops sending patients is usually the one nobody notices until census drops. '
      + 'Across a portfolio, those slips are easy to miss.',
    "CareMetric Intel flags the referral sources that are slipping at each building, so every liaison knows who to see next. You see every building's referrals in one place.",
    REPORT_AGAIN, TRIAL_LINE(utm, 'e2-trial')])],
  [9, '', body([LAST,
    `If it's easier, start with one market. You can try CareMetric Intel on {{place}} free for 30 days, no credit card required: ${link(utm, 'e3-pilot')}. ${STARTING}`,
    PRIVATE_CORP,
    "Or, if someone else owns liaison and referral tracking at {{companyName}}, reply with their name and I'll reach out to them instead."])],
);

// Corporate: regional groups (2 to 19 buildings, nonprofits included).
const regional = utm => seq(
  [1, 'one view of every building', body([
    FIRST_QUESTIONS.regional,
    'I started my career in a nursing home, first in sales and marketing and then as administrator, and I chased those reports myself. '
      + "Today I'm COO of a home health and hospice agency, and I built CareMetric Intel to stop chasing them. "
      + 'Your liaisons log a visit by simply saying what happened, and you see every call, referral and expense in one place.',
    `Want a free {{place}} report? ${REPORT_SNF} ${OFFER}`,
    TRIAL_LINE(utm, 'e1-trial'),
  ])],
  [4, '', body([
    'One thing I learned as an administrator: the case manager who quietly stops sending you patients is usually the one nobody notices until census drops. '
      + "With several buildings, it can happen at one while you're looking at another.",
    `CareMetric Intel flags the referral sources that are slipping at each building, so your liaisons know who to see next. ${PACKET}`,
    REPORT_AGAIN, TRIAL_LINE(utm, 'e2-trial')])],
  [9, '', body([LAST,
    'Each of your buildings competes in its own county. CareMetric Intel ranks the nursing homes around each one on star ratings, staffing, inspections and Medicare share. '
      + `It also ${WATCH}`,
    trial(utm),
    'Your data stays private. No other organization, mine included, can see it.',
    "Or reply with the best person to talk to about liaison and referral tracking, and I'll reach out to them."])],
);

// Assisted living and personal care homes (owner, 2026-12-06 and 2026-12-08): the owner operates a personal care home himself. Every
// claim is one Intel makes for the line: New referral sources ranks the hospitals, physicians, nursing homes and agencies that send
// residents (sourceCandidates.ts `pch`), Competitors lists the homes around one with their licensed beds, and New providers raises a home
// that appears on its state's licensing list. Neither has a CMS star rating, a liaison or a census.
const STORY_HOMES = "Filling beds is my problem too. I'm COO of a home health and hospice agency, and I also operate a personal care home. So I built CareMetric Intel. "
  + 'It ranks the hospitals, physicians, nursing homes and agencies around you as referral sources.';
const SLIPPING_HOMES = 'CareMetric Intel flags the referral sources that are slipping, so whoever does your marketing knows who to see next. '
  + 'Someone new starts on day one with a ranked list of the referral sources in their area.';
const residential = utm => seq(
  [1, 'filling beds in {{place}}', body([
    FIRST_QUESTIONS.residential,
    STORY_HOMES,
    `Want a free {{place}} report? ${reportHolds('assisted living and personal care homes')} ${OFFER}`,
    TRIAL_LINE(utm, 'e1-trial'),
  ])],
  [4, '', body([
    'Filling beds comes down to knowing who actually sends residents your way, and most communities guess.',
    SLIPPING_HOMES,
    REPORT_AGAIN, TRIAL_LINE(utm, 'e2-trial')])],
  [9, '', body([LAST,
    'When a new community opens near you, you want to know before your referral sources do. '
      + "CareMetric Intel tells you when a new assisted living community appears on the state's licensing list in your counties. "
      + 'It also lists the communities around you with their licensed beds.',
    trial(utm),
    'Your data stays private. No other community or agency, mine included, can see it.',
    QUESTION])],
);

const personalCare = utm => seq(
  [1, 'filling beds in {{place}}', body([
    FIRST_QUESTIONS.personal_care,
    STORY_HOMES,
    `Want a free {{place}} report? ${reportHolds('personal care and assisted living homes')} ${OFFER}`,
    TRIAL_LINE(utm, 'e1-trial'),
  ])],
  [4, '', body([
    'Filling beds comes down to knowing who actually sends residents your way, and most homes guess.',
    SLIPPING_HOMES,
    REPORT_AGAIN, TRIAL_LINE(utm, 'e2-trial')])],
  [9, '', body([LAST,
    'When a new home opens near you, you want to know before your referral sources do. '
      + "CareMetric Intel tells you when a new personal care or assisted living home appears on the state's licensing list in your counties. "
      + 'It also lists the homes around you with their licensed beds.',
    trial(utm),
    'Your data stays private. No other home or agency, mine included, can see it.',
    QUESTION])],
);

// The third email's trial link, which names the campaign's utm_campaign: the trial lines take it, so they credit the same campaign.
const THIRD_TRIAL = /utm_source=cold-email&amp;utm_medium=email&amp;utm_campaign=([a-z0-9-]{1,60})&amp;utm_content=e3-(?:trial|pilot)"/;
const TRIAL_CONTENT = ['e1-trial', 'e2-trial'];

/**
 * `sequences` with the trial line (TRIAL_LINE) closing the first and second emails, every other field and word as it was: in every
 * version of those emails, just before the signature, written as the campaign writes the county ({{place}}, or "{{county}} County" in
 * a campaign built before December 15, 2026). Unchanged when the third email has no trial link of this copy to take the campaign from,
 * or the first and second emails already have it, or a version has no signature of this copy (the owner's own wording).
 */
export function withTrialLines(sequences) {
  if (!Array.isArray(sequences) || !sequences.length || !Array.isArray(sequences[0]?.steps)) return sequences;
  const steps = sequences[0].steps;
  const texts = steps.flatMap(step => (Array.isArray(step?.variants) ? step.variants : [])).map(variant => String(variant?.body ?? ''));
  const utm = texts.map(text => THIRD_TRIAL.exec(text)?.[1]).find(Boolean);
  if (!utm || steps.length < 3) return sequences;
  const place = texts.some(text => text.includes(PLACE)) ? PLACE : '{{county}} County';
  let changed = false;
  const next = steps.map((step, index) => {
    if (index > 1 || !Array.isArray(step?.variants)) return step;
    const content = TRIAL_CONTENT[index];
    return { ...step, variants: step.variants.map(variant => {
      const text = String(variant?.body ?? '');
      if (typeof variant?.body !== 'string' || text.includes(`utm_content=${content}"`) || text.split(SIG).length !== 2) return variant;
      changed = true;
      return { ...variant, body: text.replace(SIG, `<div>${TRIAL_LINE(utm, content, place)}</div>${BR}${SIG}`) };
    }) };
  });
  return changed ? [{ ...sequences[0], steps: next }, ...sequences.slice(1)] : sequences;
}

/** Whether `sequences`' first and second emails have the trial line ('with'), could take it ('ready'), or neither ('other'). */
export function trialLineCopy(sequences) {
  if (withTrialLines(sequences) !== sequences) return 'ready';
  const texts = Array.isArray(sequences) ? (sequences[0]?.steps ?? []).slice(0, 2).flatMap(step => step?.variants ?? []).map(v => String(v?.body ?? '')) : [];
  return texts.length && TRIAL_CONTENT.some(content => texts.some(text => text.includes(`utm_content=${content}"`))) ? 'with' : 'other';
}

export const segments = Object.freeze(['agency', 'snf', 'local', 'chain', 'regional', 'residential', 'personal_care']);

/**
 * Words in `text` that promise a discount the copy may not make: any "discount", a percentage, or a dollar amount other than
 * "Plans start at $99 a month". That sentence is Local's permanent price. Empty when the copy is true. A launch refuses
 * copy this finds anything in (launch.mjs).
 */
export function unpublishedOffers(text) {
  const found = [];
  const value = String(text ?? '');
  for (const match of value.matchAll(/\bdiscounts?\b/gi)) found.push(match[0]);
  if (/\b\d{1,3}\s?%|\$\s?\d/.test(value.replaceAll(STARTING, ''))) found.push('a number');
  return found;
}

/**
 * The seven sequences for `state`, by segment: { agency, snf, local, chain, regional, residential, personal_care }.
 * Every sequence names Local's permanent starting price. `founders` is ignored: there is no introductory rate to hide.
 */
export function launchSequences(state, { founders = true } = {}) {
  void founders;
  const utm = utmCampaigns(state);
  const all = {
    agency: agency(utm.agency),
    snf: nursingHome(utm.snf),
    local: nursingHome(utm.local, { opener: LOCAL_OPENER }),
    chain: chain(utm.chain),
    regional: regional(utm.regional),
    residential: residential(utm.residential),
    personal_care: personalCare(utm.personal_care),
  };
  return all;
}

/** What each segment's campaign is for, as the owner named Pennsylvania's campaigns. */
export const segmentNames = Object.freeze({ agency: 'Home health & hospice owners', snf: 'Skilled nursing administrators', local: 'Local nursing homes',
  chain: 'Chains – corporate', regional: 'Regional groups – leadership', residential: 'Assisted living', personal_care: 'Personal care homes' });

/** Each segment's campaign name in Instantly, as the owner named Pennsylvania's. */
export function campaignName(state, segment, stateName = state) {
  return `${stateName} – ${segmentNames[segment] ?? segment}`;
}
