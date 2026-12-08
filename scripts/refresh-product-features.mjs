#!/usr/bin/env node
/**
 * Rebuilds the product feature catalogs the AI team writes from (server/agents/content/features.mjs), from each product's own public
 * pages:
 * - CareMetric Intel (intel-features.json): https://www.caremetricintel.com/features (every feature, its area and the plan or role it
 *   needs), the home page (overview), /platform (why each area matters), /solutions (care settings and manager view), /data (data and
 *   its sources and limits), and /faq (questions and answers).
 * - CareMetric CareBase (carebase-features.json): https://cmcarebase.com/features (every capability by area with the plan or add-on it
 *   needs, the newest tools, the resident lifecycle and what each role sees and does), the home page (its figures, why it matters, the
 *   tools that set it apart, before and after, and each chapter's requirements) and /faq (the questions and answers).
 *
 *   npm run refresh:features                                    # fetch every page
 *   node scripts/refresh-product-features.mjs --from <folder>     # from saved copies: intel-home.html, intel-features.html,
 *                                                               # intel-platform.html, intel-solutions.html, intel-data.html, intel-faq.html,
 *                                                               # carebase-home.html, carebase-features.html, carebase-faq.html
 *   npm run refresh:features -- --check                         # fail if a committed catalog differs from the live pages
 *   npm run refresh:features -- --only caremetric-intel         # one product (caremetric-intel or carebase); combines with the others
 *
 * The AI team names no other product, so the EMR vendors Intel names for its CSV imports are written generically (each catalog lists
 * its `edits`), and any other product's name stops the refresh. Prices are left to the fact sheet. Review the diff before committing.
 */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { intelDatasetFigure } from '../server/agents/content/facts.mjs';

const args = process.argv.slice(2);
const option = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);

async function page(site, path, saved) {
  if (saved) return readFile(saved, 'utf8');
  const response = await fetch(`${site}${path}`, { headers: { accept: 'text/html' } });
  if (!response.ok) throw new Error(`${site}${path} answered ${response.status}`);
  return response.text();
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '—', ndash: '–', middot: '·' };
const decode = text => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => (code[0] === '#'
  ? String.fromCodePoint(code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1))) : entities[code] ?? whole));
const clean = fragment => decode(String(fragment ?? '').replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, ''))
  .replace(/\s+/g, ' ').trim();
const pageText = html => clean(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ''));
const first = (pattern, text) => pattern.exec(text)?.[1] ?? null;

