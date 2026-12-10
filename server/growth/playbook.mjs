/**
 * The sales and customer-success playbook: the skills the revenue agents share. The Marketing Manager uses it to find, judge and
 * write to prospects; the Sales Executive uses it to answer prospects and move them to a trial and a paid plan; the Account
 * Manager uses it to onboard customers and keep them.
 *
 * It holds method, not new facts. Every price, trial, offer and claim a message may state comes from the fact sheet
 * (../agents/content/facts.mjs, the machine copy of docs/GTM_FACTS.md), and the code checks drafts against that sheet. Pains and
 * buying triggers here are hypotheses to ask about, never statements about a particular prospect. Changing anything a model reads
 * here means changing `playbookVersion`.
 */
import { founder, intelPriceSummary, products as facts, productPages } from '../agents/content/facts.mjs';
import { legacyIntelSetting, legacyIntelKinds, legacyIntelLabel } from './legacy-intel-setting.mjs';

export const playbookVersion = 'sales-playbook.15';

/**
 * How CareMetric sells (owner decision 2026-11-08): entirely self-serve. Nobody offers a demo, a sales call or a meeting. A prospect gets
 * whatever they need to decide on their own: the walkthrough pages, the guides and manuals in the help center, the free trial, and
 * written answers to every question.
 */
export const sellingPrinciple = 'Selling is self-serve. Never offer or suggest a demo, a sales call or a meeting. Give the prospect what they need to decide on their own: the product\'s walkthrough pages, the most relevant guide or manual, the free trial to try it with their own team, and a written answer to every question.';

