/** Fixed, reviewed text. No billing writes, recipient lookups, or network access. */
import { founder } from '../content/facts.mjs';
export const intelOnboardingTemplates = Object.freeze(['welcome','setup_nudge','midtrial_nudge','value_followup','trial_checkin']);
const aliases = Object.freeze({
  home_health: ['hha','home health','home health agency','home health agencies','home healthcare','home healthcare agency','home health care','home health care agency'],
  hospice: ['hospice','hospices','hospice agency','hospice agencies','hospice care'],
  skilled_nursing: ['snf','snfs','skilled nursing','skilled nursing facility','skilled nursing facilities','nursing home','nursing homes'],
  personal_care: ['personal care','personal care home','personal care homes','pchs'],
  assisted_living: ['alf','alfs','assisted living','assisted living facility','assisted living facilities','assisted living community','assisted living communities'],
});
export const intelSegments = Object.freeze([...Object.keys(aliases), 'general']);
export function intelOnboardingSegment(industry) {
  if (typeof industry !== 'string' || industry.length > 180) return 'general';
  const key = industry.normalize('NFKC').trim().toLowerCase().replace(/[-_\s]+/g,' ');
  // Intel's "pch" service-line ID means personal care OR assisted living. Do not infer one.
  return Object.keys(aliases).find(segment => aliases[segment].includes(key)) ?? 'general';
}
export const isIntelOnboarding = (product, template) => product === 'caremetric-intel' && intelOnboardingTemplates.includes(template);
export const validIntelSegment = value => typeof value === 'string' && intelSegments.includes(value);
/**
 * The one next step an Intel trial's email names (AI workforce review 2026-12-09), from the milestones Intel reports on its account
 * feed (server/growth/protocol.mjs `appMilestones`): `setup` while no county or state is chosen (guided setup asks for the
 * organization, then where it works, then builds a first list), `organization` once a county is chosen and no provider of its own is
 * saved yet, and `explore` once both are done or Intel recorded its own activation. A personal care or assisted living home is saved
 * from the state's licensing file, which Intel does not report as a milestone, so those trials are never asked to save one. Null
 * (today's wording) when the facts don't carry every milestone, as before the snapshot reported them.
 */
export const intelSteps = Object.freeze(['setup', 'organization', 'explore']);
export const intelStepTemplates = Object.freeze(['welcome', 'setup_nudge', 'midtrial_nudge']);
const licensedHomeSegments = Object.freeze(['personal_care', 'assisted_living']);
export function intelNextStep(fact) {
  if (fact?.product !== 'caremetric-intel') return null;
  if ([fact.countyChosen, fact.agencySaved, fact.activated].some(value => typeof value !== 'boolean')) return null;
  if (fact.activated) return 'explore';
  if (!fact.countyChosen) return 'setup';
  if (!fact.agencySaved && !licensedHomeSegments.includes(intelOnboardingSegment(fact.industry))) return 'organization';
  return 'explore';
}
export const validIntelStep = value => typeof value === 'string' && intelSteps.includes(value);
/** Rechecked just before sending: the segment still fits, and the step an email names is still the account's next one. */
export const intelOnboardingFactsMatch = (input, fact) => !isIntelOnboarding(input.product, input.template) || (
  validIntelSegment(input.intelSegment) && fact?.product === input.product &&
  input.intelSegment === intelOnboardingSegment(fact.industry) &&
  (!Object.hasOwn(input, 'intelStep') || input.intelStep === intelNextStep(fact))
);
export const intelCardReminderDays = Object.freeze({ from: 7, until: 1 });
/** Billing mirror may lag Stripe's status transition; never send these trial messages after the recorded end.
 * Recheck the card reminder's original scheduling window at delivery, including extensions and delayed approvals. */
export function intelOnboardingStillCurrent(input, fact, asOf) {
  const cardReminder = input.product === 'caremetric-intel' && input.template === 'card_reminder';
  if (!cardReminder && !isIntelOnboarding(input.product, input.template)) return true;
  const end = Date.parse(fact?.trialEnd ?? '');
  const moment = Date.parse(asOf ?? '');
  if (fact?.status !== 'trialing' || !Number.isFinite(end) || !Number.isFinite(moment) || end <= moment) return false;
  if (!cardReminder) return true;
  const left = (end - moment) / 86_400_000;
  return left > intelCardReminderDays.until && left <= intelCardReminderDays.from;
}

// The next step in Intel's own words (its Help: "Guided setup" and "My organization"). Fixed text, reviewed like the rest.
const setupStep = 'Open Get started and press Set up your book. It asks for your organization and where you work, then builds a first list of physicians.';
const organizationStep = productName => `Tell ${productName} which provider is yours. On Reports › My organization, choose Change which providers are yours, search for your organization by name, add it and save. Your ranking, your one-click reports and the Yours mark in competitor lists all depend on it.`;
const stepWords = (step, productName) => (step === 'setup' ? setupStep : step === 'organization' ? organizationStep(productName) : null);
/**
 * Each kind of organization's words, rewritten on 2026-12-10 at the owner's request ("professional, compelling, and speak almost
 * personally"): plain sentences that name the pages as Intel shows them (Get started, Reports › New referral sources, Competitors,
 * Source health), no disclaimer (the owner removed them from these emails the same day, as from the website on 2026-12-04), and a
 * condition only where the reader needs it (a personal care or assisted living list exists where the state's licensing list is loaded).
 * `firstWin` is what the first steps lead to, `source` the second step, `setup` the setup email's suggestion, `mid` the mid-trial one,
 * `next` the habits the follow-up lists and `check` the question the trial check-in asks.
 */
