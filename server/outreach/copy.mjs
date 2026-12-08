/**
 * The owner's cold email copy for a state launch (docs/STATE_LAUNCHES.md): the five sequences written with the owner for Pennsylvania on
 * 2026-11-28 in his voice, and a sixth for assisted living (2026-12-06), as Instantly `sequences` arrays. Only
 * each link's utm_campaign names the state ("oh-snf"); for Pennsylvania the five copy equals the campaigns built by hand (copy.test.mjs
 * pins it).
 *
 * The owner's rules for this copy: his own voice and story; his signature, with "Dr." for everyone but his local nursing homes, who know
 * him; never a telephone number (his cell phone is never used on anything); the trial is 30 days free with no credit card; discounts are
 * never given as a number ("Founders discounts"). Instantly fills {{firstName}}, {{county}}, {{companyName}} and {{report_path}} (the lead's
 * own part of its county report link, county-link.mjs) from each lead.
 *
 * Rewritten for quality on 2026-12-05 at the owner's request ("high quality, professional, how the software helps their organization"):
 * the first email is about half as long, each email names concrete results (the physicians who certify the most home health, the hospitals
 * residents use, the outcomes packet for case managers, the competitor watch), and every claim is one Intel's feature facts state; the
 * report is described as Intel draws it (the largest providers of each kind, never "every"), and the competitor watch as it alerts.
 *
 * Only offers Intel's catalog publishes (owner, 2026-12-05): the multi-building discount the chain and regional emails named was taken out,
 * because no such discount exists and billing could not honor it. "Founders discounts" names the introductory rate Intel's catalog
 * publishes as `founding_offer`; `launchSequences(state, { founders: false })` leaves every mention of it out, for a launch built while
 * the catalog does not publish it.
 */

const SIG = '<div>Dr. Kevin Deyarmin, ND, MSW, CHPCA, NCG<br />Founder, CareMetric Intel<br />'
  + 'CareMetric Healthcare Advisors<br />117 Jennings Rd, South Fork, PA 15956</div>';
// Local referral sources know him: no "Dr." (owner, 2026-11-28).
const SIG_LOCAL = SIG.replace('Dr. Kevin Deyarmin', 'Kevin Deyarmin');
const OPT = '<div>Not a fit? Reply "no thanks" and I won\'t write again.</div>';
const BR = '<div><br /></div>';
const HI = 'Hi {{firstName}},';

