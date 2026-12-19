import { describe, expect, it, vi } from 'vitest';
import { acceptedEmail, buildingRank, buildingSite, choosePerson, corporateRank, domainFits, facilityRank, foreignHost, findPerson, hunterSearch, launchSiteCheck, npiOfficials, pageNamesFacility, properName, hunterPlace, siteFits, webSite } from './people.mjs';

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
      expect(await findPerson(target, { hunter: hunter({ company: answer }), site: check, state: 'OH' })).toMatchObject({ status: 'not_found', note, searches: 0 });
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

// December 8, 2026: Hunter gave no website for any of North Carolina's 175 facilities it missed, and a web search for 20 of them found the
// website of most ("I could google it and get more than 50 contacts that I need").
describe('the facility\'s website by a web search', () => {
  const page = text => `<html><body><h1>${text}</h1></body></html>`;
  const target = { name: 'Brookstone Living Of Pembroke', setting: 'assisted_living', segment: 'residential', city: 'Pembroke', zip: '28372' };
  const row = (domain, title, claim) => ({ domain, url: `https://${domain}/`, name: title, claim });
  const brookstone = row('brookstoneliving.com', 'Brookstone Living of Pembroke | Assisted Living', 'Assisted living in Pembroke, North Carolina.');
  const research = rows => ({ configured: true, search: vi.fn(async () => rows) });
  const identify = verdict => ({ confirm: vi.fn(async () => 'unconfirmed'), identify: vi.fn(async () => verdict) });
  const hunter = ({ company = {}, domain = {}, person = {} } = {}) => ({ configured: true,
    company: vi.fn(async ({ name }) => company[name] ?? { result: 'not_found', charged: 0 }),
    domain: vi.fn(async ({ domain: host }) => domain[host] ?? { result: 'found', domain: host, emails: [], charged: 0 }),
    person: vi.fn(async ({ name }) => person[name] ?? { result: 'not_found', charged: 0 }) });

  it('takes a page as the facility\'s only when it names the facility, its care and its place', () => {
    const own = { ...target, state: 'NC' };
    expect(pageNamesFacility(own, page('Brookstone Living of Pembroke, assisted living, Pembroke, NC 28372'))).toBe(true);
    expect(pageNamesFacility(own, page('Brookstone Living of Pembroke, assisted living in North Carolina'))).toBe(true);
    // Most of the words that tell it apart: "Brookstone" alone is half of them.
    expect(pageNamesFacility(own, page('Brookstone Living, assisted living in North Carolina'))).toBe(false);
    // Another business's page of the same care and place, and a same-named home elsewhere, are not.
    expect(pageNamesFacility(own, page('Pembroke Senior Living, assisted living, Pembroke, NC 28372'))).toBe(false);
    expect(pageNamesFacility(own, page('Brookstone Living, assisted living, Columbus, OH 43004'))).toBe(false);
    expect(pageNamesFacility(own, page('Brookstone Living investment partners, Pembroke, NC'))).toBe(false);
    expect(pageNamesFacility({ ...own, name: 'Valley Nursing Center', setting: 'nursing_home' }, page('Valley Nursing Center, skilled nursing and rehab, Raleigh, NC 27601'))).toBe(true);
  });

  it('chooses the search result that carries the facility\'s name and keeps it once its pages name the facility', async () => {
    const search = research([brookstone, row('caring.com', 'Brookstone Living reviews', 'Reviews of Brookstone Living in Pembroke, NC.')]);
    const site = identify('confirmed');
    expect(await webSite(target, { research: search, site, state: 'NC' })).toBe('brookstoneliving.com');
    expect(search.search).toHaveBeenCalledWith('caremetric-intel', expect.objectContaining({ query: expect.stringContaining('Pembroke NC') }));
    expect(site.identify).toHaveBeenCalledWith('brookstoneliving.com', expect.objectContaining({ name: target.name, state: 'NC' }), expect.anything());
    expect(await webSite(target, { research: search, site: identify('unconfirmed'), state: 'NC' })).toBeNull();
    // A domain Hunter already gave and its pages refused, a website abroad, no clear winner, a failed search or no search: none.
    const unread = identify('confirmed');
    expect(await webSite(target, { research: search, site: unread, state: 'NC', tried: new Set(['brookstoneliving.com']) })).toBeNull();
    expect(unread.identify).not.toHaveBeenCalled();
    expect(await webSite(target, { research: research([row('brookstoneliving.co.uk', 'Brookstone Living of Pembroke', 'Assisted living in Pembroke.')]), site: identify('confirmed'), state: 'NC' })).toBeNull();
    expect(await webSite(target, { research: research([brookstone, row('brookstonelivingnc.com', 'Brookstone Living of Pembroke | Assisted Living', 'Assisted living in Pembroke, North Carolina.')]), site: identify('confirmed'), state: 'NC' })).toBeNull();
    expect(await webSite(target, { research: { configured: true, search: async () => { throw Object.assign(new Error('x'), { code: 'research_unavailable' }); } }, site: identify('confirmed'), state: 'NC' })).toBeNull();
    // A search the provider turns away is not "no website": out of credits (402), a refused key (401, 403), its limit (429), an outage.
    const refused = status => ({ configured: true, search: async () => { throw Object.assign(new Error('x'), { code: 'research_unavailable', status }); } });
    for (const status of [401, 402, 403, 429, 500, 503]) {
      await expect(webSite(target, { research: refused(status), site: identify('confirmed'), state: 'NC' })).rejects.toMatchObject({ code: 'search_unavailable', status });
    }
    // A query the provider cannot read (422) is this facility's alone: no website for it.
    expect(await webSite(target, { research: refused(422), site: identify('confirmed'), state: 'NC' })).toBeNull();
    expect(await webSite(target, { research: { configured: false, search: vi.fn() }, site: identify('confirmed'), state: 'NC' })).toBeNull();
    expect(await webSite({ ...target, setting: 'dialysis' }, { research: search, site: identify('confirmed'), state: 'NC' })).toBeNull();
  });

  it('asks Hunter by the website\'s domain where Hunter, asked by name, gave none, then a name CMS or the NPI registry lists', async () => {
    const h = hunter({ domain: { 'brookstoneliving.com': { result: 'found', domain: 'brookstoneliving.com', charged: 1,
      emails: [entry('dana.lee@brookstoneliving.com', 'Executive Director')] } } });
    expect(await findPerson(target, { hunter: h, site: identify('confirmed'), research: research([brookstone]), state: 'NC' }))
      .toMatchObject({ status: 'found', domain: 'brookstoneliving.com', email: 'dana.lee@brookstoneliving.com', source: 'hunter_domain', searches: 1, web: true });
    expect(h.domain).toHaveBeenCalledWith(expect.objectContaining({ domain: 'brookstoneliving.com' }));

    const npi = { official: vi.fn(async () => ({ name: 'Sam Ortiz', title: 'Administrator' })) };
    const named = hunter({ person: { 'Sam Ortiz': { result: 'found', email: 'sam@brookstoneliving.com', charged: 1 } } });
    expect(await findPerson(target, { hunter: named, npi, site: identify('confirmed'), research: research([brookstone]), state: 'NC' }))
      .toMatchObject({ status: 'found', email: 'sam@brookstoneliving.com', title: 'Administrator', source: 'hunter_finder', searches: 1, web: true });

    // A website with nobody who decides on it; no website (Hunter's note stays).
    expect(await findPerson(target, { hunter: hunter(), site: identify('confirmed'), research: research([brookstone]), state: 'NC' }))
      .toEqual({ status: 'not_found', note: 'no_person', domain: 'brookstoneliving.com', searches: 0, web: true });
    expect(await findPerson(target, { hunter: hunter(), site: identify('unconfirmed'), research: research([brookstone]), state: 'NC' }))
      .toEqual({ status: 'not_found', note: 'no_domain', searches: 0 });
  });

  it('searches the web before Hunter, and keeps a saved website once the state\'s searches are used', async () => {
    // The web search places the facility, so Hunter is not asked by the company name. Nobody on the site decides.
    const search = research([brookstone]);
    const own = hunter({ company: { [target.name]: { result: 'found', domain: 'brookstoneliving.com', organization: 'Brookstone Living', charged: 1,
      place: { country: 'US', state: 'NC' }, emails: [entry('kim.it@brookstoneliving.com', 'IT Manager')] } } });
    expect(await findPerson(target, { hunter: own, site: identify('confirmed'), research: search, state: 'NC' })).toMatchObject({ status: 'not_found', note: 'no_person', web: true });
    expect(search.search).toHaveBeenCalled();
    expect(own.company).not.toHaveBeenCalled();
    // The web search finds the facility's own site, and Hunter's Domain Search is asked by that domain.
    const wrong = hunter({ company: { [target.name]: { result: 'found', domain: 'acme.com', organization: 'Acme', charged: 1, emails: [entry('a.b@acme.com', 'Owner')] } },
      domain: { 'brookstoneliving.com': { result: 'found', domain: 'brookstoneliving.com', charged: 1, emails: [entry('dana.lee@brookstoneliving.com', 'Executive Director')] } } });
    expect(await findPerson(target, { hunter: wrong, site: identify('confirmed'), research: research([brookstone]), state: 'NC' }))
      .toMatchObject({ status: 'found', email: 'dana.lee@brookstoneliving.com', searches: 1, web: true });
    expect(wrong.company).not.toHaveBeenCalled();
    // No names and no address on the domain: still no company-name search.
    const spent = research([brookstone]);
    const once = hunter({ company: { [target.name]: { result: 'found', domain: 'acme.com', organization: 'Acme', charged: 1, emails: [entry('a.b@acme.com', 'Owner')] } } });
    expect(await findPerson(target, { hunter: once, site: identify('confirmed'), research: spent, state: 'NC', budget: () => 1 }))
      .toMatchObject({ status: 'not_found', note: 'no_person', web: true });
    expect(spent.search).toHaveBeenCalled();
    expect(once.company).not.toHaveBeenCalled();
    // The cap is spent: the web search still runs, and a confirmed site is saved with no Hunter call.
    const blocked = research([brookstone]);
    const capped = hunter();
    expect(await findPerson(target, { hunter: capped, site: identify('confirmed'), research: blocked, state: 'NC', budget: () => 0 }))
      .toMatchObject({ status: 'not_found', note: 'site_found', domain: 'brookstoneliving.com', searches: 0, web: true });
    expect(blocked.search).toHaveBeenCalled();
    expect(capped.domain).not.toHaveBeenCalled();
    expect(capped.company).not.toHaveBeenCalled();
  });

  it('on a website pass searches the web first and asks Hunter only about that domain', async () => {
    const h = hunter({ company: { [target.name]: { result: 'found', domain: 'acme.com', organization: 'Acme', charged: 1, emails: [entry('a.b@acme.com', 'Owner')] } },
      domain: { 'brookstoneliving.com': { result: 'found', domain: 'brookstoneliving.com', charged: 1, emails: [entry('dana.lee@brookstoneliving.com', 'Executive Director')] } } });
    const search = research([brookstone]);
    expect(await findPerson({ ...target, note: 'website_pass' }, { hunter: h, site: identify('confirmed'), research: search, state: 'NC', webFirst: true }))
      .toMatchObject({ status: 'found', email: 'dana.lee@brookstoneliving.com', searches: 1, web: true });
    expect(h.company).not.toHaveBeenCalled();
    const again = research([brookstone]);
    const saved = hunter({ domain: { 'brookstoneliving.com': { result: 'found', domain: 'brookstoneliving.com', charged: 1, emails: [entry('dana.lee@brookstoneliving.com', 'Executive Director')] } } });
    expect(await findPerson({ ...target, note: 'site_found', domain: 'brookstoneliving.com' }, { hunter: saved, site: identify('confirmed'), research: again, state: 'NC', webFirst: true }))
      .toMatchObject({ status: 'found', email: 'dana.lee@brookstoneliving.com', searches: 1 });
    expect(again.search).not.toHaveBeenCalled();
    const capped = hunter({ domain: { 'brookstoneliving.com': { result: 'found', charged: 1, emails: [entry('dana.lee@brookstoneliving.com', 'Executive Director')] } } });
    expect(await findPerson({ ...target, note: 'website_pass' }, { hunter: capped, site: identify('confirmed'), research: research([brookstone]), state: 'NC', webFirst: true, budget: () => 0 }))
      .toMatchObject({ status: 'not_found', note: 'site_found', domain: 'brookstoneliving.com', searches: 0, web: true });
    expect(capped.domain).not.toHaveBeenCalled();
    // No website, and Hunter searches still left: the company-name search is the fallback. A hit on another business does not spend the cap.
    const none = hunter({ company: { [target.name]: { result: 'found', domain: 'acme.com', organization: 'Acme', charged: 1, emails: [entry('a.b@acme.com', 'Owner')] } } });
    expect(await findPerson({ ...target, note: 'website_pass' }, { hunter: none, site: identify('confirmed'), research: research([]), state: 'NC', webFirst: true, budget: () => 400 }))
      .toMatchObject({ status: 'not_found', note: 'domain_mismatch', searches: 0 });
    expect(none.company).toHaveBeenCalled();
    expect(none.domain).not.toHaveBeenCalled();
  });

  it('keeps an address the facility publishes for a person who decides, and does not ask Hunter', async () => {
    const site = { confirm: vi.fn(async () => 'confirmed'), identify: vi.fn(async () => 'confirmed'),
      team: vi.fn(async () => ({ people: [{ name: 'Dana Lee', title: 'Executive Director' }, { name: 'Lee Ward', title: 'Activities Coordinator' }],
        addresses: [{ email: 'info@brookstoneliving.com', sourceUrl: 'https://brookstoneliving.com/contact' }, { email: 'dana.lee@brookstoneliving.com', sourceUrl: 'https://brookstoneliving.com/team' }] })) };
    const h = hunter({ domain: { 'brookstoneliving.com': { result: 'found', domain: 'brookstoneliving.com', charged: 1, emails: [entry('dana.lee@brookstoneliving.com', 'Executive Director')] } },
      company: { [target.name]: { result: 'found', domain: 'acme.com', organization: 'Acme', charged: 1, emails: [entry('a.b@acme.com', 'Owner')] } } });
    expect(await findPerson(target, { hunter: h, site, research: research([brookstone]), state: 'NC' }))
      .toMatchObject({ status: 'found', email: 'dana.lee@brookstoneliving.com', personName: 'Dana Lee', title: 'Executive Director', source: 'site_published', searches: 0, web: true });
    expect(h.company).not.toHaveBeenCalled();
    expect(h.domain).not.toHaveBeenCalled();
    expect(h.person).not.toHaveBeenCalled();
    // info@ is not a person. With no other published address, Email Finder runs and the Domain Search does not.
    const named = { confirm: vi.fn(), identify: vi.fn(async () => 'confirmed'), team: vi.fn(async () => ({ people: [{ name: 'Dana Lee', title: 'Executive Director' }],
      addresses: [{ email: 'info@brookstoneliving.com' }] })) };
    const finder = hunter({ person: { 'Dana Lee': { result: 'found', email: 'dana.lee@brookstoneliving.com', charged: 1 } },
      domain: { 'brookstoneliving.com': { result: 'found', charged: 1, emails: [entry('someone@brookstoneliving.com', 'Owner')] } } });
    expect(await findPerson(target, { hunter: finder, site: named, research: research([brookstone]), state: 'NC' }))
      .toMatchObject({ status: 'found', source: 'hunter_finder', searches: 1 });
    expect(finder.domain).not.toHaveBeenCalled();
  });

  it('looks up the administrator the facility\'s own pages name when Hunter lists nobody there, then the NPI registry\'s name', async () => {
    const team = people => ({ confirm: vi.fn(async () => 'confirmed'), identify: vi.fn(async () => 'confirmed'), team: vi.fn(async () => ({ people, addresses: [] })) });
    const site = team([{ name: 'Lee Ward', title: 'Activities Coordinator' }, { name: 'Dana Lee', title: 'Executive Director' }, { name: 'Sam Ortiz', title: 'Administrator' }]);
    const h = hunter({ person: { 'Sam Ortiz': { result: 'found', email: 'sortiz@brookstoneliving.com', charged: 1 } } });
    expect(await findPerson(target, { hunter: h, site, research: research([brookstone]), state: 'NC' }))
      .toMatchObject({ status: 'found', email: 'sortiz@brookstoneliving.com', personName: 'Sam Ortiz', title: 'Administrator', source: 'hunter_finder', web: true });
    expect(site.team).toHaveBeenCalledWith('brookstoneliving.com', expect.anything());
    // Hunter has no address for the site's name: the NPI registry's official is the second and last try.
    const npi = { official: vi.fn(async () => ({ name: 'Pat Kim', title: 'Owner' })) };
    const second = hunter({ person: { 'Pat Kim': { result: 'found', email: 'pat@brookstoneliving.com', charged: 1 } } });
    expect(await findPerson(target, { hunter: second, npi, site: team([{ name: 'Sam Ortiz', title: 'Administrator' }]), research: research([brookstone]), state: 'NC' }))
      .toMatchObject({ status: 'found', email: 'pat@brookstoneliving.com', personName: 'Pat Kim' });
    expect(second.person.mock.calls.map(([call]) => call.name)).toEqual(['Sam Ortiz', 'Pat Kim']);
    // The same person named on the site and by the registry is looked up once.
    const once = hunter();
    await findPerson(target, { hunter: once, npi: { official: async () => ({ name: 'SAM ORTIZ', title: 'Administrator' }) }, site: team([{ name: 'Sam Ortiz', title: 'Administrator' }]),
      research: research([brookstone]), state: 'NC' });
    expect(once.person).toHaveBeenCalledTimes(1);
  });

  it('reads a website the search found through the contact finder, which must name the facility', async () => {
    const finder = html => ({ find: vi.fn(async (domain, { judge }) => {
      const judged = judge(html);
      return judged ? { email: null, reason: 'none', judged } : { email: null, reason: 'none' };
    }) });
    const own = { ...target, state: 'NC' };
    expect(await launchSiteCheck(finder(page('Brookstone Living of Pembroke, assisted living, Pembroke, NC 28372'))).identify('brookstoneliving.com', own)).toBe('confirmed');
    expect(await launchSiteCheck(finder(page('Assisted living in Pembroke, NC 28372'))).identify('brookstoneliving.com', own)).toBe('unconfirmed');
    // The same page passes the check of a domain Hunter gave, which needs only the care and the place.
    expect(await launchSiteCheck(finder(page('Assisted living in Pembroke, NC 28372'))).confirm('brookstoneliving.com', own)).toBe('confirmed');
    // The people its pages name come from the contact finder's team read; a finder without one names nobody.
    const reader = { find: vi.fn(), team: vi.fn(async () => ({ people: [{ name: 'Sam Ortiz', title: 'Administrator' }], addresses: [] })) };
    expect(await launchSiteCheck(reader).team('brookstoneliving.com')).toMatchObject({ people: [{ name: 'Sam Ortiz' }] });
    expect(await launchSiteCheck({ find: vi.fn() }).team('brookstoneliving.com')).toEqual({ people: [], addresses: [] });
  });
});

