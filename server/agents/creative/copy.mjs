/**
 * What the Creative Director says to the model, the shapes it asks for, and how a brief's answer becomes draft assets.
 *
 * Two calls per brief, both structured JSON with closed schemas:
 * 1. The concept and the final copy (the hero variant, "A") on the quality tier: one big idea, the landing page, the layout, and the
 *    exact words.
 * 2. Two to four more variants on the draft tier, each on a different hook (problem, proof, offer, curiosity, demo), so a brief yields
 *    three to five variants.
 * Facts come only from the fact source (the fact sheet and the sales playbook, in the cached system prompt); the offer only from billing
 * (offers.mjs); the voice, banned phrases and disclaimers from the brand kit; and the learnings from past results. Every word is then
 * checked in code (compliance.mjs) before anything is rendered.
 */
import { careSettingText, catalogGuidance } from '../content/features.mjs';
import { factSheetText, onFactsChange, intelPrimaryMarketingSegments, intelMarketingPriority } from '../content/facts.mjs';
import { linkablePages, playbookFor, playbookText } from '../../growth/playbook.mjs';
import { intelEditorialGuidance } from '../content/intel-editorial.mjs';
import { audienceKicker, audienceTarget, kindsNamed, namesAudience } from '../content/audience.mjs';
import { layouts, productNames } from './layouts.mjs';
import { offerFor } from './offers.mjs';
import { placementsFor, videoLengths, videoPlacement } from './specs.mjs';
import { themeFor } from './themes.mjs';

// creative-concept.11 and creative-variants.11 (2026-11-19): a county snapshot sends the reader to Intel's free county report.
// creative-concept.15 and creative-variants.15 (workforce review, 2026-12-02): Intel's offer and trial follow the fact sheet. Until then the
// prompt described founding member pricing ("never goes up"), which the checks have refused since November 29, and a plan Intel no longer has.
// creative-concept.16 and creative-variants.16 (owner direction, 2026-12-05: "It needs to define who you are talking to"): the kicker is
// required and names the brief's kind of organization, every layout draws it, and the primary text names it too (checked in code).
// creative-concept.17 and creative-variants.17 (2026-12-08): Intel plans start at $99 per month, and Kevin is never Dr.
export const conceptPromptVersion = 'creative-concept.17';
export const variantsPromptVersion = 'creative-variants.17';
// The one rewrite of variants a code check blocked (tasks.mjs, request): the variants prompt, asked to fix only what the checks named.
export const rewritePromptVersion = 'creative-rewrite.1';
export const hooks = Object.freeze(['problem', 'proof', 'offer', 'curiosity', 'demo']);
const labels = ['A', 'B', 'C', 'D', 'E'];

const rules = `Rules for every word you write:
- State facts about CareMetric only from the fact sheet below, exactly as written: what each product does and who it is for, prices, plans, trials and the Founders Sale. Never a number, statistic, price, discount, percentage or deadline that is not there.
- The Founders Sale is retired. Never offer a percentage off on CareBase, Train, or CareMetric Intel. CareMetric Intel prices are permanent: Local $99, Team $199 and Multi-state $499 per month. Annual billing is 10 months' price. Enterprise starts at $18,000 a year. Each plan's price includes its marketers (Local 3, Team 5, Multi-state 10), with no per-marketer fee; a team that needs more moves up a plan. Never give Intel an introductory year, a later step-up, founding member pricing, a price lock, or a lifetime rate: those offers are retired, and an asset that states one is refused. Never call Kevin Deyarmin Dr. or Doctor. In outreach and marketing, never say "estimates" or "labeled estimates". Say the figure is built with our proprietary formulas using CMS data. Never tell anyone to enter or use a code, and never invent a deadline, a limit or scarcity.
- Never promise or guarantee an outcome (passing a survey or inspection, avoiding citations, more referrals, revenue or admissions). Never say a product ensures compliance, is 100% compliant, certified, approved or endorsed. No superlatives such as best, #1, leading or only.
- Never say or imply that CMS, Medicare, Medicaid, the state or any government body approves, endorses, certifies or partners with CareMetric. Using CMS or Census data is not an endorsement.
- Name CareMetric Intel's datasets as the fact sheet does: "CMS and other datasets". Never say "public data", "publicly available data", "public datasets", or "open data". Intel's reports and rankings are built with proprietary formulas. Do not call the datasets themselves proprietary, exclusive, or licensed. In outreach and marketing, never say "estimates" or "labeled estimates". Say the figure is built with our proprietary formulas using CMS data.
- Never state or imply anything about the reader's own health, finances, age or other personal attributes (Meta's personal-attributes policy): speak about organizations and their work. "Tracking training hours across your homes?" is fine; "Are you struggling with..." is not.
- No patient, resident or person by name, no health information about anyone, no testimonials, customer quotes, case studies or results. A quote is CareMetric's own line, attributed to CareMetric or the product.
- Never name or compare with a competitor. Never present a call, a meeting or a demo booking as a step; the next step is the free trial or the product's own page. Never mention AI that uses voice or the phone, and never mention AI writing.
- Brand: "CareMetric" is one word, exactly so. Products: CareMetric CareBase (or CareBase), CareMetric Intel (or Intel).
- Vocabulary: "Assisted Living Facility" or "ALF", never "Assisted Living Residence" or "ALR"; the state's inspectors are "surveyors", never "auditors"; never "prove", "proof" or "evidence" about CareBase (a "proof" hook shows a concrete capability or fact instead).
- Plain text only: no markdown, no emoji, no hashtags, no links in the copy.`;

