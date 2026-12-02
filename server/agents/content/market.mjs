/**
 * The reader's world: how patients and residents reach each kind of provider, who the reader is in each role and what they are judged
 * on, and what shapes their year. Every writer reads it at the end of the fact sheet (facts.mjs `factSheetText`), so the Marketing
 * Manager, the Sales Executive, the Social Media Manager, the Creative Director and the Content Marketer all work from it.
 *
 * Why it exists (workforce review, December 2, 2026; docs/AI_WORKFORCE_REVIEW_2026-12-02.md): the fact sheet and the catalogs describe
 * the products in depth, and what each care setting can do with them, and said almost nothing about the reader's own work. Nothing a
 * model was shown named an admissions director or a clinical liaison, said how a referral reaches a provider, or said what a reader in
 * each role is judged on. The opening questions by role come from section 9 of docs/INTEL_MARKETING_PLAYBOOK.md, which no model reads
 * because it names competitors; nothing here does.
 *
 * It is background, never a source of claims, and three things about its wording are deliberate:
 * - No number, date or price. The checks let a writer state the numbers that the fact sheet's text contains (validate.mjs
 *   `sheet().numbers`), so a figure written here would become one a writer may quote.
 * - No guarantee, superlative, certification or outcome wording. A creative may make such a claim only when the fact source contains
 *   it (creative/compliance.mjs `factSource`), and this text is part of that source.
 * - No competitor's name, and no billing, legal or compliance advice.
 * market.test.mjs holds it to all three.
 *
 * The owner manages a home health and hospice company and knows this better than any of it. The owner approved it on December 2, 2026
 * (docs/GTM_FACTS.md, "Owner confirmation"), and every line stays the owner's to correct. To change what the team knows about its
 * readers, edit this file and its copy in docs/GTM_FACTS.md; the prompts are rebuilt from it at start.
 */

/** How this background may be used. Printed first, so the rest is read in its light. */
export const readersWorldUse = 'This part is about the industry, not about CareMetric and not about any one reader. Use it to choose the problem, the feature and the words that fit the reader\'s role and care setting, and to ask a question they would recognize from their own week. Never state any of it as a fact about the reader\'s own organization. Never explain Medicare payment, a regulation or a quality program to a provider, who knows it better than we do, and give no billing, legal or compliance advice. It adds no claim, number or date you may state: those still come from the fact sheet above, the product\'s catalog and the request\'s own sources, and from nowhere else.';

/** How patients and residents reach each kind of provider. */
export const referralPaths = Object.freeze([
  'Home health agencies: a physician or another allowed practitioner orders and certifies the care, so patients arrive through hospital case managers and discharge planners, physician practices, and nursing and rehabilitation facilities at discharge, and from assisted living and personal care homes. The patient chooses the agency and the hospital offers a list, so an agency grows by being known and trusted by the people who work from that list and by the physicians who certify. How fast an agency answers a referral and starts care is a common reason a source keeps sending or stops.',
  'Hospices: referrals come from hospitals, physician practices (primary care, oncology, cardiology, pulmonology, hospitalists and palliative care teams), nursing homes, assisted living and personal care homes, home health agencies and families. Patients are often referred late in an illness, and a hospice works to be called earlier. The relationships are with physicians, discharge planners, and the administrators and directors of nursing of facilities.',
  'Nursing homes and skilled nursing facilities: short-stay patients come mostly from hospital discharges, and long-stay residents through families, physicians and other facilities. Many hospitals and health plans keep a short list of the facilities they prefer and watch readmissions and published quality ratings. The admissions director and a clinical liaison work with the hospital\'s case managers, and a fast answer on a referral often decides where the patient goes.',
  'Assisted living, personal care homes and memory care: the resident and the family choose, often an adult son or daughter. Inquiries come from families, hospital and rehabilitation discharge planners, physicians, home health and hospice staff, senior placement advisors and the community around the home. The community is judged on occupancy and move-ins.',
  'Every other setting (a hospital, a physician practice, a medical equipment supplier, a rehabilitation or long-term care hospital) has its own path. When you are not sure, ask how new patients reach them today rather than assume.',
]);

