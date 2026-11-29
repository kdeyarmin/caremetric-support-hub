import { describe, expect, it, afterEach } from 'vitest';
import fs from 'node:fs';
import { parseAppCatalog } from './app-catalog-sync.mjs';
import { intelFactsFromCatalog, intelFoundingOffered, intelIntroOfferSummary, useAppCatalogFacts, resetAppCatalogFacts } from './agents/content/facts.mjs';

const raw = () => {
  const body = JSON.parse(fs.readFileSync(new URL('./fixtures/intel-catalog.json', import.meta.url), 'utf8'));
  const amounts = { starter: [9900,12900], growth: [19900,24900], pro: [49900,59900] };
  body.version = '1234567890abcdef';
  body.trial_days = 30;
  body.trial = { ...body.trial, days: 30, card_required_to_start: false };
  const rates = Object.entries(amounts).flatMap(([plan, [introductory, regular]]) => {
    const product = body.products.find(item => item.entitlement_key === plan);
    product.prices = [{ interval: 'month', unit_amount: regular }, { interval: 'year', unit_amount: regular * 10 }];
    return ['month', 'year'].map(interval => ({ plan, interval, introductory_cents: introductory * (interval === 'year' ? 10 : 1), regular_cents: regular * (interval === 'year' ? 10 : 1) }));
  });
  body.founding_offer = { kind: 'fixed_introductory_rate', plans: Object.keys(amounts), terms: 'First 12 paid months after the trial; then regular renewal rates. Existing agreements retain their terms.', duration_months: 12, starts_at: 'first_paid_service', one_per_organization: true, includes_addons: false, rates };
  return body;
};
afterEach(() => resetAppCatalogFacts());
describe('authoritative Intel commercial pricing', () => {
  it('preserves all six exact introductory and renewal amounts and trial policy', () => {
    const catalog = parseAppCatalog(raw(), 'caremetric-intel');
    expect(catalog.trial_card_required_to_start).toBe(false);
    expect(catalog.founding_offer.rates.map(r => [r.introductory_cents, r.regular_cents])).toEqual([[9900,12900],[99000,129000],[19900,24900],[199000,249000],[49900,59900],[499000,599000]]);
    const facts = intelFactsFromCatalog(catalog);
    expect(facts.pricing.join('\n')).toContain('Local: $99 per month for the first 12 paid months, then $129 per month; annual billing $990 first year, then $1,290 per year.');
    expect(facts.pricing.join('\n')).toContain('Team: $199 per month for the first 12 paid months, then $249 per month');
    expect(facts.pricing.join('\n')).toContain('Multi-state: $499 per month for the first 12 paid months, then $599 per month');
    expect(intelFoundingOffered()).toBe(false);
    useAppCatalogFacts('caremetric-intel', catalog);
    expect(intelIntroOfferSummary()).toContain('first 12 paid months');
    expect(intelIntroOfferSummary()).not.toMatch(/never goes up|50%/);
  });
  it.each([
    body => { body.founding_offer.rates.pop(); },
    body => { body.founding_offer.rates[1] = body.founding_offer.rates[0]; },
    body => { body.founding_offer.rates[0].regular_cents += 1; },
    body => { body.founding_offer.rates[0].introductory_cents = body.founding_offer.rates[0].regular_cents; },
    body => { body.founding_offer.starts_at = 'trial_start'; },
    body => { body.founding_offer.includes_addons = true; },
    body => { body.trial.card_required_to_start = true; },
  ])('rejects incomplete or inconsistent fixed-rate offers', change => {
    const body = raw(); change(body);
    expect(() => parseAppCatalog(body, 'caremetric-intel')).toThrow(/introductory/);
  });
});
