import { afterEach, describe, expect, it } from 'vitest';
import { loadFixedIntelFacts, resetAppCatalogFacts } from '../fixtures/intel-fixed-facts.mjs';
import { campaignBlock, readCampaign, reviewPage, withCampaign } from './campaign.mjs';
import { letterHasReport, letterPrivacy, letterSettings, letterStory, letterText, letterVersion } from './letter.mjs';
import { callsDataPublic, citesDataFile, namesCard, outdatedWords, productNumbers } from './draft.mjs';
import { offersMeeting, playbookFor } from './playbook.mjs';
import { emailStatesStanding } from './standing.mjs';
import { mentionsOpen } from './opens.mjs';
import { mismatchedIntelCopy } from './intel-outreach-context.mjs';
import { founder } from '../agents/content/facts.mjs';
import { textProblems, unclearCopy } from '../agents/content/validate.mjs';
import { linkTags, tagLinks } from '../agents/links.mjs';

afterEach(resetAppCatalogFacts);

// The founder's letter (the owner's "Revise cold emails", 2026-12-05): what follows the writer's opening in a cold email about Intel.
const product = 'caremetric-intel';
const report = 'https://www.caremetricintel.com/report/eyJ2IjoxfQ.c2lnbmF0dXJlMDEyMzQ1Njc4OQ';
const trial = touch => tagLinks(playbookFor(product).nextStep.url, linkTags.growthOutreach(product, touch, 'cms-record-plain'));
const ownCapable = new Set(['home_health', 'hospice']);
const linksFor = (touch, setting, own) => ({ setting, trialUrl: trial(touch), version: letterVersion,
  ...(letterHasReport(setting) ? { reportUrl: own ? report : reviewPage(), ownReport: own } : {}) });
const cases = letterSettings.flatMap(setting => (letterHasReport(setting) ? (ownCapable.has(setting) ? [true, false] : [false]) : [false]).map(own => ({ setting, own })));
const withoutLinks = text => text.replace(/https?:\/\/\S+/g, ' ');
const words = text => withoutLinks(text).split(/\s+/).filter(Boolean).length;
const opening = 'Valley Home Health serves Erie County. I put together a free market report for it from Medicare data.';

