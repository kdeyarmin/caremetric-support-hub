import { describe, expect, it } from 'vitest';
import { brandKey, buildLinkedinCohorts, cohortMarkets, cohortVersion, linkedinListMinimum, stateName } from './linkedin-cohorts.mjs';

// Synthetic roster rows only (issue #368: test with synthetic records).
let next = 0;
const row = (extra = {}) => {
  next += 1;
  return { ccn: `39${String(7000 + next).padStart(4, '0')}`, name: `Synthetic ${next} Home Health`, setting: 'home_health', city: 'Erie', state: 'PA',
    zip: '16501', rank: 50, status: 'graduated', organizationId: `org-${next}`, organization: `Synthetic ${next} Home Health`,
    domain: `synthetic${next}.example`, internal: false, customer: false, disqualified: false, ...extra };
};
const list = (result, market) => result.cohorts.find(c => c.market === market);
const omittedCount = (result, reason) => result.omitted.find(item => item.reason === reason)?.count ?? 0;
const domainsOf = (result, market) => list(result, market).companies.map(c => c.domain);

describe('the five market lists', () => {
  it('puts a verified home health agency and a verified hospice each on its own market list only', () => {
    const hh = row({ name: 'Lakeview Home Health', organization: 'Lakeview Home Health', domain: 'lakeview-hh.example' });
    const hospice = row({ setting: 'hospice', name: 'Ridgeway Hospice', organization: 'Ridgeway Hospice', domain: 'ridgeway.example' });
    const result = buildLinkedinCohorts([hh, hospice]);
    expect(domainsOf(result, 'home_health')).toEqual(['lakeview-hh.example']);
    expect(domainsOf(result, 'hospice')).toEqual(['ridgeway.example']);
    expect(domainsOf(result, 'all_markets')).toEqual([]);
  });

  it('lists all five markets, and has no list for a market the Hub has no source for yet', () => {
    const result = buildLinkedinCohorts([row()]);
    expect(result.cohorts.map(c => c.market)).toEqual([...cohortMarkets, 'all_markets']);
    for (const market of ['skilled_nursing', 'personal_care', 'assisted_living']) {
      expect(list(result, market)).toMatchObject({ source: null, count: 0, companies: [], version: null, uploadable: false });
    }
    expect(list(result, 'home_health').source).toBe('medicare_roster');
  });

  it('never puts a provider of an unknown kind on a list, even with a confirmed website', () => {
    const result = buildLinkedinCohorts([row({ setting: 'skilled_nursing' }), row({ setting: 'dialysis' })]);
    expect(result.cohorts.every(c => c.count === 0)).toBe(true);
    expect(omittedCount(result, 'unknown_market')).toBe(2);
  });

  it('writes each company as LinkedIn matches it: its name, website and its best-ranked agency\'s place, with the state spelled out', () => {
    const a = row({ organizationId: 'org-chain', organization: 'Chain Home Health', domain: 'chain.example', city: 'Erie', state: 'PA', zip: '16501', rank: 40 });
    const b = row({ organizationId: 'org-chain', organization: 'Chain Home Health', domain: 'chain.example', city: 'Columbus', state: 'OH', zip: '43215', rank: 90 });
    const [company] = list(buildLinkedinCohorts([a, b]), 'home_health').companies;
    expect(company).toMatchObject({ name: 'Chain Home Health', domain: 'chain.example', city: 'Columbus', state: 'Ohio', zip: '43215', markets: ['home_health'] });
    expect(company.ccns).toEqual([a.ccn, b.ccn].sort());
    expect(stateName('PA')).toBe('Pennsylvania');
    expect(stateName('ZZ')).toBe('ZZ');
  });
});