// What reads as an offer to talk: a short or personal call, chat, meeting or demo; setting one up; being open to one; speaking or
// meeting with us; picking a time to talk. A sentence that says no ("we do not do live demos") offers nothing, and neither does one
// about the reader's own meetings ("hold a short meeting with your staff").
const offers = [
  /\b(?:short|quick|brief|personal|private|one-on-one|one-to-one|1:1|free|intro(?:ductory)?|\d{1,2}[- ]?min(?:ute)?s?)\s+(?:intro(?:ductory)?\s+)?(?:call|conversation|chat|meeting|demo|demonstration|video\s+call|zoom(?:\s+call)?|screen[- ]?share)\b(?!\s+(?:with|for)\s+(?:your|the|each|every|all)\b)/i,
  /\blive\s+(?:demo|demonstration|walk-?through|session)\b/i,
  /\b(?:set up|schedule|book|arrange|hop on|jump on|grab)\s+(?:a\s+|an\s+)?(?:quick\s+|short\s+|brief\s+)?(?:call|meeting|chat|zoom|video\s+call|demo|demonstration)\b(?!\s+(?:with|for)\s+(?:your|the|each|every|all)\b)/i,
  /\b(?:open to|available for|up for|interested in|time for)\s+(?:a\s+|an\s+)?(?:quick\s+|short\s+|brief\s+)?(?:call|conversation|chat|meeting|demo|demonstration)\b/i,
  /\b(?:speak|meet)\s+(?:with|to)\s+(?:us|me|our team|someone|a member of our team|the (?:caremetric )?team)\b/i,
  /\b(?:pick|find|choose|book)\s+a\s+time\s+(?:that\s+(?:suits|works)|to\s+(?:talk|meet|chat|connect|speak))\b/i,
  /\b(?:call|phone)\s+(?:me|us)\b/i,
];
const saysNo = /\b(?:no|not|never|without|nor)\b|n['’]t\b/i;

/**
 * Whether a message to a prospect or customer offers a demo, a call, a meeting or a conversation with CareMetric, which none may
 * do: CareMetric does no personal demos with anyone (owner decisions 2026-11-08 and 2026-11-09). Read sentence by sentence; a
 * sentence that says no, as in declining a demo, is not an offer. The drafting checks refuse a message for which this is true.
 */
export function offersMeeting(text) {
  return String(text ?? '').split(/(?<=[.?!])\s+|\n+/).some(sentence => !saysNo.test(sentence) && offers.some(pattern => pattern.test(sentence)));
}

const deepFreeze = value => {
  if (value && typeof value === 'object') for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
};

// Pennsylvania places, for CareBase discovery (CareBase is built for Pennsylvania Chapter 2600 and 2800 homes only).
const pennsylvania = [
  'Pittsburgh PA', 'Philadelphia PA', 'Harrisburg PA', 'Allentown PA', 'Erie PA', 'Lancaster PA', 'Scranton PA', 'Reading PA', 'York PA',
  'State College PA', 'Altoona PA', 'Johnstown PA', 'Wilkes-Barre PA', 'Williamsport PA', 'Chambersburg PA', 'Greensburg PA', 'Butler PA',
  'Washington PA', 'Bucks County PA', 'Montgomery County PA', 'Chester County PA', 'Delaware County PA', 'Westmoreland County PA',
  'Lehigh Valley PA', 'Cumberland County PA', 'Berks County PA', 'Luzerne County PA', 'Lackawanna County PA', 'Beaver County PA',
  'Centre County PA', 'Lebanon PA', 'Hazleton PA', 'Pottsville PA', 'New Castle PA', 'Indiana PA', 'Somerset PA',
];
// Markets for Intel discovery: Pennsylvania and its neighbours first, then home health and hospice markets across the country.
// Intel sells nationally, so the list is long: with several searches a day (discoveryQueriesPerDay) a short list repeats within
// weeks and discovery stops finding anyone new.
const intelMarkets = [
  'Pittsburgh', 'Philadelphia', 'Harrisburg Pennsylvania', 'Allentown Pennsylvania', 'Cleveland Ohio', 'Columbus Ohio', 'Cincinnati Ohio',
  'Baltimore Maryland', 'Newark New Jersey', 'Buffalo New York', 'Richmond Virginia', 'Wilmington Delaware', 'Charlotte North Carolina',
  'Raleigh North Carolina', 'Nashville Tennessee', 'Atlanta Georgia', 'Tampa Florida', 'Orlando Florida', 'Jacksonville Florida',
  'Detroit Michigan', 'Indianapolis Indiana', 'Louisville Kentucky', 'St. Louis Missouri', 'Dallas Texas', 'Houston Texas',
  'San Antonio Texas', 'Phoenix Arizona', 'Birmingham Alabama', 'Oklahoma City Oklahoma', 'Kansas City Missouri',
  'Erie Pennsylvania', 'Scranton Pennsylvania', 'Lancaster Pennsylvania', 'Akron Ohio', 'Toledo Ohio', 'Dayton Ohio', 'Youngstown Ohio',
  'Rochester New York', 'Syracuse New York', 'Albany New York', 'Trenton New Jersey', 'Morgantown West Virginia', 'Charleston West Virginia',
  'Norfolk Virginia', 'Roanoke Virginia', 'Greensboro North Carolina', 'Columbia South Carolina', 'Greenville South Carolina',
  'Charleston South Carolina', 'Savannah Georgia', 'Augusta Georgia', 'Miami Florida', 'Fort Myers Florida', 'Sarasota Florida',
  'Pensacola Florida', 'Mobile Alabama', 'Huntsville Alabama', 'Jackson Mississippi', 'Memphis Tennessee', 'Knoxville Tennessee',
  'Chattanooga Tennessee', 'Lexington Kentucky', 'Grand Rapids Michigan', 'Lansing Michigan', 'Fort Wayne Indiana', 'Chicago Illinois',
  'Springfield Illinois', 'Milwaukee Wisconsin', 'Madison Wisconsin', 'Minneapolis Minnesota', 'Des Moines Iowa', 'Omaha Nebraska',
  'Wichita Kansas', 'Tulsa Oklahoma', 'Little Rock Arkansas', 'New Orleans Louisiana', 'Baton Rouge Louisiana', 'Shreveport Louisiana',
  'Austin Texas', 'Fort Worth Texas', 'El Paso Texas', 'McAllen Texas', 'Lubbock Texas', 'Albuquerque New Mexico', 'Tucson Arizona',
  'Denver Colorado', 'Colorado Springs Colorado', 'Salt Lake City Utah', 'Las Vegas Nevada', 'Boise Idaho', 'Spokane Washington',
  'Seattle Washington', 'Portland Oregon', 'Sacramento California', 'Fresno California', 'San Diego California', 'Riverside California',
  'Los Angeles California', 'Hartford Connecticut', 'Providence Rhode Island', 'Boston Massachusetts', 'Worcester Massachusetts',
  'Manchester New Hampshire', 'Portland Maine',
];

const pageUrl = id => productPages.find(page => page.id === id)?.url ?? null;

/**
 * Per product: who to look for and who to leave alone, the people involved, what they may be struggling with (to ask about),
 * what may make them look now, what we may say, the next step, the questions that qualify, and how to meet common objections.
 */
export const salesPlaybook = deepFreeze({
  carebase: {
    product: 'carebase', factsKey: 'carebase', name: facts.carebase.name, shortName: 'CareBase',
    territory: 'Pennsylvania only: licensed personal care homes (55 Pa. Code Chapter 2600) and Assisted Living Facilities (Chapter 2800).',
    icp: {
      fits: [
        'A licensed Pennsylvania personal care home (55 Pa. Code Chapter 2600).',
        'A licensed Pennsylvania Assisted Living Facility (55 Pa. Code Chapter 2800).',
        'A single-site operator or a multi-site group with Pennsylvania homes.',
      ],
      strongSignals: [
        'Its own website shows it operates the home or homes (not a listing about it).',
        'It mentions staff training, orientation, annual training hours, medication administration training, or survey readiness.',
        'It is hiring direct care staff, opening, expanding, or has recently changed ownership or administrator.',
        'It runs records on paper, binders, spreadsheets or a training-only system.',
      ],
      disqualifiers: [
        'Not located in Pennsylvania.',
        'Not a personal care home or Assisted Living Facility (for example a skilled nursing facility only, a home health agency, a hospital, a pharmacy or a software vendor).',
        'A directory, listing or referral site, an association, a news article, a government page or a job board, rather than the operator itself.',
        'An existing CareMetric customer or an internal organization.',
      ],
    },
    personas: [
      { role: 'Owner or executive director', cares: 'Survey readiness across every home, staff turnover, time lost to paperwork and a predictable cost per facility.' },
      { role: 'Administrator', cares: 'Staff training kept current, resident records and daily tasks organized, and records ready when a surveyor arrives.' },
      { role: 'Training or compliance lead', cares: 'Assigning required annual training, seeing who is overdue and keeping completion records in one place.' },
    ],
    pains: [
      'Tracking each staff member\'s annual training hours and orientation across binders or spreadsheets.',
      'Pulling records together when a surveyor arrives, or after a plan of correction.',
      'New hires who need orientation and training quickly because of turnover.',
      'Resident records, daily tasks and medication records kept in different places.',
    ],
    triggers: ['An upcoming or recent DHS inspection', 'A plan of correction', 'Hiring or turnover of direct care staff', 'A new administrator', 'Opening or acquiring a home', 'A renewal of a current software contract'],
    valuePoints: [
      'One place for staff training, resident records, daily tasks and survey documentation, built for Pennsylvania personal care homes and Assisted Living Facilities.',
      'Priced per facility with unlimited residents and staff; nobody is counted per person.',
      'Optional eMAR, Workforce, Survey & Compliance and Resident Billing & Payments modules, or training only with CareMetric Train.',
      'Helps a team stay organized, see what needs attention and keep records ready for a surveyor.',
      'A 30-day free trial started online.',
    ],
    nextStep: { label: 'Start a CareBase free trial', url: pageUrl('carebase-signup') },
    pages: ['carebase-signup', 'carebase-pricing', 'carebase-features', 'carebase-how-it-works', 'carebase-training-requirements', 'carebase-survey-guide', 'carebase-faq', 'carebase-about', 'carebase-home'],
    qualifyingQuestions: [
      'How many Pennsylvania homes do you operate, and are they personal care homes, Assisted Living Facilities or both?',
      'How do you track staff training and annual hours today?',
      'Is a DHS inspection or a plan of correction coming up?',
      'Who else would weigh in on choosing a system?',
      'Would you start with training only, or with records and daily tasks as well?',
    ],
    objections: [
      { key: 'price', when: 'Cost or budget.', answer: 'Pricing is per facility with unlimited residents and staff. Quote only the fact sheet: Core, Small Home for fewer than 20 licensed beds, and Train for training only. The Founders Sale is retired. Never offer a percentage off.' },
      { key: 'timing', when: 'Not now, too busy, after the holidays or after an inspection.', answer: 'Acknowledge it, note that the free trial can start whenever suits them, and ask when to check back. Record a dated follow-up instead of pushing.' },
      { key: 'current_system', when: 'They already use another system or a training-only tool.', answer: 'Ask what it leaves out or makes hard (training, records, daily tasks, survey documentation). Never name or criticize another product.' },
      { key: 'switching', when: 'Switching is hard, or staff will not adopt it.', answer: 'Suggest starting with one workflow, such as staff training, during the free trial, and offer help setting up facilities and the staff roster.' },
      { key: 'authority', when: 'They must ask an owner, a partner or a corporate office.', answer: 'Offer a short summary they can forward (who it is for, what it does, the price for their homes, the trial) and ask who else should see it.' },
      { key: 'security', when: 'Security, privacy or HIPAA questions.', answer: 'Do not state certifications. Say the owner will answer security questions personally and set needsOwner.' },
      { key: 'demo', when: 'They ask for a demo, a call or a meeting.', answer: 'CareMetric does not do live demos or sales calls. Offer the written walkthrough instead: the how-it-works page or the guide that shows what they want to see, the 30-day free trial to try it with their own staff and records, and answers to any question by email.' },
      { key: 'fit', when: 'They are not a Pennsylvania personal care home or ALF.', answer: 'Be honest that CareBase is built for Pennsylvania Chapter 2600 and 2800 homes. If they are a home health, hospice or other agency that markets to referral sources, CareMetric Intel may fit instead.' },
    ],
  },
  'caremetric-intel': {
    product: 'caremetric-intel', factsKey: 'intel', name: facts.intel.name, shortName: 'Intel',
    territory: 'United States: home health agencies, hospices, hospitals, nursing homes, personal care and assisted living homes and other organizations that market to referral sources.',
    icp: {
      fits: [
        'A home health agency or a hospice agency with a marketing, business development or community liaison role.',
        'A hospital, nursing home or personal care home that does targeted marketing to referral sources.',
        'An organization with one or more branches that plans territories by county.',
      ],
      strongSignals: [
        'Its own website shows it is a home health or hospice provider (a Medicare-certified agency, service areas or branches).',
        'Its own website shows it is a nursing home or skilled nursing facility that admits patients from hospitals and physicians.',
        'It is hiring marketers, community liaisons or business development staff.',
        'It is opening a branch, entering a new county or expanding service lines.',
        'It mentions referral partners such as physicians, hospitals or facilities.',
        'A CMS record shows it was newly certified or changed ownership in the last year: new agencies and new owners build referral sources from scratch.',
      ],
      disqualifiers: [
        'A directory, listing or referral site, an association, a news article, a government page or a job board, rather than the provider itself.',
        'A software vendor, a staffing agency, a franchise sales page or a consultant rather than a care provider.',
        'An existing CareMetric customer or an internal organization.',
      ],
    },
    personas: [
      { role: 'Owner or administrator', cares: 'Census growth, where to focus a small marketing team, and spend that can be measured.' },
      { role: 'Director of business development or marketing', cares: 'Territory plans, which referral sources to visit, follow-up discipline and recorded referrals.' },
      { role: 'Marketer or community liaison', cares: 'A focused visit list, notes and follow-ups in one place, and less time building lists by hand.' },
    ],
    pains: [
      'Deciding which counties and referral sources deserve a small team\'s time.',
      'Outreach, follow-up and recorded referrals kept in spreadsheets or several tools.',
      'Little visibility for a manager into what marketers did and what came of it.',
      'Building target lists by hand.',
    ],
    triggers: ['Hiring a marketer or liaison', 'Opening a branch or entering a county', 'A census goal or a slow quarter', 'A new director of business development', 'Annual planning'],
    valuePoints: [
      'Targeted marketing, marketing analysis and territory analysis from healthcare and demographic data.',
      'A marketing CRM that keeps outreach, follow-up and the referrals the organization records in one place.',
      'One workspace for the whole marketing job: territory research, focused referral lists, account relationships, planned visits, expenses and recorded results. Email campaigns are one part of it, never the point (fact sheet, "How to present it").',
      'Local, Team and Multi-state plans with monthly or annual billing; the current verified pricing catalog sets the terms.',
      `A ${facts.intel.trialDays}-day free trial on one county, started online.`,
    ],
    nextStep: { label: 'Start a CareMetric Intel free trial', url: pageUrl('intel-home') },
    pages: ['intel-home', 'intel-signup', 'intel-how-it-works', 'intel-county-report', 'intel-pricing', 'intel-resources', 'intel-targeted-marketing', 'intel-territory-analysis', 'intel-referral-measurement', 'intel-manager-playbook'],
    qualifyingQuestions: [
      'Which counties or service areas does your team cover today?',
      'How many marketers or liaisons do you have, and how do they track visits and follow-ups?',
      'Which care settings do you serve: home health, hospice, a nursing home, or more than one?',
      'How do you measure which outreach leads to referrals?',
      'Who else would weigh in on choosing a tool?',
    ],
    objections: [
      { key: 'price', when: 'Cost or budget.', answer: `${intelPriceSummary} Never promise a percentage discount, an introductory year, a later step-up, a fee for another marketer, a lifetime price lock, more referrals or revenue.` },
      { key: 'timing', when: 'Not now or busy.', answer: `Acknowledge it, say the ${facts.intel.trialDays}-day free trial can start whenever suits them, and ask when to check back. Record a dated follow-up.` },
      { key: 'current_system', when: 'They already use a CRM, a spreadsheet or another data tool.', answer: 'Ask what it leaves out (territory analysis, focused lists, recorded referrals in one place). Never name or criticize another product.' },
      { key: 'data_trust', when: 'They ask whether the data shows real referrals.', answer: 'Be precise: Medicare and Census figures are research signals; referrals are what the organization records in Intel. Say "CMS and other datasets". Never say "public data", "publicly available data", "public datasets", or "open data". Intel\'s reports and rankings are built with proprietary formulas. Do not call the datasets themselves proprietary, exclusive, or licensed. In outreach and marketing, never say "estimates" or "labeled estimates". Say the figure is built with our proprietary formulas using CMS data. If they ask where the datasets come from, say they are CMS, NPPES, Census Bureau, and other publishers\' files that CareMetric Intel links and analyzes.' },
      { key: 'authority', when: 'They must ask an owner or a corporate office.', answer: 'Offer a short summary they can forward and ask who else should see it.' },
      { key: 'demo', when: 'They ask for a demo, a call or a meeting.', answer: `CareMetric does not do live demos or sales calls. Offer the written walkthrough instead: the resource or guide that shows what they want to see, the ${facts.intel.trialDays}-day free trial on one county, and answers to any question by email.` },
      { key: 'results', when: 'They ask for proof of results or case studies.', answer: 'There are no approved customer results to share. Suggest the free trial on one county so they can judge it on their own market.' },
      { key: 'integration', when: 'They ask whether Intel connects to their EHR or another system.', answer: 'Be exact: Intel imports referral and admission reports from the EHR as files (an upload, an SFTP folder or email), with saved layouts for common EHR reports. It is not a live connection. Never name an EHR vendor and never imply a live link.' },
      { key: 'security', when: 'They ask about HIPAA, a BAA, security or a contract.', answer: 'Say only that the research uses no patient-level data, that imports drop patient-identifying columns and that notes should never name a patient. Tell them the owner answers security, BAA and contract questions in writing, and hand the conversation to the owner.' },
      // Owner decision 2026-11-23: no card is needed to start the trial. What happens when it ends is stated when the reader asks.
      { key: 'trial_terms', when: 'They ask what the trial needs, whether it needs a card, or what happens when it ends.', answer: 'Answer plainly, from the fact sheet\'s offer: no credit card is needed to start the trial. Adding a card in Billing before the trial ends keeps the plan, which then bills automatically after the trial unless it is canceled, and without a card the trial simply ends. Never say that a card is required to start it.' },
    ],
  },
});

export const playbookProducts = Object.freeze(Object.keys(salesPlaybook));
export const playbookFor = product => salesPlaybook[product] ?? null;

/**
 * The one dated reason a first email goes now (the Nov 24 measurement, docs/AI_WORKFORCE_REVIEW_2026-11-17_TEAM.md: the reader named
 * "nothing says why this matters now" in 17 of 51 first emails, and 7 of 12 live evaluation cases). Code chooses it (reason-now.mjs
 * `reasonNow`: a dated trigger from the account brief, a recent certification or change of ownership on the agency's Medicare record, or a
 * new CMS release for the agency's own kind of care) and gives it to the writer as "reasonNow"; the writer never invents one.
 */
export const reasonNowRule = 'When "reasonNow" is set, say its supported fact once in plain words, then connect it to one practical decision the report or next step can help with. Its "kind" distinguishes an organization event or Medicare news from "crowded", which is county context, not a new event or proof that competition has increased. A month and day are fine when supplied; never a data file\'s year or quarter. Add no other reason. When it is not set, the reason is simply that the report or the next step is ready for them now: never invent news, a deadline or urgency.';

/**
 * What each outreach touch is for. Every touch offers one easy next step; none repeats an earlier one.
 * Touch 1 opens on a likely problem; touch 2 brings a new angle (a useful resource or the current offer); touch 3 closes the loop.
 */
export const sequencePlan = deepFreeze([
  { touch: 1, angle: `Introduce yourself: for CareMetric Intel, the founder's story in one or two sentences, as written on the fact sheet. Then one likely problem for this kind of organization, named in a plain sentence (not a question for them to answer), one sentence on how the product helps, and the free trial as the one next step. Ask for nothing else. No price. ${reasonNowRule}` },
  { touch: 2, angle: 'Bring a different angle from touch 1: one useful free resource page or one concrete capability, and, only if cost is relevant, the product\'s prices exactly as the fact sheet states them (for CareMetric Intel: "Plans start at $99 a month."). Do not repeat touch 1\'s opening. Ask one qualifying question.' },
  { touch: 3, angle: 'A short, polite close-the-loop note: ask whether the topic is a priority this year or whether someone else handles it. Make it easy to say "not now". No new pitch.' },
]);
export const touchAngle = touch => sequencePlan[Math.min(Math.max(Number(touch) || 1, 1), sequencePlan.length) - 1].angle;
/**
 * The three emails to a CareMetric Intel agency (owner decisions 2026-11-15 and 2026-11-17). Each is a marketing email: the writer
 * writes its opening for this one agency, and the email adds, below those words, the sections every agency gets (campaign.mjs): what
 * the software does, the founder's own words, the current offer and the free trial. So these plans ask for the opening only, and tell
 * the writer what the email already says, so nothing is written twice. Until 2026-11-17 the whole email was the writer's letter, and
 * the first one held only the report: the owner read it as something to throw away, with no word on what the software does.
 *
 * `reportTouchAngle` is for an agency whose own report the draft links to; `reviewTouchAngle` for one without its own report, which
 * gets Intel's free county report page instead (2026-11-19: the market review that asked for an agency's name or certification number
 * was retired; the county report is emailed for any state and county and covers every kind of provider located there). Code holds the
 * first email's opening to `shortFormLimits` and to its one link (draft.mjs `shortFormProblem`).
 */
// `firstQuestions`: the first email asks for one thing (the Nov 24 measurement: "it asks the reader for more than one thing" was the reader's
// commonest weakness, 23 of 51), so its opening asks no question: the report, or for a nursing home the trial below the opening, is the ask.
export const shortFormLimits = Object.freeze({ words: 120, questions: 1, firstQuestions: 0 });
const openingOnly = 'You write only the opening of this email, as its first words under the greeting. Below your words the email itself goes on, in words written for this kind of organization, so write none of what it adds.';
const reportOpening = `Open with the chosen "reasonNow". When its kind is "crowded", use the source with the id "county": state its number and what it counts exactly as written, as a fact about the county, without the file or year that follows it in brackets. When another reason was chosen, use that reason instead of adding the county figure as a second opening fact. With no chosen reason, start with the report's usefulness for the agency's supported situation. Never state or hint at the agency's own figure, rank or rating: the reader opens the report to see them. ${reasonNowRule} Ask for one thing only: that the reader open the report. Ask no question for them to answer by reply. Choose one use of the report that fits the agency's supported situation and the brief's likely problem, such as choosing hospitals to research before planning outreach visits. Connect that use to the opening fact; a count or ownership change alone does not explain the value. Brief pains are hypotheses, not facts about the agency. Never claim its referrals have slowed or that the report identifies who sends it patients. Do not fill the opening with a list of report features: the fixed sections below already explain the product.`;
const firstAdds = 'Below your words the email adds, as your own letter: your story as the founder in two sentences, what CareMetric Intel does for this kind of organization in two sentences, and that its data stays private. The free trial comes in the second email.';
const firstLimits = `No other link, no free trial, no price and no story about yourself in your words. Two or three short sentences, about sixty words and never more than ${shortFormLimits.words}, no question and exactly one link.`;
export const reportTouchAngle = `First email, built around the agency's own free market report. ${openingOnly} ${firstAdds} Say that you put together a free market report for this agency, by name, from Medicare data, and put the report link on its own line. Available report information: it compares agencies based in the area and suggests hospitals and clinicians to research. Choose the one part that helps the reader's next decision rather than repeating that whole list. ${reportOpening} ${firstLimits}`;
export const reviewTouchAngle = `First email, built around Intel's free county report, which the reader can get for the county the agency serves. ${openingOnly} ${firstAdds} Say that a free report on the county, built from Medicare and Census data, is one step away: the reader chooses the state and county and the report is emailed as a PDF. Available report information: the hospitals the county's residents use and the providers of every kind located there. Choose the one part that helps the reader's next decision, and put the county report page's link on its own line. Never call it the agency's own report: the reader asks for it with only a state, a county and an email address. ${reportOpening} ${firstLimits}`;

/**
 * The second email, four days after the report. Its sections show a week of the work in the software, founding member pricing and the
 * free trial, with the report's link again. Where Intel tells the Hub whether the report was opened (views.mjs, 2026-11-16),
 * `viewedTouchAngle` follows an open and `unviewedTouchAngle` everything else; `reviewFollowupAngle` follows a first email that pointed
 * to the free county report page. Never say or hint that you know whether it was opened. The trial is offered without its card terms
 * (owner direction 2026-11-17, facts.mjs `trialMention`).
 */
const secondAdds = `Below your words the email adds, as your own letter: one or two more things CareMetric Intel does for this kind of organization, the ${facts.intel.trialDays}-day free trial's link, the published plan prices, and the report's link. Write two or three sentences and end with one qualifying question. No link in your words, and nothing about the credit card or billing.`;
export const viewedTouchAngle = `Second outreach step for an agency with a market report. Do not say or hint that you know whether anyone received or opened it. ${openingOnly} ${secondAdds} Explain the practical value of a market report: it shows where they stand, and the next step is deciding who the team visits each week. Write a self-contained opening and do not tell your story.`;
export const unviewedTouchAngle = `Second outreach step for an agency with a market report. Do not say or hint that you know whether anyone received or opened it. ${openingOnly} ${secondAdds} Use a subject suited to this step and a complementary angle when prior planned focus is available: lead with one part of the report (hospitals the county's residents use, clinicians to research, or agencies based in the area) and what a marketing team does with that information. Write a self-contained opening.`;
export const reviewFollowupAngle = `Second outreach step for an agency with Intel's free county report. Do not imply it was offered to this recipient before. ${openingOnly} ${secondAdds} Use a subject suited to this step and a complementary angle when prior planned focus is available: one concrete thing a marketing team does with a county report (plan visits around the hospitals the county's residents use or get to know the providers located there). Write a self-contained opening.`;
/**
 * The three emails to a nursing home (owner direction 2026-11-17: every email is written for the reader's own kind of business, and
 * none is a plain letter). An agency's own market report covers home health and hospice agencies only, so a nursing home's emails carry none:
 * its emails open on its own work, admissions from hospitals, and the email's sections say what Intel does for a nursing home
 * (campaign.mjs). Never home health or hospice rankings: a nursing home does not compete with them.
 */
const nursingHomeOnly = 'This is a nursing home: write about its own work, bringing in patients from hospitals and filling beds. Never mention a market report, home health or hospice agencies, or how any of them rank.';
const nursingHomeLimits = `No link in your words, no free trial, no price and no story about yourself. Two or three sentences, never more than ${shortFormLimits.words} words, and at most one question.`;
// The first email to a nursing home asks for one thing: the trial its sections offer. Its opening asks no question.
const nursingHomeFirstLimits = `No link in your words, no free trial, no price and no story about yourself. Two or three short sentences, about sixty words and never more than ${shortFormLimits.words}, and no question: the free trial below your words is the one thing this email asks for.`;
export const nursingHomeAngles = Object.freeze([
  `First email to a nursing home. ${openingOnly} Below your words the email adds, as your own letter: your story as the founder in two sentences, what CareMetric Intel does for a nursing home, that its data stays private, and the ${facts.intel.trialDays}-day free trial with its link. ${nursingHomeOnly} Open with one specific, true sentence about the nursing home or its county: when a source with the id "county" gives a figure about the county, state its number and what it counts exactly as written, as a fact about the county, without the file or year that follows it in brackets. Then say in one plain sentence why you are writing to a nursing home like this one: its admissions depend on the hospitals that send it patients. Leave what CareMetric Intel does to the letter below your words. ${reasonNowRule} When "brief" gives a pain, you may name it in a plain sentence, never as a question. ${nursingHomeFirstLimits}`,
  `Second email to a nursing home. ${openingOnly} Below your words the email adds, as your own letter: one or two more things CareMetric Intel does for a nursing home, the ${facts.intel.trialDays}-day free trial with its link and the published plan prices. ${nursingHomeOnly} Use a subject suited to this step and a complementary angle when prior planned focus is available: one concrete thing an admissions or marketing team decides each week (which hospitals to visit, and who to see there). Write two or three sentences and end with one qualifying question. Write a self-contained opening and do not tell your story. No link in your words, and nothing about the credit card or billing.`,
  `Third and last email to a nursing home: a short close. ${openingOnly} The email adds: one line on what CareMetric Intel does for a nursing home, and the ${facts.intel.trialDays}-day free trial's link. ${nursingHomeOnly} Write two or three sentences, about fifty words: make a low-pressure close without referring to earlier contact, and say that if someone else handles admissions or marketing there they can forward this, or reply saying who. Make it easy to say "not now". No link in your words, no new pitch and no question.`,
]);
/** The third and last email to a CareMetric Intel agency: a short close that leaves the report with them. */
export const reportCloseAngle = `Third and last email: a short close. ${openingOnly} The email adds: one line on what CareMetric Intel does, the report's link and a link to the ${facts.intel.trialDays}-day free trial. Write two or three sentences, about fifty words: make a low-pressure close without referring to earlier contact, and say that if someone else handles marketing there they can forward this, or reply saying who, so the report reaches the right person. Make it easy to say "not now". No link in your words, no new pitch and no question.`;

// Residential, mixed and unknown settings receive the county report, not an own-agency Medicare report.
export const countyReportAngles=Object.freeze([
  `First outreach step for an organization, built around Intel's free county report. ${openingOnly} ${firstAdds} Explain that the reader chooses a state and county and receives the report by email as a PDF. Describe available county population and provider information without implying Medicare measures or verified state licensing coverage for the recipient. Put the county report page's link on its own line. Use one supported fact about the organization only if available. ${reasonNowRule} ${firstLimits}`,
  `Second outreach step for an organization with Intel's free county report. ${openingOnly} ${secondAdds} Use a relevant practical outreach or market-research feature for its confirmed care setting. Do not assume the recipient was sent a report or email before. Choose a complementary feature when prior planned focus is available; keep the opening self-contained.`,
  `Third outreach step: a low-pressure close. ${openingOnly} The email adds one line on what CareMetric Intel does, the county report's link and the ${facts.intel.trialDays}-day free trial link. Write two or three sentences, no question and no link in your words. Do not refer to prior contact. The reader can forward this to the colleague who handles outreach or reply if useful.`,
]);

/**
 * Follow-ups to a person who asked for something on the website (a county report, a savings model, a newsletter or a contact form). A county
 * report is emailed to whoever asks for it (2026-11-19), so a follow-up never sends them to a page to enter more to get a report.
 */
const alreadyHave = 'If they asked for a county report, it was already emailed to them: never send them to a page to ask for it again or to enter anything more to get a report.';
export const inboundSequence = deepFreeze([
  { touch: 1, angle: `They asked for it: thank them in one sentence for requesting what "lead" names, say what one part of it usually means for an organization like theirs, and offer the free trial as the way to see the rest for their own territory. ${alreadyHave} Warm and short. Do not tell the founder's story at length: one sentence at most.` },
  { touch: 2, angle: `A week later: one concrete thing they could do with the product that follows from what they asked for, and one useful page from "links". ${alreadyHave} Ask one simple question about what they are working on.` },
  { touch: 3, angle: 'A short, polite last note: ask whether this is a priority this year or whether someone else handles it. Make it easy to say "not now". No new pitch.' },
]);
export const inboundAngle = touch => inboundSequence[Math.min(Math.max(Number(touch) || 1, 1), inboundSequence.length) - 1].angle;
/** The one re-ask (private.growth_reengage), months after "not now" or a silent sequence, or soon after an ownership change. */
export const reaskAngle = 'One brief, friendly check-in, months after the last message. Acknowledge the time that has passed in a few words, mention one thing that is new or relevant (a change the sources show, or the free trial still being there), and ask whether now is a better time. Three or four sentences. Easy to ignore, no pressure, and never a reproach for not answering.';
/** Intel re-asks are organization-level; the current recipient may have no confirmed previous message. */
export const intelReaskAngle = 'One brief, friendly, self-contained check-in. Mention one thing that is relevant now (a verified change in the sources or the available free trial), and ask whether the topic is a priority now. Three or four sentences. Easy to ignore, no pressure. Do not assume prior contact, an earlier offer, a response or a lapse of time since a previous email.';
/** What a message may lead with when the product policy runs experiments (draft.mjs arms): one part of the product, chosen per organization. */
export const experimentAngles = deepFreeze({
  // The last three come from the Intel marketing playbook (docs/INTEL_MARKETING_PLAYBOOK.md, owner request 2026-11-14): visit
  // preparation, the hospital outcomes packet and catching a slipping referral source. Expenses never lead (owner direction 2026-11-14).
  'caremetric-intel': ['referral_sources', 'territory', 'competitors', 'visit_prep', 'hospital_outcomes', 'slipping_sources'],
  carebase: ['staff_training', 'survey_ready', 'daily_records'],
});

/** How the Account Manager and the Sales Executive handle each customer-success moment. */
export const lifecyclePlays = deepFreeze({
  onboarding: 'Welcome them, ask what outcome would make the product worth keeping, and point to the guide for the single first setup step that leads to it.',
  activation: 'They have not reached first value yet. Name the one setup step that is usually missing, point to its guide, and ask what is in the way.',
  trial: 'Before the trial ends: recap the goal they named, ask what is left to decide, and say what happens when it ends exactly as the fact sheet states for this product (for CareMetric Intel: a card added in Billing before the trial ends keeps the plan, which then bills automatically unless they cancel, and without a card the trial simply ends). The Founders Sale is retired: never offer a percentage off on CareBase, Train, or CareMetric Intel. For CareMetric Intel, quote the permanent plan prices on the fact sheet and never offer an introductory year, a later step-up, or a fee for another marketer. Never pressure and never invent an extension.',
  adoption: 'Use has stalled. Ask whether the workflow still fits and what is in the way, and point to the guide for one specific step.',
  renewal: 'Ahead of renewal, recap the goals they set, ask what is working and what is not, and invite open questions.',
  support: 'An open support issue comes first: acknowledge it and say the team is working with them on it. No sales or upgrade talk.',
  recovery: 'They asked to cancel. Ask what led to it and whether anything would change their mind. No pressure and no invented offers.',
  expansion: 'They mentioned an additional need. Ask about it and connect it to one relevant module or plan from the fact sheet.',
  outreach: 'Introduce the product to a prospect who has not replied yet, following the touch plan.',
});
export const lifecyclePlay = kind => lifecyclePlays[kind] ?? lifecyclePlays.outreach;

/**
 * A prospect who replied with interest or a question, was answered by email and has not written since (Settings → Customer growth →
 * Follow up when a prospect who replied goes quiet; review 2026-11-17): step 1 four days after the answer, step 2 five days later.
 */
export const quietPlays = deepFreeze({
  1: 'They replied with interest or a question, we answered by email, and they have not written since. Write one short, friendly note: ask whether our answer covered what they needed and what is still open, and give the one self-serve next step from the fact sheet. Do not repeat the answer, do not pressure, and never say you noticed anything they did or did not do.',
  2: 'A last short note after our earlier follow-up went unanswered: say you will leave it there unless they reply, and give the one self-serve next step from the fact sheet. No pressure, no new claims, and never say you noticed anything they did or did not do.',
});

/**
 * Who a message about `product` comes from: the product team's sign-off and the product's website. Prospect outreach (`purpose`
 * 'marketing') is the founder's own letter (owner direction 2026-11-12), so it is signed with the founder's name and title instead.
 */
export function senderFor(product, purpose = null) {
  const book = salesPlaybook[product];
  const fact = book ? facts[book.factsKey] : null;
  const signer = purpose === 'marketing' ? founder.signOff : null;
  if (!fact) return { team: 'The CareMetric team', ...(signer ? { signer } : {}), site: null };
  return { team: `The ${fact.name} team`, ...(signer ? { signer } : {}), site: { label: fact.site.replace(/^https:\/\/(?:www\.)?/, '').replace(/\/$/, ''), url: fact.site } };
}

/** The pages a message about `product` may link to (that product's own pages from the fact sheet), plus nothing else. */
export function linkablePages(product) {
  const book = salesPlaybook[product];
  if (!book) return [];
  return book.pages.map(id => productPages.find(page => page.id === id)).filter(Boolean);
}

/**
 * The search queries for a product's discovery on a given day. Each day takes the next `discoveryQueriesPerDay` steps of the product's
 * segment-by-place grid, so discovery keeps finding new organizations instead of rereading the same results, and no query is repeated
 * until the whole grid has been searched. Each time the grid has been walked once, the next pass reads the next page of every search
 * (`offset`), so a second pass still finds organizations the first did not. CareBase stays inside Pennsylvania.
 */
const discoveryGrid = deepFreeze({
  carebase: { segments: ['"personal care home"', '"assisted living facility"', '"personal care home" administrator', '"assisted living" personal care home'], places: pennsylvania },
  // Nursing homes are a primary audience too (owner decision 2026-11-16): their searches sit between the agencies' ones, so they come up
  // within the pass rather than after every agency search. A pass searches one segment in every place before the next.
  'caremetric-intel': {
    segments: ['"home health agency"', '"skilled nursing facility" admissions', '"hospice agency"', '"home health and hospice"', '"nursing and rehabilitation center"',
      'hospice "community liaison"', '"home health" "service area" Medicare certified', 'hospice "serving" counties referrals'],
    places: intelMarkets,
  },
});

// Shared bounded classification; a previous model brief is not evidence of identity.
export const prospectKind = legacyIntelSetting;
export const intelSetting = args => prospectKind(args)==='nursing_home'?'nursing_home':null;
export const kindLabels=Object.freeze(Object.fromEntries(legacyIntelKinds.filter(kind=>kind!=='excluded').map(kind=>[kind,legacyIntelLabel(kind)])));
/** The places a product's discovery searches ("Cleveland Ohio"), in grid order: where a web-found prospect was most likely found. */
export const discoveryPlaces = product => [...(discoveryGrid[product]?.places ?? [])];
/** Searches per product per day. Each is one call to the search provider; the daily discovery run paces them a second apart. */
export const discoveryQueriesPerDay = 6;
/** Result pages a search provider serves for one query (the first and the four after it). */
export const discoveryPages = 5;
const discoveryStartDay = Math.floor(Date.parse('2026-11-12') / 86_400_000);
const dayNumber = instant => Math.floor(Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(instant)) / 86_400_000);
export const discoveryQueryCount = product => (discoveryGrid[product] ? discoveryGrid[product].segments.length * discoveryGrid[product].places.length : 0);
/** The day's searches for `product`: `{ query, offset }` each, `count` of them (never more than the grid holds). */
export function discoveryQueries(product, instant = new Date(), count = discoveryQueriesPerDay) {
  const grid = discoveryGrid[product];
  if (!grid) return [];
  const size = grid.segments.length * grid.places.length;
  const each = Math.min(Math.max(Math.trunc(count) || 1, 1), size);
  // Counted from the day several searches a day began, so the first pass over the grid reads the first page of results.
  const first = (dayNumber(instant) - discoveryStartDay) * each;
  return Array.from({ length: each }, (_, index) => {
    const position = first + index;
    const step = ((position % size) + size) % size;
    const pass = Math.floor(position / size);
    // Places change with every search; the segment moves on once every place has been searched with the current one.
    return { query: `${grid.segments[Math.floor(step / grid.places.length)]} ${grid.places[step % grid.places.length]}`, offset: pass < 0 ? 0 : pass % discoveryPages };
  });
}
/** The first search of the day (the guardrail check and older callers read one query a day). */
export function discoveryQuery(product, instant = new Date()) {
  return discoveryQueries(product, instant)[0]?.query ?? null;
}