// Owner, December 8, 2026: "yes chain and group", to emailing each chain or group building's administrator beside the head office.
describe('a chain\'s or group\'s building', () => {
  const building = { name: 'Life Care Center Of Raleigh', setting: 'nursing_home', segment: 'snf', city: 'Raleigh', zip: '27610',
    chainName: 'Life Care Centers Of America', chainSize: 200 };
  const hunter = ({ company = {}, domain = {}, person = {} } = {}) => ({ configured: true,
    company: vi.fn(async ({ name }) => company[name] ?? { result: 'not_found', charged: 0 }),
    domain: vi.fn(async ({ domain: host }) => domain[host] ?? { result: 'found', domain: host, emails: [], charged: 0 }),
    person: vi.fn(async ({ name }) => person[name] ?? { result: 'not_found', charged: 0 }) });
  const chainAnswer = { result: 'found', domain: 'lcca.com', organization: 'Life Care Centers of America', charged: 1, place: { country: 'US', state: 'NC' },
    emails: [entry('beecher.hunter@lcca.com', 'President'), entry('ann.admin@lcca.com', 'Administrator')] };

  it('is written to its administrator or executive director, never an owner or chief executive', () => {
    expect(buildingRank('Administrator')).toBe(2);
    expect(buildingRank('Executive Director')).toBe(3);
    expect(Number.isFinite(buildingRank('Director of Admissions'))).toBe(true);
    for (const title of ['Owner', 'CEO', 'President', 'IT Manager']) expect(buildingRank(title)).toBe(Infinity);
    expect(choosePerson([entry('jo.ceo@raleighcare.com', 'CEO'), entry('al.adm@raleighcare.com', 'Administrator')], { domain: 'raleighcare.com', building: true }))
      .toMatchObject({ email: 'al.adm@raleighcare.com' });
  });

  it('tells the building\'s own website from its chain\'s', () => {
    expect(buildingSite(building, 'lifecareraleigh.com')).toBe(true);
    expect(buildingSite(building, 'lifecarecenters.com')).toBe(false);
    expect(buildingSite(building, 'lcca.com', 'Life Care Centers of America')).toBe(false);
    expect(buildingSite(building, 'lcr-nc.com', 'Life Care Center of Raleigh')).toBe(true);
    expect(buildingSite(building, 'raleigh.lifecarecenters.com')).toBe(false);
    expect(buildingSite({ name: 'Piedmont Crossing', chainName: 'EveryAge' }, 'piedmontcrossing.org')).toBe(true);
    expect(buildingSite({ name: 'EveryAge', chainName: 'EveryAge' }, 'everyage.org')).toBe(false);
  });

  it('on the chain\'s own domain, looks up only the name the NPI registry lists for the building', async () => {
    const npi = { official: vi.fn(async () => ({ name: 'Dee Lopez', title: 'Administrator' })) };
    const h = hunter({ company: { [building.name]: { ...chainAnswer, domain: 'lifecarecenters.com' } },
      person: { 'Dee Lopez': { result: 'found', email: 'dee_lopez@lifecarecenters.com', charged: 1 } } });
    expect(await findPerson(building, { hunter: h, npi, state: 'NC' }))
      .toMatchObject({ status: 'found', email: 'dee_lopez@lifecarecenters.com', title: 'Administrator', source: 'hunter_finder' });
    expect(npi.official).toHaveBeenCalledWith(expect.objectContaining({ name: building.name, zip: '27610' }));
    // Nobody listed for the building: the chain's administrator of some other building is not taken.
    expect(await findPerson(building, { hunter: hunter({ company: { [building.name]: { ...chainAnswer, domain: 'lifecarecenters.com' } } }), state: 'NC' }))
      .toMatchObject({ status: 'not_found', note: 'no_person' });
  });

  it('never takes a name from the chain\'s own pages for a building', async () => {
    const site = { confirm: vi.fn(async () => 'confirmed'), team: vi.fn(async () => ({ people: [{ name: 'Ann Admin', title: 'Administrator' }], addresses: [] })) };
    const h = hunter({ company: { [building.name]: { ...chainAnswer, domain: 'lifecarecenters.com', emails: [] } } });
    expect(await findPerson(building, { hunter: h, site, state: 'NC' })).toMatchObject({ status: 'not_found', note: 'no_person' });
    expect(site.team).not.toHaveBeenCalled();
    expect(h.person).not.toHaveBeenCalled();
  });

  it('on its own domain, takes its administrator, and the chain\'s head office is unchanged', async () => {
    const own = hunter({ company: { [building.name]: { result: 'found', domain: 'lifecareraleigh.com', organization: 'Life Care Center of Raleigh', charged: 1,
      place: { country: 'US', state: 'NC' }, emails: [entry('beecher.hunter@lifecareraleigh.com', 'President'), entry('ann.admin@lifecareraleigh.com', 'Administrator')] } } });
    expect(await findPerson(building, { hunter: own, state: 'NC' })).toMatchObject({ status: 'found', email: 'ann.admin@lifecareraleigh.com' });
    const head = hunter({ company: { 'Life Care Centers Of America': chainAnswer } });
    expect(await findPerson({ ...building, segment: 'chain' }, { hunter: head, state: 'NC' })).toMatchObject({ status: 'found', email: 'beecher.hunter@lcca.com' });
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

  it('asks the Domain Search by a domain the same way, and never for a malformed one', async () => {
    const fetchImpl = vi.fn(async () => json({ data: { domain: 'valley.org', emails: [entry('a.b@valley.org', 'Owner')] } }));
    const answer = await hunterSearch({ apiKey: 'secret-key', fetchImpl }).domain({ domain: 'www.Valley.org' });
    expect(answer).toMatchObject({ result: 'found', domain: 'valley.org', charged: 1 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toContain('domain=valley.org');
    expect(String(url)).not.toContain('company=');
    expect(String(url)).not.toContain('seniority');
    expect(String(url)).not.toContain('secret-key');
    expect(init.headers['x-api-key']).toBe('secret-key');
    expect(await hunterSearch({ apiKey: 'k', fetchImpl: async () => json({ data: { emails: [] } }) }).domain({ domain: 'valley.org' })).toMatchObject({ result: 'found', charged: 0 });
    const none = vi.fn();
    expect(await hunterSearch({ apiKey: 'k', fetchImpl: none }).domain({ domain: 'not a domain' })).toEqual({ result: 'not_found', charged: 0 });
    expect(none).not.toHaveBeenCalled();
    // Hunter's codes: 429 is the plan's usage limit (no search answers until it is topped up), 403 the per-second rate limit.
    const status = code => hunterSearch({ apiKey: 'k', fetchImpl: async () => ({ ok: false, status: code, body: null }) });
    expect(await status(429).domain({ domain: 'valley.org' })).toMatchObject({ result: 'exhausted' });
    expect(await status(429).person({ name: 'Jo Lee', domain: 'valley.org' })).toMatchObject({ result: 'exhausted' });
    expect(await status(403).domain({ domain: 'valley.org' })).toMatchObject({ result: 'limited' });
    expect(await status(401).person({ name: 'Jo Lee', domain: 'valley.org' })).toMatchObject({ result: 'refused' });
  });

  it('says Hunter is out of searches apart from a refused key, and makes no search with none left', async () => {
    const exhausted = { configured: true, company: vi.fn(async () => ({ result: 'exhausted', charged: 0 })), domain: vi.fn(), person: vi.fn() };
    await expect(findPerson({ name: 'Valley Hospice', segment: 'chain', chainName: 'Valley Hospice' }, { hunter: exhausted, state: 'OH' }))
      .rejects.toMatchObject({ code: 'hunter_exhausted' });
    // With no searches left, a facility's own website is still found and read, and saved for later when only Hunter could name its person.
    const unused = { configured: true, company: vi.fn(), domain: vi.fn(), person: vi.fn() };
    const research = { configured: true, search: vi.fn(async () => [{ domain: 'brookstoneliving.com', url: 'https://brookstoneliving.com/', name: 'Brookstone Living of Pembroke | Assisted Living', claim: 'Assisted living in Pembroke, North Carolina.' }]) };
    const site = { identify: vi.fn(async () => 'confirmed'), confirm: vi.fn(), team: vi.fn(async () => ({ people: [{ name: 'Dana Reyes', title: 'Administrator' }], addresses: [] })) };
    const target = { name: 'Brookstone Living Of Pembroke', city: 'Pembroke', zip: '28372', setting: 'assisted_living', segment: 'residential' };
    expect(await findPerson(target, { hunter: unused, site, research, state: 'NC', budget: () => 0, webFirst: true }))
      .toMatchObject({ status: 'not_found', note: 'site_found', domain: 'brookstoneliving.com' });
    for (const call of [unused.company, unused.domain, unused.person]) expect(call).not.toHaveBeenCalled();
    // A chain's head office on a website pass is not stopped at the company-name search: its own website is looked for and read too.
    const head = { name: 'Brookstone Living Of Pembroke', chainName: 'Brookstone Living', city: 'Pembroke', zip: '28372', setting: 'assisted_living', segment: 'chain' };
    expect(await findPerson(head, { hunter: unused, site, research, state: 'NC', budget: () => 0, webFirst: true }))
      .toMatchObject({ status: 'not_found', note: 'site_found', domain: 'brookstoneliving.com' });
    for (const call of [unused.company, unused.domain, unused.person]) expect(call).not.toHaveBeenCalled();
    // With nothing asked of Hunter, a refused web search leaves it to look up; outside a website pass the first build still stops.
    const refusedSearch = { configured: true, search: async () => { throw Object.assign(new Error('x'), { code: 'research_unavailable', status: 402 }); } };
    await expect(findPerson(head, { hunter: unused, site, research: refusedSearch, state: 'NC', budget: () => 0, webFirst: true }))
      .rejects.toMatchObject({ code: 'search_unavailable' });
    expect(await findPerson(head, { hunter: unused, site, research, state: 'NC', budget: () => 0 })).toMatchObject({ status: 'not_found', note: 'search_limit' });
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