/**
 * Who each product's ads are for, from the fact sheet's "who it is for" (content/facts.mjs), so creative never narrows a product to part of
 * its market. The primary marketing segments drive default rotation; hospitals remain supported for explicitly targeted briefs.
 */
export const segments = Object.freeze({
  'caremetric-intel': Object.freeze([...intelPrimaryMarketingSegments, 'hospitals']),
  carebase: Object.freeze(['Pennsylvania personal care homes and Assisted Living Facilities']),
});
const roles = {
  'caremetric-intel': 'Owners, administrators and marketing, business development or community liaison leaders',
  carebase: 'Owners, administrators and training or compliance leads',
};
const listed = items => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0]);
/** A brief's audience: the product's roles at one segment, or at every kind of organization the product is for. */
export function audienceFor(product, segment = null) {
  const list = segments[product] ?? [];
  const defaults = product === 'caremetric-intel' ? intelPrimaryMarketingSegments : list;
  return `${roles[product] ?? 'Owners and leaders'} at ${segment && list.includes(segment) ? segment : listed(defaults)}`;
}
/**
 * The Intel segment `text` already names, if any: the one it names first (content/audience.mjs), so a post that opens "Hospice teams" and
 * later mentions the hospitals its residents use is a hospice post. Products with one audience have no segment.
 */
export const namedSegment = (product, text = '') => ((segments[product] ?? []).length > 1 ? kindsNamed(text, product).find(kind => segments[product].includes(kind)) ?? null : null);
/**
 * The Intel segment a planned brief aims at: the one its plan text names, else the next in turn (`turn`, a running count) that this plan
 * has not used yet (`used`), so the plans reach every kind of organization Intel is for. Products with one audience have no segment.
 */
export function segmentFor(product, text = '', turn = 0, used = new Set()) {
  const list = product === 'caremetric-intel' ? intelPrimaryMarketingSegments : segments[product] ?? [];
  if (list.length < 2) return null;
  const named = namedSegment(product, text);
  if (named) return named;
  const start = ((turn % list.length) + list.length) % list.length;
  const order = [...list.slice(start), ...list.slice(0, start)];
  return order.find(segment => !used.has(segment)) ?? order[0];
}
const lowerFirst = value => value.charAt(0).toLowerCase() + value.slice(1);

/**
 * Flat lines beside better ones on the same facts, each stopping the reader a different way, shown to the model as the bar for its copy
 * (owner direction 2026-11-14: the creative was accurate and plain but weak as marketing, and it must catch the eye at once).
 * copy.test.mjs holds every better line to the same copy rules the drafts meet.
 */