/**
 * Hosts that are never an operator to sell to: directories, review and listing sites, provider-number and company-data lookups, social
 * networks, job boards, encyclopedias and government or school sites. Discovery drops them, so the contact finder never emails a
 * directory's info@ address. A host whose own name says it is a directory or a listing is dropped as well.
 */
const notOperators = [
  'aplaceformom.com', 'caring.com', 'seniorly.com', 'seniorliving.org', 'seniorhousingnet.com', 'senioradvisor.com', 'assistedliving.org',
  'assistedlivingfacilities.org', 'payingforseniorcare.com', 'carelistings.com', 'careforth.com', 'agingcare.com', 'medicare.gov', 'yelp.com',
  'yellowpages.com', 'facebook.com', 'linkedin.com', 'instagram.com', 'twitter.com', 'x.com', 'youtube.com', 'indeed.com', 'glassdoor.com',
  'ziprecruiter.com', 'monster.com', 'simplyhired.com', 'wikipedia.org', 'mapquest.com', 'bbb.org', 'healthgrades.com', 'usnews.com',
  'homehealthcareagencies.com', 'hospicedirectory.org', 'carecompare.com', 'nursinghomesite.com', 'zillow.com', 'reddit.com', 'quora.com',
  // Seen in production discovery (2026-11-08 to 2026-11-11): each was recorded as a prospect and scored as a directory.
  'causeiq.com', 'senioradvice.com', 'medicarelist.com', 'homecareatlas.com', 'newlifestyles.com',
  // Senior-care and home-care marketplaces and listing sites.
  'care.com', 'seniorcare.com', 'retirementliving.com', 'seniorguidance.org', 'seniorhomes.com', 'seniorlivingguide.com', 'seniorcareauthority.com',
  'assistedlivingmagazine.com', 'assistedlivingnearme.net', 'homecare.com', 'homecarepulse.com', 'bestcompany.com', 'consumeraffairs.com',
  'trustpilot.com', 'birdeye.com', 'angi.com', 'thumbtack.com', 'nextdoor.com', 'hospiceanalytics.com', 'nationalhospicelocator.com',
  'homehealthcompare.com', 'medicare.org', 'medicareadvantage.com', 'healthcarecomps.com', 'definitivehc.com', 'hospicecompare.com',
  // Provider-number (NPI) lookups and health-provider directories.
  'npidb.org', 'npino.com', 'npiprofile.com', 'opennpi.com', 'npi.io', 'hipaaspace.com', 'healthcare4ppl.com', 'healthcare6.com', 'providerwire.com',
  'doximity.com', 'vitals.com', 'webmd.com', 'zocdoc.com', 'sharecare.com', 'ratemds.com', 'wellness.com', 'findatopdoc.com', 'carepathways.com',
  // Company-data, contact-data and nonprofit lookups.
  'dnb.com', 'zoominfo.com', 'crunchbase.com', 'bloomberg.com', 'manta.com', 'chamberofcommerce.com', 'opencorporates.com', 'bizapedia.com',
  'buzzfile.com', 'rocketreach.co', 'apollo.io', 'signalhire.com', 'lusha.com', 'leadiq.com', 'datanyze.com', 'owler.com', 'pitchbook.com',
  'propublica.org', 'guidestar.org', 'candid.org', 'charitynavigator.org', 'greatnonprofits.org', 'cylex.us.com', 'hotfrog.com', 'superpages.com',
  'whitepages.com', 'local.com', 'foursquare.com', 'tripadvisor.com',
  // Trade associations and trade press: about providers, never one.
  'nahc.org', 'nhpco.org', 'allianceforcareathome.org', 'leadingage.org', 'ahcancal.org', 'argentum.org', 'homehealthcarenews.com',
  'hospicenews.com', 'mcknights.com', 'mcknightshomecare.com', 'mcknightsseniorliving.com', 'seniorhousingnews.com', 'skillednursingnews.com',
  'beckershospitalreview.com', 'fiercehealthcare.com', 'modernhealthcare.com', 'kff.org', 'aarp.org',
  // Social, search, app-store, recruiting and publishing platforms.
  'tiktok.com', 'pinterest.com', 'threads.net', 'google.com', 'bing.com', 'apple.com', 'amazon.com', 'medium.com', 'substack.com', 'wordpress.com',
  'blogspot.com', 'wixsite.com', 'careerbuilder.com', 'salary.com', 'snagajob.com', 'jooble.org', 'talent.com', 'lensa.com', 'vivian.com',
  'myworkdayjobs.com', 'icims.com', 'greenhouse.io', 'lever.co', 'paylocity.com', 'adp.com', 'prnewswire.com', 'businesswire.com', 'globenewswire.com',
  'issuu.com', 'scribd.com', 'slideshare.net', 'eventbrite.com', 'gofundme.com', 'legacy.com', 'dignitymemorial.com',
];
// A host that names itself a directory, a listing, a review or a jobs site (seniorcaredirectory.example, hospicereviews.example).
const directoryName = /(?:^|[.-])(?:directory|directories|listings?|reviews?|ratings|jobs|careers)(?:[.-]|$)|(?:directory|listings|reviews)\.[a-z]{2,}$/;
export function operatorHost(host) {
  const value = String(host ?? '').toLowerCase().replace(/^www\./, '');
  if (!value || /\.(?:gov|edu|mil)$/.test(value) || /\.(?:gov|edu)\.[a-z]{2}$/.test(value) || /(?:^|\.)(?:pa\.us|state\.[a-z]{2}\.us)$/.test(value)) return false;
  if (directoryName.test(value)) return false;
  return !notOperators.some(blocked => value === blocked || value.endsWith(`.${blocked}`));
}

