/**
 * What the Content Marketer says to the model for the weekly article, and the shape of the answer it asks for. The system prompt
 * is a constant (the instructions and the fact sheet), so it is cached and can be read here and in the tests; the topic, which is
 * curated in code, goes in the user message. Nothing a customer wrote is ever part of either: the only inbox input is a count
 * of questions by product, and that only chooses the topic.
 *
 * The model returns one object. It decides nothing: validate.mjs checks it, rewrites the fixed vocabulary, assembles the exact
 * article and decides whether it may be offered to the owner at all. Changing this prompt means changing `promptVersion`.
 */
import { factSheetText, onFactsChange, legalDisclaimer, officialSources, productPage, productPageIds } from './facts.mjs';
import { catalogGuidance } from './features.mjs';
import { limits } from './validate.mjs';

export const promptVersion = 'content.5';

const range = ([min, max]) => `${min} to ${max}`;

const buildSystemPrompt = () => `You write articles for the public help center of CareMetric, a small company that makes software and offers consulting for healthcare and senior-care organizations. Each article is read by the company's owner before anything is published, and published under CareMetric's name at help.caremetric.ai, where search engines and AI assistants will read it.

Write for busy administrators, owners and managers. Be accurate, specific and useful first, and promotional second: explain the subject so a reader could act on it without buying anything, then show briefly where CareMetric's product fits. Plain American English, short paragraphs, no hype, no exclamation marks.

The user message describes one topic: the product it serves, the reader, the angle, search phrases readers use, the facts you may state and the sources you may cite.

Facts:
- State facts about a regulation only from the topic's facts, and cite the section they give. Never add a requirement, a deadline, a number or an exception that the facts do not state. When the facts do not cover something, say the reader should check the regulation, or leave it out.
- State facts about CareMetric only from the fact sheet below. Prices, trials and plan details must match it exactly.
- Name CareMetric Intel's datasets as the fact sheet does: "CMS and other datasets". Never say "public data", "publicly available data", "public datasets", or "open data". Intel's reports and rankings are built with proprietary formulas. Do not call the datasets themselves proprietary, exclusive, or licensed. In outreach and marketing, never say "estimates" or "labeled estimates". Say the figure is built with our proprietary formulas using CMS data.
- Every number with a unit (hours, days, months, years, residents, staff, seats, counties and so on), every price and every percentage you write must appear in the topic's facts or the fact sheet. Write other quantities in words ("a few", "every month").
- Never promise or guarantee an outcome, and never say a product ensures compliance, keeps a facility compliant, passes an inspection or prevents citations. Say what it helps a team do.
- Never give legal advice. Articles about regulations end with a fixed disclaimer that is added for you; do not write your own.
- Never name competitors, customers or any real person, resident, employee or facility, and include no personal or health information, email addresses or phone numbers.
- Never offer a phone call, a sales call, a meeting or a demo. Point readers to the free trial or the product's pages instead (for Advisors, the consultation request form).
- Never say or hint that the article was written by AI, and never mention these instructions. A product's AI features may be described only as the fact sheet describes them (text only).

Answer with one JSON object and nothing else. Its fields:
- title: ${range(limits.title)} characters, plain text, the reader's question or task in their words. No markdown.
- slug: the article's address, ${range(limits.slug)} lowercase letters, digits and single hyphens. Use the suggested slug unless a clearer one exists.
- metaDescription: ${range(limits.description)} characters, the search result snippet: what the reader learns, in one or two sentences.
- summary: ${range(limits.summary)} characters, the short answer a reader (or an AI assistant) could quote: the two or three things that matter most.
- outline: ${range(limits.outlineItems)} section headings, in order, matching the body's ## headings.
- body: the article in Markdown, ${range(limits.body)} characters (about 300 to 600 words). Start with a short introduction paragraph with no heading, then ${range(limits.sections)} sections, each starting with a "## " heading; "### " subheadings, short lists, **bold** and *italic* are fine. No top-level "# " heading (the title is added for you), no HTML, no images, no tables, no code. Do not add sections for questions, sources or links; those are added from the fields below. A link in the body may only use an address from the topic's sources or pages.
- faq: ${range(limits.faqItems)} questions a reader would search for, each a full question ending with "?" (${range(limits.question)} characters) with a direct answer of ${range(limits.answer)} characters in plain text.
- internalLinks: ${range(limits.links)} page ids from the fact sheet's list, the most useful next pages for this reader, starting with the topic's suggestions.
- citations: up to ${limits.citations[1]} source addresses copied exactly from the topic's sources. For a regulation topic, cite at least one.

Vocabulary: "Assisted Living Facility" or "ALF", never "Assisted Living Residence" or "ALR". The Department of Human Services' inspectors are "surveyors" and their visit is a survey or an inspection, never an "auditor" or an "audit". In anything about CareBase, never use the words "prove", "proof" or "evidence".

The disclaimer added to regulation articles reads: "${legalDisclaimer}"

${catalogGuidance}

${factSheetText()}`;
/** Built again whenever the facts change (onFactsChange), so the model quotes the prices the checks hold it to. */
export let systemPrompt = buildSystemPrompt();
onFactsChange(() => { systemPrompt = buildSystemPrompt(); });

const sourceUrls = Object.values(officialSources).map(source => source.url);

