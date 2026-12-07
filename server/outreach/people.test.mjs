import { describe, expect, it, vi } from 'vitest';
import { acceptedEmail, choosePerson, corporateRank, domainFits, facilityRank, foreignHost, findPerson, hunterSearch, launchSiteCheck, npiOfficials, properName, hunterPlace, siteFits } from './people.mjs';

const entry = (value, position, extra = {}) => {
  const [first, last] = value.split('@')[0].split('.');
  return { value, type: 'personal', confidence: 95, first_name: first, last_name: last ?? 'Doe', position, verification: { status: 'valid' }, sources: [], ...extra };
};
const json = body => ({ ok: true, status: 200, text: async () => JSON.stringify(body), body: null });

describe('the business\'s own domain and its people', () => {
  it('keeps a domain that carries the facility\'s name or is filed under it, never a directory', () => {
    expect(domainFits('Edith Lane of Cincinnati', 'edithlane.com')).toBe(true);
    expect(domainFits('Arcadia Care', 'arcadiacare.com')).toBe(true);
    expect(domainFits('Valley Hospice', 'vh-care.org', 'Valley Hospice Inc')).toBe(true);
    expect(domainFits('Valley Hospice', 'acme.com', 'Acme Corp')).toBe(false);
    expect(domainFits('Valley Hospice', 'valleyhospice.wixsite.com')).toBe(false);
    expect(domainFits('Valley Hospice', 'medicare.gov')).toBe(false);
  });

  it('never takes a same-named business abroad for a US facility or its group', () => {
    // Hunter's answers for Florida and Texas launches on December 7, 2026.
    expect(domainFits('Grace House', 'gracehouse.co.uk')).toBe(false);
    expect(domainFits('Highland Hospice', 'highlandhospice.org.uk')).toBe(false);
    expect(domainFits('CareChoice', 'carechoice.com.au')).toBe(false);
    expect(domainFits('Better @ Home', 'betterhome.com.eg')).toBe(false);
    expect(domainFits('Union House', 'unionhouse.pl')).toBe(false);
    expect(domainFits('Sweet Care Corp', 'sweetcare.pt')).toBe(false);
    expect(domainFits('Somerset', 'somerset.eu')).toBe(false);
    expect(domainFits('Purehealth', 'purehealth.ae')).toBe(false);
    expect(foreignHost('www.gracehouse.co.uk')).toBe(true);
    // Top-level domains US businesses use, and the new generic ones, stay.
    for (const host of ['msstx.us', 'gracehouse.co', 'arcadia.io', 'avh.care', 'ams.health', 'greenwood.place', 'valley.org', 'valley.net', 'valley.com']) {
      expect(foreignHost(host)).toBe(false);
    }
    expect(domainFits('Grace House', 'gracehouse.co')).toBe(true);
    expect(domainFits('Some Place Like Home', 'someplacelikehome.care')).toBe(true);
  });

  it('keeps an address only on the domain and checked', () => {
    expect(acceptedEmail(entry('jane.doe@valley.org', 'Administrator'), 'valley.org')).toBe('jane.doe@valley.org');
    expect(acceptedEmail(entry('jane.doe@gmail.com', 'Administrator'), 'valley.org')).toBeNull();
    expect(acceptedEmail(entry('jane.doe@valley.org', 'Administrator', { confidence: 70 }), 'valley.org')).toBeNull();
    expect(acceptedEmail(entry('jane.doe@valley.org', 'Administrator', { verification: { status: 'accept_all' } }), 'valley.org')).toBeNull();
    expect(acceptedEmail(entry('jane.doe@valley.org', 'Administrator', { verification: { status: 'accept_all' }, sources: [{ uri: 'x' }] }), 'valley.org')).toBe('jane.doe@valley.org');
    expect(acceptedEmail(entry('jane.doe@valley.org', 'Administrator', { verification: { status: 'invalid' } }), 'valley.org')).toBeNull();
  });

  it('writes a name in capitals as people write it', () => {
    expect(properName('MARY MCDONALD-SMITH')).toBe('Mary McDonald-Smith');
    expect(properName('jo o\'neil')).toBe('Jo O\'Neil');
    expect(properName('DeShawn Lee')).toBe('DeShawn Lee');
  });

  it('ranks a facility\'s and a head office\'s people as Pennsylvania\'s were chosen', () => {
    expect(facilityRank('Nursing Home Administrator')).toBe(2);
    expect(facilityRank('Director of Admissions')).toBe(4);
    expect(facilityRank('Director of Dietary')).toBe(Infinity);
    expect(corporateRank('Vice President of Business Development')).toBe(1);
    expect(corporateRank('Chief Marketing Officer')).toBe(0);
    expect(corporateRank('Vice President')).toBe(Infinity);
    expect(corporateRank('President')).toBe(3);
    const people = [entry('ann.one@x.org', 'Director of Nursing'), entry('bob.two@x.org', 'Executive Director'), entry('cara.three@x.org', 'Administrator')];
    expect(choosePerson(people, { domain: 'x.org' })).toMatchObject({ email: 'cara.three@x.org', rank: 2 });
    const corporate = [entry('dan.ceo@x.org', 'CEO'), entry('eve.vp@x.org', 'VP of Marketing'), entry('fay.coo@x.org', 'Chief Operating Officer')];
    expect(choosePerson(corporate, { domain: 'x.org', corporate: true })).toMatchObject({ email: 'eve.vp@x.org' });
    expect(choosePerson([entry('info@x.org', 'Administrator', { type: 'generic' })], { domain: 'x.org' })).toBeNull();
  });
});