// Wording the AI team may not repeat, rewritten: other products' names (content/validate.mjs), so Intel's EMR import layouts are described
// without the vendors' names, and the AI apps and CRM Intel connects to without theirs; and demos and sales calls, which CareMetric does
// not offer (growth/playbook.mjs offersMeeting). Intel's published count of its datasets stays: the owner approved data-scale figures on
// 2026-11-16 (docs/INTEL_MARKETING_PLAYBOOK.md, "Decisions for the owner"), and a catalog's numbers are ones drafts may state.
const vendorEdit = replacement => `EMR vendors named on the page are written generically: "${replacement}"`;
const estimateEdit = replacement => `Marketing estimate wording is written as a proprietary formula: "${replacement}"`;
const datasetEdit = replacement => `The retired dataset count is the inventory figure: "${replacement}"`;
const productEdit = replacement => `Other products named on the page are written generically: "${replacement}"`;
const generic = [
  [/Saved layouts cover HCHB, WellSky, Axxess and MatrixCare\./g, 'Saved layouts cover common home health and hospice EMR reports.', vendorEdit],
  [/Saved layouts support common reports from Homecare Homebase, WellSky, Axxess, and MatrixCare\. These are file-based imports; the listed layouts do not imply a live connection to those vendors\./g,
    'Saved layouts support common home health and hospice EMR reports. These are file-based imports, not live EMR connections.', vendorEdit],
  [/Scheduled MatrixCare delivery/g, 'Scheduled EMR report delivery', vendorEdit],
  [/MatrixCare reports can be delivered/g, 'Some EMR reports can be delivered', vendorEdit],
  [/\(or have MatrixCare deliver it on a schedule\)/g, '(or have a supported EMR deliver it on a schedule)', vendorEdit],
  [/start from a saved layout for Homecare Homebase, WellSky, Axxess, or MatrixCare\. These are file-based imports; the listed layouts do not imply a live vendor connection\./g,
    'start from a saved layout for a common home health or hospice EMR report. These are file-based imports, not live EMR connections.', vendorEdit],
  [/start from a saved layout for Homecare Homebase, WellSky, Axxess, or MatrixCare\. These are file-based imports\./g,
    'start from a saved layout for a common home health or hospice EMR report. These are file-based imports, not live EMR connections.', vendorEdit],
  [/Import referral reports from HCHB, WellSky, Axxess and MatrixCare as CSV files/g,
    'Import referral reports from common home health and hospice EMRs as CSV files', vendorEdit],
  [/connect Claude, ChatGPT or any MCP app to Intel/g, 'connect an AI app that supports MCP to Intel', productEdit],
  [/accounts to HubSpot as companies/g, 'accounts to a supported CRM as companies', productEdit],
  [/ ?You can also explore demo options with fictional facility data before setting up your own organization\./g, '', () => 'A sentence offering demo options is left out: CareMetric offers no demos.'],
  [/without a sales call/g, 'on your own', () => '"Without a sales call" is written "on your own": the team never mentions sales calls.'],
  // Kevin, 2026-12-08: outreach and the feature catalog say the figure is built with proprietary formulas, and the dataset
  // count is intelDatasetFigure, not the site's older "more than 150" line or a live "estimated" tag.
  [/an estimated share/gi, 'a share built with our proprietary formulas using CMS data', estimateEdit],
  [/hospice planning estimates/gi, 'hospice planning built with our proprietary formulas using CMS data', estimateEdit],
  [/Labeled estimates from CMS counts and county Medicare payments\./g, 'Built with our proprietary formulas using CMS data, from CMS counts and county Medicare payments.', estimateEdit],
  [/says when a figure is an estimate/g, 'says when a figure is built with our proprietary formulas using CMS data', estimateEdit],
  [/CareMetric[’']s estimate, not any hospital[’']s score\./g, 'Built with our proprietary formulas using CMS data, not any hospital’s score.', estimateEdit],
  [/More than 150 healthcare datasets/g, `${intelDatasetFigure} healthcare datasets`, datasetEdit],
  [/across 150\+ datasets/g, 'across the healthcare datasets', datasetEdit],
  // A trial's card and billing terms are the fact sheet's (facts.mjs `trialCardTerms`), as purchasing and the end of the trial are: a
  // catalog answer that states them is read without them, so a page that lags a change of terms (Intel's on 2026-11-23) never contradicts it.
  [/ ?[^.]*\b(?:credit card|bills automatically|without a card)\b[^.]*\./gi, '', () => 'A trial\'s card and billing terms are left out of the answers: the fact sheet states them.'],
];
// The products the team never names (content/validate.mjs keeps the same list).
const vendors = /\b(HCHB|Homecare Homebase|WellSky|Axxess|MatrixCare|Trella|Definitive Healthcare|Marketware|Aline|WelcomeHome|PointClickCare|Yardi|Eldermark|ALIS|Relias|Caremerge|August Systems|Experience Care|eMARLink|Netsmart)\b/;
let edits = new Set();
function sanitize(value) {
  if (typeof value === 'string') {
    let out = value;
    for (const [pattern, replacement, why] of generic) {
      pattern.lastIndex = 0;
      if (pattern.test(out)) { edits.add(why(replacement)); out = out.replace(pattern, replacement).replace(/\s{2,}/g, ' ').trim(); }
    }
    if (vendors.test(out)) throw new Error(`Another product is named and has no generic wording yet: "${out.slice(0, 160)}". Add a rule to \`generic\`.`);
    return out;
  }
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitize(item)]));
  return value;
}

/** The existing creative targeting segments, in their configured order. They are not product eligibility. */
const intelPrimarySettings = ['Home health agencies', 'Hospice agencies', 'Hospitals', 'Nursing homes', 'Personal care homes'];