export const craftExamples = Object.freeze([
  Object.freeze({ product: 'carebase', move: 'drop the reader into a moment they know', flat: 'CareBase keeps your survey documents in one place.',
    headline: 'The surveyor is here. Is your binder?',
    primaryText: 'Skip the scramble. Survey Day Mode puts the entrance-conference checklist, latest binder and on-shift roster on one screen.' }),
  Object.freeze({ product: 'caremetric-intel', move: 'ask the question they already ask themselves', flat: 'CareMetric Intel helps you manage your referral sources.',
    headline: 'Who actually sends you referrals?',
    primaryText: 'See which calls and visits lead somewhere. Intel ties each one to the referrals your team records.' }),
  Object.freeze({ product: 'caremetric-intel', move: 'tell them to stop what wastes their week', flat: 'Intel helps your team plan its visits.',
    headline: 'Stop guessing which offices to visit',
    primaryText: 'Give every visit a reason before anyone gets in the car. Intel builds your team a focused list of referral sources.' }),
]);

const craft = `How great ad creative works here:
- Stop the scroll first. The headline is drawn large on the image and opens every video as moving text, so it is all most people will ever read: under a second, with a thumb already moving. It has to jolt the right reader into thinking "that's us" or "wait, what?" before they scroll on. A headline that only describes the product is invisible, however accurate it is.
- Short hits harder: the fewer the words, the bigger the type. Aim for three to seven words, and make the first two or three carry the punch.
- Ways to stop the right reader (pick the one that fits the angle, and use a different one in each variant): drop them into a moment they know from their own week; ask the question they already ask themselves about their work; name the frustration out loud; draw a sharp contrast; tell them to stop doing the thing that wastes their time.
- Never open the headline or the primary text with CareMetric, the product's name, a feature's name or a line that could open any software ad ("Introducing...", "Software for...", "Manage your..."). The hook comes first; the product arrives as the answer.
- Say who the ad is for, every time. A reader must never wonder whom the ad is talking to, and "you" and "your team" alone never say it. The kicker, the small line above the headline, is required: it names the reader by their work and the kind of organization the brief's audience names, in plain words ("For hospice marketing teams", "For nursing home admissions teams", "For personal care home administrators"; for a brief that names several kinds, "For healthcare marketing teams"). Every image draws it and every video opens with it, so the headline can spend every word on the hook. The primary text names them too, in its first or second sentence ("Home health marketers, ..." or "... your hospice's referral sources"), because the feed shows it beside the image. For CareMetric Intel, code checks both: copy whose kicker or primary text does not name the brief's kind of organization is not used.
- The first sentence of the primary text is the second hook: the feed shows only its start before "See more", so it keeps the tension the headline opened. A video's first beat does the same; the product arrives once the reader is hooked.
- Start from the reader, not the product. Picture the person the brief names in a real moment of their work: the Monday planning meeting, the drive between offices, the numbers the owner wants by Friday, the binder before a survey. Name what their team wants or what slows their work down, in their own words, then show how the product gets them there. Benefit first, feature second: the feature is the reason to believe.
- Be specific and vivid. A concrete picture of their work beats any adjective. The real names of real things (a surveyor, a binder, a referral source, a discharge planner, a territory) beat categories (documentation, stakeholders, operations).
- Sound like a confident peer who knows their work, not a brochure. Speak to "you" and "your team". Use strong, plain verbs: see, know, plan, open, find, stop, keep. Vary the rhythm: a short sentence lands hard after a longer one.
- Stopping power never excuses confusion. A stranger must understand the headline on its own, at a glance, without the picture or any other context. A pun, an inside joke, a vague slogan ("Care, simplified") or a string of fragments ("Territory. Clarity. Growth.") stops nobody. Every line follows the fact sheet's "How everything must read"; code refuses its empty words, three one- or two-word sentences in a row and any sentence over 30 words, so make the copy land inside those limits.
- Flat against better, on the same facts (write your own lines; never reuse these):
${craftExamples.map(item => `  To ${item.move}. Flat: "${item.flat}" Better: the headline "${item.headline}" with the primary text "${item.primaryText}"`).join('\n')}
- One idea per asset. The primary text earns the click in complete sentences: hook first, then the product as the way there through one concrete feature, then a next step that feels easy. The call to action is two to four words that say what happens next.
- Hooks: "problem" opens on a frustration the reader's team knows from its own week, as a pointed question or a moment they recognize, then shows the way out; "proof" turns one concrete capability or fact from the fact sheet into what it lets the reader do, said so it lands as news; "offer" leads with the free trial or the Founders Sale exactly as written, and says what the reader can do with it first; "curiosity" opens a loop the landing page closes, with a surprising but true angle on the reader's work, never clickbait; "demo" shows the product at work on screen (pair it with the screenshot layout when a screenshot is available).
- Layouts: headline (a strong line and a supporting line), stat (one number from the fact sheet, its label and its source), screenshot (a product screenshot in a window frame; only with a screenshot id from the request), quote (a short line attributed to CareMetric or the product), offer (the offer card; only when the request names an offer), checklist (three to five short capabilities), split (landscape placements: headline on a color block, support beside it).
- Lengths: headline up to 40 characters for Meta and Google (Google allows 30 at most), 70 for LinkedIn and YouTube; primary text 90 to 125 characters for Meta, up to 150 for LinkedIn, 90 for Google; description up to 30 characters. A video's beats are three to eight short lines of up to 60 characters, read on screen in order; the last one leads to the call to action.
- Write for the brand voice in the request, and in the product's brand theme (brandTheme): every asset is drawn in that theme's own colors, type and logo, so the words should suit it. CareMetric Intel's theme is Emberline, and its tagline "Set your marketing on FIRE!" may be used exactly as written; CareBase's theme is calm and plain, with no tagline.
- Sell one thing the product does per asset, and what it means to this audience. The product's own catalog follows these instructions: for CareMetric Intel every published feature by area, why each part matters, the data behind it (what is included, its source, the decision it helps make and its limit), each care setting and the manager view; for CareMetric CareBase every capability by module, why it matters, the tools that set it apart, a resident's record from inquiry to move-out, what each role sees and does, and each chapter's requirements. Pick one feature or capability (or one kind of data) and sell the decision it helps make or the work it saves, from the reader's side of the desk; when the brief names a feature focus, lead with it. Across a brief's variants, show different features rather than the same one reworded. Plain specifics are your reasons to believe, and they beat broad claims: "a planned day with a reason for each stop", "import referrals from your EMR's reports as CSV", "open Survey Day Mode when the surveyor walks in", "a binder PDF built from your live records".
- Stay inside what the catalog says. ${catalogGuidance} For Intel, describe the free trial as the fact sheet's Offers word it (its length and what it covers, in one county), and name no plan the fact sheet does not list; results come from what the team records or imports. Intel is a marketing workspace, not a compliance product: never lead with compliance, the Stark limit or expense tracking, and never sell Intel as a compliance tool. Its expense tools are a small part of it (they support a compliance program and are not legal advice); when spend comes up, show it as part of the field work it serves.
- Learn from the learnings: lean toward what won, away from what lost, and never repeat a recent headline.
- When the request has "data", the asset is a county snapshot: one Medicare or Census figure about one county, drawn with the stat layout. Code prints the figure, its label and its source exactly as "data" gives them, whatever the overlay says. Write the headline and the text around it for the one care setting the request's audience names (home health or hospice), never another: why that number matters to an agency of that kind serving the county, and that the free county report, emailed for any county, shows the hospitals its residents use and the providers of every kind located there. A figure about how few agencies serve most of the patients, or how many agencies compete for them, is the question "where does yours rank?": ask it, never answer it. Write no number, share, year or amount yourself (write "three", not "3"), never say the figure is about the reader's own agency, and never call it a ranking or a score.
- Before you answer, write at least five headlines on different angles and keep the one that would stop a busy reader mid-scroll. Then reread every line as that reader: would they stop, and would they understand it at once? If a headline could open any software ad, or a line reads like a product manual, a feature list or a slogan, rewrite it.`;

