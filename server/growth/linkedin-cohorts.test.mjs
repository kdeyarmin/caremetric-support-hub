import { describe, expect, it } from 'vitest';
import { brandKey, buildLinkedinCohorts, cohortMarkets, cohortVersion, linkedinListMinimum, ownCompanyWebsite, stateName } from './linkedin-cohorts.mjs';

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

// Synthetic rows of Intel's company directory (company_directory), with a website the team confirmed unless a test says otherwise.
const directoryRow = (market, extra = {}) => {
  next += 1;
  const licensed = market === 'personal_care' || market === 'assisted_living';
  return { key: licensed ? `license:CT|personal_care_home|${next}` : `ccn:39${String(5000 + next).padStart(4, '0')}`, market,
    ccn: licensed ? null : `39${String(5000 + next).padStart(4, '0')}`, name: `Synthetic ${next} Residence`, operator: null, chainId: null,
    category: licensed ? 'Residential Care Home' : 'Nursing home', city: 'Hartford', state: 'CT', zip: '06103', use: 'permitted', sourceIssues: [],
    status: 'graduated', organizationId: `dorg-${next}`, organization: `Synthetic ${next} Residence`, domain: `residence${next}.example`,
    confirmation: 'name', internal: false, customer: false, disqualified: false, ...extra };
};
const unconfirmed = { status: 'new', organizationId: null, organization: null, domain: null, confirmation: null };
const inPennsylvania = { city: 'Erie', state: 'PA', zip: '16501' };

describe('the three markets from Intel\'s company directory', () => {
  it('puts a verified nursing home, personal care home and assisted living residence each on its own market list', () => {
    const snf = directoryRow('skilled_nursing', { name: 'Hilltop Manor', organization: 'Hilltop Manor', domain: 'hilltopmanor.example' });
    const pc = directoryRow('personal_care', { name: 'Maple Residential Care Home', organization: 'Maple Residential Care Home', domain: 'maplerch.example' });
    const al = directoryRow('assisted_living', { name: 'Prairie Assisted Living', organization: 'Prairie Assisted Living', domain: 'prairieal.example' });
    const result = buildLinkedinCohorts([row()], { directory: [snf, pc, al] });
    expect(domainsOf(result, 'skilled_nursing')).toEqual(['hilltopmanor.example']);
    expect(domainsOf(result, 'personal_care')).toEqual(['maplerch.example']);
    expect(domainsOf(result, 'assisted_living')).toEqual(['prairieal.example']);
    expect(list(result, 'skilled_nursing').source).toBe('medicare_directory');
    expect(list(result, 'personal_care').source).toBe('state_licensing');
    expect(list(result, 'skilled_nursing').companies[0]).toMatchObject({ ccns: [snf.ccn], keys: [snf.key], markets: ['skilled_nursing'], state: 'Connecticut' });
  });

  it('takes each state\'s own personal care category as the directory files it, never re-sorting by the words', () => {
    const homes = [['Residential Care Facility', 'IA'], ['Rest Home', 'MA'], ['Adult Home', 'NY'], ['Basic Care Facility', 'ND']]
      .map(([category, state], i) => directoryRow('personal_care', { category, state, name: `Equivalent ${i} Home`, organization: `Equivalent ${i} Home`,
        domain: `equivalent${i}.example` }));
    const memory = directoryRow('assisted_living', { category: 'Dementia-Specific Assisted Living Program', name: 'Riverbend Memory Care',
      organization: 'Riverbend Memory Care', domain: 'riverbend.example' });
    const result = buildLinkedinCohorts([], { directory: [...homes, memory] });
    expect(list(result, 'personal_care').count).toBe(4);
    expect(list(result, 'personal_care').states).toEqual(['IA', 'MA', 'ND', 'NY']);
    expect(domainsOf(result, 'assisted_living')).toEqual(['riverbend.example']);
  });

  it('has no list for a market the Hub read no record of, and lists a market once its records arrive unconfirmed', () => {
    const result = buildLinkedinCohorts([row()], { directory: [directoryRow('assisted_living', unconfirmed)] });
    expect(list(result, 'skilled_nursing').source).toBeNull();
    expect(list(result, 'assisted_living')).toMatchObject({ source: 'state_licensing', count: 0 });
    expect(omittedCount(result, 'unverified')).toBe(1);
  });

  it('puts a company running a nursing home and an assisted living residence on the all-markets list only', () => {
    const shared = { organizationId: 'dorg-both', organization: 'Keystone Senior Communities', domain: 'keystone-senior.example' };
    const result = buildLinkedinCohorts([], { directory: [directoryRow('skilled_nursing', shared), directoryRow('assisted_living', shared)] });
    expect(domainsOf(result, 'all_markets')).toEqual(['keystone-senior.example']);
    expect(list(result, 'all_markets').companies[0].markets).toEqual(['assisted_living', 'skilled_nursing']);
    expect(list(result, 'skilled_nursing').count + list(result, 'assisted_living').count).toBe(0);
  });

  it('keeps the roster\'s record of a CCN the directory also lists', () => {
    const agency = row({ name: 'Lakeview Home Health', organization: 'Lakeview Home Health', domain: 'lakeview.example' });
    const same = { ...directoryRow('home_health', unconfirmed), key: `ccn:${agency.ccn}`, ccn: agency.ccn, name: 'LAKEVIEW HOME HEALTH' };
    const result = buildLinkedinCohorts([agency], { directory: [same] });
    expect(domainsOf(result, 'home_health')).toEqual(['lakeview.example']);
    expect(omittedCount(result, 'conflicting_record')).toBe(0);
  });
});