/**
 * Job boards and news sites where a dated fact about an employer is published ('jobs' or 'news'), or null. They are never a prospect
 * (operatorHost refuses them), but "is hiring a community liaison" or "opened a Bucks County office" there is a trigger about the
 * organization that posted it (deep-research.mjs keeps such a fact only when it names the organization and is recent).
 */
const jobHosts = ['indeed.com', 'glassdoor.com', 'ziprecruiter.com', 'monster.com', 'simplyhired.com', 'careerbuilder.com', 'snagajob.com', 'jooble.org',
  'talent.com', 'lensa.com', 'vivian.com', 'myworkdayjobs.com', 'icims.com', 'greenhouse.io', 'lever.co', 'paylocity.com', 'workforcenow.adp.com',
  'recruiting.paylocity.com', 'applytojob.com', 'jobs.lever.co', 'hiringthing.com', 'workable.com', 'bamboohr.com', 'ultipro.com', 'dayforcehcm.com'];
const newsHosts = ['prnewswire.com', 'businesswire.com', 'globenewswire.com', 'homehealthcarenews.com', 'hospicenews.com', 'mcknightshomecare.com',
  'mcknights.com', 'beckershospitalreview.com', 'fiercehealthcare.com', 'modernhealthcare.com', 'bizjournals.com', 'patch.com'];
