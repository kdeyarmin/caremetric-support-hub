/**
 * The team's instructions and the team's checks must agree. Each case here was found in production wording by the workforce review of
 * December 2, 2026 (docs/AI_WORKFORCE_REVIEW_2026-12-02.md): an instruction told a writer to say something its own check refuses, so the
 * work was written, refused and handed to the owner.
 */
import { describe, expect, it } from 'vitest';
import { googleSystem } from './ads/google.mjs';
import { trialCardTerms } from './content/facts.mjs';
import { outreachSystemPrompt } from './content/outreach.mjs';
import { systemPrompt as articleSystem } from './content/prompt.mjs';
import { textProblems } from './content/validate.mjs';
import { conceptSystem, variantsSystem } from './creative/copy.mjs';
import { creativeGoals } from './creative/tasks.mjs';
import { systemPrompt as salesSystem } from './sales/prompt.mjs';
import { adSystem, planSystem, replySystem } from './social/content.mjs';
import { growthSystem } from '../growth/draft.mjs';
import { weaknessNotes } from '../growth/learning.mjs';
import { lifecyclePlays, playbookText } from '../growth/playbook.mjs';

const prompts = { salesSystem, conceptSystem, variantsSystem, planSystem, adSystem, replySystem, googleSystem, articleSystem, outreachSystemPrompt, growthSystem, playbook: playbookText() };
// What validate.mjs `retired_offer` refuses about CareMetric Intel (facts.mjs `intelOfferMismatch`), as an instruction might word it.
const retiredOffer = /founding[\s-]+member\s+pric\w*|price[\s-]+lock|never\s+goes?\s+up|(?:lifetime|forever)\s+(?:pric\w*|rate)/i;
const sentences = text => text.split(/(?<=[.!?])\s+|\n+/).filter(Boolean);
/** True when the sentence names a retired offer without first forbidding it: the words before the offer must say never, not or retired. */
const offersRetired = sentence => retiredOffer.test(sentence) && !/\b(?:never|retired|not)\b/i.test(sentence.slice(0, sentence.search(retiredOffer)));

describe('instructions agree with the checks', () => {
  it('names a retired Intel offer only to forbid it', () => {
    for (const [name, prompt] of Object.entries(prompts)) {
      for (const sentence of sentences(prompt)) expect(offersRetired(sentence), `${name}: ${sentence}`).toBe(false);
    }
    // The wording this replaced, which each named the offer as one to state:
    expect(offersRetired('give that product\'s offer as written: the Founders Sale for CareBase and Train, founding member pricing for CareMetric Intel (Intel has no Founders Sale; never offer it one).')).toBe(true);
    expect(offersRetired('CareMetric Intel has no discount: its founding member pricing (the price a subscriber starts with never goes up) may be stated only as the fact sheet words it.')).toBe(true);
    expect(offersRetired('Never promise a percentage discount, lifetime price lock, more referrals or revenue.')).toBe(false);
    // The two that did: each now sends the writer to the fact sheet's own Offers.
    expect(salesSystem).toContain('for CareMetric Intel only the offer its own Offers list');
    expect(salesSystem).not.toMatch(/founding member pricing (?:for CareMetric Intel|keeps)/);
    expect(conceptSystem).toContain('For CareMetric Intel, state an offer only when the fact sheet\'s Offers for it list one');
    expect(conceptSystem).not.toMatch(/its founding member pricing/);
  });

  it('names no plan Intel does not have, and no report it has retired', () => {
    for (const prompt of [conceptSystem, variantsSystem]) expect(prompt).not.toMatch(/everything Pro does/);
    for (const [key, goal] of Object.entries(creativeGoals)) {
      expect(textProblems(goal, { product: 'intel' }).filter(code => ['retired_report_offer', 'retired_offer'].includes(code)), key).toEqual([]);
    }
    expect(creativeGoals.offer).not.toMatch(/Founders Sale/);
    expect(creativeGoals.data).toMatch(/free county report/);
  });

  it('describes the end of an Intel trial as the fact sheet does', () => {
    expect(trialCardTerms).toMatch(/Without a card, the trial simply ends\./);
    expect(lifecyclePlays.trial).toMatch(/without a card the trial simply ends/);
    expect(lifecyclePlays.trial).not.toMatch(/the plan chosen at sign-up bills automatically unless they cancel before then/);
    expect(textProblems(lifecyclePlays.trial, { product: 'intel' })).not.toContain('trial_terms');
  });

  it('never advises a question in a first email, which may not ask one', () => {
    expect(growthSystem).toMatch(/a first email \(touch 1\) asks no question unless "touchPlan" makes a reply its next step/);
    for (const [code, note] of Object.entries(weaknessNotes)) expect(note.remedy, code).not.toMatch(/question/i);
  });
});