describe('the founder\'s letter', () => {
  it('reads like the owner\'s own cold email: the story, what Intel does for this kind of organization, that the data stays private, and one ask', () => {
    const first = campaignBlock(1, linksFor(1, 'home_health', true));
    expect(first.split('\n\n')).toEqual([
      letterStory,
      'For a home health agency, it ranks the physicians in your counties who certify home health and the hospitals your county\'s residents use most. Your marketers can log a visit by saying what happened, and you see visits, referrals and admissions without asking anyone for a report.',
      letterPrivacy,
    ]);
    // The first email's one ask is the report in the writer's opening: no trial (the Nov 24 measurement).
    expect(first).not.toMatch(/signup=true|free for/);
    // A nursing home has no report, so its first email's one ask is the trial.
    const home = campaignBlock(1, linksFor(1, 'nursing_home', false));
    expect(home).toMatch(new RegExp(`You can try it free for 30 days on one county, with no credit card needed to start:\\n${trial(1).replace(/[.?]/g, '\\$&')}$`));
    // The second offers the trial and the report again; the third is a short close with both.
    const second = campaignBlock(2, linksFor(2, 'home_health', true));
    expect(second).toContain('Intel also flags the referral sources that are slipping, so your marketers know who to see next.');
    expect(second).toContain('one-page outcomes packet');
    expect(second).toContain(`You can try it free for 30 days on one county, with no credit card needed to start:\n${trial(2)}`);
    expect(second).toMatch(new RegExp(`Your free market report:\\n${report.replace(/[.]/g, '\\.')}$`));
    expect(campaignBlock(2, linksFor(2, 'hospice', false))).toContain(`Your free county report is one step away:\n${reviewPage()}`);
    const third = campaignBlock(3, linksFor(3, 'hospice', true));
    expect(third.split('\n\n')).toEqual([
      'Intel ranks every hospice in your territory by Medicare share, and alerts you when a rating, owner or service area changes.',
      `Your free market report:\n${report}`,
      `Whenever the time is right, you can try Intel free for 30 days on one county:\n${trial(3)}`,
    ]);
    // Introductory pricing only when Intel's catalog publishes it, in its own verified words.
    expect(second).not.toMatch(/introductory|Founders/i);
    loadFixedIntelFacts();
    expect(campaignBlock(2, linksFor(2, 'home_health', true))).toContain('Eligible new organizations keep the introductory plan rate for the first 12 paid months after the free trial; regular renewal rates then apply.');
  });

  it('is short: the first email\'s letter, with a sixty-word opening, stays under two hundred words for every kind of organization', () => {
    for (const { setting, own } of cases) {
      const block = campaignBlock(1, linksFor(1, setting, own));
      expect(words(block) + 60, `${setting} ${own}`).toBeLessThanOrEqual(200);
      for (const touch of [2, 3]) expect(words(campaignBlock(touch, linksFor(touch, setting, own))), `${setting} ${touch}`).toBeLessThanOrEqual(110);
    }
  });

  it('keeps every rule a written email keeps, for every kind of organization and every touch', () => {
    loadFixedIntelFacts();
    const numbers = productNumbers(product);
    for (const touch of [1, 2, 3]) for (const { setting, own } of cases) {
      const block = campaignBlock(touch, linksFor(touch, setting, own));
      const label = `touch ${touch}, ${setting}, ${own ? 'own report' : 'page'}`;
      expect(block, label).toBeTruthy();
      const text = withoutLinks(block);
      expect(textProblems(text, { product: 'intel', numbers }), label).toEqual([]);
      expect(unclearCopy(text), label).toEqual([]);
      expect(namesCard(product, text), label).toBe(false);
      expect(callsDataPublic(product, text), label).toBe(false);
      expect(citesDataFile(text), label).toBe(false);
      expect(text, label).not.toMatch(/\b(?:19|20)\d\d\b/);
      for (const sentence of text.split(/(?<=[.?!])\s+|\n+/)) expect(sentence.split(/\s+/).filter(Boolean).length, sentence).toBeLessThanOrEqual(25);
      expect(emailStatesStanding(text), label).toBe(false);
      expect(offersMeeting(text), label).toBe(false);
      expect(mentionsOpen(text), label).toBe(false);
      expect(text, label).not.toMatch(/\bthe book\b|guarantee|risk-free|proprietary|exclusive|more referrals|\bpublic(?:ly)?\b|\bAI\b|\bstill here\b|\bagain\b/i);
      // A personal care home, an assisted living community or an organization of another kind reads nothing about Medicare shares,
      // certifications or CMS ratings.
      expect(mismatchedIntelCopy(text, setting), label).toBe(false);
      // The email as it is stored passes the checks made again when it is sent, and is sent as a letter, never read back as a campaign.
      const body = withCampaign(opening, touch, linksFor(touch, setting, own));
      expect(outdatedWords({ product, subject: 'Your market report', body, purpose: 'marketing' }), label).toBeNull();
      expect(readCampaign(body, { reports: { accepts: url => url === report } }), label).toBeNull();
    }
  });

  it('writes for the reader\'s own kind of organization, and never about another kind', () => {
    const all = setting => withoutLinks([1, 2, 3].map(touch => campaignBlock(touch, linksFor(touch, setting, false))).join('\n\n').replace(letterStory, ''));
    expect(all('home_health')).not.toMatch(/\bhospices?\b/i);
    expect(all('hospice')).not.toMatch(/home health/i);
    expect(all('nursing_home')).not.toMatch(/home health|hospice|market report/i);
    for (const setting of ['personal_care', 'assisted_living', 'general']) {
      expect(all(setting), setting).not.toMatch(/Medicare|CMS|certify|outcomes packet|\bstars?\b/i);
    }
    expect(all('personal_care')).toContain('personal care homes around you');
    expect(all('assisted_living')).toContain('assisted living communities around you');
  });

  it('tells the fact sheet\'s story with nothing added: the company the founder manages, never one he owns, no name, result or number', () => {
    expect(letterStory).toContain('I manage a home health and hospice company.');
    expect(letterStory).toContain('find every potential referral source in my market');
    expect(letterStory).toContain('So I built CareMetric Intel, and I use it every day.');
    expect(founder.story.join(' ')).toContain('I manage a home health and hospice company');
    expect(letterStory).not.toMatch(/\bmy (?:own )?agency\b|\bI own\b|\d/);
  });

  it('writes nothing it cannot keep: a report where none belongs, an own report for a kind that has none, or a missing link', () => {
    expect(letterText(1, { setting: 'home_health', reportUrl: null })).toBeNull();
    expect(letterText(1, { setting: 'nursing_home', reportUrl: reviewPage(), trialUrl: trial(1) })).toBeNull();
    expect(letterText(1, { setting: 'nursing_home', trialUrl: null })).toBeNull();
    expect(letterText(1, { setting: 'personal_care', reportUrl: report, ownReport: true })).toBeNull();
    expect(letterText(2, { setting: 'home_health', reportUrl: report, ownReport: true, trialUrl: null })).toBeNull();
    expect(letterText(4, { setting: 'home_health', reportUrl: report, ownReport: true, trialUrl: trial(1) })).toBeNull();
    expect(letterText(1, { setting: 'excluded', reportUrl: reviewPage() })).toBeNull();
    // A report link that is neither the agency's own nor Intel's county report page is refused.
    expect(campaignBlock(1, { setting: 'hospice', reportUrl: 'https://www.caremetricintel.com/market-review', ownReport: false, version: letterVersion })).toBeNull();
  });
});