const habits = who => [
  'Log each visit in the Visit log. Type it, or simply say what happened and confirm the note.',
  `Record referrals and admissions on each account, so Results shows which sources send you ${who}.`,
  'Each week, open Source health and choose Referrals falling off to see the sources that have gone quiet.',
];
const paths = {
  home_health: {
    subject: 'home health referral sources',
    firstWin: 'a list of home health referral sources in your own county',
    source: 'Open Reports › New referral sources. It ranks the physicians who certify Medicare home health patients and shows the hospitals your county\'s residents use.',
    setup: 'Most home health teams start with Reports › New referral sources. It ranks the physicians in your county who certify Medicare home health patients. Add the ones worth a visit to your accounts, and your marketers have a list on day one.',
    mid: 'Open Reports › Competitors to see where you rank among the agencies serving your county, with their star ratings. Then look at Reports › New referral sources for physicians your marketers aren\'t seeing yet.',
    next: habits('patients'),
    check: 'Did you find home health referral sources worth calling on?',
  },
  hospice: {
    subject: 'hospice referral sources',
    firstWin: 'a list of hospice referral sources in your own county',
    source: 'Open Reports › New referral sources. It ranks the physicians in your county for hospice outreach and shows the hospitals your county\'s residents use.',
    setup: 'Most hospice teams start with Reports › New referral sources. It ranks the physicians in your county for hospice outreach and the hospitals residents use most. Add the ones worth a visit to your accounts, and your liaisons have a list on day one.',
    mid: 'Open Reports › Competitors to see where you rank among the hospices serving your county. Then look at Reports › New referral sources for physicians and facilities your team isn\'t seeing yet.',
    next: habits('patients'),
    check: 'Did you find hospice referral sources worth calling on?',
  },
  skilled_nursing: {
    subject: 'hospital referral sources',
    firstWin: 'a list of the hospitals and referral sources that matter to your building',
    source: 'Open Reports › New referral sources. It ranks the hospitals your county\'s residents use most and the other providers that refer to nursing homes.',
    setup: 'Most nursing homes start with Reports › New referral sources. It ranks the hospitals your county\'s residents use most. Add the ones your admissions team should be seeing to your accounts.',
    mid: 'Open Reports › Competitors to see how your building compares with the nursing homes around it on star ratings, staffing and inspections. Then look at Reports › New referral sources for hospitals your team isn\'t seeing yet.',
    next: habits('residents'),
    check: 'Did you find hospital and referral relationships worth working on?',
  },
  personal_care: {
    subject: 'referral sources for your home',
    firstWin: 'a list of the referral sources around your home',
    source: 'Open Reports › New referral sources. It ranks the hospitals, physicians, nursing homes and agencies around you that send residents to homes like yours.',
    setup: 'Most personal care homes start with Reports › New referral sources. It ranks the hospitals, physicians, nursing homes and agencies around you. Add the ones worth a visit to your accounts.',
    mid: 'Open Reports › Competitors and choose personal care and assisted living homes. Where your state\'s licensing list is loaded, it lists the homes around you with their licensed beds.',
    next: habits('residents'),
    check: 'Did you find referral sources worth getting to know, or learn something useful about the homes around you?',
  },
  assisted_living: {
    subject: 'referral sources for your community',
    firstWin: 'a list of the referral sources around your community',
    source: 'Open Reports › New referral sources. It ranks the hospitals, physicians, nursing homes and agencies around you that send residents to communities like yours.',
    setup: 'Most assisted living communities start with Reports › New referral sources. It ranks the hospitals, physicians, nursing homes and agencies around you. Add the ones worth a visit to your accounts.',
    mid: 'Open Site finder, under Reports › Territory, to compare your county\'s older population with the residential homes around you. Where your state\'s licensing list is loaded, Competitors lists the communities near you with their licensed beds.',
    next: habits('residents'),
    check: 'Did you find referral sources worth getting to know, or learn something useful about the communities around you?',
  },
  general: {
    subject: 'referral sources in your county',
    firstWin: 'a first list of the referral sources in your own county',
    source: 'Open Reports › New referral sources and choose your line of business. It ranks the providers in your county that refer to organizations like yours.',
    setup: 'Most teams start with Reports › New referral sources. It ranks the providers in your county that refer to organizations like yours. Add the ones worth a visit to your accounts.',
    mid: 'Open the County page, under Reports › Territory, to see your county\'s older population, the hospitals its residents use and the providers around you. Then add the ones worth a visit to your accounts.',
    next: habits('patients'),
    check: 'Did you find referral sources worth getting to know?',
  },
};
// The welcome's three steps: guided setup, the line's own ranking of referral sources, and the book.
const addToAccounts = 'Add the ones you want with Add to accounts, so every visit and referral is tracked from day one.';
for (const path of Object.values(paths)) { path.steps = Object.freeze([setupStep, path.source, addToAccounts]); Object.freeze(path.next); Object.freeze(path); }
Object.freeze(paths);
const paragraph = text => ({type:'paragraph',text});
const steps = items => ({type:'steps',items});
const helpText = paragraph('If you get stuck, reply and tell us what you\'re trying to do. We\'ll send written steps.');
const lowerFirst = text => text.charAt(0).toLowerCase() + text.slice(1);
/**
 * The founder's own sign-off for the Intel trial emails (owner, 2026-12-10: the trial emails come from him, greeting the reader by first
 * name), his name as the fact sheet signs it, never "Dr.", and the product's website.
 */