describe('source terms, family homes and withheld names', () => {
  it('uses no record whose source\'s terms do not allow advertising, not even its name as evidence', () => {
    const hh = row({ name: 'Penn Home Health', organization: 'Penn Home Health', domain: 'pennhh.example' });
    const restricted = directoryRow('assisted_living', { use: 'restricted', name: 'Penn Assisted Living', organization: 'Penn Assisted Living' });
    const unreviewed = directoryRow('personal_care', { use: 'unreviewed' });
    const missing = directoryRow('personal_care', { use: undefined });
    const result = buildLinkedinCohorts([hh], { directory: [restricted, unreviewed, missing] });
    expect(domainsOf(result, 'home_health')).toEqual(['pennhh.example']);
    expect(list(result, 'assisted_living').count + list(result, 'personal_care').count).toBe(0);
    expect(omittedCount(result, 'source_terms')).toBe(3);
  });

  it('never lists an adult family home, a foster family home or a family care home', () => {
    const homes = ['Adult Family Home', 'Community Care Foster Family Home', 'Family Care Home'].map(category => directoryRow('personal_care', { category }));
    const flagged = directoryRow('assisted_living', { familyHome: true });
    const result = buildLinkedinCohorts([], { directory: [...homes, flagged] });
    expect(result.cohorts.every(c => c.count === 0)).toBe(true);
    expect(omittedCount(result, 'family_home')).toBe(4);
  });

  it('never lists a home under the neutral name its source gave it because a person owns it', () => {
    const result = buildLinkedinCohorts([], { directory: [directoryRow('personal_care', { name: 'Residential care home (license RCH.0002001)' })] });
    expect(omittedCount(result, 'name_withheld')).toBe(1);
    expect(list(result, 'personal_care').count).toBe(0);
  });
});

