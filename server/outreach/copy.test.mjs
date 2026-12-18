import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { campaignName, countyFactCopy, launchSequences, legacyCopy, legacyText, REPORT_OFFER, reportSentences, segments, trialLineCopy, unpublishedOffers, utmCampaigns,
  withCountyFact, withTrialLines } from './copy.mjs';

const fixture = async name => JSON.parse(await readFile(new URL(`./fixtures/pa-${name}.json`, import.meta.url), 'utf8'));
const all = sequences => JSON.stringify(sequences);
// The county report link beside "reply yes" (owner, 2026-12-08), as the copy writes it.
const reportLink = '<a href="https://www.caremetricintel.com/county-report{{report_path}}">open it here</a>';
// The home health and hospice owners' first email offers each lead's own report, its link a variable of the lead (report-offer.mjs).
const offerLink = '<a href="{{report_url}}">open it here</a>';
// An email as its reader sees it: no markup, links as their words.
const plain = html => html.replace(/<a [^>]*>([^<]*)<\/a>/g, '$1').replace(/<br \/>|<\/div>/g, '\n').replace(/<[^>]+>/g, '');
// What the owner wrote, before his signature.
const letter = html => plain(html).split('Kevin Deyarmin, ND')[0];

describe('the owner\'s cold email copy', () => {
  // Rewritten reader-first on 2026-12-10 at the owner's request; the campaigns in Instantly were brought up to it the same week. Since
  // December 15, 2026 the copy names the county whole ({{place}}), and the campaigns built before keep "{{county}} County": the copy is
  // theirs word for word once its {{place}} is written as they write it (legacyCopy).
  // Since December 18, 2026 the first and second emails close with the trial line, which the running campaigns take from trial-lines.mjs:
  // the fixtures are the campaigns before it, so the copy is theirs once withTrialLines has written it in.
  it('is, for Pennsylvania, word for word the copy its campaigns in Instantly carry, but for naming the county whole', async () => {
    const pa = launchSequences('PA');
    expect(legacyCopy(pa.agency)).toEqual(withTrialLines(await fixture('hh')));
    expect(legacyCopy(pa.snf)).toEqual(withTrialLines(await fixture('snf')));
    expect(legacyCopy(pa.local)).toEqual(withTrialLines(await fixture('snf_local')));
    expect(legacyCopy(pa.chain)).toEqual(withTrialLines(await fixture('chain')));
    expect(legacyCopy(pa.regional)).toEqual(withTrialLines(await fixture('regional')));
    expect(legacyCopy(pa.residential)).toEqual(withTrialLines(await fixture('assisted_living')));
    expect(legacyCopy(pa.personal_care)).toEqual(withTrialLines(await fixture('personal_care')));
  });

  // Owner, 2026-12-18: every Intel email names the free 30-day trial with no credit card, not only the third.
  it('names the free 30-day trial, no credit card, in every email, each linked and tagged with its own email', () => {
    for (const segment of segments) {
      const steps = launchSequences('OH')[segment][0].steps;
      steps.forEach((step, index) => {
        for (const variant of step.variants) {
          expect(plain(variant.body), `${segment} ${index + 1}`).toMatch(/free for 30 days, no credit card required/);
          expect(variant.body, `${segment} ${index + 1}`).toMatch(new RegExp(`utm_campaign=${utmCampaigns('OH')[segment]}&amp;utm_content=e${index + 1}-(trial|pilot)"`));
        }
      });
      // A campaign that has the line takes nothing more, and one with the owner's own words (no signature of this copy) is left alone.
      const sequences = launchSequences('OH')[segment];
      expect(trialLineCopy(sequences), segment).toBe('with');
      expect(withTrialLines(sequences), segment).toBe(sequences);
    }
    const own = [{ steps: [1, 2, 3].map(n => ({ type: 'email', delay: 3, variants: [{ subject: '', body: `<div>Email ${n}</div>` }] })) }];
    expect(withTrialLines(own)).toBe(own);
    expect(trialLineCopy(own)).toBe('other');
  });

  it('writes the trial line into a running campaign\'s first and second emails, every version, and nothing else', async () => {
    const before = await fixture('snf');
    const withFact = withCountyFact(before);
    const after = withTrialLines(withFact);
    expect(trialLineCopy(withFact)).toBe('ready');
    expect(trialLineCopy(after)).toBe('with');
    expect(after[0].steps[2]).toEqual(withFact[0].steps[2]);
    for (const [index, step] of after[0].steps.slice(0, 2).entries()) {
      expect(step.delay).toBe(withFact[0].steps[index].delay);
      for (const [v, variant] of step.variants.entries()) {
        expect(variant.subject).toBe(withFact[0].steps[index].variants[v].subject);
        expect(variant.body).toContain(`{{county}} County free for 30 days, no credit card required: <a href="https://www.caremetricintel.com/login?signup=true&amp;utm_source=cold-email&amp;utm_medium=email&amp;utm_campaign=pa-snf&amp;utm_content=e${index + 1}-trial">`);
        expect(variant.body.replace(/<div>You can also try CareMetric Intel[^]*?<\/div><div><br \/><\/div>/, '')).toBe(withFact[0].steps[index].variants[v].body);
      }
    }
  });

  // A Louisiana parish read "Orleans County", a Virginia city "Richmond city County" and Washington "District of Columbia County".
  it('names the reader\'s county whole, never as a word with "County" after it', () => {
    for (const segment of segments) {
      const text = all(launchSequences('LA')[segment]);
      expect(text, segment).toContain('{{place}}');
      expect(text, segment).not.toContain('{{county}}');
      expect(text, segment).not.toMatch(/\{\{place\}\} County/);
    }
    expect(legacyText('Want a free {{place}} report? Do you know which hospitals {{place}}\'s residents use most?'))
      .toBe('Want a free {{county}} County report? Do you know which hospitals {{county}} County\'s residents use most?');
    // The sentence the report link backfill writes into a campaign built before both: its leads have `county` and no `place`.
    expect(reportSentences.again.now).toContain('{{county}} County');
    expect(reportSentences.again.now).not.toContain('{{place}}');
  });

  it('opens with the county fact in a campaign built before {{place}} as in one built after', () => {
    for (const segment of segments) {
      const current = launchSequences('LA')[segment];
      const old = legacyCopy(current);
      expect(countyFactCopy(old), segment).toBe(countyFactCopy(current));
      if (countyFactCopy(current) !== 'ready') continue;
      // The fact version of an old campaign is the new one's, written as the old campaign writes the county.
      expect(withCountyFact(old), segment).toEqual(legacyCopy(withCountyFact(current)));
    }
  });

  // Owner, 2026-12-10: "speak almost personally to the prospective customers". A lead Instantly has no first name for read "Hi ,".
  it('greets every reader, by first name when Instantly has one and "Hi there," when it has none', () => {
    for (const segment of segments) {
      for (const step of launchSequences('OH')[segment][0].steps) {
        expect(step.variants[0].body.startsWith('<div>Hi {{firstName | there}},</div>'), segment).toBe(true);
        expect(step.variants[0].body, segment).not.toContain('{{firstName}}');
      }
    }
  });

  it('names the state only in its links', () => {
    const oh = launchSequences('OH'); const pa = launchSequences('PA');
    expect(utmCampaigns('OH')).toEqual({ agency: 'oh-starter', snf: 'oh-snf', local: 'oh-snf-local', chain: 'oh-chain', regional: 'oh-regional',
      residential: 'oh-assisted-living', personal_care: 'oh-personal-care' });
    for (const segment of segments) {
      expect(all(oh[segment]).replaceAll(`utm_campaign=${utmCampaigns('OH')[segment]}`, `utm_campaign=${utmCampaigns('PA')[segment]}`)).toBe(all(pa[segment]));
    }
    expect(() => utmCampaigns('Ohio')).toThrow();
  });

  it('keeps the owner\'s rules: no telephone number, no percentage off, the trial, the $99 starting price, and no "Dr."', () => {
    const oh = launchSequences('OH');
    for (const segment of segments) {
      const text = all(oh[segment]);
      expect(text, segment).not.toMatch(/814|\(\d{3}\)|\d{3}[-.\s]\d{3}[-.\s]\d{4}/);
      expect(text, segment).not.toContain('%');
      expect(text, segment).not.toContain('Dr. Kevin');
      expect(text, segment).toContain('free for 30 days');
      expect(text, segment).toContain('no credit card required');
      expect(text, segment).toContain('Plans start at $99 a month.');
      expect(text, segment).toContain('Kevin Deyarmin, ND, MSW, CHPCA, NCG');
      expect(text, segment).toContain('{{place}}');
      expect(text, segment).toContain('Reply \\"no thanks\\"');
      expect(oh[segment][0].steps.map(step => step.delay)).toEqual([3, 5, 5]);
    }
    expect(all(oh.local)).toContain('We may already know each other.');
  });

  it('writes to assisted living as assisted living, never as agencies or nursing homes (owner, 2026-12-06)', () => {
    const text = all(launchSequences('OH').residential);
    expect(segments).toContain('residential');
    expect(text).toContain('When an apartment opens up');
    expect(text).toContain('a new assisted living community appears');
    expect(text).toContain('utm_campaign=oh-assisted-living');
    // An assisted living community has no CMS star rating: the outcomes packet and the competitor note say nothing of one.
    expect(text).not.toMatch(/star rating/i);
    expect(text).not.toMatch(/liaison|census/i);
    expect(campaignName('OH', 'residential', 'Ohio')).toBe('Ohio – Assisted living');
  });

  it('writes to personal care homes as personal care homes, in a campaign of their own (owner, 2026-12-08: "Also do personal care homes")', () => {
    const text = all(launchSequences('OH').personal_care);
    expect(segments).toContain('personal_care');
    expect(text).toContain('When a bed opens up');
    expect(text).toContain('I also operate a personal care home');
    expect(text).toContain('utm_campaign=oh-personal-care');
    expect(text).not.toMatch(/assisted living communit|apartment/i);
    expect(text).not.toMatch(/star rating/i);
    expect(text).not.toMatch(/liaison|census/i);
    expect(campaignName('OH', 'personal_care', 'Ohio')).toBe('Ohio – Personal care homes');
  });

  it('says only what Intel does, and keeps every email short and every sentence plain', () => {
    const sequences = launchSequences('OH');
    const words = html => letter(html).trim().split(/\s+/).length;
    for (const segment of segments) {
      const text = all(sequences[segment]);
      // The free county report lists the largest providers of each kind, never every one; the competitor watch alerts on a star rating,
      // an owner or a service area changing and a new provider opening, never on a share changing.
      expect(text, segment).not.toMatch(/every (?:nursing home|home health agency), [^.]*there/);
      expect(text, segment).not.toMatch(/share changes/);
      expect(text, segment).not.toContain('millions of records');
      expect(text, segment).toContain('Just reply \\"yes\\"');
      // The first email is three short paragraphs and the report offer (the local one opens with the owner's own line).
      expect(words(sequences[segment][0].steps[0].variants[0].body), segment).toBeLessThanOrEqual(segment === 'local' ? 190 : 150);
      sequences[segment][0].steps.forEach((step, i) => {
        expect(words(step.variants[0].body), `${segment} email ${i + 1}`).toBeLessThanOrEqual(segment === 'local' && i === 0 ? 190 : 150);
        // The owner's rule for every email: no sentence longer than 30 words.
        for (const sentence of letter(step.variants[0].body).replace(/\s+/g, ' ').split(/(?<=[.?!])\s+/)) {
          expect(sentence.split(/\s+/).filter(Boolean).length, `${segment} email ${i + 1}: ${sentence}`).toBeLessThanOrEqual(30);
        }
      });
      // No email refers to an earlier one: a lead part-way through a sequence when the copy changes still reads it sensibly.
      expect(text, segment).not.toMatch(/last email|my email|I wrote|following up/i);
    }
  });

  it('promises only offers Intel\'s catalog publishes', () => {
    for (const segment of segments) {
      const text = all(launchSequences('PA')[segment]);
      expect(unpublishedOffers(text), segment).toEqual([]);
      expect(text, segment).not.toMatch(/buildings? get discounts|discounts for (?:multiple|more than one) building/i);
    }
    expect(unpublishedOffers('Companies with multiple buildings get discounts.')).toEqual(['discounts']);
    expect(unpublishedOffers('Plans start at $99 a month.')).toEqual([]);
    expect(unpublishedOffers('Plans start at $99 a month.', { founders: false })).toEqual([]);
    expect(unpublishedOffers('Save 20% this month.')).toEqual(['a number']);
  });

  it('leaves every Founders sentence out while the catalog does not publish the introductory rate, and changes nothing else', () => {
    const offered = launchSequences('PA'); const not = launchSequences('PA', { founders: false });
    for (const segment of segments) {
      const text = all(not[segment]);
      expect(text, segment).not.toContain('Founders');
      expect(unpublishedOffers(text, { founders: false }), segment).toEqual([]);
      expect(text, segment).toContain('no credit card required');
      expect(text, segment).not.toContain('<div><br /></div><div><br /></div>');
      expect(not[segment][0].steps.map(step => step.delay)).toEqual([3, 5, 5]);
      const sentences = html => new Set(html.split(/(?<=[.?!])\s+|<[^>]+>/).map(part => part.trim()).filter(Boolean));
      const lost = [...sentences(all(offered[segment]))].filter(part => !sentences(text).has(part));
      expect(lost, `${segment}: ${lost.join(' | ')}`).toEqual([]);
    }
  });

  // Instantly's delay on a step is the wait before the NEXT email, so a 0 on any step but the last sends two emails back to back. Until
  // 2026-12-06 every sequence held 0, 3 and 5 (days 1, 1 and 4); the five Pennsylvania campaigns were corrected in Instantly before any
  // email went out.
  it('sends the three emails on days 1, 4 and 9, as Instantly reads its waits', () => {
    const sendDays = steps => steps.reduce((days, step, i) => (i === 0 ? [1] : [...days, days[i - 1] + steps[i - 1].delay]), []);
    for (const founders of [true, false]) {
      for (const state of ['PA', 'OH']) {
        const sequences = launchSequences(state, { founders });
        for (const segment of segments) {
          const steps = sequences[segment][0].steps;
          expect(sendDays(steps), `${state} ${segment}`).toEqual([1, 4, 9]);
          expect(steps.every(step => Number.isInteger(step.delay) && step.delay >= 1), `${state} ${segment}`).toBe(true);
        }
      }
    }
  });

  // Until 2026-12-06 the first and second emails named caremetricintel.com as plain text, which mail clients link without tags, so a trial
  // started from either arrived as unknown. Every mention is now a link tagged with its campaign and its email.
  it('makes every caremetricintel.com a link tagged with its campaign and email', () => {
    for (const founders of [true, false]) {
      const sequences = launchSequences('OH', { founders });
      for (const segment of segments) {
        sequences[segment][0].steps.forEach((step, i) => {
          const html = step.variants[0].body.replaceAll(reportLink, '').replaceAll(offerLink, '');
          const tagged = [...html.matchAll(/<a href="https:\/\/www\.caremetricintel\.com\/login\?signup=true&amp;utm_source=cold-email&amp;utm_medium=email&amp;utm_campaign=([a-z-]+)&amp;utm_content=(e\d)-[a-z]+">caremetricintel\.com<\/a>/g)];
          expect(html.replace(/<a [^>]*>caremetricintel\.com<\/a>/g, ''), `${segment} email ${i + 1}`).not.toContain('caremetricintel.com');
          for (const [, campaign, email] of tagged) {
            expect(campaign, segment).toBe(utmCampaigns('OH')[segment]);
            expect(email, segment).toBe(`e${i + 1}`);
          }
          expect(tagged.length, `${segment} email ${i + 1}`).toBe((html.match(/<a /g) ?? []).length);
        });
      }
    }
  });

  // Owner, 2026-12-08: "add a link to the email to their county report in addition to replying yes ... so they can at least click on it
  // if they don't want to send an email".
  it('links the county report beside "reply yes" in the first and second emails, from a fixed address and the lead\'s own part', () => {
    for (const founders of [true, false]) {
      const sequences = launchSequences('OH', { founders });
      for (const segment of segments) {
        const [first, second, third] = sequences[segment][0].steps.map(step => step.variants[0].body);
        if (segment === 'agency') {
          // Owner, 2026-12-13 ("Do 1"): an agency's own report, or its county's as before, each lead's words and link (report-offer.mjs).
          expect(first.split(REPORT_OFFER).length - 1, segment).toBe(1);
          expect(first, segment).not.toContain(reportLink);
        } else {
          expect(first.split(reportLink).length - 1, segment).toBe(1);
          expect(first, segment).toContain(`Just reply "yes" and I'll send it, or ${reportLink}.`);
        }
        expect(second.split(reportLink).length - 1, segment).toBe(1);
        expect(second, segment).toContain(`Just reply "yes" or ${reportLink}.`);
        expect(third, segment).not.toContain('county-report');
        // The only variables inside a link are the lead's report_path, after a fixed address (an empty one still opens the report form),
        // and the report offer's whole report_url, which every lead is given when it is added (instantly.mjs leadFor).
        for (const html of [first, second, third]) {
          for (const [, href] of html.matchAll(/<a href="([^"]+)"/g)) {
            expect(href.replace('https://www.caremetricintel.com/county-report{{report_path}}', '').replace('{{report_url}}', ''), segment).not.toContain('{{');
          }
        }
      }
    }
  });

  it('names each campaign as Pennsylvania\'s', () => {
    expect(campaignName('OH', 'snf', 'Ohio')).toBe('Ohio – Skilled nursing administrators');
    expect(campaignName('OH', 'chain', 'Ohio')).toBe('Ohio – Chains – corporate');
  });
});