describe('looking one facility\'s person up', () => {
  const hunter = answers => ({ configured: true, company: vi.fn(async ({ name }) => answers.company[name] ?? { result: 'not_found', charged: 0 }),
    person: vi.fn(async ({ name }) => answers.person?.[name] ?? { result: 'not_found', charged: 0 }) });

  it('takes the decider Hunter lists on the facility\'s domain', async () => {
    const h = hunter({ company: { 'Valley Hospice': { result: 'found', domain: 'valleyhospice.org', organization: 'Valley Hospice', charged: 1,
      emails: [entry('mary.smith@valleyhospice.org', 'Owner')] } } });
    const found = await findPerson({ name: 'Valley Hospice', segment: 'agency' }, { hunter: h, state: 'OH' });
    expect(found).toMatchObject({ status: 'found', email: 'mary.smith@valleyhospice.org', firstName: 'Mary', lastName: 'Smith', title: 'Owner', source: 'hunter_domain', searches: 1 });
  });

  // Phase 1 review, November 28, 2026: a business of the same name in another state took the facility's email and report.
  it('refuses a same-named business Hunter places in another state or country, and keeps a chain\'s head office anywhere', async () => {
    const at = place => hunter({ company: { 'Heritage Home Health': { result: 'found', domain: 'heritagehomehealth.com', organization: 'Heritage Home Health', charged: 1, place,
      emails: [entry('ann.owner@heritagehomehealth.com', 'Owner')] } } });
    for (const place of [{ country: 'US', state: 'TX' }, { country: 'CA', state: null }]) {
      expect(await findPerson({ name: 'Heritage Home Health', segment: 'agency' }, { hunter: at(place), state: 'OH' })).toMatchObject({ status: 'not_found', note: 'domain_elsewhere' });
    }
    for (const place of [{ country: 'US', state: 'OH' }, { country: null, state: null }, undefined]) {
      expect(await findPerson({ name: 'Heritage Home Health', segment: 'agency' }, { hunter: at(place), state: 'OH' })).toMatchObject({ status: 'found' });
    }
    expect(hunterPlace({ country: 'us', state: 'Ohio' })).toEqual({ country: 'US', state: 'OH' });
    expect(hunterPlace({ state: 'TX' })).toEqual({ country: null, state: 'TX' });
    expect(hunterPlace({ state: 'Somewhere' })).toEqual({ country: null, state: null });
  });

  // December 7, 2026: Hunter places few companies, so a same-named business elsewhere passed (a Colorado charity for a Jacksonville
  // assisted living home, a Wisconsin hospice for a Houston one, an insurer for a Plano agency). The business's own pages decide.
  it('keeps a domain only when its own pages show the facility\'s state and care, unless Hunter places it there', async () => {
    const page = text => `<html><body><h1>${text}</h1><script>var florida = 1;</script></body></html>`;
    const shelton = { name: 'Shelton Manor', setting: 'assisted_living', city: 'Pensacola', state: 'FL' };
    expect(siteFits(shelton, page('Shelton Manor ALF, assisted living in Pensacola, FL 32505'))).toBe(true);
    expect(siteFits(shelton, page('Shelton Manor assisted living, licensed in the State of Florida'))).toBe(true);
    expect(siteFits(shelton, page('Shelton Manor assisted living in Pensacola'))).toBe(true);
    expect(siteFits(shelton, page('Shelton Manor assisted living, Columbus, OH 43004'))).toBe(false);
    expect(siteFits(shelton, page('Shelton Manor assisted living in Pensacola and across Ohio'))).toBe(false);
    expect(siteFits(shelton, page('Shelton Manor capital partners, Pensacola, FL 32505'))).toBe(false);
    expect(siteFits(shelton, '')).toBe(false);
    // A head office may be anywhere, but its pages must be a care provider's.
    expect(siteFits(shelton, page('Arcadia senior living, Dallas, TX 75201'), { corporate: true })).toBe(true);
    expect(siteFits(shelton, page('Priority Management: time management training'), { corporate: true })).toBe(false);

    const answer = { 'Heritage Home Health': { result: 'found', domain: 'heritagehomehealth.com', organization: 'Heritage Home Health', charged: 1,
      emails: [entry('ann.owner@heritagehomehealth.com', 'Owner')] } };
    const target = { name: 'Heritage Home Health', segment: 'agency', setting: 'home_health', city: 'Dayton' };
    const site = verdict => ({ confirm: vi.fn(async () => verdict) });
    for (const [verdict, note] of [['unconfirmed', 'site_unconfirmed'], ['unreadable', 'site_unreadable']]) {
      const check = site(verdict);
      expect(await findPerson(target, { hunter: hunter({ company: answer }), site: check, state: 'OH' })).toMatchObject({ status: 'not_found', note, searches: 1 });
      expect(check.confirm).toHaveBeenCalledWith('heritagehomehealth.com', expect.objectContaining({ name: 'Heritage Home Health', state: 'OH' }), expect.objectContaining({ corporate: false }));
    }
    expect(await findPerson(target, { hunter: hunter({ company: answer }), site: site('confirmed'), state: 'OH' })).toMatchObject({ status: 'found' });
    const placed = site('unconfirmed');
    const inOhio = { 'Heritage Home Health': { ...answer['Heritage Home Health'], place: { country: 'US', state: 'OH' } } };
    expect(await findPerson(target, { hunter: hunter({ company: inOhio }), site: placed, state: 'OH' })).toMatchObject({ status: 'found' });
    expect(placed.confirm).not.toHaveBeenCalled();
  });

  it('reads the business\'s pages through the contact finder and says what it found', async () => {
    const finder = verdictPage => ({ find: vi.fn(async (domain, { judge }) => {
      if (verdictPage === null) return { email: null, reason: 'unreachable' };
      const judged = judge(verdictPage);
      return judged ? { email: null, reason: 'none', judged } : { email: null, reason: 'none' };
    }) });
    const target = { name: 'Valley Hospice', setting: 'hospice', city: 'Dayton', state: 'OH' };
    expect(await launchSiteCheck(finder('<p>Valley Hospice, Dayton, OH 45402</p>')).confirm('valleyhospice.org', target)).toBe('confirmed');
    expect(await launchSiteCheck(finder('<p>Valley Hospice, Madison, WI 53703</p>')).confirm('valleyhospice.org', target)).toBe('unconfirmed');
    expect(await launchSiteCheck(finder(null)).confirm('valleyhospice.org', target)).toBe('unreadable');
    expect(launchSiteCheck(null)).toBeNull();
  });

  it('looks up an owner CMS lists when nobody on the domain decides', async () => {
    const h = hunter({ company: { 'Valley Hospice': { result: 'found', domain: 'valleyhospice.org', charged: 1, emails: [entry('nurse.one@valleyhospice.org', 'RN')] } },
      person: { 'JOHN Q PUBLIC': { result: 'found', email: 'john@valleyhospice.org', charged: 1 } } });
    const found = await findPerson({ name: 'Valley Hospice', segment: 'agency', ccn: '361001' },
      { hunter: h, state: 'OH', owners: [{ name: 'JOHN Q PUBLIC', kind: 'individual', role: '5% OR GREATER DIRECT OWNERSHIP INTEREST' }] });
    expect(found).toMatchObject({ status: 'found', email: 'john@valleyhospice.org', personName: 'John Q Public', firstName: 'John', lastName: 'Public', source: 'hunter_finder', searches: 2 });
  });

  it('asks the NPI registry for a name when CMS lists no owner', async () => {
    const h = hunter({ company: { 'Edith Lane': { result: 'found', domain: 'edithlane.com', charged: 0, emails: [] } },
      person: { 'Ann Admin': { result: 'found', email: 'ann@edithlane.com', charged: 1 } } });
    const npi = { official: vi.fn(async () => ({ name: 'Ann Admin', title: 'Administrator' })) };
    const found = await findPerson({ name: 'Edith Lane', segment: 'snf', zip: '45211', city: 'Cincinnati' }, { hunter: h, npi, state: 'OH' });
    expect(found).toMatchObject({ status: 'found', email: 'ann@edithlane.com', title: 'Administrator' });
    expect(npi.official).toHaveBeenCalledWith(expect.objectContaining({ name: 'Edith Lane', state: 'OH', zip: '45211' }));
  });

  it('writes to a chain\'s head office, else its largest building\'s administrator', async () => {
    const corporate = hunter({ company: { 'Arcadia Care': { result: 'found', domain: 'arcadiacare.com', charged: 1, emails: [entry('lee.vp@arcadiacare.com', 'VP of Sales')] } } });
    expect(await findPerson({ name: 'Edith Lane', chainName: 'Arcadia Care', segment: 'chain' }, { hunter: corporate, state: 'OH' }))
      .toMatchObject({ email: 'lee.vp@arcadiacare.com' });
    const building = hunter({ company: { 'Arcadia Care': { result: 'found', domain: 'arcadiacare.com', charged: 1, emails: [entry('kim.it@arcadiacare.com', 'IT Manager')] },
      'Edith Lane': { result: 'found', domain: 'edithlane.com', charged: 1, emails: [entry('pat.adm@edithlane.com', 'Administrator')] } } });
    expect(await findPerson({ name: 'Edith Lane', chainName: 'Arcadia Care', segment: 'chain' }, { hunter: building, state: 'OH' }))
      .toMatchObject({ email: 'pat.adm@edithlane.com', searches: 2 });
  });

  it('refuses a domain that is not the facility\'s, stops at the state\'s searches and when Hunter refuses', async () => {
    const wrong = hunter({ company: { 'Valley Hospice': { result: 'found', domain: 'acme.com', organization: 'Acme', charged: 1, emails: [entry('a.b@acme.com', 'Owner')] } } });
    expect(await findPerson({ name: 'Valley Hospice', segment: 'agency' }, { hunter: wrong, state: 'OH' })).toMatchObject({ status: 'not_found', note: 'domain_mismatch' });
    const spent = hunter({ company: {} });
    expect(await findPerson({ name: 'Valley Hospice', segment: 'agency' }, { hunter: spent, state: 'OH', budget: () => 0 })).toEqual({ status: 'not_found', note: 'search_limit', searches: 0 });
    expect(spent.company).not.toHaveBeenCalled();
    const refused = hunter({ company: { 'Valley Hospice': { result: 'refused', charged: 0 } } });
    await expect(findPerson({ name: 'Valley Hospice', segment: 'agency' }, { hunter: refused, state: 'OH' })).rejects.toMatchObject({ code: 'hunter_refused' });
  });
});