const buildConceptSystem = () => `You are the Creative Director at CareMetric, a small company that makes software for healthcare and senior-care organizations. You write like a seasoned direct-response copywriter who knows these organizations' work from the inside. You turn a marketing brief into one ad concept and its final copy. CareMetric's owner approves every asset before it runs; code checks every word either way.

Who sees the ads (the fact sheet's "who it is for"):
- CareMetric CareBase: ${lowerFirst(audienceFor('carebase'))}.
- CareMetric Intel: ${lowerFirst(audienceFor('caremetric-intel'))}. These are existing targeted creative segments, not the product's eligibility. ${intelMarketingPriority} CareMetric Intel is healthcare market intelligence, competitive analytics and referral CRM for healthcare organizations across specialties, not only home health and hospice. General product ads must communicate that broad scope: hospitals, physician practices, behavioral health, rehabilitation, therapy, senior care, diagnostics, dialysis, DME and other healthcare organizations. Keep sector-specific ads relevant to their approved audience and do not change targeting, spend or campaign eligibility. Write for the audience the brief names, and name it: when it names one kind of organization, speak to that one in its own words and say which it is (an agency is home health or hospice; a hospital, a nursing home or a personal care home is not an agency); when it names several, speak to what they share (marketing to referral sources, planning territory and outreach, keeping recorded referrals in one place) and name them as healthcare or senior care marketing teams. The request's audienceLine is the plain line code draws on the image when your kicker does not name the audience; write a better one in the reader's own words if you can.

${craft}

${rules}

For Intel only, apply the editorial strategy without overriding the brief, renderer capabilities or approval rules:
${intelEditorialGuidance}

Answer with one JSON object and nothing else: concept (bigIdea, the one insight about the reader's work the ad turns on, in a sentence and never just a feature's name; angle; visualDirection; landingPageId from the request's pages) and hero, the final copy: hook, layout, headline, primaryText, description, cta, altText (one plain sentence describing the image) and overlay (kicker, always filled: who the ad is for; stat, statLabel, statSource, quote, quoteSource, offerLine, checklist, screenshotId, beats; leave any other field empty when the layout does not use it).

${factSheetText()}

${playbookText()}`;
/** Built again whenever the facts change (onFactsChange), so the model quotes the prices the checks hold it to. */
export let conceptSystem = buildConceptSystem();
onFactsChange(() => { conceptSystem = buildConceptSystem(); });