describe('companies in more than one market', () => {
  it('puts a company with both a home health agency and a hospice on the all-markets list, and on neither market list', () => {
    const hh = row({ organizationId: 'org-both', organization: 'Keystone Care Partners', domain: 'keystone.example' });
    const hospice = row({ setting: 'hospice', organizationId: 'org-both', organization: 'Keystone Care Partners', domain: 'keystone.example' });
    const result = buildLinkedinCohorts([hh, hospice]);
    expect(domainsOf(result, 'all_markets')).toEqual(['keystone.example']);
    expect(list(result, 'all_markets').companies[0].markets).toEqual(['home_health', 'hospice']);
    expect(domainsOf(result, 'home_health')).toEqual([]);
    expect(domainsOf(result, 'hospice')).toEqual([]);
  });

  it('leaves out two companies whose names are one brand in two markets, because they may be one business', () => {
    const hh = row({ name: 'Penn Home Health, Inc.', organization: 'Penn Home Health', domain: 'pennhh.example' });
    const hospice = row({ setting: 'hospice', name: 'PENN HOSPICE INC', organization: 'Penn Hospice', domain: 'pennhospice.example' });
    const result = buildLinkedinCohorts([hh, hospice]);
    expect(result.cohorts.every(c => c.count === 0)).toBe(true);
    expect(omittedCount(result, 'name_overlap')).toBe(2);
  });

  it('leaves out a company whose brand runs a provider in another market that has no confirmed website yet', () => {
    const hh = row({ name: 'Brightwater Home Health', organization: 'Brightwater Home Health', domain: 'brightwater.example' });
    const unverified = row({ setting: 'hospice', name: 'Brightwater Hospice', status: 'unresolved', organizationId: null, organization: null, domain: null });
    const result = buildLinkedinCohorts([hh, unverified]);
    expect(domainsOf(result, 'home_health')).toEqual([]);
    expect(omittedCount(result, 'name_overlap')).toBe(1);
    expect(omittedCount(result, 'unverified')).toBe(1);
  });

  it('keeps companies that share a brand in the same market, and ignores a closed provider\'s name', () => {
    const a = row({ name: 'Summit Home Health', organization: 'Summit Home Health', domain: 'summit-a.example' });
    const b = row({ name: 'Summit Home Health Care', organization: 'Summit Home Health Care', domain: 'summit-b.example' });
    const closed = row({ setting: 'hospice', name: 'Summit Hospice', status: 'excluded', organizationId: null, organization: null, domain: null });
    const result = buildLinkedinCohorts([a, b, closed]);
    expect(domainsOf(result, 'home_health')).toEqual(['summit-a.example', 'summit-b.example']);
    expect(omittedCount(result, 'closed')).toBe(1);
  });

  it('never puts one company on two lists', () => {
    const rows = [row({ organizationId: 'org-x', domain: 'x.example' }), row({ setting: 'hospice', organizationId: 'org-x', domain: 'x.example' }),
      row(), row({ setting: 'hospice', name: 'Unrelated Hospice', organization: 'Unrelated Hospice' })];
    const result = buildLinkedinCohorts(rows);
    const all = result.cohorts.flatMap(c => c.companies.map(company => company.domain));
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('who is never on a list', () => {
  it('leaves out an agency whose own website was not confirmed, a closed one, a customer, an internal company and a disqualified one', () => {
    const result = buildLinkedinCohorts([
      row({ status: 'unresolved', organizationId: null, organization: null, domain: null }),
      row({ status: 'new', organizationId: null, organization: null, domain: null }),
      row({ status: 'excluded', organizationId: null, organization: null, domain: null }),
      row({ customer: true }), row({ internal: true }), row({ disqualified: true }),
    ]);
    expect(result.cohorts.every(c => c.count === 0)).toBe(true);
    expect(result.omitted).toEqual([{ reason: 'closed', count: 1 }, { reason: 'unverified', count: 2 }, { reason: 'customer', count: 1 },
      { reason: 'internal', count: 1 }, { reason: 'disqualified', count: 1 }]);
  });

  it('leaves out a whole company when any of its agencies is a customer', () => {
    const result = buildLinkedinCohorts([row({ organizationId: 'org-c', domain: 'c.example' }),
      row({ setting: 'hospice', organizationId: 'org-c', domain: 'c.example', customer: true })]);
    expect(result.cohorts.every(c => c.count === 0)).toBe(true);
    expect(omittedCount(result, 'customer')).toBe(2);
  });

  it('ignores a malformed website and treats the agency as unverified', () => {
    const result = buildLinkedinCohorts([row({ domain: 'https://not a domain' })]);
    expect(list(result, 'home_health').count).toBe(0);
    expect(omittedCount(result, 'unverified')).toBe(1);
  });
});

describe('repeated imports', () => {
  it('counts an agency read twice once', () => {
    const agency = row();
    const result = buildLinkedinCohorts([agency, { ...agency }]);
    expect(list(result, 'home_health').count).toBe(1);
    expect(list(result, 'home_health').companies[0].ccns).toEqual([agency.ccn]);
  });

  it('leaves out an agency read twice with different facts', () => {
    const agency = row();
    const result = buildLinkedinCohorts([agency, { ...agency, setting: 'hospice' }]);
    expect(result.cohorts.every(c => c.count === 0)).toBe(true);
    expect(omittedCount(result, 'conflicting_record')).toBe(1);
  });

  it('gives a list the same version whatever order its rows came in, and a new version when a company changes', () => {
    const rows = [row(), row(), row()];
    const one = list(buildLinkedinCohorts(rows), 'home_health').version;
    expect(list(buildLinkedinCohorts([...rows].reverse()), 'home_health').version).toBe(one);
    expect(one).toMatch(/^[0-9a-f]{12}$/);
    const moved = rows.map((r, i) => (i === 0 ? { ...r, city: 'Pittsburgh', zip: '15222' } : r));
    expect(list(buildLinkedinCohorts(moved), 'home_health').version).not.toBe(one);
    expect(cohortVersion([])).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe('LinkedIn\'s list size', () => {
  it('can be uploaded only with at least 300 companies', () => {
    const rows = Array.from({ length: linkedinListMinimum }, () => row());
    expect(list(buildLinkedinCohorts(rows.slice(1)), 'home_health')).toMatchObject({ count: 299, uploadable: false });
    expect(list(buildLinkedinCohorts(rows), 'home_health')).toMatchObject({ count: 300, uploadable: true, states: ['PA'] });
  });
});

describe('brand keys', () => {
  it('drops the words every provider of a kind uses', () => {
    expect(brandKey('Penn Home Health, Inc.')).toBe('penn');
    expect(brandKey('PENN HOSPICE INC')).toBe('penn');
    expect(brandKey('VNA of Indiana County')).toBe('vna indiana county');
    expect(brandKey('Home Health Care Services LLC')).toBe('');
    expect(brandKey('A&B Home Care')).toBe('');
    expect(brandKey(null)).toBe('');
  });
});