export const intelFounderSignature = site => Object.freeze([founder.signOff[0], 'Founder, CareMetric Intel', ...(site ? [site] : [])]);
// The founder's story as the fact sheet tells it (facts.mjs `founder.story`), in two sentences: nothing added.
const story = productName => `I'm Kevin, the founder. I manage a home health and hospice company, and I built ${productName} to research my competitors and find referral sources. I still use it every day.`;
/**
 * One Intel trial email: written by the founder and sent in Intel's branded layout like every other customer email (owner,
 * 2026-12-10: everything the software sends is professionally branded), greeted at sending by the reader's first name
 * (executor.mjs); the greeting is not part of the wording approved and hashed.
 */
export function intelTrialEmail({template,tenantName,productName,intelSegment,intelStep}, {help,site}) {
  if (!intelOnboardingTemplates.includes(template)) throw new TypeError('Unknown Intel onboarding email.');
  const path = paths[validIntelSegment(intelSegment) ? intelSegment : 'general'];
  const step = intelStepTemplates.includes(template) && validIntelStep(intelStep) ? intelStep : null;
  const next = stepWords(step, productName);
  // Once a county is chosen, the first step (guided setup) is done: the welcome names the next one in its place.
  const firstSteps = step === null ? path.steps : [...(next ? [next] : []), ...path.steps.slice(1)];
  const nextParagraph = next ? [paragraph(`Your next step: ${lowerFirst(next)}`)] : [];
  const signature = intelFounderSignature(site);
  let subject, preheader, heading, blocks;
  switch (template) {
    case 'welcome':
      subject = `Welcome to ${productName}: where I'd start`;
      heading = `Welcome to ${productName}`; preheader = `${firstSteps.length === 3 ? 'Three steps' : 'The next steps'} to ${path.firstWin}.`;
      blocks = [paragraph(`Thank you for starting a ${productName} trial for ${tenantName}. ${story(productName)}`),
        paragraph(`Here is where I'd start, so your first session ends with ${path.firstWin}:`),steps(firstSteps),help,helpText]; break;
    case 'setup_nudge':
      subject = `A good first step in ${productName}`;
      heading = 'A good first step'; preheader = `The step that pays off first: ${path.subject}.`;
      blocks = [paragraph(`You're a few days into your ${productName} trial for ${tenantName}, so I wanted to point you to the step that pays off first.`),
        ...nextParagraph,paragraph(path.setup),help,helpText]; break;
    case 'midtrial_nudge':
      subject = `One thing to try next in ${productName}`;
      heading = 'One thing to try next'; preheader = 'One thing worth trying before your trial ends.';
      blocks = [paragraph(`You're about halfway through your ${productName} trial for ${tenantName}. Here is one thing worth trying before it ends.`),
        ...nextParagraph,paragraph(path.mid),help,helpText]; break;
    case 'value_followup':
      subject = `Putting your ${productName} list to work`;
      heading = 'Putting your list to work'; preheader = 'Three habits that turn a list of referral sources into visits.';
      blocks = [paragraph(`Once ${tenantName} has a list of referral sources in ${productName}, here is how teams put it to work:`),steps(path.next),
        paragraph('If you stay on after the trial, everything you\'ve built stays in place.'),help,helpText]; break;
    case 'trial_checkin':
      subject = `How is your ${productName} trial going?`;
      heading = 'How is your trial going?'; preheader = 'A quick question before your trial ends.';
      blocks = [paragraph(`Your ${productName} trial for ${tenantName} is almost over, so I wanted to ask how it went. ${path.check}`),
        paragraph('If something was missing or hard to find, reply and tell us what you were looking for. We\'ll send written steps.'),
        paragraph('If you stay on, your lists, accounts and logged visits stay exactly as they are. Your plan is on the Billing page.')]; break;
  }
  return {subject,preheader,heading,blocks,signature};
}
/** General words used by the existing lifecycle product descriptor; no home-health default. */
export const intelDefaultLifecycleWords = Object.freeze({firstSteps:paths.general.steps, setup:paths.general.setup, firstWin:paths.general.firstWin, midtrial:paths.general.mid, next:paths.general.next});