const buildVariantsSystem = () => `You are a senior copywriter on CareMetric's creative team. You write more variants of an approved ad concept, each on a different hook, so the team can test them against each other. Each variant is a real alternative worth testing, a different way into the reader's week, never the hero reworded. CareMetric's owner approves every asset before it runs; code checks every word either way.

${craft}

${rules}

For Intel only, apply the editorial strategy without overriding the brief, renderer capabilities or approval rules:
${intelEditorialGuidance}

Answer with one JSON object and nothing else: variants, each with hook (different from the hero's and from each other's), layout, headline, primaryText, description, cta, altText and overlay (the same fields as the hero's; the kicker always names who the ad is for, as the hero's does).

${factSheetText()}

${playbookText()}`;
/** Built again whenever the facts change (onFactsChange), so the model quotes the prices the checks hold it to. */
export let variantsSystem = buildVariantsSystem();
onFactsChange(() => { variantsSystem = buildVariantsSystem(); });

const text = { type: 'string' };
const overlaySchema = {
  type: 'object', additionalProperties: false, required: ['kicker', 'stat', 'statLabel', 'statSource', 'quote', 'quoteSource', 'offerLine', 'checklist', 'screenshotId', 'beats'],
  properties: { kicker: text, stat: text, statLabel: text, statSource: text, quote: text, quoteSource: text, offerLine: text, checklist: { type: 'array', items: text },
    screenshotId: text, beats: { type: 'array', items: text } },
};
const copySchema = {
  type: 'object', additionalProperties: false, required: ['hook', 'layout', 'headline', 'primaryText', 'description', 'cta', 'altText', 'overlay'],
  properties: { hook: { type: 'string', enum: [...hooks] }, layout: { type: 'string', enum: [...layouts] }, headline: text, primaryText: text, description: text, cta: text, altText: text, overlay: overlaySchema },
};
export const conceptSchema = {
  type: 'object', additionalProperties: false, required: ['concept', 'hero'],
  properties: {
    concept: { type: 'object', additionalProperties: false, required: ['bigIdea', 'angle', 'visualDirection', 'landingPageId'], properties: { bigIdea: text, angle: text, visualDirection: text, landingPageId: text } },
    hero: copySchema,
  },
};
export const variantsSchema = { type: 'object', additionalProperties: false, required: ['variants'], properties: { variants: { type: 'array', items: copySchema } } };

/**
 * What the model is told when variants come back once to be fixed (AI workforce review, 2026-12-09: a variant one text check blocked was
 * dropped, 28 for plain language in two weeks): the brief and concept as before, and each blocked variant with only the checks' own words
 * for what it failed. The hero is not sent, so the variants prompt's "a different hook from the hero's" never asks for a new hook.
 */
