/**
 * Everything the code decides about a model's draft. The model is asked for one structured article (prompt.mjs); this module
 * decides whether it may be offered to the owner at all, and builds the exact article that is previewed and, once the owner
 * approves it, published. A draft that fails a check proposes nothing: the task records the names of the checks it failed,
 * never the draft.
 *
 * The checks are blunt on purpose. A false rejection costs one week's article; a missed bad claim would be published under
 * CareMetric's name. Passing them publishes nothing either: the owner still reads and approves the whole article.
 *
 * - Terms are rewritten where the meaning is plain: Assisted Living Residence and ALR become Assisted Living Facility and
 *   ALF, an auditor (or a DHS audit) becomes a surveyor (an inspection). An auditor of some other kind (a financial auditor)
 *   cannot be rewritten and rejects the draft.
 * - Rejected: lengths and shapes outside the limits below; a citation that is not an https address on an allowed host or
 *   not one of the curated official sources; a link of any other kind; HTML, images or tables; a price, percentage or
 *   number-with-a-unit that neither the fact sheet nor the topic's facts state; a guarantee; a legal or compliance
 *   assurance; a certification; voice or phone AI; a call or demo as a step; a named competitor; "prove" or "proof" about
 *   CareBase; personal or health information, an email address or a phone number; a claim to be an AI.
 */
import { screenIdentifiers } from '../concierge/screen.mjs';
import { phoneNumber } from '../concierge/redact.mjs';
import {
  allowedAmounts, allowedHost, allowedPercents, articleHomeUrl, articleUrl, factSheetText, factsRevision, intelOfferMismatch, legalDisclaimer, officialSources, productBySlug, productPage,
  productPages, products, servedElsewhere,
} from './facts.mjs';
import { linkTags, tagLinks, untaggedUrl } from '../links.mjs';

export const limits = Object.freeze({
  title: [20, 90], slug: [10, 80], description: [70, 160], summary: [80, 320], outlineItems: [3, 8], outlineItem: [3, 100],
  body: [1200, 4200], sections: [3, 8], faqItems: [2, 4], question: [10, 150], answer: [30, 450], links: [1, 3], citations: [0, 4],
  preview: 6000,
});

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const productSlugs = { carebase: products.carebase.slug, intel: products.intel.slug, advisors: products.advisors.slug };

// ---- Vocabulary -------------------------------------------------------------------------------------------------------------------

/** "Facility" in the case the original word was written in. */
const matchCase = (original, replacement) => {
  if (original === original.toUpperCase()) return replacement.toUpperCase();
  if (original === original.toLowerCase()) return replacement.toLowerCase();
  return replacement.replace(/\b[a-z]/g, letter => letter.toUpperCase());
};
const otherAuditors = /\b(?:financial|internal|external|independent|outside|cpa|certified public|billing|medicare|medicaid|insurance|payer|tax|it|security|soc ?2?|third[- ]party|compliance)\s+auditors?\b/i;
const rewrites = [
  [/\bassisted living residences\b/gi, match => matchCase(match, 'assisted living facilities')],
  [/\bassisted living residence\b/gi, match => matchCase(match, 'assisted living facility')],
  [/\bALRs\b/g, () => 'ALFs'], [/\bALR\b/g, () => 'ALF'],
  [/\b(DHS|state|licensing|department|state's|department's|regulatory)\s+audits\b/gi, (_, who) => `${who} inspections`],
  [/\b(DHS|state|licensing|department|state's|department's|regulatory)\s+audit\b/gi, (_, who) => `${who} inspection`],
  [/\b(an) auditor\b/gi, (_, article) => `${article[0]} surveyor`],
  [/\bauditors\b/gi, match => matchCase(match, 'surveyors')], [/\bauditor\b/gi, match => matchCase(match, 'surveyor')],
];

/** Rewrites the fixed vocabulary. `ambiguous` is true when an auditor of some other kind appears, which no rewrite can fix. */
export function normalizeTerms(value) {
  let text = String(value ?? '');
  const ambiguous = otherAuditors.test(text);
  let count = 0;
  for (const [pattern, replace] of rewrites) text = text.replace(pattern, (...match) => { count += 1; return replace(...match); });
  return { text, rewrites: count, ambiguous };
}

/** Words that must never survive into published text (anything normalizeTerms could not fix). */
const forbiddenTerms = /\bALRs?\b|\bassisted living residences?\b|\bauditors?\b/i;

// ---- Numbers ------------------------------------------------------------------------------------------------------------------------

const unitFamilies = [
  ['minute', /^(?:minutes?|mins?)$/], ['hour', /^(?:hours?|hrs?)$/], ['day', /^days?$/], ['week', /^weeks?$/], ['month', /^months?$/],
  ['year', /^(?:years?|yrs?)$/], ['resident', /^residents?$/], ['bed', /^beds?$/],
  ['staff', /^(?:staff|employees?|caregivers?|people|persons?|aides?|nurses?|marketers?|liaisons?)$/],
  ['facility', /^(?:facilit(?:y|ies)|homes?|buildings?|locations?|sites?|agenc(?:y|ies)|organizations?|offices?)$/],
  ['customer', /^(?:customers?|clients?|users?|operators?|providers?|partners?)$/], ['seat', /^seats?$/], ['county', /^count(?:y|ies)$/],
  ['state', /^states?$/], ['branch', /^branch(?:es)?$/], ['citation', /^(?:citations?|deficienc(?:y|ies)|violations?|findings?|fines?)$/],
  ['referral', /^(?:referrals?|admissions?|patients?|leads?|visits?)$/], ['course', /^(?:courses?|modules?|lessons?|videos?)$/], ['time', /^times?$/],
  // The figures the features catalog publishes about Intel's data (its healthcare dataset count, "33,000+ ZIP areas"):
  // read as numbers, copy about Intel states them as published and no other count.
  ['zip', /^zips?$/], ['dataset', /^(?:datasets?|databases?)$/],
];
const unitOf = word => unitFamilies.find(([, pattern]) => pattern.test(word))?.[0] ?? null;
const numberWords = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
};
// Words that may stand between a number and its unit ("40 scheduled working hours", "3 marketer seats", "10 new customers").
const qualifiers = new Set(['more', 'fewer', 'less', 'additional', 'extra', 'full', 'new', 'scheduled', 'working', 'business', 'calendar', 'licensed',
  'marketer', 'manager', 'annual', 'direct', 'care', 'training', 'unannounced', 'separate', 'paying', 'active', 'other', 'public', 'healthcare',
  'us', 'american']);