describe('ambiguous companies', () => {
  it('leaves out a home health company whose brand runs an assisted living residence in its state, confirmed or not', () => {
    const hh = row({ name: 'Brightwater Home Health', organization: 'Brightwater Home Health', domain: 'brightwater-hh.example' });
    const al = directoryRow('assisted_living', { ...unconfirmed, ...inPennsylvania, name: 'Brightwater Senior Living' });
    const result = buildLinkedinCohorts([hh], { directory: [al] });
    expect(domainsOf(result, 'home_health')).toEqual([]);
    expect(omittedCount(result, 'name_overlap')).toBe(1);
  });

  it('counts the company that runs a provider as evidence too: a nursing home chain\'s name', () => {
    const hh = row({ name: 'Keystone Home Health', organization: 'Keystone Home Health', domain: 'keystone-hh.example' });
    const snf = directoryRow('skilled_nursing', { ...unconfirmed, ...inPennsylvania, name: 'Hilltop Manor', operator: 'Keystone Healthcare Group', chainId: '123' });
    const result = buildLinkedinCohorts([hh], { directory: [snf] });
    expect(domainsOf(result, 'home_health')).toEqual([]);
    expect(omittedCount(result, 'name_overlap')).toBe(1);
  });

  it('takes a name shared only with a provider in another state for a common word, not one business', () => {
    const hh = row({ name: 'Premier Home Health', organization: 'Premier Home Health', domain: 'premier-hh.example' });
    const snf = directoryRow('skilled_nursing', { ...unconfirmed, name: 'Premier Nursing and Rehabilitation Center' });
    const al = directoryRow('assisted_living', { ...unconfirmed, name: 'Premier Assisted Living', state: null, zip: null });
    expect(domainsOf(buildLinkedinCohorts([hh], { directory: [snf] }), 'home_health')).toEqual(['premier-hh.example']);
    // A record with no state could be anywhere, so it still counts.
    const unplaced = buildLinkedinCohorts([hh], { directory: [snf, al] });
    expect(domainsOf(unplaced, 'home_health')).toEqual([]);
    expect(omittedCount(unplaced, 'name_overlap')).toBe(1);
  });

  it('leaves out a record its source doubts, and a website confirmed for nursing homes of two different chains', () => {
    const twice = directoryRow('personal_care', { sourceIssues: ['listed_twice'] });
    const shared = { organizationId: 'dorg-mgmt', organization: 'Management Partners', domain: 'mgmt.example' };
    const a = directoryRow('skilled_nursing', { ...shared, chainId: '100', operator: 'North Chain' });
    const b = directoryRow('skilled_nursing', { ...shared, chainId: '200', operator: 'South Chain' });
    const result = buildLinkedinCohorts([], { directory: [twice, a, b] });
    expect(result.cohorts.every(c => c.count === 0)).toBe(true);
    expect(omittedCount(result, 'ambiguous_record')).toBe(3);
  });

  it('counts a license past its expiration date as closed', () => {
    const result = buildLinkedinCohorts([], { directory: [directoryRow('assisted_living', { sourceIssues: ['past_expiration'] })] });
    expect(omittedCount(result, 'closed')).toBe(1);
  });
});

describe('verified websites', () => {
  it('needs a phone, name or owner\'s confirmation for a directory record', () => {
    const result = buildLinkedinCohorts([], { directory: [directoryRow('personal_care', { confirmation: null }),
      directoryRow('personal_care', { confirmation: 'guessed' }), directoryRow('personal_care', { confirmation: 'owner' })] });
    expect(list(result, 'personal_care').count).toBe(1);
    expect(omittedCount(result, 'unverified')).toBe(2);
  });

  it('never lists a website on a shared host, which LinkedIn would match to the host\'s own company', () => {
    const hosted = ['deermeadows.weebly.com', 'acme.wixsite.com', 'facebook.com', 'caring.com', 'example.business.site', 'county.pa.us', 'agency.gov']
      .map(domain => row({ domain }));
    const result = buildLinkedinCohorts(hosted);
    expect(list(result, 'home_health').count).toBe(0);
    expect(omittedCount(result, 'shared_website')).toBe(hosted.length);
    expect(ownCompanyWebsite('caringfamilyhealth.com')).toBe(true);
    expect(ownCompanyWebsite('www.lakeview-hh.example')).toBe(true);
  });
});

describe('customers', () => {
  it('knows a customer by its website, a host under it, or its name, besides a linked organization', () => {
    const byDomain = row({ domain: 'acme-health.example' });
    const bySubdomain = row({ setting: 'hospice', domain: 'hospice.acme-health.example', name: 'Acme Hospice West', organization: 'Acme Hospice West' });
    const byName = directoryRow('assisted_living', { name: 'Lakeview Senior Living', organization: 'Lakeview Senior Living', domain: 'lakeview-sl.example' });
    const stranger = row({ name: 'Unrelated Home Health', organization: 'Unrelated Home Health', domain: 'unrelated.example' });
    const result = buildLinkedinCohorts([byDomain, bySubdomain, stranger], { directory: [byName],
      customers: { domains: ['acme-health.example', 'not a domain'], names: ['Lakeview Assisted Living LLC'] } });
    expect(domainsOf(result, 'home_health')).toEqual(['unrelated.example']);
    expect(omittedCount(result, 'customer')).toBe(3);
  });
});