function body(paras, { ps = null, sig = SIG } = {}) {
  const out = [];
  for (const p of [HI, ...paras]) out.push(`<div>${p}</div>`, BR);
  out.push(sig, BR);
  if (ps) out.push(`<div>${ps}</div>`, BR);
  out.push(OPT);
  return out.join('');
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

// Every caremetricintel.com the copy names is a link tagged with its campaign and email (utm_content e1-ps, e2-trial, e3-…), so a trial
// started from any of the three emails is counted for it: as plain text the address was linked by mail clients without tags, and those
// trials arrived as unknown (owner request, 2026-12-06).
const psSingle = utm => `P.S. Prefer to look around yourself? Intel is free for 30 days at ${link(utm, 'e1-ps')}, `
  + 'no credit card required. New accounts also get Founders discounts.';
const trialSingle = utm => `You can also try Intel free for 30 days at ${link(utm, 'e2-trial')}, no credit card required. `
  + 'New accounts also get Founders discounts.';
// The reader's county report is one click away beside "reply yes" (owner, 2026-12-08: "add a link to the email to their county report in
// addition to replying yes ... so they can at least click on it if they don't want to send an email"). The address is fixed here and
// {{report_path}} is each lead's own part (county-link.mjs): its county's PDF on Intel, or the free report form when a lead has none.
const REPORT_LINK = text => `<a href="https://www.caremetricintel.com/county-report{{report_path}}">${text}</a>`;
const REPORT_AGAIN = `The free {{county}} County report is still yours if you want it. Just reply "yes" or ${REPORT_LINK('open it here')}.`;
const LAST = 'Last note from me.';
const QUESTION = "Or reply here with any question and I'll answer it.";
const PRIVATE_SNF = 'Your data stays private. No other facility or agency, mine included, can see it.';
const PRIVATE_CORP = 'Your data stays private. No other company, mine included, can see it.';
// What the free county report holds, as Intel's report draws it (2026-12-05): the hospitals residents use most, how the county's Medicare
// patients use each kind of care beside the state, and the largest providers of each kind (ten of each, never "every").
const REPORT_SNF = 'It shows the hospitals residents use most, the county\'s Medicare use compared with the state, and its largest nursing homes, home health agencies and hospices.';
const REPORT_AGENCY = 'It shows the hospitals residents use most, the county\'s use of home health and hospice compared with the state, and its largest agencies, hospices and nursing homes.';
const OFFER = `Just reply "yes" and I'll send it, or ${REPORT_LINK('open it here')}.`;
/**
 * The two "reply yes" sentences as campaigns built before the link have them, and as the copy has them now: report-links.mjs brings those
 * campaigns' first and second emails up to the copy (owner, 2026-12-08, asked whether the running campaigns should get the link too:
 * "yes"), and the tests read the old copy back through them.
 */
export const reportSentences = Object.freeze({
  offer: Object.freeze({ before: 'Just reply "yes" and I\'ll send it.', now: OFFER }),
  again: Object.freeze({ before: 'The free {{county}} County report is still yours if you want it. Just reply "yes."', now: REPORT_AGAIN }),
});
// Field work without reports: the spoken debrief proposes the visit note, and calls, referrals and expenses land in one place.
const NO_REPORTS = (who) => `Your ${who} log a visit by simply saying what happened, and you see every call, referral and expense without asking anyone for a report.`;
// The outcomes packet: a one-page PDF for a hospital or facility (Intel's Referral scorecard).
const PACKET = 'And when a hospital asks why it should send you patients, Intel builds a one-page outcomes packet to leave with its case managers: the referrals it sent, how many you admitted, how fast you answered, and your star ratings.';
const SLIPPING = who => `Intel flags the referral sources that are slipping, so your ${who}s know who to see next, and a new ${who} starts on day one with a ranked list of the referral sources in their territory instead of guessing.`;
// Intel's competitor watch: a competitor's star rating, owner or service area changing, or a new provider opening nearby.
const WATCH = 'tells you when a competitor\'s star rating or owner changes or a new provider opens nearby';

/** The utm_campaign of each segment's links in `state` ("pa-starter", "oh-snf", ...). */
export function utmCampaigns(state) {
  const code = String(state ?? '').trim().toLowerCase();
  if (!/^[a-z]{2}$/.test(code)) throw Object.assign(new Error('A state is two letters'), { code: 'state' });
  return { agency: `${code}-starter`, snf: `${code}-snf`, local: `${code}-snf-local`, chain: `${code}-chain`, regional: `${code}-regional`,
    residential: `${code}-assisted-living`, personal_care: `${code}-personal-care` };
}

// Home health and hospice owners.
const agency = utm => seq(
  [1, 'referral sources in {{county}} County', body([
    "I'm COO of a home health and hospice agency, and I've spent almost 20 years in post-acute care, from nursing home administrator to hospice Executive Director.",
    'In every one of those jobs I had the same problem: I couldn\'t see what my marketers were doing without making them fill out reports, or point a new marketer in the right direction.',
    "So I built CareMetric Intel, and I'm opening it up to other agencies. It shows which physicians in your counties certify the most home health patients, which hospitals your residents use, and where you rank among every agency serving your counties. "
      + NO_REPORTS('marketers'),
    'Your data stays private. No other agency, mine included, can see it.',
    `Want a free {{county}} County report? ${REPORT_AGENCY} ${OFFER}`,
  ], { ps: psSingle(utm) })],
  [4, '', body([
    'One more thing I learned running marketing teams: the referral source that quietly stops sending patients is usually the one nobody notices until the census drops.',
    SLIPPING('marketer'), PACKET, REPORT_AGAIN, trialSingle(utm)])],
  [9, '', body([LAST,
    "When I was an Executive Director, I wanted to know right away when a competitor's star rating dropped, its owner changed, or it started serving my counties. Intel watches for all of that and tells you, and it shows each agency's share of every county, so your marketers know where to push.",
    `If you'd rather look around yourself, you can try it on {{county}} County free for 30 days, no credit card required: ${link(utm, 'e3-competitors')}`,
    'New accounts also get Founders discounts.', QUESTION])],
);

// Skilled nursing administrators, and the owner's local ones (an opener, and his signature without "Dr.").
const nursingHome = (utm, { opener = null, sig = SIG } = {}) => {
  const first = [
    "I started my career in a nursing home, first in sales and marketing and then as administrator. Today I'm COO of a home health and hospice agency.",
    "The problem I had in that first job followed me everywhere: I couldn't see what my liaisons were doing at the hospitals without making them fill out reports, or point a new liaison in the right direction.",
    "So I built CareMetric Intel, and I'm opening it up to other facilities. It shows which hospitals your county's residents use most and ranks every nursing home around you on star ratings, staffing, inspections and Medicare share. "
      + NO_REPORTS('liaisons'),
    PRIVATE_SNF,
    `Want a free {{county}} County report? ${REPORT_SNF} ${OFFER}`,
  ];
  if (opener) first.unshift(opener);
  return seq(
    [1, 'one nursing home administrator to another', body(first, { ps: psSingle(utm), sig })],
    [4, '', body([
      'One more thing I learned as an administrator: the case manager who quietly stops sending you patients is usually the one nobody notices until the census drops.',
      SLIPPING('liaison'), PACKET, REPORT_AGAIN, trialSingle(utm)], { sig })],
    [9, '', body([LAST,
      `When I ran a nursing home, I always wanted to know how the facilities around me really stacked up. Intel ranks every competing nursing home on star ratings, staffing, inspections and Medicare share, and ${WATCH}, so your team knows where to push.`,
      `If you'd rather look around yourself, you can try it on {{county}} County free for 30 days, no credit card required: ${link(utm, 'e3-competitors')}`,
      'New accounts also get Founders discounts.', QUESTION], { sig })],
  );
};
const LOCAL_OPENER = "We may already know each other. I've worked alongside the nursing homes in our area for years through hospice and home health, and I wanted you to hear about this from me directly.";

// Corporate: large chains (many buildings, usually in several states).
const chain = utm => seq(
  [1, 'one view of every liaison', body([
    "I've spent almost 20 years in post-acute care, from nursing home administrator to hospice Executive Director, and today I'm COO of a home health and hospice agency.",
    "In every one of those roles I couldn't see what my liaisons were doing without making them fill out reports, or point a new liaison in the right direction. Across many markets, that problem multiplies.",
    "So I built CareMetric Intel. For each building, it shows which hospitals the county's residents use most and how the building compares with the nursing homes it competes against on star ratings, staffing, inspections and Medicare share. Leadership gets one view of every liaison's calls, referrals and expenses, without asking anyone for a report.",
    PRIVATE_CORP,
    `Want a free {{county}} County report, where {{companyName}} has a building? ${REPORT_SNF} ${OFFER}`,
  ], { ps: 'P.S. Intel is free for 30 days, no credit card required. New accounts also get Founders discounts.' })],
  [4, '', body([
    'One thing I learned managing marketing teams: the referral source that quietly stops sending patients is usually the one nobody notices until the census drops. Across a portfolio, those slips are easy to miss.',
    "Intel flags the referral sources that are slipping at each building, so every liaison knows who to see next, and you see every building's referrals in one place. Each building can also hand its hospitals a one-page outcomes packet: the referrals they sent, how many were admitted, how fast they were answered, and the building's star ratings.",
    REPORT_AGAIN,
    trialSingle(utm)])],
  [9, '', body([LAST,
    `If it's easier, start with one market. You can try Intel on {{county}} County free for 30 days, no credit card required: ${link(utm, 'e3-pilot')}`,
    "If it earns its keep there, we'll set up the rest of your buildings, with Founders discounts for new accounts.",
    "Or, if someone else owns liaison and referral tracking at {{companyName}}, reply with their name and I'll reach out to them instead."])],
);

// Corporate: regional groups (2 to 19 buildings, nonprofits included).
const regional = utm => seq(
  [1, 'one view of every building', body([
    "I started my career in a nursing home, first in sales and marketing and then as administrator. Today I'm COO of a home health and hospice agency.",
    "Through all of it I couldn't see what my liaisons were doing without making them fill out reports, or point a new liaison in the right direction. With more than one building, you chase that at every location.",
    "So I built CareMetric Intel. For each of your buildings, it shows which hospitals the county's residents use most and how the building compares with the nursing homes nearby on star ratings, staffing and inspections. "
      + NO_REPORTS('liaisons'),
    'Your data stays private. No other organization, mine included, can see it.',
    `Want a free {{county}} County report? ${REPORT_SNF} ${OFFER}`,
  ], { ps: 'P.S. Intel is free for 30 days, no credit card required. New accounts also get Founders discounts.' })],
  [4, '', body([
    "One more thing I learned as an administrator: the case manager who quietly stops sending you patients is usually the one nobody notices until the census drops. With several buildings, it can happen at one while you're looking at another.",
    'Intel flags the referral sources that are slipping at each building, so your liaisons know who to see next, and a new liaison starts on day one with a ranked list of the referral sources in their territory instead of guessing.',
    PACKET,
    REPORT_AGAIN,
    trialSingle(utm)])],
  [9, '', body([LAST,
    `When I ran a nursing home, I always wanted to know how the facilities around me really stacked up. Intel ranks every competing nursing home around each of your buildings on star ratings, staffing, inspections and Medicare share, and ${WATCH}.`,
    `If you'd rather look around yourself, you can try it on {{county}} County free for 30 days, no credit card required: ${link(utm, 'e3-competitors')}`,
    'New accounts also get Founders discounts.',
    "Or reply with the best person to talk to about liaison and referral tracking, and I'll reach out to them."])],
);

// Assisted living (owner, 2026-12-06: "this software is designed for home health, hospice, nursing homes, personal care and assisted
// living. Make sure marketing to all entities", and for email "You can do assisted living", not personal care homes for now). Every claim
// is one Intel makes for the line: New referral sources ranks the hospitals, nursing homes, agencies, hospices and primary care clinicians
// that send residents (sourceCandidates.ts `pch`), Competitors lists the homes around one with their licensed beds, and New providers
// raises a home that appears on its state's licensing list.
const REPORT_RESIDENTIAL = 'It shows the hospitals residents use most, the county\'s Medicare use compared with the state, and its largest assisted living and personal care homes, nursing homes, home health agencies and hospices.';
const residential = utm => seq(
  [1, 'filling beds in {{county}} County', body([
    "I've spent almost 20 years in post-acute care, from nursing home administrator to hospice Executive Director. Today I'm COO of a home health and hospice agency, and I also operate a personal care home.",
    'Filling beds always came down to the same problem: knowing who actually sends residents our way, and seeing what our marketing was doing without asking for reports.',
    "So I built CareMetric Intel, and I'm opening it up to assisted living. It ranks the hospitals, physicians, nursing homes and agencies around you as referral sources, and lists the assisted living communities near you with their licensed beds. "
      + NO_REPORTS('staff'),
    'Your data stays private. No other community or agency, mine included, can see it.',
    `Want a free {{county}} County report? ${REPORT_RESIDENTIAL} ${OFFER}`,
  ], { ps: psSingle(utm) })],
  [4, '', body([
    'One more thing I learned filling beds: the referral source that quietly stops sending residents is usually the one nobody notices until an apartment sits empty.',
    'Intel flags the referral sources that are slipping, so whoever does your marketing knows who to see next, and someone new starts on day one with a ranked list of the referral sources in their area instead of guessing.',
    'And when a hospital asks why it should send you residents, Intel builds a one-page outcomes packet to leave with its case managers: the referrals it sent, how many you admitted, and how fast you answered.',
    REPORT_AGAIN, trialSingle(utm)])],
  [9, '', body([LAST,
    'When a new community opens near you, you want to know before your referral sources do. Intel tells you when a new assisted living community appears on the state\'s licensing list in your counties, and lists the communities around you with their licensed beds, so you know where you stand.',
    `If you'd rather look around yourself, you can try it on {{county}} County free for 30 days, no credit card required: ${link(utm, 'e3-competitors')}`,
    'New accounts also get Founders discounts.', QUESTION])],
);

// Personal care homes (owner, 2026-12-08: "Also do personal care homes"): the assisted living letter in a personal care home's words, as
// the owner operates one himself. The claims are the assisted living letter's: Intel's `pch` line serves both kinds of home (New referral
// sources, the homes around one with their licensed beds on Competitors, and New providers for a home new on its state's licensing list).
const personalCare = utm => seq(
  [1, 'filling beds in {{county}} County', body([
    "I've spent almost 20 years in post-acute care, from nursing home administrator to hospice Executive Director. Today I'm COO of a home health and hospice agency, and I also operate a personal care home.",
    'Filling beds always came down to the same problem: knowing who actually sends residents our way, and seeing what our marketing was doing without asking for reports.',
    "So I built CareMetric Intel, and I'm opening it up to personal care homes. It ranks the hospitals, physicians, nursing homes and agencies around you as referral sources, and lists the homes near you with their licensed beds. "
      + NO_REPORTS('staff'),
    'Your data stays private. No other home or agency, mine included, can see it.',
    `Want a free {{county}} County report? ${REPORT_RESIDENTIAL} ${OFFER}`,
  ], { ps: psSingle(utm) })],
  [4, '', body([
    'One more thing I learned filling beds: the referral source that quietly stops sending residents is usually the one nobody notices until a bed sits empty.',
    'Intel flags the referral sources that are slipping, so whoever does your marketing knows who to see next, and someone new starts on day one with a ranked list of the referral sources in their area instead of guessing.',
    'And when a hospital asks why it should send you residents, Intel builds a one-page outcomes packet to leave with its case managers: the referrals it sent, how many you admitted, and how fast you answered.',
    REPORT_AGAIN, trialSingle(utm)])],
  [9, '', body([LAST,
    'When a new home opens near you, you want to know before your referral sources do. Intel tells you when a new personal care or assisted living home appears on the state\'s licensing list in your counties, and lists the homes around you with their licensed beds, so you know where you stand.',
    `If you'd rather look around yourself, you can try it on {{county}} County free for 30 days, no credit card required: ${link(utm, 'e3-competitors')}`,
    'New accounts also get Founders discounts.', QUESTION])],
);

export const segments = Object.freeze(['agency', 'snf', 'local', 'chain', 'regional', 'residential', 'personal_care']);

// The Founders sentences, as the copy above words them. Left out whole when Intel's catalog does not publish the introductory rate.
const FOUNDERS = 'New accounts also get Founders discounts.';
const withoutFounders = html => html
  .replaceAll(`<div>${FOUNDERS}</div>${BR}`, '')
  .replaceAll(` ${FOUNDERS}`, '')
  .replaceAll(', with Founders discounts for new accounts.', '.');

/**
 * Words in `text` that promise a discount the copy may not make: any "discount" but "Founders discounts", and "Founders discounts"
 * while `founders` is false. Empty when the copy is true. A launch refuses copy this finds anything in (launch.mjs).
 */
export function unpublishedOffers(text, { founders = true } = {}) {
  const found = [];
  for (const match of String(text ?? '').matchAll(/(\b\w+\s+)?discounts?\b/gi)) {
    const named = /^founders\s+$/i.test(match[1] ?? '');
    if (!named || !founders) found.push(match[0].trim());
  }
  if (/\b\d{1,3}\s?%|\$\s?\d/.test(String(text ?? ''))) found.push('a number');
  return found;
}

/**
 * The seven sequences for `state`, by segment: { agency, snf, local, chain, regional, residential, personal_care }. With `founders: false` (Intel's
 * catalog does not publish the introductory rate now) every Founders sentence is left out; every other word is the owner's.
 */
export function launchSequences(state, { founders = true } = {}) {
  const utm = utmCampaigns(state);
  const all = {
    agency: agency(utm.agency),
    snf: nursingHome(utm.snf),
    local: nursingHome(utm.local, { opener: LOCAL_OPENER, sig: SIG_LOCAL }),
    chain: chain(utm.chain),
    regional: regional(utm.regional),
    residential: residential(utm.residential),
    personal_care: personalCare(utm.personal_care),
  };
  if (founders) return all;
  return Object.fromEntries(Object.entries(all).map(([segment, sequence]) => [segment, sequence.map(({ steps }) => ({
    steps: steps.map(step => ({ ...step, variants: step.variants.map(variant => ({ ...variant, body: withoutFounders(variant.body) })) })),
  }))]));
}

/** Each segment's campaign name in Instantly, as the owner named Pennsylvania's. */
export function campaignName(state, segment, stateName = state) {
  const names = { agency: 'Home health & hospice owners', snf: 'Skilled nursing administrators', local: 'Local nursing homes',
    chain: 'Chains – corporate', regional: 'Regional groups – leadership', residential: 'Assisted living', personal_care: 'Personal care homes' };
  return `${stateName} – ${names[segment] ?? segment}`;
}
