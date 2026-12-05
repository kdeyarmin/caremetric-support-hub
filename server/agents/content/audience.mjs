/**
 * Who CareMetric Intel's marketing speaks to, and whether its words say so. Owner direction, December 5, 2026: the Creative Director
 * "ain't specifying who they are targeting ... especially on social posts. It needs to define who you are talking to." Every Intel image,
 * ad and organic post names its reader's kind of organization in plain words ("For hospice marketing teams", "Nursing home admissions
 * teams:"), never only "you" and "your team".
 *
 * Intel only: CareBase is set aside (owner, December 5, 2026: "We aren't doing anything with CareBase at this point. Only Intel"), so it
 * has no audience here, and its briefs and posts are checked as they were before.
 *
 * A kind is recognized by its own words, so a hospice ad that mentions the hospitals its county's residents use still names hospice, and
 * personal care homes and assisted living stay apart (Intel's editorial guidance: never interchangeable). The Creative Director, its checks
 * and the Social Media Manager all read the kinds here, so a brief, its image and the post that carries it agree on who they are for.
 */
import { intelPrimaryMarketingSegments } from './facts.mjs';

const intel = 'caremetric-intel';

/** Each kind of organization Intel is marketed to: the words that name it, and the line an image opens with when it is the audience. */
export const audienceKinds = Object.freeze({
  'home health agencies': Object.freeze({ pattern: /\bhome[- ]health\b/i, kicker: 'For home health marketing teams' }),
  'hospice agencies': Object.freeze({ pattern: /\bhospices?\b/i, kicker: 'For hospice marketing teams' }),
  'nursing homes': Object.freeze({ pattern: /\b(?:nursing homes?|nursing facilit(?:y|ies)|skilled nursing|SNFs?)\b/i, kicker: 'For nursing home marketing teams' }),
  'personal care homes': Object.freeze({ pattern: /\b(?:personal care homes?|PCHs?)\b/i, kicker: 'For personal care home marketing teams' }),
  'assisted living facilities': Object.freeze({ pattern: /\b(?:assisted living|ALFs?)\b/i, kicker: 'For assisted living marketing teams' }),
  hospitals: Object.freeze({ pattern: /\b(?:hospitals?|health systems?)\b/i, kicker: 'For hospital marketing teams' }),
});

/** The kinds Intel is marketed to: its five primary markets, then hospitals. */
export const intelKinds = Object.freeze([...intelPrimaryMarketingSegments, 'hospitals']);

/** The line an image opens with when its brief names several kinds: Intel's general ads speak to healthcare marketers as a whole. */
const sharedKicker = 'For healthcare marketing teams';
const generalWords = /\b(?:healthcare|health care|senior care|senior living|post-acute|post acute)\b/i;

/** The Intel kinds `text` names, in the order the text names them; none for another product. */
export function kindsNamed(text, product) {
  if (product !== intel) return [];
  const value = String(text ?? '');
  return intelKinds.map(kind => ({ kind, at: value.search(audienceKinds[kind].pattern) }))
    .filter(item => item.at >= 0).sort((a, b) => a.at - b.at).map(item => item.kind);
}

/**
 * Whom an Intel audience description is for: `{ product, kinds }`, the kinds it names. Null when it names none (a description in the
 * owner's own words that names no kind of organization, or an uploaded video's) or the product is not Intel: then nothing is checked.
 */
export function audienceTarget(product, audience) {
  const kinds = kindsNamed(audience, product);
  return kinds.length ? { product, kinds } : null;
}

/** The audiences an Intel social post may name: one kind of organization, or several at once. */
export const sharedAudience = 'healthcare organizations';
export const postAudiences = Object.freeze([...intelKinds, sharedAudience]);

/** An Intel post's target from its `audience` field: one kind, or all of them. Null for anything else, and for another product. */
export function postTarget(product, audience) {
  if (product !== intel) return null;
  if (intelKinds.includes(audience)) return { product, kinds: [audience] };
  return audience === sharedAudience ? { product, kinds: [...intelKinds] } : null;
}

/**
 * Whether `text` names the target: its one kind, or, when the target is several kinds, healthcare or senior care as a whole or at least two
 * of them ("home health and hospice teams"). One kind alone does not name several: Intel copy for any reader mentions the hospitals that
 * refer to it, and "Your team: see which hospitals send your patients" says nothing of who the reader is. With no target there is nothing
 * to check.
 */
export function namesAudience(text, target) {
  if (!target) return true;
  const value = String(text ?? '');
  if (target.kinds.length === 1) return audienceKinds[target.kinds[0]].pattern.test(value);
  return generalWords.test(value) || target.kinds.filter(kind => audienceKinds[kind].pattern.test(value)).length > 1;
}

/** The plain line that names the target on an image: "For hospice marketing teams". Empty with no target. */
export function audienceKicker(target) {
  if (!target) return '';
  return target.kinds.length === 1 ? audienceKinds[target.kinds[0]].kicker : sharedKicker;
}

/**
 * How well an approved image fits a post's target, from the line on it that names its audience (`kicker`): 2 when it names the post's own
 * audience, 1 when it names no audience at all (an image made before December 5, 2026), 0 when it is for a different one. A hospice post
 * never carries an image that says "For nursing home marketing teams".
 */
export function audienceFit(kicker, target) {
  if (!target) return 1;
  const named = kindsNamed(kicker, target.product);
  // "For healthcare marketing teams": for every kind at once.
  const general = named.length === 0 && generalWords.test(String(kicker ?? ''));
  if (target.kinds.length === 1) {
    if (named.includes(target.kinds[0])) return 2;
    return named.length ? 0 : 1;
  }
  if (named.length > 1 || general) return 2;
  return named.length ? 0 : 1;
}
