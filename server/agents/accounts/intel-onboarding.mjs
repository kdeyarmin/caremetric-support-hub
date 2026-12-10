/** Fixed, reviewed text. No billing writes, recipient lookups, or network access. */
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

const paths = {
  home_health: {
    subject: 'Find potential home health referral sources',
    outcome: 'a focused list of potential home health referral partners in your service area',
    steps: ['Open Setup and choose the territory and home health service line available to your organization.', 'Research physicians who certify Medicare home health care and hospitals serving your area, where data is available.', 'Save relevant providers to a list and add priority relationships to your Marketing Book.'],
    setup: 'Start with home health referral-source research in your selected county. Save relevant providers for outreach rather than starting with a blank list.',
    mid: 'Compare home health referral-source data and competing agencies in your territory, then save a shortlist of potential professional partners.',
    next: ['Add priority organizations to your Marketing Book and assign relationship owners where available.', 'Record visits and follow-ups.', 'Review referrals and admissions your team records to see which relationships are producing results.'],
    check: 'Did you find useful home health referral sources or get your marketing relationships organized?'
  },
  hospice: {
    subject: 'Research hospice referral partners and local need',
    outcome: 'a shortlist of potential hospice referral partners and a clearer picture of your market',
    steps: ['Open Setup and choose your available territory and hospice service line.', 'Use County Intelligence and provider research to explore local hospice supply, hospitals and physicians with hospice oversight data where available.', 'Save relevant hospitals, practices or facilities to a provider list.'],
    setup: 'Start with hospice market research and nearby hospitals and facilities. Save the organizations most relevant to your service area.',
    mid: 'Compare hospice supply and available demand indicators, then save a shortlist of potential professional partners in your area.',
    next: ['Add priority partners to your Marketing Book.', 'Record outreach visits and follow-ups.', 'Track the referrals and admissions your team records; review hospice competitor information where available.'],
    check: 'Did you find relevant hospice referral partners or learn something useful about local hospice demand?'
  },
  skilled_nursing: {
    subject: 'Understand your skilled nursing market',
    outcome: 'a shortlist of potential hospital partners and insight into nearby nursing facilities',
    steps: ['Open Setup and choose your available territory and nursing home service line.', 'Use County Intelligence to explore hospitals serving the area; compare nursing facility profiles, ratings and staffing where available.', 'Save relevant hospitals or facilities to a provider list.'],
    setup: 'Start by researching hospitals serving your county and nearby nursing facilities. Save potential hospital relationships for follow-up.',
    mid: 'Compare nearby nursing facilities using available Medicare share, ratings and staffing data; save hospitals or other professional partners worth researching.',
    next: ['Add priority hospital relationships to your Marketing Book.', 'Record admissions-team outreach and follow-ups.', 'Review referrals and admissions your team records, alongside available nursing facility competitor research.'],
    check: 'Did you find useful hospital-market insights or learn more about competing nursing facilities?'
  },
  personal_care: {
    subject: 'Understand demand for your personal care home',
    outcome: 'a clearer picture of senior-care demand, local residential supply and community partners',
    steps: ['Open Setup and choose your available territory and personal care or assisted living service line.', 'Explore older-adult demographics and nearby licensed residential homes and bed counts where state data is loaded.', 'Save relevant hospitals, senior-care organizations or other available providers to a list for community outreach.'],
    setup: 'Start with local older-adult demographics and the licensed-home directory where available. Save nearby professional and community partners relevant to your home.',
    mid: 'Review local senior population data and nearby licensed bed supply where available, then save potential community partners to a provider list.',
    next: ['Add relevant organizations to your Marketing Book.', 'Record community outreach and follow-ups.', 'Review demographic and residential supply information as you plan your service area.'],
    check: 'Did you find useful insights about local senior-care demand, nearby homes or community partners?'
  },
  assisted_living: {
    subject: 'Evaluate assisted living demand and competition',
    outcome: 'a clearer picture of local senior population demand, residential supply and potential growth locations',
    steps: ['Open Setup and choose your available territory and personal care or assisted living service line.', 'Use Site Finder to explore older-adult demographics and nearby licensed residential facilities and bed supply where available.', 'Save relevant nearby providers or potential community partners to a list.'],
    setup: 'Start with Site Finder and local senior demographics. Compare residential supply where state data is loaded and research nearby potential partners.',
    mid: 'Use Site Finder and available licensed-facility data to evaluate local demand and competition. Save relevant nearby providers for further research.',
    next: ['Add selected community and professional partners to your Marketing Book.', 'Record outreach and follow-ups.', 'Compare demographic and residential supply information as you evaluate your market or potential expansion locations.'],
    check: 'Did you find useful assisted living market insights, community partners or potential growth locations?'
  },
  general: {
    subject: 'Explore your healthcare market and organize outreach',
    outcome: 'a useful view of your healthcare market and a shortlist of potential professional relationships',
    steps: ['Open Setup and choose the territory and service lines available to your organization.', 'Explore County Intelligence and the provider and facility research relevant to your services.', 'Save relevant providers to a list and use the Marketing Book to organize potential relationships.'],
    setup: 'Start with your available territory, then research healthcare organizations relevant to your services. Save a shortlist for further research or outreach.',
    mid: 'Explore market data and provider or facility research for your service line. Save a list of relevant organizations and decide which relationships to develop.',
    next: ['Add relevant organizations to your Marketing Book.', 'Record outreach, notes and follow-ups.', 'Review the results your team records and use market research to plan next steps.'],
    check: 'Did you find useful market insights or potential professional partners for your organization?'
  }
};
for (const path of Object.values(paths)) { Object.freeze(path.steps); Object.freeze(path.next); Object.freeze(path); }
Object.freeze(paths);
const access = 'Feature access and research coverage vary by plan, role, territory and dataset. Market data identifies potential partners, not confirmed referrals.';
const paragraph = text => ({type:'paragraph',text});
const steps = items => ({type:'steps',items});
const helpText = paragraph('If you get stuck or need a feature explained, reply and tell us what you want to accomplish. We can send written steps.');
// The next step in Intel's own words (its Help: "Guided setup" and "My organization"). Fixed text, reviewed like the rest.
const setupStep = 'Open Get started and press Set up your book. Guided setup takes three short steps: your organization, where you work, and a first list of physicians.';
const organizationStep = productName => `Tell ${productName} which provider is yours: on Reports › My organization, choose Change which providers are yours, search for your organization by name, add it and save. Your ranking, the reports ready in one click and the Yours mark in competitor lists need it.`;
const stepWords = (step, productName) => (step === 'setup' ? setupStep : step === 'organization' ? organizationStep(productName) : null);
const lowerFirst = text => text.charAt(0).toLowerCase() + text.slice(1);
export function intelTrialEmail({template,tenantName,productName,intelSegment,intelStep}, {help,signature}) {
  if (!intelOnboardingTemplates.includes(template)) throw new TypeError('Unknown Intel onboarding email.');
  const path = paths[validIntelSegment(intelSegment) ? intelSegment : 'general'];
  const step = intelStepTemplates.includes(template) && validIntelStep(intelStep) ? intelStep : null;
  const next = stepWords(step, productName);
  // Once a county is chosen, the first step ("Open Setup and choose the territory") is done: the welcome leaves it out.
  const firstSteps = step === null ? path.steps : [...(next ? [next] : []), ...path.steps.slice(1)];
  const nextParagraph = next ? [paragraph(`Your next step: ${lowerFirst(next)}`)] : [];
  let subject, preheader, heading, blocks;
  switch (template) {
    case 'welcome':
      subject = `Welcome to ${productName}: ${path.subject.toLowerCase()}`;
      heading = path.subject; preheader = firstSteps.length === 3 ? 'Three practical steps to explore your healthcare market.' : 'Practical next steps to explore your healthcare market.';
      blocks = [paragraph(`Thanks for starting a ${productName} trial for ${tenantName}. Your first goal: ${path.outcome}.`),steps(firstSteps),paragraph(access),help,helpText]; break;
    case 'setup_nudge':
      subject = `${productName}: a practical place to start`;
      heading = 'Need a hand with setup?'; preheader = path.subject + '.';
      blocks = [paragraph(`Need help getting started with ${productName} for ${tenantName}?`),...nextParagraph,paragraph(path.setup),paragraph(access),help,helpText]; break;
    case 'midtrial_nudge':
      subject = `${productName}: ${path.subject.toLowerCase()}`;
      heading = 'Try this next'; preheader = 'Get a useful result from your trial.';
      blocks = [paragraph(`Here is a practical next step for your ${productName} trial for ${tenantName}.`),...nextParagraph,paragraph(path.mid),paragraph(access),help,helpText]; break;
    case 'value_followup':
      subject = `${productName}: build on your research`;
      heading = 'Make your research useful'; preheader = 'Turn a saved list into practical next steps.';
      blocks = [paragraph(`If you have a saved provider list in ${productName} for ${tenantName}, here are ways to build on it.`),steps(path.next),paragraph(access),paragraph('When you keep your plan after the trial, everything you\'ve built stays in place.'),help,helpText]; break;
    case 'trial_checkin':
      subject = `Before your ${productName} trial ends`;
      heading = 'How is your trial going?'; preheader = 'A personal check-in, not a billing notice.';
      blocks = [paragraph('This is a personal check-in, not a billing notice.'),paragraph(`Your ${productName} trial for ${tenantName} is nearing its end. ${path.check}`),paragraph('If something is missing or unclear, reply and tell us what you need.'),paragraph('If you continue, your existing subscription agreement determines your terms. This message does not change your agreement. Review your plan in Billing.'),paragraph('When you keep your plan after the trial, your saved lists, accounts and logged visits stay in place.')]; break;
  }
  return {subject,preheader,heading,blocks,signature};
}
/** General words used by the existing lifecycle product descriptor; no home-health default. */
export const intelDefaultLifecycleWords = Object.freeze({firstSteps:paths.general.steps, setup:paths.general.setup, firstWin:paths.general.outcome, midtrial:paths.general.mid, next:paths.general.next});