/** Who the reader is, what they are judged on, and a question each would recognize. */
export const readerRoles = Object.freeze([
  'Owner, administrator or executive director: census or occupancy, growth without adding staff, where a small marketing team spends its time, what the marketing program costs, and what competitors are doing. They are short on time and want to see that the work led to admissions. A question they recognize: do they know which competitors are winning referrals in their counties?',
  'Director of business development, or of sales and marketing: the territory plan, which accounts each marketer owns, goals and coverage, coaching, expense approval and the report they bring to leadership. A question they recognize: how do they decide which physicians and facilities their marketers call on this month?',
  'Marketer, community liaison, account executive or clinical liaison: the day\'s visit list and route, a reason for each stop, knowing a source before walking in, writing the visit up quickly from a phone, and follow-ups that do not slip. They are judged on the referrals and admissions that come from their accounts. A question they recognize: how long does it take to write up a day of visits?',
  'Admissions director (nursing homes, assisted living and personal care homes): answering referrals and inquiries fast, open beds, the hospital relationships that fill the building, and turning inquiries into move-ins. A question they recognize: which hospitals and discharge planners send them the most, and which have gone quiet?',
  'Growth or strategy lead: which counties and service lines deserve more of the team\'s time next year, and where a new location would find demand. A question they recognize: which counties deserve more of the team\'s time next year?',
  'Clinical leaders (a director of nursing, a clinical director): rarely the buyer of marketing software. They care that referrals are appropriate and that the team can staff them. If one answers, be useful, and ask who leads outreach.',
]);

/** The reader's own words, to be used the way they use them. */
export const readerWords = 'Their words: referral sources, referrals, admissions, census, start of care, discharge planner, case manager, liaison, account, territory, payer mix, occupancy, move-ins, length of stay. Use them as they do, and prefer them to marketing words.';

/** What shapes the reader's year: context for timing and relevance. */
export const readerPressures = Object.freeze([
  'Medicare sets each setting\'s payment rates once a year in a final rule: home health for the calendar year, hospice and nursing homes for the fiscal year that begins in October. Leaders look again at budgets and census goals when a rule comes out.',
  'Medicare publishes quality ratings for home health agencies, hospices and nursing homes on Care Compare, where families and referral sources can see them. Part of what Medicare pays home health agencies and nursing homes depends on quality measures.',
  'A large share of Medicare patients are in Medicare Advantage plans, which authorize care and contract with the providers they choose. Medicare fee-for-service data does not show those patients, which is why a figure always says which population it covers.',
  'Staffing limits what a provider can accept, and turning a referral away costs a relationship. So the goal is rarely just more referrals: it is the right referrals, from sources worth the visits.',
  'Many organizations plan the coming year between November and January. A new marketer or liaison, a new director of business development, a new location or service line, a slow quarter, a lost referral source or a change of ownership are the moments a team rethinks where it calls.',
]);

/** How a writer applies the reader's role. */
export const readerRules = Object.freeze([
  'When the request says who the reader is (a role or a title), write to that role\'s concerns. When it does not, write to the owner or administrator.',
  'One reader, one problem they would recognize, and the one feature from the catalog that answers it, in their words.',
  'Never make up the reader\'s own numbers, sources or results. Ask.',
]);

/** The background as the model reads it, after the fact sheet. A constant: nothing per request. */
export function readersWorldText() {
  return [
    'The reader\'s world (background for every writer).',
    readersWorldUse,
    '', 'How patients and residents reach each kind of provider:', ...referralPaths.map(line => `- ${line}`),
    '', 'Who the reader is, and what they are judged on:', ...readerRoles.map(line => `- ${line}`),
    readerWords,
    '', 'What shapes their year (context for timing and relevance, never something to explain to them):', ...readerPressures.map(line => `- ${line}`),
    '', 'How to use the reader\'s role:', ...readerRules.map(line => `- ${line}`),
  ].join('\n');
}