export function rewriteUserMessage(user, concept, failing) {
  const fields = ['hook', 'layout', 'headline', 'primaryText', 'description', 'cta', 'altText', 'overlay'];
  return JSON.stringify({ ...JSON.parse(user), concept, variantsWanted: failing.length,
    rewrite: failing.map(({ variant, problems }) => ({ ...Object.fromEntries(fields.map(key => [key, variant[key]])), problems: [...new Set(problems)].slice(0, 6) })),
    instruction: 'CareMetric\'s checks blocked each variant in "rewrite". Write each one again on its own hook and layout, changing only what its problems name, and answer with one variant for each, in the same order.' });
}

/** The pages an asset about `product` may send people to: the product's own pages (the playbook's), by id. */
export const landingPages = product => linkablePages(product).map(page => ({ id: page.id, label: page.label, url: page.url }));

const oneLine = value => String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
const cap = (value, limit) => { const line = oneLine(value); return line.length > limit ? line.slice(0, limit) : line; };

/** What the model is told about the brief: CareMetric's own words and settings only. */
export function briefUserMessage(context, { screenshots = [] } = {}) {
  const brief = context.brief;
  const kit = context.brandKit ?? {};
  const offer = brief.offerCode ? offerFor(brief.offerCode) : null;
  const theme = themeFor(brief.product);
  return JSON.stringify({
    brandTheme: theme ? { name: theme.name, mode: theme.mode, tagline: theme.tagline } : null,
    product: productNames[brief.product], goal: brief.goal, audience: brief.audience, audienceLine: audienceKicker(audienceTarget(brief.product, brief.audience)) || null,
    angle: brief.angle || null, platforms: brief.platforms, formats: brief.formats,
    // The site's own paragraph for the one kind of organization the brief aims at, if it names exactly one.
    careSetting: (() => { const named = (segments[brief.product] ?? []).filter(segment => String(brief.audience ?? '').toLowerCase().includes(segment)); return named.length === 1 ? (careSettingText(brief.product, named[0]) ?? (brief.product === 'caremetric-intel' && named[0] === 'assisted living facilities' ? 'Research older-adult demographics, licensed-home and bed supply where state files are loaded, local demand, expansion locations and community partners. Track outreach and recorded referrals in the CRM.' : null)) : null; })(),
    videoLengths: brief.formats.includes('video') ? brief.videoLengths : [], offer: offer ? { name: offer.name, terms: offer.terms } : null,
    planText: context.planText ?? null,
    // A county snapshot's figure (data.mjs): code prints it; the words around it are the model's.
    data: brief.facts?.stat ? { place: brief.facts.place, figure: `${brief.facts.stat} ${brief.facts.statLabel}`, source: brief.facts.statSource } : null,
    brandVoice: kit.voiceNotes || null, bannedPhrases: kit.bannedPhrases ?? [], requiredDisclaimers: kit.requiredDisclaimers ?? [],
    pages: landingPages(brief.product).map(({ id, label }) => ({ id, label })),
    screenshots: screenshots.map(({ id, label }) => ({ id, label })),
    learnings: (context.learnings ?? []).map(item => ({ platform: item.platform, pattern: `${item.kind}: ${item.value}`, verdict: item.verdict, samples: item.samples })),
    recentHeadlines: (context.recentHeadlines ?? []).slice(0, 20),
    revision: context.parent ? { previous: { hook: context.parent.hookType, layout: context.parent.layout, headline: context.parent.headline, primaryText: context.parent.primaryText,
      description: context.parent.description, cta: context.parent.cta, overlay: context.parent.overlay }, ownerNote: brief.revisionNote } : null,
  });
}

/**
 * One variant as the code keeps it: trimmed, one line each, an overlay with only usable parts, and a layout it can draw. With the brief's
 * audience (`target`, content/audience.mjs), a kicker that does not name it is replaced by the plain line that does, so every image says
 * who it is for.
 */
