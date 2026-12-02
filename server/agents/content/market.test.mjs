import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { claimPatterns } from '../creative/compliance.mjs';
import { conceptSystem, variantsSystem } from '../creative/copy.mjs';
import { googleSystem } from '../ads/google.mjs';
import { systemPrompt as salesSystem } from '../sales/prompt.mjs';
import { adSystem, planSystem, replySystem } from '../social/content.mjs';
import { briefSystem } from '../../growth/brief.mjs';
import { growthSystem } from '../../growth/draft.mjs';
import { factSheetText } from './facts.mjs';
import { readerPressures, readerRoles, readerRules, readerWords, readersWorldText, readersWorldUse, referralPaths } from './market.mjs';
import { outreachSystemPrompt } from './outreach.mjs';
import { systemPrompt as articleSystem } from './prompt.mjs';
import { allowedNumbers, namesCompetitor, numbersIn, percentsOf, textProblems } from './validate.mjs';

const doc = readFileSync(new URL('../../../docs/GTM_FACTS.md', import.meta.url), 'utf8');
const text = readersWorldText();
const lines = [readersWorldUse, ...referralPaths, ...readerRoles, readerWords, ...readerPressures, ...readerRules];

describe('the reader\'s world', () => {
  it('reaches every writer at the end of the fact sheet', () => {
    expect(factSheetText().endsWith(text)).toBe(true);
    for (const line of lines) expect(text).toContain(line);
    const prompts = { growthSystem, briefSystem, salesSystem, planSystem, adSystem, replySystem, conceptSystem, variantsSystem, googleSystem, articleSystem, outreachSystemPrompt };
    for (const [name, prompt] of Object.entries(prompts)) expect(prompt, name).toContain(text);
  });

  it('covers how each of Intel\'s five primary markets is reached, and the roles that answer', () => {
    for (const setting of ['Home health agencies', 'Hospices', 'Nursing homes and skilled nursing facilities', 'Assisted living, personal care homes and memory care']) {
      expect(referralPaths.some(line => line.startsWith(`${setting}:`)), setting).toBe(true);
    }
    for (const role of ['Owner, administrator', 'Director of business development', 'Marketer, community liaison', 'Admissions director', 'Growth or strategy lead', 'Clinical leaders']) {
      expect(readerRoles.some(line => line.startsWith(role)), role).toBe(true);
    }
  });

  it('adds no number a writer may state', () => {
    // The checks allow any number with a unit that the fact sheet's text holds (validate.mjs `sheet().numbers`): a figure here would be quotable.
    expect(text).not.toMatch(/\d/);
    expect(numbersIn(text)).toEqual([]);
    expect([...percentsOf(text)]).toEqual([]);
    const sheetWithout = factSheetText().slice(0, -text.length);
    expect([...allowedNumbers([])].sort()).toEqual([...new Set(numbersIn(sheetWithout))].sort());
  });

  it('vouches for no claim, names no competitor and breaks no vocabulary rule', () => {
    // A creative may make a claim only when the fact source contains its words (creative/compliance.mjs `factSource`), and this is in it.
    for (const [kind, pattern] of claimPatterns) expect(text.match(new RegExp(pattern.source, pattern.flags)), kind).toBeNull();
    expect(text.toLowerCase()).not.toMatch(/guarantee|risk[- ]free|the best|the leading|the only|number one|#1|certified|accredited|endorsed|approved/);
    expect(namesCompetitor(text)).toBe(false);
    expect(textProblems(text, { product: 'intel' }).filter(code => ['vocabulary', 'competitor', 'unlisted_number', 'unlisted_price', 'public_data'].includes(code))).toEqual([]);
  });

  it('says how it may be used before anything else, and never as a fact about the reader', () => {
    expect(text.split('\n')[1]).toBe(readersWorldUse);
    expect(readersWorldUse).toMatch(/Never state any of it as a fact about the reader's own organization/);
    expect(readersWorldUse).toMatch(/no billing, legal or compliance advice/);
    expect(readersWorldUse).toMatch(/adds no claim, number or date you may state/);
  });

  it('is written out for the owner to read and correct in docs/GTM_FACTS.md', () => {
    for (const line of lines) expect(doc, line).toContain(line);
  });
});