export function extractIntel(home, features, detail = {}) {
  // The December site redesign moved the full marketing sections off the compact homepage.
  // Keep the old two-argument extractor usable for archived HTML and fixture tests, but the live refresh always fetches the detail routes.
  const platform = detail.platform ?? home;
  const solutions = detail.solutions ?? home;
  const dataPage = detail.data ?? home;
  const faqPage = detail.faq ?? home;
  const areas = [...features.matchAll(/<section id="([a-z-]+)" class="cm-features-area"[\s\S]*?<\/section>/g)].map(([section, key]) => ({
    key,
    name: clean(first(/<h2[^>]*>([\s\S]*?)<\/h2>/, section)),
    intro: clean(first(/<\/h2>\s*<p>([\s\S]*?)<\/p>/, section)),
    features: [...section.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(([, item]) => item).filter(item => /<h3>/.test(item)).map(item => {
      const paragraphs = [...item.matchAll(/<p( class="cm-features-access")?>([\s\S]*?)<\/p>/g)];
      return {
        name: clean(first(/<h3>([\s\S]*?)<\/h3>/, item)),
        does: paragraphs.filter(([, access]) => !access).map(([, , text]) => clean(text)).join(' '),
        access: paragraphs.filter(([, access]) => access).map(([, , text]) => clean(text)).join(' ') || null,
      };
    }),
  }));
  const pillars = [...platform.matchAll(/<article class="cm-capability-card">([\s\S]*?)<\/article>/g)].map(([, card]) => card)
    .filter(card => /cm-feature-number/.test(card) && /cm-feature-tag/.test(card))
    .map(card => ({ title: clean(first(/<h3>([\s\S]*?)<\/h3>/, card)), why: clean(first(/<\/h3>\s*<p>([\s\S]*?)<\/p>/, card)), area: clean(first(/<span class="cm-feature-tag">([\s\S]*?)<\/span>/, card)) }));
  const cardsOf = html => [...html.matchAll(/<h3>([\s\S]*?)<\/h3>\s*<p>([\s\S]*?)<\/p>/g)].map(([, name, text]) => ({ name: clean(name), text: clean(text) }));
  // Scope to the care-settings section, including the compact additional-settings list introduced by the mobile redesign.
  const settingsSection = sectionOf(solutions, 'care-settings');
  const settingCards = [...settingsSection.matchAll(/<article class="cm-capability-card">([\s\S]*?)<\/article>/g)]
    .flatMap(([, card]) => cardsOf(card));
  const compact = first(/<div class="cm-also-settings">[\s\S]*?<ul>([\s\S]*?)<\/ul>/, settingsSection) ?? '';
  settingCards.push(...[...compact.matchAll(/<li><strong>([\s\S]*?)<\/strong><span>([\s\S]*?)<\/span><\/li>/g)]
    .map(([, name, text]) => ({ name: clean(name), text: clean(text) })));
  const settingsNote = clean(first(/<p class="cm-plan-note">([\s\S]*?)<\/p>/, settingsSection));
  // Existing targeting segments retain their order, while all other healthcare settings remain first-class product users.
  const settings = intelPrimarySettings.map(name => settingCards.find(card => card.name.toLowerCase() === name.toLowerCase())).filter(Boolean);
  const otherSettings = settingCards.filter(card => !settings.includes(card));
  // The manager view: its own section's numbered outcomes ("Focus the work before the week starts", ...).
  const managers = cardsOf(first(/<ul class="cm-outcome-list">([\s\S]*?)<\/ul>/, sectionOf(solutions, 'for-managers')) ?? '');
  // The site's own figures about its data ("The data behind every decision", section#by-the-numbers): each a figure, what it counts and a
  // line on it. The owner approved them on 2026-11-16 as the only figures about its data the team may state.
  // The "Estimated stored records" tag is a volatile inventory note. Outreach does not call those figures estimates.
  const scaleSection = sectionOf(dataPage, 'by-the-numbers').replace(/<span class="cm-data-scale-estimate">[\s\S]*?<\/span>/g, '');
  const dynamicScale = /\bcm-data-scale-grid\b/.test(scaleSection);
  const displayedScale = [...plain(scaleSection).matchAll(/<dt>(?:<span><\/span>)?<strong>([\s\S]*?)<\/strong><span>([\s\S]*?)<\/span><\/dt><dd>([\s\S]*?)<\/dd>/g)]
    .map(([, figure, label, text]) => ({ figure: clean(figure), label: clean(label), text: clean(text.replace(/<span>/g, ' <span>')) }));
  // Live inventory values are volatile, and estimated stored records are not unique people or loaded datasets.
  // Carry metric definitions rather than turning a momentary count into a static approved marketing claim.
  const liveScale = dynamicScale ? displayedScale.map(({ label, text }) => ({ label, text })) : undefined;
  const tabs = Object.fromEntries([...dataPage.matchAll(/id="(_R_[^"]+-tab-\d+)"[^>]*>(?:<svg[\s\S]*?<\/svg>)?\s*<span>([\s\S]*?)<\/span>/g)].map(([, tab, label]) => [tab, clean(label)]));
  // The decision panel used to end at a limit note. The live page now ends the panel at the next tab, with no cm-data-limit.
  const data = [...dataPage.matchAll(/role="tabpanel" aria-labelledby="([^"]+)"[^>]*class="cm-data-panel"[^>]*>([\s\S]*?)(?=role="tabpanel"|<\/section>|$)/g)].map(([, tab, panel]) => ({
    family: tabs[tab] ?? null,
    headline: clean(first(/<h3>([\s\S]*?)<\/h3>/, panel)),
    includes: [...panel.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(([, item]) => clean(item)),
    source: clean(first(/<strong>Source<\/strong>\s*<p>([\s\S]*?)<\/p>/, panel)),
    question: clean(first(/<h4>([\s\S]*?)<\/h4>/, panel)),
    decision: clean(first(/<\/h4>\s*<p>([\s\S]*?)<\/p>/, panel)),
    limit: clean(first(/<p class="cm-data-limit">([\s\S]*?)<\/p>/, panel)),
  }));
  // The new FAQ page publishes the questions and answers in accessible <details> elements.
  const faq = detail.faq === undefined ? [] : [...sectionOf(faqPage, 'questions').matchAll(/<details\b[^>]*>\s*<summary>([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>\s*<\/details>/g)].map(([, question, answer]) => ({ question: clean(question), answer: clean(answer) }));
  if (detail.faq === undefined) for (const [, block] of home.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    let found;
    try { found = JSON.parse(block); } catch { continue; }
    for (const node of found?.['@graph'] ?? [found]) {
      if (node?.['@type'] === 'FAQPage') for (const item of node.mainEntity ?? []) faq.push({ question: item.name, answer: item.acceptedAnswer?.text ?? '' });
    }
  }
  // Preserve only the existing owner-approved stable scale claims when the live page supports them.
  // Do not infer additional claims from dynamic source-file, provider-location or utilization record totals.
  const scale = dynamicScale ? (() => {
    const byLabel = label => displayedScale.find(item => item.label === label);
    const exactCount = item => /^\d[\d,]*$/.test(item?.figure ?? '') ? Number(item.figure.replaceAll(',', '')) : null;
    const currentAnswer = faq.find(item => item.question === 'How current is the market information?')?.answer ?? '';
    const npi = data.find(item => item.family === 'Providers')?.includes?.find(item => /Every individual and organization in the national NPI registry/i.test(item));
    const files = displayedScale.find(item => /source files/i.test(item.label));
    const counties = byLabel('Counties & equivalents'), zips = byLabel('ZIP areas');
    // The approved dataset count is the Intel inventory (facts.mjs intelSourceDatasetCount), not the
    // page's stale "150+" line and not the live source-file total, which moves as files are added.
    if (!files || !npi ||
        !(exactCount(counties) >= 3200) || !(exactCount(zips) >= 33000) ||
        !/checks the CMS catalogs every day for new releases/i.test(currentAnswer)) {
      throw new Error('Live data-scale evidence is unavailable or no longer supports the county, ZIP and daily-check claims; review before refreshing.');
    }
    return [
      { figure: intelDatasetFigure, label: 'healthcare datasets', text: files.text },
      { figure: 'Every NPI', label: 'in the national provider registry', text: npi },
      { figure: '33,000+', label: 'ZIP areas and 3,200+ counties', text: zips.text + ' ' + counties.text },
      { figure: 'Daily', label: 'checks for new CMS releases', text: currentAnswer },
    ];
  })() : displayedScale;
  const caveats = [];
  const scaleNote = clean(first(/<p class="cm-data-scale-note">([\s\S]*?)<\/p>/, scaleSection));
  if (scaleNote) caveats.push(scaleNote);
  for (const html of [home, platform, dataPage, solutions, faqPage, features]) {
    for (const [, fragment] of html.matchAll(/<p[^>]*>((?:Feature availability|Coverage depends|Available research and analysis)[\s\S]*?)<\/p>/g)) {
      const text = clean(fragment);
      if (!caveats.includes(text)) caveats.push(text);
    }
  }
  if (settingsNote && !caveats.includes(settingsNote)) caveats.push(settingsNote);
  const count = /<p>(\d+)(?:<!-- -->)?\s*features in/.exec(features);
  return sanitize({
    overview: clean(first(/<p class="cm-hero-description">([\s\S]*?)<\/p>/, home)),
    legend: clean(first(/<p class="cm-features-legend">([\s\S]*?)<\/p>/, features)),
    publishedCount: count ? Number(count[1]) : null,
    pillars, areas, data, scale, ...(liveScale ? { liveScale } : {}),
    settings, otherSettings, managers,
    // Purchasing and the end of the trial are the fact sheet's (prices come from Intel's catalog); the rest are product answers.
    faq: faq.filter(item => !/^(How do we purchase|What happens when the trial ends)/.test(item.question)),
    caveats,
  });
}

/** The page without what the extractors never read: drawings, attributes and comments. */
const plain = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<([a-z][a-z0-9]*)\s[^>]*?(\/?)>/gi, '<$1$2>');

function faqOf(html, skip = /^$/) {
  const faq = [];
  for (const [, block] of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
    let found;
    try { found = JSON.parse(block); } catch { continue; }
    for (const node of found?.['@graph'] ?? (Array.isArray(found) ? found : [found])) {
      if (node?.['@type'] === 'FAQPage') for (const item of node.mainEntity ?? []) if (!skip.test(item.name)) faq.push({ question: item.name, answer: item.acceptedAnswer?.text ?? '' });
    }
  }
  return faq;
}

/** A page's `<section id="…">`, as published (empty when the page has none). */
function sectionOf(html, id) {
  const start = html.search(new RegExp(`<section\\b[^>]*\\bid="${id}"`));
  return start < 0 ? '' : html.slice(start, html.indexOf('</section>', start) + '</section>'.length);
}

/**
 * CareBase's capability index (cmcarebase.com/features#capability-index): one card per area (`<article id="resident-care">`), each with
 * its published count, name, a line on what it is for, the plan or add-on it needs, every capability, and any note under the list.
 */
function capabilityAreas(features) {
  return [...sectionOf(features, 'capability-index').matchAll(/<article\b[^>]*\bid="([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/article>/g)].map(([, key, html]) => {
    const card = plain(html);
    const count = first(/(\d+) capabilit(?:y|ies)\b/, clean(first(/^([\s\S]*?)<h3>/, card)));
    return {
      key,
      name: clean(first(/<h3>([\s\S]*?)<\/h3>/, card)),
      intro: clean(first(/<\/h3><p>([\s\S]*?)<\/p>/, card)),
      plan: clean(first(/<\/h3><p>[\s\S]*?<\/p><p>([\s\S]*?)<\/p><ul>/, card)),
      count: count === null ? null : Number(count),
      capabilities: [...(first(/<ul>([\s\S]*?)<\/ul>/, card) ?? '').matchAll(/<li>([\s\S]*?)<\/li>/g)].map(([, item]) => clean(item)),
      note: clean(first(/<\/ul><p>([\s\S]*?)<\/p>/, card)) || null,
    };
  });
}

export function extractCarebase({ home, features, faq }) {
  const f = plain(features);
  const h = plain(home);
  const areas = capabilityAreas(features);
  const index = plain(sectionOf(features, 'capability-index'));
  // The newest tools ("A closer look"): each card's last label is the tool's name, whatever the label before it ("New", "In focus").
  const newest = [...plain(sectionOf(features, 'recently-shipped')).matchAll(/<span>([^<]+)<\/span><\/div><h3>([\s\S]*?)<\/h3><p>([\s\S]*?)<\/p>/g)]
    .map(([, name, headline, text]) => ({ name: clean(name), headline: clean(headline), does: clean(text) }));
  const lifecycle = [...plain(sectionOf(features, 'resident-lifecycle')).matchAll(/<li><div><span>\d\d<\/span><div><h3>([\s\S]*?)<\/h3><p>([\s\S]*?)<\/p>/g)]
    .map(([, step, text]) => ({ step: clean(step), text: clean(text) }));
  const roles = [...plain(sectionOf(features, 'roles')).matchAll(/<span>\d\d<\/span><h3>([\s\S]*?)<\/h3><\/div><p><span>Sees<\/span>([\s\S]*?)<\/p><p><span>Does<\/span>([\s\S]*?)<\/p>/g)]
    .map(([, role, sees, does]) => ({ role: clean(role), sees: clean(sees), does: clean(does) }));
  // The home page's own figures: the strip under its hero (`<section id="top">`), each a figure and what it counts ("12–16 hrs",
  // "annual training tracked per direct care worker, by facility type").
  const figures = [...sectionOf(home, 'top').matchAll(/<div\b[^>]*\btabular-nums\b[^>]*>([\s\S]*?)<\/div>\s*<div\b[^>]*>([\s\S]*?)<\/div>/g)]
    .map(([, figure, label]) => ({ figure: clean(figure), label: clean(label) }));
  const pillars = [...h.matchAll(/<span>0\d<\/span><span>([^<]+)<\/span><\/div><h3>([\s\S]*?)<\/h3><p>([\s\S]*?)<\/p>/g)].map(([, area, title, why]) => ({ title: clean(title), why: clean(why), area: clean(area) }));
  // The tools that set it apart: each a heading, what it does, and a closing line; the "What sets it apart" section only.
  const apartFrom = h.indexOf('What sets it apart');
  const apart = apartFrom < 0 ? [] : [...h.slice(apartFrom, h.indexOf('</section>', apartFrom)).matchAll(/<h3>([\s\S]*?)<\/h3>((?:<p>[\s\S]*?<\/p>)+)/g)].map(([, title, paragraphs]) => {
    const parts = [...paragraphs.matchAll(/<p>([\s\S]*?)<\/p>/g)].map(([, text]) => clean(text)).filter(Boolean);
    return { title: clean(title), why: parts.slice(0, -1).join(' ') || parts[0], area: parts.length > 1 ? parts.at(-1) : 'What sets it apart' };
  });
  const beforeAfter = [...h.matchAll(/<span><span>Before: <\/span>([\s\S]*?)<\/span><span><span>With CareBase: <\/span>([\s\S]*?)<\/span>/g)].map(([, before, after]) => ({ before: clean(before), after: clean(after) }));
  const chapters = [...h.matchAll(/<span>(55 Pa\. Code Chapter \d+)<\/span><h3>([\s\S]*?)<\/h3><p>([\s\S]*?)<\/p><p>([\s\S]*?)<\/p><ul>([\s\S]*?)<\/ul>/g)].map(([, chapter, title, text, record, list]) => ({
    chapter: clean(chapter), title: clean(title), text: `${clean(text)} ${clean(record)}`.trim(), highlights: [...list.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(([, item]) => clean(item)),
  }));
  // The page's own figure ("112 capabilities across 8 areas"), which the refresh checks against what it read.
  const published = /(\d+)\+? capabilities across (\d+)\b/.exec(clean(f));
  const intro = /The full capability index[\s\S]*?<p>([\s\S]*?)<\/p>/.exec(f)?.[1];
  // Which plan covers what: the note beside the index's heading ("A plan that fits your facility"), a title, its text and a link.
  const plans = /<div><p>[^<]*<\/p><p>([\s\S]*?)<\/p><a>/.exec(index)?.[1];
  const caveats = [
    ...apart.flatMap(item => (/not a prediction/.test(item.why) ? [item.why.split('. ').find(sentence => /not a prediction/.test(sentence))] : [])),
    ...faqOf(faq).filter(item => /^Does it guarantee|^What does it not replace/.test(item.question)).map(item => item.answer),
  ].filter(Boolean);
  return sanitize({
    overview: clean(/<\/h1>[\s\S]*?<p>([\s\S]*?)<\/p>/.exec(h)?.[1]),
    summary: clean(/In plain English[\s\S]*?<\/h2>(?:<\/div>)?<p>([\s\S]*?)<\/p>/.exec(h)?.[1]),
    figures,
    intro: clean(intro), legend: clean(plans),
    publishedCount: published ? Number(published[1]) : null,
    publishedAreas: published ? Number(published[2]) : null,
    pillars: [...pillars, ...apart], areas, newest, lifecycle, roles, beforeAfter, chapters,
    // Prices are the fact sheet's (read from billing); the rest are product answers.
    faq: faqOf(faq, /^How much does it cost/),
    caveats: [...new Set(caveats)],
  });
}

export const products = {
  'caremetric-intel': {
    file: 'intel-features.json', site: 'https://www.caremetricintel.com',
    pages: { home: ['/', 'intel-home.html'], features: ['/features', 'intel-features.html'], platform: ['/platform', 'intel-platform.html'], solutions: ['/solutions', 'intel-solutions.html'], data: ['/data', 'intel-data.html'], faq: ['/faq', 'intel-faq.html'] },
    extract: ({ home, features, ...detail }) => extractIntel(home, features, detail),
    check: body => {
      const total = body.areas.reduce((sum, area) => sum + area.features.length, 0);
      // All configured targeting segments, all compact additional settings, and no stray pillar.
      if (!body.overview || !body.legend || body.faq.length < 10 || new Set(body.faq.map(item => item.question)).size !== body.faq.length || body.faq.some(item => !item.question || !item.answer)) {
        throw new Error('Intel catalog overview, legend or FAQ is missing, incomplete or duplicated; verify all published source routes.');
      }
      const strays = [...body.settings, ...body.otherSettings, ...body.managers].filter(card => body.pillars.some(pillar => pillar.title === card.name)).length;
      const expectedSettings = ['Physician practices & clinics', 'Behavioral health', 'Rehabilitation & therapy', 'Diagnostics, dialysis & DME', 'Other healthcare organizations'];
      if (body.liveScale && (body.liveScale.length !== 6 || !expectedSettings.every(name => body.otherSettings.some(item => item.name === name)))) {
        throw new Error('Intel live metric definitions or additional healthcare settings are incomplete; update the extractor.');
      }
      if (body.areas.length < 5 || total < 50 || body.data.length < 5 || body.pillars.length < 5 || body.settings.length !== 5 || body.managers.length < 3 || !body.scale.length || strays) {
        throw new Error(`Intel's pages changed shape (areas ${body.areas.length}, features ${total}, data ${body.data.length}, pillars ${body.pillars.length}, settings ${body.settings.length}, managers ${body.managers.length}, figures ${body.scale.length}${strays ? `, ${strays} pillars read as settings or managers` : ''}); update the extractor.`);
      }
      if (body.publishedCount && body.publishedCount !== total) throw new Error(`Intel's features page says ${body.publishedCount} features but ${total} were read.`);
      // Reject same-count stale pages that still advertise the feature retired in Intel #761 or omit #766.
      if (body.areas.some(area => area.features.some(feature => /\bbook[\s-]+balanc(?:e|ing)\b/i.test(feature.name)))) {
        throw new Error('Intel catalog includes retired Book balance; verify the deployed feature page.');
      }
      const discovery = body.areas.flatMap(area => area.features.filter(feature => feature.name === 'New providers').map(feature => ({ area, feature })));
      if (discovery.length !== 1 || discovery[0].area.key !== 'prospecting' || discovery[0].feature.access !== null) {
        throw new Error('Intel New providers is missing, duplicated or has an unreviewed area/access label; verify the deployed feature page.');
      }
      return `${body.areas.length} areas, ${total} features, ${body.data.length} data families and ${body.faq.length} answers`;
    },
  },
  carebase: {
    file: 'carebase-features.json', site: 'https://cmcarebase.com',
    pages: { home: ['/', 'carebase-home.html'], features: ['/features', 'carebase-features.html'], faq: ['/faq', 'carebase-faq.html'] },
    extract: pages => extractCarebase(pages),
    check: body => {
      const total = body.areas.reduce((sum, area) => sum + area.capabilities.length, 0);
      // An area read without its name, its line, its plan or every capability it counts; a chapter card read as a reason to choose it.
      const partial = body.areas.filter(area => !area.name || !area.intro || !area.plan || area.capabilities.length !== area.count).map(area => area.key);
      const strays = body.pillars.filter(pillar => body.chapters.some(chapter => chapter.title === pillar.title)).length;
      if (!body.overview || !body.summary || !body.intro || !body.legend || body.areas.length < 6 || total < 80 || partial.length || body.pillars.length < 3 || strays
        || !body.figures.length || !body.newest.length || body.roles.length < 4 || body.lifecycle.length < 4 || body.beforeAfter.length < 2 || body.chapters.length < 2 || body.faq.length < 10) {
        throw new Error(`CareBase's pages changed shape (areas ${body.areas.length}, capabilities ${total}${partial.length ? `, partly read: ${partial.join(', ')}` : ''}, pillars ${body.pillars.length}${strays ? ` (${strays} from the chapters)` : ''}, figures ${body.figures.length}, newest ${body.newest.length}, roles ${body.roles.length}, lifecycle ${body.lifecycle.length}, before and after ${body.beforeAfter.length}, chapters ${body.chapters.length}, answers ${body.faq.length}${body.intro && body.legend ? '' : ', no intro or plan note'}); update the extractor.`);
      }
      if (body.publishedCount !== total || body.publishedAreas !== body.areas.length) {
        throw new Error(`CareBase's features page says ${body.publishedCount ?? 'no number of'} capabilities across ${body.publishedAreas ?? 'no number of'} areas but ${total} across ${body.areas.length} were read.`);
      }
      return `${body.areas.length} areas, ${total} capabilities, ${body.pillars.length} reasons and ${body.faq.length} answers`;
    },
  },
};

async function main() {
  const from = option('--from');
  const only = option('--only');
  if (only && !products[only]) throw new Error(`--only takes one of: ${Object.keys(products).join(', ')}.`);
  let stale = false;
  for (const [product, spec] of Object.entries(products)) {
    if (only && product !== only) continue;
    const pages = Object.fromEntries(await Promise.all(Object.entries(spec.pages).map(async ([name, [path, saved]]) => [name, await page(spec.site, path, from ? `${from}/${saved}` : null)])));
    edits = new Set();
    const body = spec.extract(pages);
    const summary = spec.check(body);
    const catalog = {
      product,
      sources: Object.fromEntries(Object.entries(spec.pages).map(([name, [path]]) => [name, `${spec.site}${path}`])),
      // For Intel's live-statistics layout, fingerprint the actual extracted, sanitized catalog rather than the
      // rendered counters, update timestamps and loading state. The dynamic values are not static claims.
      contentSha256: createHash('sha256').update(body.liveScale ? JSON.stringify(body) : Object.values(pages).map(pageText).join('\n')).digest('hex').slice(0, 16),
      edits: [...edits].sort(),
      ...body,
    };
    const target = new URL(`../server/agents/content/${spec.file}`, import.meta.url);
    const current = await readFile(target, 'utf8').then(JSON.parse).catch(() => null);
    const comparable = value => JSON.stringify({ ...value, reviewed: undefined });
    if (args.includes('--check')) {
      if (!current || comparable(current) !== comparable(catalog)) { console.error(`${product}: the published features changed; run npm run refresh:features and review the diff.`); stale = true; }
      else console.log(`${product}: current (${summary}).`);
      continue;
    }
    const reviewed = current && comparable(current) === comparable(catalog) ? current.reviewed : new Date().toISOString().slice(0, 10);
    await writeFile(target, `${JSON.stringify({ reviewed, ...catalog }, null, 2)}\n`);
    console.log(`${product}: wrote ${summary}.`);
  }
  if (stale) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