export function triggerHost(host) {
  const value = String(host ?? '').toLowerCase().replace(/^www\./, '');
  const on = list => list.some(listed => value === listed || value.endsWith(`.${listed}`));
  if (on(jobHosts) || /(?:^|[.-])(?:jobs|careers)(?:[.-]|$)/.test(value)) return 'jobs';
  if (on(newsHosts)) return 'news';
  return null;
}

/** The playbook as the model reads it: constant text, cached with the system prompt. */
export function playbookText(only = null) {
  const lines = [`CareMetric sales playbook (version ${playbookVersion}). Method only: every fact you state still comes from the fact sheet.`, sellingPrinciple];
  for (const book of Object.values(salesPlaybook)) {
    if (only && book.product !== only) continue;
    lines.push('', `${book.name}`, `Territory: ${book.territory}`,
      'Good fit:', ...book.icp.fits.map(line => `- ${line}`),
      'Strong signals:', ...book.icp.strongSignals.map(line => `- ${line}`),
      'Not a fit:', ...book.icp.disqualifiers.map(line => `- ${line}`),
      'People involved:', ...book.personas.map(persona => `- ${persona.role}: ${persona.cares}`),
      'Likely problems (ask, never assert):', ...book.pains.map(line => `- ${line}`),
      'Buying triggers (ask, never assert):', ...book.triggers.map(line => `- ${line}`),
      'What we may say:', ...book.valuePoints.map(line => `- ${line}`),
      `Next step: ${book.nextStep.label} (${book.nextStep.url}).`,
      'Qualifying questions (ask at most one per message):', ...book.qualifyingQuestions.map(line => `- ${line}`),
      'Objections:', ...book.objections.map(item => `- ${item.key} (${item.when}) ${item.answer}`));
  }
  lines.push('', 'Outreach touches:', ...sequencePlan.map(step => `- Touch ${step.touch}: ${step.angle}`));
  lines.push('', 'Customer moments:', ...Object.entries(lifecyclePlays).map(([kind, play]) => `- ${kind}: ${play}`));
  return lines.join('\n');
}
