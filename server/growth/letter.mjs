/**
 * The founder's letter: what follows the writer's opening in a cold email about CareMetric Intel (campaign.mjs version 5, the owner's
 * "Revise cold emails" of 2026-12-05).
 *
 * Until then a cold email was the writer's opening, then fixed brochure sections laid out in Intel's look: three titled points, a quoted
 * founder line, a pricing card and buttons (versions 1 to 4, still read back and laid out for emails drafted before the change), and
 * none of the 133 delivered by December 5 had a reply. The owner's own Pennsylvania cold email (server/outreach/copy.mjs), short and
 * personal, reads as a person's letter: who is writing and why, two concrete things the software does for the reader's kind of
 * organization, that their data stays private, and one ask. Version 5 is that letter: plain paragraphs under the writer's opening,
 * sent in the letter layout with the founder's signature (worker.mjs `growthEmail`; `readCampaign` never matches it), so it reads
 * like an email a person typed.
 *
 * What stays as it was: the first email's one ask is the report its opening links (an agency's own market report, else Intel's free
 * county report page), with no trial (the Nov 24 measurement, agency-campaign.mjs `firstWithoutTrial`); a nursing home has no report,
 * so its one ask is the trial. The second email offers the trial, verified introductory pricing when the catalog publishes it, and the
 * report again; the third is a short close with both links. The words are written for the reader's own kind of organization, and a
 * personal care home, an assisted living community or an organization of another kind reads nothing about Medicare shares,
 * certifications or CMS ratings (intel-outreach-context.mjs `mismatchedIntelCopy`). Every claim is one Intel's feature facts state.
 * No sentence refers to an earlier email: a touch number is the organization's, not proof this address got the one before.
 */
import { intelIntroOfferSummary, products } from '../agents/content/facts.mjs';

export const letterVersion = 5;
/** The kinds of organization a letter is written for (draft.mjs `prospectKind`, less `excluded`). */
export const letterSettings = Object.freeze(['home_health', 'hospice', 'both', 'nursing_home', 'personal_care', 'assisted_living', 'general']);
/** Kinds with an agency's own market report: only a home health agency or a hospice can be given one. */
const ownReportSettings = new Set(['home_health', 'hospice']);
/** Kinds whose letter carries no report: a nursing home's ask is the trial. */
const noReport = new Set(['nursing_home']);
export const letterHasReport = setting => !noReport.has(setting);

/**
 * The founder's story (facts.mjs `founder.story`, in fewer words): the company the founder manages, the need, built for it and used
 * every day. Nothing added to it: no company name, no result, no number and no year.
 */
export const letterStory = 'A little about me: I manage a home health and hospice company. I needed a way to research my competitors and find every potential referral source in my market. So I built CareMetric Intel, and I use it every day.';
// The owner's line from the Pennsylvania copy, for every kind of organization.
export const letterPrivacy = 'Your data stays private. No other organization, mine included, can see it.';

// Who does the reader's field work, as each kind of organization says it.
const team = {
  home_health: 'Your marketers', hospice: 'Your liaisons', both: 'Your marketers and liaisons', nursing_home: 'Your admissions team',
  personal_care: 'Your team', assisted_living: 'Your team', general: 'Your team',
};
// The spoken debrief and Results (Intel's feature facts): a visit logged by saying what happened, and the team's work in one place.
const fieldWork = setting => `${team[setting]} can log a visit by saying what happened, and you see visits, referrals and admissions without asking anyone for a report.`;
// A residential or other organization: Intel's market research and outreach, never a Medicare measure (agency-campaign.mjs `currentCopy`).
const plannedWork = 'Your team can plan visits to hospitals and other referral partners, log each one from a phone and keep every follow-up in one place.';

/** What Intel does for the reader, in the first email: two or three sentences for its own kind of organization. */
const firstValue = {
  home_health: ['For a home health agency, it ranks the physicians in your counties who certify home health and the hospitals your county\'s residents use most.', fieldWork('home_health')],
  hospice: ['For a hospice, it ranks the physicians in your counties for hospice outreach and the hospitals your county\'s residents use most.', fieldWork('hospice')],
  both: ['For home health and hospice alike, it ranks the physicians in your counties and the hospitals your county\'s residents use most.', fieldWork('both')],
  nursing_home: ['For a nursing home, it shows the hospitals your county\'s residents use most.', 'It ranks every nursing home in your territory by Medicare share, with its ratings, staffing and inspections.', fieldWork('nursing_home')],
  personal_care: ['For a personal care home, it shows your county\'s older population and the personal care homes around you, from state licensing lists where available.', plannedWork],
  assisted_living: ['For an assisted living community, it shows your county\'s older population and the assisted living communities around you, from state licensing lists where available.', plannedWork],
  general: ['It shows your county\'s population, the hospitals its residents use most and the healthcare providers around you, so your team knows where to start.', plannedWork],
};