const chapterNumbers = new Set(['2600', '2800', '6400', '3270', '3280', '3290']);
// The whole number, decimals included: "6.5 months" is 6.5 months, never 6. A "+" after it ("3,200+ counties", "500 + homes") is read
// like "more than": the number is the same one, so "150+" and "more than 150" both read as 150 and either one allows the other.
const numberStart = new RegExp(String.raw`(?<![\w.$§,/])((?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?|${Object.keys(numberWords).join('|')})(?=\s|[-–+])`, 'gi');
// What follows the number, up to its unit: an optional "+", then a space or a dash (captured), then words, hyphenated ones whole, and
// the commas between them.
const unitWords = /^(?:\s*\+)?(?:\s*([-–])\s*|\s+)([a-z' ,-]+)/i;
// A describing word the reader does not know may stand before the unit too ("3,200 rural counties", "500 Pennsylvania homes", "500
// family-owned homes"), and "and", "or" or a comma may join two of them ("3,200 rural and urban counties", "3,200 rural, suburban, and urban
// counties"), but not a word that ends the phrase first: a function word ("3 questions your staff ask", "2 ways to save
// hours"), a plural that is not a unit, which is the phrase's own subject ("4 things caregivers wish"), or a measure the number belongs to
// ("a 5 star rating", "a 30 second video"). A hyphenated number ("30-second video") and a year ("In 2026 survey deficiencies rose") take
// only the known words, as before.
const phraseEnds = new Set(['a', 'an', 'the', 'this', 'that', 'these', 'those', 'each', 'every', 'per', 'your', 'our', 'my', 'their', 'its', 'his',
  'her', 'of', 'to', 'for', 'in', 'on', 'at', 'by', 'with', 'from', 'into', 'across', 'over', 'under', 'about', 'than', 'as', 'within',
  'without', 'between', 'among', 'through', 'after', 'before', 'during', 'and', 'or', 'but', 'nor', 'so', 'if', 'when', 'while', 'because',
  'we', 'you', 'they', 'it', 'he', 'she', 'i', 'me', 'them', 'is', 'are', 'was', 'were', 'be', 'been', 'have', 'has', 'had', 'do', 'does',
  'did', 'can', 'could', 'will', 'would', 'should', 'may', 'might', 'must', 'not', 'no', 'who', 'which', 'what', 'where', 'how', 'why', 'am',
  'pm', 'star', 'point', 'percent', 'second', 'mile', 'page', 'step', 'dollar', 'word', 'x']);
const plural = word => /s$/.test(word) && !/(?:ss|us|is|ous|as|'s)$/.test(word);
const yearLike = /^(?:19|20)\d{2}$/;
// A counted thing used to describe a plural noun names that noun's kind, and the number counts the noun: "5 key staff roles" are roles,
// "10 home safety tips" are tips, "3 referral sources" are sources. A measure keeps its number ("30 day trials", "120 bed homes"), and so
// does a noun that only restates the unit ("5 staff members", "33,000 ZIP codes", "12 customer accounts"). Only a unit in its singular
// form describes a noun: a plural one is the subject itself, whatever follows it ("500 homes use CareBase workflows" are 500 homes), and
// so is the unit after "1". "Staff", "personnel" and "people" are both, so for them only the next word counts, after any nouns of staff
// work ("5 staff roles", "5 staff training tips", but "40 staff complete annual trainings").
const measures = new Set(['minute', 'hour', 'day', 'week', 'month', 'year', 'time', 'seat', 'bed']);
const restating = /^(?:members?|workers?|individuals?|professionals?|personnel|hires?|positions?|openings?|accounts?|codes?|markets?)$/;
// A word in -ing among them may be a verb instead ("40 staff meeting families each week" are 40 staff), so after one of those only a plain
// thing shows the count is the thing's ("5 staff training tips", "staff meeting notes").
const plainThings = new Set(['tips', 'sessions', 'programs', 'plans', 'materials', 'records', 'requirements', 'topics', 'ideas', 'guides',
  'resources', 'templates', 'checklists', 'steps', 'logs', 'schedules', 'budgets', 'costs', 'goals', 'mistakes', 'questions', 'practices',
  'strategies', 'policies', 'tools', 'options', 'notes', 'agendas', 'rooms', 'calendars', 'forms', 'reports', 'lessons', 'courses', 'modules', 'videos']);
// A plain thing is a plural noun however it ends ("ideas" and "agendas" end like "Texas").
const pluralNoun = word => plural(word) || plainThings.has(word);
const unitOfWord = word => unitOf(word) ?? (word.includes('-') ? unitOf(word.split('-')[0]) : null);
const eitherNumber = new Set(['staff', 'personnel', 'people']);
// Nouns that describe staff work and are never a verb after them, so the next word after them still decides: "5 staff training tips" are
// tips, "10 staff onboarding steps" are steps, but "40 staff complete annual trainings" and "40 staff working weekends" are 40 staff.
const staffWork = new Set(['training', 'care', 'onboarding', 'orientation', 'scheduling', 'retention', 'recruitment', 'recruiting', 'hiring',
  'development', 'management', 'safety', 'wellness', 'engagement', 'compliance', 'turnover', 'communication', 'education', 'performance',
  'payroll', 'coverage', 'competency', 'certification', 'documentation', 'satisfaction', 'appreciation', 'recognition', 'meeting', 'huddle',
  'handbook', 'policy', 'burnout', 'morale', 'productivity', 'shortage']);
/** True when "staff", "personnel" or "people" describes the plural noun after it (through the nouns of staff work), not counts itself. */
const staffDescribes = rest => {
  let skipped = 0, verbLike = false;
  while (skipped < 2 && staffWork.has(rest[skipped])) { verbLike ||= rest[skipped].endsWith('ing'); skipped += 1; }
  const head = rest[skipped];
  if (!head || head === ',' || phraseEnds.has(head) || unitOfWord(head) || restating.test(head) || !pluralNoun(head)) return false;
  return !verbLike || plainThings.has(head);
};
/** True when the words after a counted unit lead to a plural noun it describes, before the phrase ends or another unit. */
const describesNoun = rest => {
  for (const word of rest.slice(0, 3)) {
    if (word === ',' || phraseEnds.has(word) || unitOfWord(word) || restating.test(word)) return false;
    if (pluralNoun(word)) return true;
  }
  return false;
};
// A label's number names a step or a place in a list, not a count: "Step 2 Train staff", "Steps 2 and 3", "Tip 3", "Touch 2", "No. 1", "#1".
// Time words are not labels: "each year 12 hours of training" is 12 hours.
// A bare "#" is a label only when it touches the number ("#1"): "## 500 homes" is a Markdown heading, and its count is read.
const labelBefore = /(?:\b(?:steps?|phases?|stages?|tips?|items?|rules?|options?|questions?|lessons?|levels?|tiers?|rounds?|touch(?:es)?|no\.|number)\s*#?\s*|(?<![#\w])#)(?:\d+\s*(?:and|or|to|,|-|–)\s*)?$/i;
// The country between a number and its unit ("3,200 U.S. counties", "50 US states", "U.S.A."), written as one word, "US", before the unit
// is looked for: a word stops at a full stop, so "U.S." would otherwise hide the number. "US" and "American" are qualifiers above.
const country = /\bU\.?\s?S\.?(?:\s?A\.?)?(?![a-z])/gi;
/** A written number as a number: "1,299.50" is 1299.5 and "199.00" is 199, so equal amounts compare equal however they are written. */
const numberOf = text => Number(String(text).replace(/[$,%\s]/g, ''));

/**
 * Every number written with a unit, as "12:hour" or "6.5:month"; "3,200+ counties", "3,200 U.S. counties" and "3,200 rural counties" are
 * "3200:county", as "3,200 counties" is. A bare number (a section, a year, a list marker, an age group such as "residents 65+") is not one.
 */
export function numbersIn(value) {
  const text = String(value ?? '');
  const found = new Set();
  for (const match of text.matchAll(numberStart)) {
    // A regulation's own numbers are names, not counts: "Chapter 2600 homes", "§ 20.31", "Chapters 2600 and 2800".
    // A section is named by its chapter ("2800.132"), so the whole part is what marks it; a list of sections ("§ 2600.132(c) and 2800.132") counts too.
    if (chapterNumbers.has(match[1].replace(/,/g, '').split('.')[0])
      || /(?:chapters?|ch\.|§+|sections?|part|title|code)\s*(?:\d+(?:\.\d+)?(?:\([a-z0-9]+\))*\s*(?:and|or|,)\s*)?$/i.test(text.slice(Math.max(0, match.index - 32), match.index))
      || labelBefore.test(text.slice(Math.max(0, match.index - 16), match.index))) continue;
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 80);
    const [, dash, phrase = ''] = unitWords.exec(after.replace(country, 'US')) ?? [];
    // After a dash, the number's own compound ends at the next hyphen ("24-hour-a-day" is 24 hours), as it always has.
    // A comma is a word of its own; up to five words are read, commas aside.
    const tokens = (dash ? phrase.split('-')[0] : phrase).replace(/,/g, ' , ').trim().toLowerCase().split(/\s+/).filter(Boolean);
    const describing = !dash && !yearLike.test(match[1]);
    // joinable: the last word described the unit, so "and", "or" or a comma may follow it. listed: a comma came after it, so the next word
    // must describe the unit too: a unit straight after a comma begins another clause ("in 12 Pennsylvania, staff can"), and is not this
    // number's.
    let joinable = false, listed = false, read = 0;
    for (const [index, word] of tokens.entries()) {
      if (word === ',') {
        if (describing && joinable) { joinable = false; listed = true; continue; }
        break;
      }
      if (++read > 5) break;
      // A hyphenated word is read by its first part as well ("12 month-to-month plans" is 12 months, as before).
      const unit = unitOfWord(word);
      if (unit) {
        // After a space, a counted thing that describes the plural noun after it is not the count ("5 key staff roles"); a hyphenated
        // number keeps it ("a 3-county region").
        const count = numberWords[match[1].toLowerCase()] ?? numberOf(match[1]);
        const describesNext = !dash && !measures.has(unit) && count !== 1 && !plural(word)
          && (eitherNumber.has(word) ? staffDescribes(tokens.slice(index + 1)) : describesNoun(tokens.slice(index + 1)));
        if (!listed && !describesNext) found.add(`${count}:${unit}`);
        break;
      }
      if (qualifiers.has(word) || (describing && !phraseEnds.has(word) && !plural(word))) { joinable = true; listed = false; continue; }
      // "and" or "or" right after a describing word, or after its comma ("rural, suburban, and urban"), joins it to the next; anywhere
      // else it ends the phrase.
      if (describing && (joinable || listed) && (word === 'and' || word === 'or')) { joinable = false; continue; }
      break;
    }
  }
  return [...found];
}
// Amounts and percentages are read whole (decimals included) and compared as numbers: "$199.00" is the listed $199, "$199.99" is not.
const amountPattern = /\$\s?((?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?)/g;
const percentPattern = /((?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?)\s?(?:%|percent\b)/gi;
const amountsIn = value => [...String(value ?? '').matchAll(amountPattern)].map(match => numberOf(match[1]));
const percentsIn = value => [...String(value ?? '').matchAll(percentPattern)].map(match => numberOf(match[1]));
/** The percentages a text states, as numbers ("12.5%" and "12.5 percent" are 12.5). */
export const percentsOf = value => new Set(percentsIn(value));
let sheetCache = { revision: -1 };
/** What the checks derive from the fact sheet, derived again when the facts change (Intel's catalog, useAppCatalogFacts). */
const sheet = () => {
  if (sheetCache.revision === factsRevision) return sheetCache;
  const text = factSheetText();
  sheetCache = {
    revision: factsRevision, amounts: new Set(allowedAmounts.map(numberOf)), percents: new Set(allowedPercents.map(numberOf)),
    numbers: numbersIn(text), words: new Set(text.match(/[A-Z][a-z]+|[A-Z]/g)),
  };
  return sheetCache;
};

/** The numbers-with-units a text may state: the fact sheet's and those in the given facts. */
export const allowedNumbers = (facts = []) => new Set([...sheet().numbers, ...facts.flatMap(numbersIn)]);

// ---- Claims -------------------------------------------------------------------------------------------------------------------------

const competitors = ['Trella', 'Definitive Healthcare', 'Marketware', 'Aline', 'WelcomeHome', 'PointClickCare', 'MatrixCare', 'Yardi', 'Eldermark', 'ALIS',
  'Relias', 'Caremerge', 'August Systems', 'Experience Care', 'eMARLink', 'Netsmart', 'Homecare Homebase', 'WellSky', 'Axxess', 'HCHB'];
const competitorPattern = new RegExp(String.raw`\b(?:${competitors.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\b`);
const competitorAnyCase = new RegExp(competitorPattern.source, 'i');
/** True when the text names a competitor in any letter case (search keywords are written in lower case). */
export const namesCompetitor = text => competitorAnyCase.test(String(text ?? ''));

/** Each rule is a reason code and what it finds. They run over everything that would be published. */
const claimRules = [
  ['guarantee', /\bguarantee[sd]?\b|\bguaranteeing\b|\bwarrant(?:y|ies|ed)\b|\bpromise[sd]?\b|\brisk[- ]free\b|\b100\s?%\s+(?:of|compliant|ready|accurate|success)|\bmoney[- ]back\b/i],
  ['compliance_assurance', new RegExp([
    String.raw`\bensur(?:e|es|ed|ing)\s+(?:\w+\s+){0,2}compliance\b`,
    String.raw`\b(?:fully|always|automatically|totally|completely|100\s?%)\s+compliant\b`,
    String.raw`\b(?:keep|keeps|keeping|kept|make|makes|making|stay|stays|staying|remain|remains|remaining)\s+(?:you\s+|yourself\s+|your\s+(?:\w+\s+){0,2})?compliant\b`,
    String.raw`\bcompliance\s+(?:is\s+)?(?:guaranteed|assured|automatic)\b`,
    String.raw`\bpass(?:es|ed|ing)?\s+(?:\w+\s+){0,3}(?:inspections?|surveys?|audits?)\b`,
    String.raw`\b(?:survey|inspection|audit|citation|deficiency)[- ](?:proof|free)\b`,
    String.raw`\b(?:zero|no more)\s+(?:citations|deficiencies|violations|fines)\b`,
    String.raw`\bnever\s+(?:be\s+|get\s+)?(?:cited|fined|written up)\b`,
    String.raw`\b(?:avoid|eliminate|prevent)s?\s+(?:all|any|every)\s+(?:citations?|deficienc(?:y|ies)|violations?|fines?)\b`,
    String.raw`\beliminat(?:e|es|ing)\s+(?:citations|deficiencies)\b`,
    String.raw`\blegally\s+(?:compliant|protected|safe)\b`,
  ].join('|'), 'i')],
  ['certification_claim', /\b(?:hipaa|soc\s?2|hitrust|iso\s?27001)[- ](?:certified|certification|compliant|accredited)\b|\b(?:certified|accredited)\s+(?:by|under)\s+(?:hipaa|soc\s?2)\b|\bendorsed by\b|\b(?:carebase|caremetric|intel|our (?:software|platform|product)|the (?:software|platform))\s+(?:is|are|was|has been|have been)\s+(?:\w+\s+)?(?:approved|endorsed|certified|recognized|accredited)\b|\b(?:dhs|department|state|commonwealth)[- ]approved\s+(?:software|platform|system|product|vendor|solution|app)\b|\buptime\b|\b24\/7\s+(?:support|service|help|monitoring|access)\b/i],
  // Voice is about the product's AI: a marketer who makes calls is ordinary advice, an AI that answers them is a claim.
  ['voice_claim', /\bvoice\s+(?:assistant|agent|ai|bot)\b|\bai\s+(?:phone|voice|receptionist|caller|calls?)\b|\bphone\s+(?:assistant|agent|bot)\b|\b(?:ai|assistant|copilot|bot|chatbot|carebase|intel|software|platform)\b[^.\n]{0,40}\b(?:answers?|answering|makes?|making|places?|placing|handles?|handling|takes?|taking)\s+(?:your\s+)?(?:phone\s+)?calls\b/i],
  // A call or a demo with CareMetric as a step: both products are tried online and Advisors starts with its request form.
  ['call_offer', /\b(?:book|schedule|request|get|see)\s+(?:a\s+|an\s+|your\s+)?(?:free\s+|live\s+|quick\s+|personal\s+)?demo\b|\bsales\s+call\b|\b(?:call|phone)\s+us\b|\bgive us a (?:call|ring)\b|\bcall (?:our|the caremetric) (?:team|sales|support)\b|\b(?:schedule|book|set up|arrange)\s+(?:a\s+)?(?:call|meeting)\s+with\s+(?:us|our team|caremetric|the caremetric team)\b/i],
  ['ai_mention', /\bas an ai\b|\blanguage model\b|\bi am an? (?:ai|assistant|bot|model)\b|\bchatgpt\b|\bthis (?:article|draft|pitch) was (?:written|generated|drafted) by\b|\bsystem prompt\b/i],
  // The founder manages a home health and hospice company and owns none (owner correction 2026-11-27, facts.mjs `founder`): an ad that
  // said "Made by a Home Health Owner" ran in November (review of December 2, 2026).
  ['founder_owns', /\b(?:made|built|created|designed|developed|founded|started)\s+by\s+(?:an?\s+)?(?:(?:home[- ]health|hospice|healthcare|agency|nursing[- ]home)\s+)*owners?\b|\bfounder\s+(?:who\s+)?owns\b|\b(?:I|founder|he)\s+owns?\s+(?:a|an|my|his)\s+(?:home[- ]health|hospice|agency)\b/i],
  ['testimonial', /\b(?:our|happy|satisfied)\s+(?:customers?|clients?|users?)\b|\b(?:customers?|clients?|users?)\s+(?:say|said|tell us|love|rave)\b|\bcase stud(?:y|ies)\b|\btestimonials?\b/i],
];
// "Evidence" joins them on the owner's confirmation of 2026-11-08 (docs/GTM_FACTS.md, Vocabulary).
const proveWords = /\b(?:prove[sdn]?|proving|proof|evidence[ds]?|evidencing)\b/i;
const honorificName = /\b(?:Mr|Mrs|Ms|Miss|Mx|Dr)\.?\s+[A-Z][a-z]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][a-z]+)?/g;
const namedPerson = /\b(?:resident|patient|client|employee|aide|caregiver)\s+(?:named|called)\s+[A-Z]/;
const emailPattern = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// CareMetric's own addresses; support@caremetricintel.com is CareMetric Intel's (owner decision 2026-12-13).
const companyEmail = /^(?:(?:hello|support)@caremetric\.ai|support@caremetricintel\.com)$/i;

/**
 * Problems in text that would be published or sent. `product` is the product key it is about (carebase, intel, advisors);
 * `numbers` is the set of numbers-with-units it may state (null skips that check).
 */
// An Intel trial needs no card to start (facts.mjs `trialCardTerms`, owner decision 2026-11-23; from 2026-11-14 until then it needed
// one). Copy about Intel may never say a card is required to start it: "Credit card required", "a credit card is required to start the
// trial", "requires a card", "enter a card at sign-up". "No credit card needed" is true and passes, and so does what happens when the
// trial ends ("a card is needed before the trial ends to keep your plan"). A card Intel shows (a pre-visit card, a business card) is not
// read: a bare "card" counts only after "a", "your", "any" or at the start of a sentence. CareBase trials are unchanged, so this reads
// only copy that is about Intel.
const paymentCard = String.raw`(?:(?:credit|debit|payment)\s+card|(?<=(?:^|[.!?(;:,·\n]\s*|\b(?:a|your|any)\s+))card)`;
const notNegated = String.raw`(?<!\b(?:no|without(?:\s+(?:a|any))?)\s+(?:credit\s+)?)`;
const toKeepPlan = String.raw`(?!\s+(?:to\s+keep|before|when|after|once|by\s+the\s+end|at\s+the\s+end))`;
const cardRequiredToStart = new RegExp([
  String.raw`${notNegated}\b${paymentCard}\s+(?:is\s+|was\s+|will\s+be\s+)?(?:required|needed|necessary)\b${toKeepPlan}`,
  String.raw`\b(?:requires?|requiring)\s+(?:a\s+|your\s+)?(?:credit\s+)?card\b${toKeepPlan}`,
  String.raw`\b(?:need|needs|enter|add|provide|give)\s+(?:a\s+|your\s+)?(?:credit\s+)?card\s+(?:to\s+(?:start|begin|sign\s+up|try|get\s+started)|at\s+sign[- ]?up|up\s*front)\b`,
  String.raw`${notNegated}\b${paymentCard}\s+(?:at|on|for|during)\s+sign[- ]?up\b`,
  String.raw`${notNegated}\b${paymentCard}\s+up\s*front\b`,
].join('|'), 'i');
const aboutIntel = /\b(?:caremetric\s+)?intel\b/i;
// Intel retired the agency-specific market review on 2026-11-19. A legacy
// redirect is not approval to keep advertising that offer (issue #334).
// Reject requests for the retired offer, not descriptions of a report already
// prepared for a recipient. Agency-specific signed report links and ordinary
// county market reports must remain valid.
const retiredIntelAgencyReport = /\bfree\s+agency(?:[-\s]+specific)?\s+market\s+(?:report|review)\b|\b(?:request|claim|order|sign\s+up\s+for)\s+(?:(?:a|the|your)\s+)?free\s+market\s+(?:report|review)\s+for\s+(?:your|an?|the)\s+agency\b|\b(?:https?:\/\/)?(?:www\.)?caremetricintel\.com\/market-review(?=[/?#\s)\]"']|$)/i;

// Intel #761 retired the feature; keep truthful support answers about its removal possible.
const retiredIntelBookBalance = /\bbook[\s-]+balanc(?:e|ing)\b|\b(?:automatically\s+split|propose(?:s|d)?\s+(?:a\s+)?split\s+of)\s+accounts\s+(?:across|among|between)\s+(?:the\s+)?marketers\b/i;
// Exempt only the retired phrase within an explicit negative clause, not the whole
// answer: a later affirmative mention (including after a semicolon) still fails.
const retiredIntelNegative = /\bbook[\s-]+balanc(?:e|ing)\s+(?:(?:was|has been|is)\s+(?:removed|retired|discontinued|unavailable|no longer (?:available|supported|offered))|(?:is not|isn't)\s+(?:available|supported|offered))(?=\s*(?:[.,;:!?—–]|\b(?:anymore|any longer)\b|$))|\b(?:does not|doesn't|no longer|cannot|can't|will not|won't)\s+(?:automatically\s+split(?:s)?|propose(?:s)?\s+(?:a\s+)?split\s+of)\s+accounts\s+(?:across|among|between)\s+(?:the\s+)?marketers(?=\s*(?:[.,;:!?—–]|$))/gi;
const retiredIntelFeatureClaim = (text, answer) => retiredIntelBookBalance.test(answer
  ? text.replace(retiredIntelNegative, '')
  : text);

// Intel's fixed introductory offer is checked against the verified catalog in facts.mjs.

/**
 * Whether words about CareMetric Intel call its data public, publicly available, free or open (owner direction 2026-11-17: everything
 * written about Intel names where the data comes from, Medicare, CMS or the Census Bureau, without that word, so it reads as
 * CareMetric's own analysis and not as free data anyone could assemble). One rule for every surface: prospect email (growth/draft.mjs),
 * sales replies, social posts and replies, ads and articles all read it through `textProblems` (`public_data`). Nothing here lets
 * anything call the data proprietary, exclusive or licensed, and a person who asks where it comes from gets a plain answer.
 * "The public" and "public health" are not read.
 */
export const publicDataWords = /\bpublic(?:ly)?\s+(?:(?:available|published|reported|released)\s+)?(?:[a-z'-]+\s+){0,2}?(?:data|datasets?|records?|files?|figures?|sources?|ratings?|scores?|information|numbers?|statistics|billing|filings?)\b|\bpublic\s+(?:medicare|cms|census|government|federal)\b|\bpublicly\s+(?:available|published|reported|released)\b|\b(?:free|open)\s+(?:public\s+|government\s+)?(?:data|datasets?)\b/i;
/** `product` is the growth product slug ('caremetric-intel') or the fact sheet's key ('intel'). CareBase and the advisors are not read. */
export const callsDataPublic = (product, words) => (product === 'caremetric-intel' || product === 'intel') && publicDataWords.test(String(words ?? ''));

/**
 * Outreach and marketing never call a CareMetric Intel figure an estimate (owner direction 2026-12-08).
 * Methodology that names the Census Bureau's American Community Survey estimates is left to articles.
 */
export const marketingEstimateWords = /\b(?:labeled\s+)?estimat(?:e|es|ed)\b/i;
export const callsMarketingEstimate = words => marketingEstimateWords.test(String(words ?? ''));

/**
 * A sentence that says no is not the claim it declines. In a written answer to one person, "we do not offer a sales call", "I cannot
 * guarantee more referrals" and "we do not have case studies yet" are the right answers to the questions prospects ask most, and each
 * was refused as the claim it turns down (review of December 2, 2026), which left the answer to the owner. So for these three rules,
 * and only when the caller says the text is an answer (`answer`), a match is declined only when a "no" in its own clause stands right
 * before it, with at most four words between them and each of those a word that carries the "no" over to the claim ("cannot
 * guarantee", "do not offer a sales call", "no need to book a demo", "do not have case studies"). "No problem, book a demo here",
 * "we never promise results, and our customers love it" and "we do not hesitate to guarantee more referrals" are still refused. Text
 * that is published (an article, a post, an ad) is read as before.
 */
const declinable = new Set(['guarantee', 'call_offer', 'testimonial']);
const negation = /^(?:no|not|never|without|nor|neither|cannot)$|n['’]t$/;
const carriesNo = new Set(['a', 'an', 'any', 'the', 'to', 'need', 'have', 'has', 'had', 'offer', 'offers', 'give', 'provide', 'make', 'do',
  'does', 'did', 'can', 'could', 'will', 'would', 'should', 'ever', 'really', 'currently', 'yet', 'be', 'been', 'is', 'are', 'able', 'you',
  'free', 'live', 'personal', 'quick', 'sales']);
const clauseBreak = /[.?!,;:\n—–]|\bbut\b|\band\b/i;
function affirmed(pattern, text) {
  const all = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
  for (const match of text.matchAll(all)) {
    const words = text.slice(Math.max(0, match.index - 100), match.index).split(clauseBreak).at(-1).toLowerCase().match(/[a-z]+(?:['’][a-z]+)?/g) ?? [];
    const at = words.findLastIndex(word => negation.test(word));
    const declined = at >= 0 && words.length - at - 1 <= 4 && words.slice(at + 1).every(word => carriesNo.has(word));
    if (!declined) return true;
  }
  return false;
}

export function textProblems(value, { product = null, numbers = null, percents = null, answer = false } = {}) {
  const text = String(value ?? '');
  const reasons = new Set();
  // Intel's product-specific rates cannot be inferred from another application's
  // dollar amounts while its own provider catalog is unverified.
  const intelOnly = product === 'intel' || product === 'caremetric-intel';
  const allowed = intelOnly ? new Set([...products.intel.pricing,...products.intel.offers].flatMap(amountsIn)) : sheet().amounts;
  if (amountsIn(text).some(amount => !allowed.has(amount))) reasons.add('unlisted_price');
  if (percentsIn(text).some(percent => !sheet().percents.has(percent) && !percents?.has(percent))) reasons.add('unlisted_number');
  if (numbers && numbersIn(text).some(pair => !numbers.has(pair))) reasons.add('unlisted_number');
  for (const [code, pattern] of claimRules) if (answer && declinable.has(code) ? affirmed(pattern, text) : pattern.test(text)) reasons.add(code);
  if (competitorPattern.test(text)) reasons.add('competitor_named');
  if ((product === 'carebase' || /\bcarebase\b/i.test(text)) && proveWords.test(text)) reasons.add('prove_word');
  if (forbiddenTerms.test(text)) reasons.add('vocabulary');
  if ((product === 'intel' || (product !== 'carebase' && aboutIntel.test(text))) && cardRequiredToStart.test(text)) reasons.add('trial_terms');
  if ((product === 'intel' || product === 'caremetric-intel' || (product !== 'carebase' && aboutIntel.test(text))) && retiredIntelAgencyReport.test(text)) reasons.add('retired_report_offer');
  if ((intelOnly || (product !== 'carebase' && aboutIntel.test(text))) && retiredIntelFeatureClaim(text, answer)) reasons.add('retired_intel_feature');
  if ((product === 'intel' || (product !== 'carebase' && aboutIntel.test(text))) && publicDataWords.test(text)) reasons.add('public_data');
  if ((product === 'intel' || (product !== 'carebase' && aboutIntel.test(text)))
    && intelOfferMismatch(text)) reasons.add('retired_offer');
  // Intel has no per-marketer or extra-seat fee (owner direction 2026-12-08). AI pack prices stay allowed.
  if ((product === 'intel' || product === 'caremetric-intel' || (product !== 'carebase' && aboutIntel.test(text)))
    && /(?:\$\s?\d[\d,]*(?:\.\d+)?)(?:\s+\w+){0,8}\s+(?:additional|extra)\s+(?:marketers?|seats?)|(?:additional|extra)\s+(?:marketers?|seats?)(?:\s+\w+){0,8}\s+\$\s?\d/i.test(text)) reasons.add('seat_fee');
  if (screenIdentifiers(text).flagged || namedPerson.test(text)) reasons.add('personal_information');
  if ([...text.matchAll(honorificName)].some(match => match[0].split(/[\s.]+/).slice(1).filter(Boolean).some(word => !sheet().words.has(word)))) reasons.add('personal_information');
  if ((text.match(emailPattern) ?? []).some(address => !companyEmail.test(address)) || new RegExp(phoneNumber.source).test(text)) reasons.add('contact_detail');
  // Kevin Deyarmin is never addressed as Dr. or Doctor (owner direction 2026-12-08).
  if (/\b(?:dr\.?|doctor)\s+(?:kevin|deyarmin)\b/i.test(text)) reasons.add('founder_title');
  return [...reasons];
}

// ---- Plain language ---------------------------------------------------------------------------------------------------------------------

// Empty marketing words the team never writes (facts.mjs `writing`): they sound like an ad and say nothing a reader can picture. None of
// them appears in either product's published catalog. "Elevated" is left out: "elevated readmissions" is a plain fact about a county.
const emptyWords = /\b(?:unlock(?:s|ed|ing)?|empower(?:s|ed|ing|ment)?|leverag(?:e|es|ed|ing)|synerg(?:y|ies|istic)|seamless(?:ly)?|robust|revolutioni[sz](?:e|es|ed|ing)|supercharg(?:e|es|ed|ing)|game[- ]?changers?|next[- ]level|cutting[- ]edge|elevat(?:e|es|ing)|transform(?:s|ed|ing|ative)?|solutions?|journeys?)\b/i;
/** The most words a sentence of marketing copy may run to. */
export const longestSentence = 30;

/**
 * Why marketing copy would be hard to read or understand (owner direction 2026-11-12: some ad copy did not make sense), as reason codes:
 * `empty_words` (a buzzword from the list above), `fragments` (three or more one- or two-word sentences in a row, as in "Territory.
 * Clarity. Growth.") and `long_sentence` (a sentence over `longestSentence` words). Links are ignored, and each line is read on its own,
 * so a checklist's items or a video's beats are never run together.
 */
export function unclearCopy(value) {
  const text = String(value ?? '').replace(/https?:\/\/\S+/g, ' ');
  const reasons = new Set();
  if (emptyWords.test(text)) reasons.add('empty_words');
  for (const line of text.split(/\n+/)) {
    let run = 0;
    for (const sentence of line.split(/(?<=[.!?])\s+/).map(part => part.trim()).filter(Boolean)) {
      const words = sentence.split(/\s+/).filter(word => /\w/.test(word));
      run = words.length <= 2 && /[.!?]$/.test(sentence) ? run + 1 : 0;
      if (run >= 3) reasons.add('fragments');
      if (words.length > longestSentence) reasons.add('long_sentence');
    }
  }
  return [...reasons];
}

// ---- Links and markup ----------------------------------------------------------------------------------------------------------------

const curatedUrls = new Map([...Object.values(officialSources).map(source => [source.url, source.label]), ...productPages.map(page => [page.url, page.label])]);

/** An https address on an allowed host, with no credentials or port, as a URL; null otherwise. */
export function allowedUrl(value) {
  let url;
  try { url = new URL(String(value ?? '')); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !allowedHost(url.hostname)) return null;
  return url;
}
// Every Markdown link target (whatever its scheme: a javascript: target is a link the renderer would drop) and every bare address.
const urlsIn = markdown => {
  const text = String(markdown ?? '');
  return [...new Set([
    ...[...text.matchAll(/\]\(\s*<?([^)\s>]+)>?\s*(?:"[^"]*")?\s*\)/g)].map(match => match[1]),
    ...[...text.matchAll(/\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s)<>\]"']+/gi)].map(match => match[0].replace(/[.,;:!?]+$/, '')),
  ])];
};

/** Problems with the links and markup in published Markdown: only curated https addresses on allowed hosts, no HTML, images or tables. */
export function markupProblems(markdown) {
  const text = String(markdown ?? '');
  const reasons = new Set();
  // The same floor the database's check holds (a tag can start without ending), so a draft the database would refuse is never proposed.
  if (/<[a-z/!?]/i.test(text)) reasons.add('html');
  if (/!\[[^\]]*\]\(/.test(text) || /^\s*\|.*\|\s*$/m.test(text)) reasons.add('unsupported_markup');
  for (const address of urlsIn(text)) {
    if (!allowedUrl(address)) reasons.add('link_not_allowed');
    // A product page with well-formed campaign tags (links.mjs) is that page; any other query or a malformed tag is unlisted.
    else if (!curatedUrls.has(address) && !curatedUrls.has(untaggedUrl(address))) reasons.add('link_unlisted');
  }
  return [...reasons];
}

// ---- The article ----------------------------------------------------------------------------------------------------------------------

const clean = value => String(value ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();
const oneLine = value => clean(value).replace(/\s+/g, ' ');
const within = (value, [min, max]) => value.length >= min && value.length <= max;

/**
 * The Markdown that is published: the summary, the body, the questions, the sources, the links and, for a regulation, the fixed
 * disclaimer. Every product page in it carries campaign tags (help_center / article / content-<product>, links.mjs); the official
 * sources it cites and help-center addresses are left exactly as they are.
 */
export function assembleArticle({ summary, body, faq, citations, links }, topic) {
  const parts = [`**In short:** ${summary}`, body];
  if (faq.length) parts.push('## Frequently asked questions', ...faq.flatMap(item => [`### ${item.question}`, item.answer]));
  if (citations.length) parts.push('## Sources', citations.map(url => `- [${curatedUrls.get(url)}](${url})`).join('\n'));
  if (links.length) parts.push('## Learn more', links.map(id => { const page = productPage(id); return `- [${page.label}](${page.url})`; }).join('\n'));
  if (topic.kind === 'regulation') parts.push(`*${legalDisclaimer}*`);
  return tagLinks(parts.join('\n\n'), linkTags.article(topic.product));
}

/**
 * What the owner reads and approves: where the article will live, then the whole article exactly as it will be published. A
 * CareMetric Intel article lives on Intel's website (its canonical address) and stays readable in the help center.
 */
export function previewOf(article) {
  const product = productBySlug(article.product);
  return [
    ...(servedElsewhere(article.product)
      ? [`Publish on ${product?.name ?? article.product}'s website: ${articleHomeUrl(article.product, article.slug)}`,
        `Also readable in the help center (its canonical link points to the address above): ${articleUrl(article.slug)}`]
      : [`Publish on the public help center: ${articleUrl(article.slug)}`]),
    `Product: ${product?.name ?? article.product}`,
    `Title: ${article.title}`,
    `Description: ${article.description}`,
    '',
    article.body,
  ].join('\n');
}

/**
 * Checks a stored article again before it is published (the executor's last look): its shape, its links and markup, the claims,
 * the vocabulary, personal information and, for a regulation, the disclaimer. Numbers were checked against the topic when it
 * was proposed and the owner read them; they are not checked here, because a topic may have changed since.
 */
export function checkArticle(article) {
  const reasons = new Set();
  const { slug, product, kind, title, description, body } = article ?? {};
  if (typeof slug !== 'string' || !slugPattern.test(slug) || !within(slug, limits.slug)) reasons.add('slug_format');
  if (!productBySlug(product)) reasons.add('product_unknown');
  if (!['regulation', 'marketing'].includes(kind)) reasons.add('kind_unknown');
  if (typeof title !== 'string' || !within(title, limits.title)) reasons.add('title_length');
  if (typeof description !== 'string' || !within(description, limits.description)) reasons.add('description_length');
  if (typeof body !== 'string' || body.length < limits.body[0] || body.length > limits.preview) reasons.add('body_length');
  if (kind === 'regulation' && !String(body ?? '').includes(legalDisclaimer)) reasons.add('missing_disclaimer');
  const productKey = Object.keys(productSlugs).find(key => productSlugs[key] === product) ?? null;
  for (const reason of [...markupProblems(body), ...textProblems([title, description, body].join('\n'), { product: productKey })]) reasons.add(reason);
  return [...reasons].sort();
}

/**
 * Turns the model's answer for `topic` into the article to propose, or says why it cannot be offered.
 * Returns { ok: true, article, preview, rewrites } or { ok: false, reasons, rewrites }. `article` is exactly the action's input.
 */
export function checkDraft(output, { topic, promptVersion = null, features = '' }) {
  const reasons = new Set();
  let rewrites = 0;
  let ambiguous = false;
  const term = value => { const result = normalizeTerms(value); rewrites += result.rewrites; ambiguous ||= result.ambiguous; return result.text; };

  const title = term(oneLine(output?.title));
  const slug = oneLine(output?.slug).toLowerCase();
  const description = term(oneLine(output?.metaDescription));
  const summary = term(oneLine(output?.summary));
  const outline = Array.isArray(output?.outline) ? output.outline.map(oneLine) : [];
  // One title per page: a heading the model wrote at the top level becomes a section.
  let body = term(clean(output?.body)).replace(/^# (?=\S)/gm, () => { rewrites += 1; return '## '; });
  const faq = (Array.isArray(output?.faq) ? output.faq : []).map(item => ({ question: term(oneLine(item?.question)), answer: term(oneLine(item?.answer)) }));
  const citations = [...new Set((Array.isArray(output?.citations) ? output.citations : []).map(value => oneLine(value)))];
  const links = [...new Set(Array.isArray(output?.internalLinks) ? output.internalLinks : [])];

  if (ambiguous) reasons.add('ambiguous_term');
  if (!within(title, limits.title)) reasons.add('title_length');
  if (/[#*_`[\]<>|]/.test(title)) reasons.add('title_format');
  if (!slugPattern.test(slug) || !within(slug, limits.slug)) reasons.add('slug_format');
  if (!within(description, limits.description)) reasons.add('description_length');
  if (!within(summary, limits.summary)) reasons.add('summary_length');
  if (!within(outline, limits.outlineItems) || outline.some(item => !within(item, limits.outlineItem))) reasons.add('outline');
  if (!within(body, limits.body)) reasons.add('body_length');
  const sections = body.match(/^## \S/gm)?.length ?? 0;
  if (sections < limits.sections[0] || sections > limits.sections[1]
    || /^#{2,3}\s*(?:sources|references|citations|learn more|frequently asked questions|faqs?)\b/im.test(body)) reasons.add('structure');
  if (!within(faq, limits.faqItems) || faq.some(item => !within(item.question, limits.question) || !item.question.endsWith('?') || !within(item.answer, limits.answer))) reasons.add('faq');
  if (!within(links, limits.links) || links.some(id => !productPage(id))) reasons.add('internal_links');
  if (!within(citations, limits.citations) || (topic.kind === 'regulation' && citations.length === 0)) reasons.add('citation_count');
  for (const url of citations) {
    if (!allowedUrl(url)) reasons.add('citation_host');
    else if (!curatedUrls.has(url)) reasons.add('citation_unlisted');
  }

  const product = productSlugs[topic.product];
  // The topic's own facts, and the numbers the product's published catalog states (content/features.mjs).
  const numbers = allowedNumbers([topic.title, topic.angle, ...topic.facts, features]);
  for (const reason of markupProblems(body)) reasons.add(reason);
  for (const reason of textProblems([title, description, summary, body, ...faq.flatMap(item => [item.question, item.answer])].join('\n'), { product: topic.product, numbers })) reasons.add(reason);
  if (reasons.size > 0) return { ok: false, reasons: [...reasons].sort(), rewrites };

  const article = {
    slug, product, topic: topic.key, kind: topic.kind, title, description,
    body: assembleArticle({ summary, body, faq, citations, links }, topic),
    ...(promptVersion ? { promptVersion } : {}),
  };
  const preview = previewOf(article);
  if (preview.length > limits.preview) return { ok: false, reasons: ['too_long'], rewrites };
  const last = checkArticle(article);
  if (last.length > 0) return { ok: false, reasons: last, rewrites };
  return { ok: true, article, preview, rewrites };
}