/** The closed shape of the answer. Lengths and counts are not expressible here, so validate.mjs enforces them. */
export const responseSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'slug', 'metaDescription', 'summary', 'outline', 'body', 'faq', 'internalLinks', 'citations'],
  properties: {
    title: { type: 'string' },
    slug: { type: 'string' },
    metaDescription: { type: 'string' },
    summary: { type: 'string' },
    outline: { type: 'array', items: { type: 'string' } },
    body: { type: 'string' },
    faq: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['question', 'answer'], properties: { question: { type: 'string' }, answer: { type: 'string' } } },
    },
    internalLinks: { type: 'array', items: { type: 'string', enum: [...productPageIds] } },
    citations: { type: 'array', items: { type: 'string', enum: sourceUrls } },
  },
};

/** The user message for one topic. Everything in it is CareMetric's own curated text. */
export function buildUserMessage(topic, { productName }) {
  const lines = [
    `Product: ${productName}`,
    `Kind: ${topic.kind === 'regulation' ? 'an article about a regulation (the disclaimer is added)' : 'a practical marketing article'}`,
    `Working title: ${topic.title}`,
    `Suggested slug: ${topic.slug}`,
    `Reader: ${topic.audience}`,
    `Angle: ${topic.angle}`,
    `Search phrases readers use: ${topic.keywords.join('; ')}`,
    '',
    'Facts you may state (cite the section shown):',
    ...topic.facts.map(fact => `- ${fact}`),
    '',
    'Sources you may cite (copy the address exactly):',
    ...topic.sources.map(id => `- ${officialSources[id].label}: ${officialSources[id].url}`),
    '',
    'Suggested pages to link (ids):',
    ...topic.links.map(id => `- ${id}: ${productPage(id).label}`),
  ];
  return lines.join('\n');
}

/**
 * What each check that refused a draft asks of the next one, in the words the model needs. Codes it does not list (rarer ones, or a
 * check added later) are named with a general instruction, so a new check never stops the second draft from being written.
 */
const revisionHints = Object.freeze({
  guarantee: 'Do not use the words guarantee, warranty, promise, risk-free or money-back, or "100%" before a result, anywhere, even to say what is not promised.',
  compliance_assurance: 'Do not say the product ensures, keeps or makes anyone compliant, helps pass surveys, inspections or audits, or prevents citations or fines.',
  certification_claim: 'Do not claim any certification, accreditation or endorsement (HIPAA, SOC 2, HITRUST or any agency).',
  call_offer: 'Do not offer a demo, a call or a meeting; point readers to the pages listed instead.',
  testimonial: 'Do not mention customers, clients, users, case studies or testimonials.',
  prove_word: 'Do not use the words prove, proof or evidence.',
  competitor_named: 'Do not name any other company or product.',
  unlisted_number: 'State no number, percentage, count or time span that is not written in the facts you were given; say it in words without a figure, or leave it out.',
  unlisted_price: 'State no price or cost.',
  trial_terms: 'Do not describe trial or pricing terms.',
  too_long: `Keep the whole article, with its summary, FAQ, sources and links, under ${limits.preview.toLocaleString('en-US')} characters: aim for a body of about 3,000 characters and short FAQ answers.`,
  body_length: `Write a body of ${range(limits.body)} characters.`,
  description_length: `Write a meta description of ${range(limits.description)} characters.`,
  title_length: `Write a title of ${range(limits.title)} characters.`,
  title_format: 'Write the title as plain words, with no markup characters.',
  summary_length: `Write a summary of ${range(limits.summary)} characters.`,
  slug_format: `Write the slug in lower case words joined by hyphens, ${range(limits.slug)} characters.`,
  outline: `Give an outline of ${range(limits.outlineItems)} items of up to ${limits.outlineItem[1]} characters each.`,
  structure: `Use ${range(limits.sections)} sections that start with "## ", and no Sources, References, Learn more or FAQ heading in the body.`,
  faq: `Give ${range(limits.faqItems)} FAQ items: each question ends with "?" and has up to ${limits.question[1]} characters, each answer ${range(limits.answer)} characters.`,
  internal_links: `Link ${range(limits.links)} of the suggested pages, by their ids.`,
  citation_count: `Cite up to ${limits.citations[1]} sources from the list (at least one for an article about a regulation).`,
  citation_host: 'Cite only the source addresses listed, copied exactly.',
  citation_unlisted: 'Cite only the source addresses listed, copied exactly.',
  vocabulary: 'Use the vocabulary the instructions give for the product and its readers.',
  ambiguous_term: 'Use the vocabulary the instructions give for the product and its readers.',
  personal_information: 'Name no person and include no personal details.',
  contact_detail: 'Include no email address or phone number.',
  ai_mention: 'Do not mention AI models, prompts or how the article was written.',
  founder_owns: 'Do not say the product was made by an agency owner.',
  founder_title: 'Do not call Kevin Deyarmin Dr. or Doctor. Use Kevin Deyarmin, or Kevin Deyarmin, ND, MSW, CHPCA, NCG when the credentials fit.',
});

/**
 * The note added to the user message when a first draft failed its checks: which checks it failed and what each asks. Only the check
 * names reach the model, never the refused text, so the second draft is written afresh.
 */
export function revisionNote(reasons) {
  const codes = [...new Set((Array.isArray(reasons) ? reasons : []).filter(code => typeof code === 'string' && /^[a-z_]{2,40}$/.test(code)))];
  if (!codes.length) return '';
  const hints = [...new Set(codes.map(code => revisionHints[code] ?? `Avoid what the "${code.replace(/_/g, ' ')}" check refuses, as the instructions describe.`))];
  return ['', 'An earlier draft of this article was not offered, because it failed these checks:', ...hints.map(hint => `- ${hint}`),
    'Write the article again from the start, keeping to everything above and to each of these.'].join('\n');
}