describe('Hunter\'s and the NPI registry\'s requests', () => {
  it('sends the key in a header, never the URL, and counts a search only when Hunter returns an address', async () => {
    const fetchImpl = vi.fn(async () => json({ data: { domain: 'valley.org', organization: 'Valley', emails: [entry('a.b@valley.org', 'Owner')] } }));
    const answer = await hunterSearch({ apiKey: 'secret-key', fetchImpl }).company({ name: 'Valley Hospice' });
    expect(answer).toMatchObject({ result: 'found', domain: 'valley.org', charged: 1 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).not.toContain('secret-key');
    expect(init.headers['x-api-key']).toBe('secret-key');
    expect(String(url)).toContain('seniority=senior%2Cexecutive');
    const empty = await hunterSearch({ apiKey: 'k', fetchImpl: async () => json({ data: { domain: 'valley.org', emails: [] } }) }).company({ name: 'Valley' });
    expect(empty).toMatchObject({ result: 'found', charged: 0 });
    expect(await hunterSearch({ apiKey: 'k', fetchImpl: async () => ({ ok: false, status: 401, body: null }) }).company({ name: 'Valley' })).toMatchObject({ result: 'refused' });
    expect(await hunterSearch({ apiKey: '' }).company({ name: 'Valley' })).toMatchObject({ result: 'refused' });
  });

  it('keeps the Email Finder\'s address only when checked', async () => {
    const finder = hunterSearch({ apiKey: 'k', fetchImpl: async () => json({ data: { email: 'jo@valley.org', score: 92, verification: { status: 'valid' } } }) });
    expect(await finder.person({ name: 'Jo Ann', domain: 'valley.org' })).toEqual({ result: 'found', email: 'jo@valley.org', charged: 1 });
    const weak = hunterSearch({ apiKey: 'k', fetchImpl: async () => json({ data: { email: 'jo@valley.org', score: 40, verification: { status: 'valid' } } }) });
    expect(await weak.person({ name: 'Jo Ann', domain: 'valley.org' })).toEqual({ result: 'not_found', charged: 1 });
  });

  it('takes the NPI registry\'s authorized official at the facility\'s ZIP code only', async () => {
    const fetchImpl = vi.fn(async () => json({ results: [
      { basic: { authorized_official_first_name: 'WRONG', authorized_official_last_name: 'PLACE' }, addresses: [{ address_purpose: 'LOCATION', postal_code: '100010000', city: 'NEW YORK' }] },
      { basic: { authorized_official_first_name: 'ANN', authorized_official_last_name: 'ADMIN', authorized_official_title_or_position: 'ADMINISTRATOR' },
        addresses: [{ address_purpose: 'LOCATION', postal_code: '452110000', city: 'CINCINNATI' }] }] }));
    expect(await npiOfficials({ fetchImpl }).official({ name: 'Edith Lane of Cincinnati LLC', state: 'OH', zip: '45211' })).toEqual({ name: 'ANN ADMIN', title: 'ADMINISTRATOR' });
    expect(String(fetchImpl.mock.calls[0][0])).toContain('organization_name=edith+lane+of+cincinnati*');
  });
});