export function normalizeVariant(raw, { screenshots = [], offer = null, target = null } = {}) {
  const overlay = raw.overlay ?? {};
  const shots = new Set(screenshots.map(shot => shot.id));
  const clean = {
    hook: hooks.includes(raw.hook) ? raw.hook : 'problem', layout: layouts.includes(raw.layout) ? raw.layout : 'headline',
    headline: cap(raw.headline, 120), primaryText: cap(raw.primaryText, 600), description: cap(raw.description, 120), cta: cap(raw.cta, 30) || 'Learn more',
    altText: cap(raw.altText, 300),
    overlay: {
      kicker: cap(overlay.kicker, 60), stat: cap(overlay.stat, 20), statLabel: cap(overlay.statLabel, 80), statSource: cap(overlay.statSource, 80),
      quote: cap(overlay.quote, 160), quoteSource: cap(overlay.quoteSource, 60), offerLine: offer ? cap(overlay.offerLine, 60) : '',
      checklist: (Array.isArray(overlay.checklist) ? overlay.checklist : []).map(item => cap(item, 70)).filter(Boolean).slice(0, 5),
      screenshotId: shots.has(overlay.screenshotId) ? overlay.screenshotId : '',
      beats: (Array.isArray(overlay.beats) ? overlay.beats : []).map(item => cap(item, 60)).filter(Boolean).slice(0, 8),
    },
  };
  // A layout without its content draws as a headline, and the offer card only with a live offer.
  const o = clean.overlay;
  if ((clean.layout === 'screenshot' && !o.screenshotId) || (clean.layout === 'stat' && !o.stat) || (clean.layout === 'quote' && !o.quote)
    || (clean.layout === 'checklist' && o.checklist.length < 3) || (clean.layout === 'offer' && !o.offerLine)) clean.layout = 'headline';
  if (o.quote && !o.quoteSource) o.quoteSource = 'CareMetric';
  if (target && !namesAudience(o.kicker, target)) o.kicker = audienceKicker(target);
  return clean;
}

/** Hero first, then variants on hooks not yet used, up to five in all. */
export function chooseVariants(hero, variants = []) {
  const chosen = [hero];
  for (const variant of variants) {
    if (chosen.length >= 5) break;
    if (!chosen.some(item => item.hook === variant.hook) && variant.headline) chosen.push(variant);
  }
  return chosen.map((variant, index) => ({ ...variant, label: labels[index] }));
}

const videoAspects = { meta: ['9:16', '4:5', '1:1'], linkedin: ['1:1', '4:5', '9:16'], youtube: ['9:16', '1:1'], google: [] };

/**
 * Where each variant goes. Every variant gets one static placement per platform, taking the platform's placements in turn (the hero gets
 * the first); the hero and the second variant also get one video per requested length per platform (not Google display), in the shape that
 * suits the platform. Returns draft rows for private.creative_drafts_save, without the compliance verdict (the caller adds it).
 */
export function planPlacements({ brief, variants, landingBase, provider = 'internal' }) {
  const rows = [];
  for (const platform of brief.platforms) {
    const statics = placementsFor(platform, 'static');
    variants.forEach((variant, index) => {
      if (brief.formats.includes('static') && statics.length) {
        const spec = statics[index % statics.length];
        rows.push({ variant, platform, placement: spec.key, kind: 'static', width: spec.width, height: spec.height, lengthKey: null });
      }
    });
    if (brief.formats.includes('video') && videoAspects[platform]?.length) {
      variants.slice(0, 2).forEach((variant, index) => {
        brief.videoLengths.filter(length => videoLengths[length]).forEach((length, lengthIndex) => {
          const spec = videoPlacement(platform, videoAspects[platform][(index + lengthIndex) % videoAspects[platform].length]);
          if (spec) rows.push({ variant, platform, placement: spec.key, kind: 'video', width: spec.width, height: spec.height, lengthKey: length });
        });
      });
    }
  }
  return rows.map(row => ({
    platform: row.platform, placement: row.placement, kind: row.kind, layout: row.variant.layout, width: row.width, height: row.height, lengthKey: row.lengthKey,
    variantLabel: `${row.variant.label}${row.kind === 'video' ? `-${row.lengthKey}` : ''}`, hookType: row.variant.hook, concept: row.variant.concept ?? '',
    headline: row.variant.headline, primaryText: row.variant.primaryText, description: row.variant.description, cta: row.variant.cta, altText: row.variant.altText,
    overlay: row.variant.overlay, landingBase, provider: row.kind === 'video' ? provider : 'internal',
  }));
}

/** The landing page the concept chose, if it is one of the product's own; else the playbook's next step. */
export function landingFor(product, pageId) {
  const page = landingPages(product).find(item => item.id === pageId);
  return page?.url ?? playbookFor(product)?.nextStep?.url ?? null;
}