const worker = { home_health: 'marketers', hospice: 'liaisons', both: 'marketers and liaisons', nursing_home: 'admissions team' };
// The outcomes packet (Intel's Referral scorecard): a one-page PDF for a hospital, with the organization's own CMS ratings. A residential
// or other organization's eligibility depends on its setting and plan, so its letter names the account history instead.
const packet = ['When a hospital asks why it should send you patients, Intel builds a one-page outcomes packet for its case managers.',
  'It shows the referrals that hospital sent, how many you admitted, how fast you answered and your CMS ratings.'];
/** One or two more things Intel does, in the second email. */
const secondValue = {
  home_health: [`Intel also flags the referral sources that are slipping, so your ${worker.home_health} know who to see next.`, ...packet],
  hospice: [`Intel also flags the referral sources that are slipping, so your ${worker.hospice} know who to see next.`, ...packet],
  both: [`Intel also flags the referral sources that are slipping, so your ${worker.both} know who to see next.`, ...packet],
  nursing_home: ['Intel also flags the hospitals and other referral sources that are slipping, so your admissions team knows who to see next.', ...packet],
  personal_care: ['Intel also keeps each referral partner\'s contacts, visits and next step in one place, and flags the ones that have gone quiet.'],
  assisted_living: ['Intel also keeps each referral partner\'s contacts, visits and next step in one place, and flags the ones that have gone quiet.'],
  general: ['Intel also keeps each referral partner\'s contacts, visits and next step in one place, and flags the ones that have gone quiet.'],
};
/** The one line the last email says about Intel. */
const lastValue = {
  home_health: 'Intel ranks every home health agency in your territory by Medicare share, and alerts you when a rating, owner or service area changes.',
  hospice: 'Intel ranks every hospice in your territory by Medicare share, and alerts you when a rating, owner or service area changes.',
  both: 'Intel ranks every home health agency and hospice in your territory by Medicare share, and alerts you when a rating, owner or service area changes.',
  nursing_home: 'Intel ranks every nursing home in your territory by Medicare share, and alerts you when a rating or owner changes.',
  personal_care: 'Intel keeps your market research, visits and follow-ups in one place, for your whole team.',
  assisted_living: 'Intel keeps your market research, visits and follow-ups in one place, for your whole team.',
  general: 'Intel keeps your market research, visits and follow-ups in one place, for your whole team.',
};

const trialDays = () => products.intel.trialDays;
const trialLine = url => `You can try it free for ${trialDays()} days on one county, with no credit card needed to start:\n${url}`;
const lastTrialLine = url => `Whenever the time is right, you can try Intel free for ${trialDays()} days on one county:\n${url}`;
const reportLine = (url, own) => (own ? `Your free market report:\n${url}` : `Your free county report is one step away:\n${url}`);

/**
 * The letter's paragraphs after the writer's opening, as plain text, or null when the email can't be written as asked: an unknown kind
 * of organization or touch, a report where none belongs or an own report for a kind that has none, or a missing link. `reportUrl` is an
 * agency's own report (`ownReport`) or Intel's county report page; the caller checks which (campaign.mjs `campaignBlock`).
 */
export function letterText(touch, { setting, trialUrl = null, reportUrl = null, ownReport = false } = {}) {
  const n = Number(touch);
  if (!letterSettings.includes(setting) || ![1, 2, 3].includes(n)) return null;
  const reported = letterHasReport(setting);
  if (reported ? !reportUrl : Boolean(reportUrl)) return null;
  if (ownReport && !ownReportSettings.has(setting)) return null;
  // An agency's first email asks for its report alone; every other email carries the trial.
  const needsTrial = !(reported && n === 1);
  if (needsTrial && !trialUrl) return null;
  if (n === 1) return [letterStory, firstValue[setting].join(' '), letterPrivacy, ...(reported ? [] : [trialLine(trialUrl)])].join('\n\n');
  if (n === 2) {
    const offer = intelIntroOfferSummary();
    return [secondValue[setting].join(' '), trialLine(trialUrl), ...(offer ? [offer] : []), ...(reported ? [reportLine(reportUrl, ownReport)] : [])].join('\n\n');
  }
  return [lastValue[setting], ...(reported ? [reportLine(reportUrl, ownReport)] : []), lastTrialLine(trialUrl)].join('\n\n');
}
