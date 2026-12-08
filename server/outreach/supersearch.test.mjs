import { describe, expect, it, vi } from 'vitest';
import { businessKey, choosePeople, companyFits, companyQueries, hunterMisses, instantlyPeople, locationTown, ownRank, searchFilters } from './supersearch.mjs';
import { instantlyClient } from './instantly.mjs';

// Pennsylvania's assisted living homes Hunter could not place (December 8, 2026), as the launch holds them.
const pottsville = { name: 'Providence Place Of Pottsville', city: 'Pottsville', setting: 'assisted_living', segment: 'residential' };
const columbia = { name: 'Columbia Cottage Hanover, LLC', city: 'Hanover', setting: 'assisted_living', segment: 'residential' };
const rosecrest = { name: 'Rosecrest Assisted Living Residence', city: 'Butler', setting: 'assisted_living', segment: 'residential' };
const meadows = { name: 'Country Meadows Of Forks', city: 'Easton', setting: 'assisted_living', segment: 'residential', chainName: 'Country Meadows', chainSize: 9 };
const tapestry = { name: 'Tapestry Senior Living Moon Township', city: 'Coraopolis', setting: 'assisted_living', segment: 'residential' };

describe('the business names asked for', () => {
  it('asks for the operator, the name before " of ", the words that tell it apart and the name without its town, at most three', () => {
    expect(companyQueries(pottsville)).toEqual(['Providence Place', 'Providence Place Of Pottsville']);
    expect(companyQueries(columbia)).toEqual(['Columbia Cottage Hanover', 'Columbia Cottage']);
    expect(companyQueries(rosecrest)).toEqual(['Rosecrest Assisted Living Residence', 'Rosecrest']);
    expect(companyQueries(meadows)[0]).toBe('Country Meadows');
    expect(companyQueries(meadows).length).toBeLessThanOrEqual(3);
    // A name with nothing that tells it apart asks for nothing.
    expect(companyQueries({ name: 'Senior Living', city: 'Erie', setting: 'assisted_living' })).toEqual([]);
  });

  it('asks in the facility\'s state, for titles that decide', () => {
    expect(searchFilters(pottsville, 'PA')).toMatchObject({ company_name: { include: ['Providence Place', 'Providence Place Of Pottsville'] },
      locations: [{ state: 'Pennsylvania', country: 'United States' }] });
    expect(searchFilters(pottsville, 'PA').title.include).toContain('Executive Director');
    expect(searchFilters(pottsville, 'PA').title.exclude).toContain('Assistant');
  });
});

describe('whether a business is the facility\'s own', () => {
  it('takes a business whose telling words are all the facility\'s, two of them unless the facility has one', () => {
    expect(companyFits(pottsville, 'Providence Place Senior Living')).toBe(true);
    expect(companyFits(columbia, 'Columbia Cottage')).toBe(true);
    expect(companyFits(rosecrest, 'RoseCrest')).toBe(true);
    expect(companyFits(meadows, 'Country Meadows Retirement Communities')).toBe(true);
  });

  it('refuses a business named by one word of several, or another operator', () => {
    expect(companyFits(pottsville, 'Providence Health')).toBe(false);
    expect(companyFits(pottsville, 'Providence')).toBe(false);
    expect(companyFits(tapestry, 'Tapestry Senior Living')).toBe(false);
    // In its own town the town's words say nothing about the business, and one word is enough.
    expect(companyFits({ ...tapestry, city: 'Moon Township' }, 'Tapestry Senior Living')).toBe(true);
    expect(companyFits(pottsville, 'Erickson Senior Living')).toBe(false);
    expect(companyFits(pottsville, 'Senior Living')).toBe(false);
  });
});

describe('who is written to', () => {
  const people = [
    { fullName: 'Pat Doe', title: 'Executive Director', location: 'Pottsville, Pennsylvania, United States', companyName: 'Providence Place Senior Living' },
    { fullName: 'Sam Roe', title: 'Chief Operating Officer', location: 'Harrisburg, Pennsylvania, United States', companyName: 'Providence Place Senior Living' },
    { fullName: 'Lou Poe', title: 'Executive Director', location: 'Pottsville, Pennsylvania, United States', companyName: 'Providence Health' },
  ];

  it('reads the town of a location', () => {
    expect(locationTown('Pottsville, Pennsylvania, United States')).toBe('pottsville');
    expect(locationTown('Pennsylvania, United States')).toBe('');
  });

  it('writes to a home\'s own leader first, and an operator\'s leaders first at a chain', () => {
    expect(choosePeople(pottsville, people)).toMatchObject({ fullName: 'Pat Doe', level: 'facility' });
    expect(choosePeople({ ...pottsville, segment: 'chain', chainSize: 4 }, people)).toMatchObject({ fullName: 'Sam Roe', level: 'corporate' });
    expect(choosePeople(pottsville, [people[2]])).toBeNull();
  });

  // Owner, 2026-12-08: "yes chain and group": a chain's other building is written to its own administrator, never the chain's leaders.
  it('writes to a chain\'s building\'s own administrator in its town, and to nobody else', () => {
    const building = { name: 'Providence Place Of Pottsville', setting: 'nursing_home', city: 'Pottsville', segment: 'snf', chainName: 'Providence Place Senior Living', chainSize: 6 };
    expect(choosePeople(building, people)).toMatchObject({ fullName: 'Pat Doe', level: 'facility' });
    expect(choosePeople(building, [people[1]])).toBeNull();
    const owner = { fullName: 'Kim Moe', title: 'Owner and CEO', location: 'Pottsville, Pennsylvania, United States', companyName: 'Providence Place Senior Living' };
    expect(choosePeople(building, [owner])).toBeNull();
    expect(choosePeople({ ...building, segment: 'snf', chainName: null, chainSize: null }, [owner])).toMatchObject({ fullName: 'Kim Moe' });
  });

  it('never takes a head office\'s vice president for the facility\'s own', () => {
    expect(ownRank('Vice President of Operations')).toBe(Infinity);
    expect(Number.isFinite(ownRank('Executive Director'))).toBe(true);
  });
});

describe('the adapter the launch uses', () => {
  const found = { fullName: 'Pat Doe', firstName: 'Pat', lastName: 'Doe', title: 'Executive Director', location: 'Pottsville, Pennsylvania, United States',
    companyName: 'Providence Place Senior Living' };
  const client = answer => ({ configured: true, searchPeople: vi.fn(async () => [found]), lookupEmail: vi.fn(async () => answer) });

  it('answers the person and the address Instantly checked, as one lookup', async () => {
    const instantly = client({ email: 'pdoe@providenceplace.org', verified: true, title: 'Executive Director' });
    const site = { confirm: vi.fn(async () => 'confirmed') };
    const people = instantlyPeople({ instantly, site });
    expect(people.configured).toBe(true);
    expect(await people.find(pottsville, { state: 'PA' })).toEqual({ status: 'found', domain: 'providenceplace.org', email: 'pdoe@providenceplace.org',
      personName: 'Pat Doe', firstName: 'Pat', lastName: 'Doe', title: 'Executive Director', source: 'instantly_search',
      business: 'Providence Place Senior Living', lookups: 1 });
    expect(instantly.lookupEmail.mock.calls[0][0]).toEqual({ name: ['Pat Doe'], company_name: { include: ['Providence Place Senior Living'] },
      locations: [{ state: 'Pennsylvania', country: 'United States' }] });
    expect(site.confirm).toHaveBeenCalledWith('providenceplace.org', expect.objectContaining({ state: 'PA' }), expect.objectContaining({ corporate: true }));
  });

  it('writes to no address that is unchecked, free mail, abroad or at another kind of business', async () => {
    for (const answer of [null, { email: 'pdoe@providenceplace.org', verified: false }, { email: 'pat.doe@gmail.com', verified: true },
      { email: 'pat@providence.co.uk', verified: true }, { email: 'not an address', verified: true }]) {
      expect(await instantlyPeople({ instantly: client(answer) }).find(pottsville, { state: 'PA' })).toEqual({ status: 'not_found', note: 'instantly_no_email', lookups: 1 });
    }
    const site = { confirm: vi.fn(async () => 'unconfirmed') };
    expect(await instantlyPeople({ instantly: client({ email: 'pdoe@providenceplace.org', verified: true }), site }).find(pottsville, { state: 'PA' }))
      .toEqual({ status: 'not_found', note: 'instantly_unconfirmed', lookups: 1 });
  });

  it('asks for no address when nobody fits, and costs no lookup', async () => {
    const instantly = { configured: true, searchPeople: vi.fn(async () => []), lookupEmail: vi.fn() };
    expect(await instantlyPeople({ instantly }).find(pottsville, { state: 'PA' })).toEqual({ status: 'not_found', note: 'instantly_none', lookups: 0 });
    expect(instantly.lookupEmail).not.toHaveBeenCalled();
    expect(instantlyPeople({ instantly: { configured: true } }).configured).toBe(false);
  });

  it('asks for no address at a business the launch already found someone at', async () => {
    const instantly = client({ email: 'pdoe@providenceplace.org', verified: true });
    const taken = vi.fn(name => businessKey(name) === 'providence place senior living');
    expect(await instantlyPeople({ instantly }).find(pottsville, { state: 'PA', taken }))
      .toEqual({ status: 'not_found', note: 'instantly_same_business', lookups: 0 });
    expect(taken).toHaveBeenCalledWith('Providence Place Senior Living');
    expect(instantly.lookupEmail).not.toHaveBeenCalled();
    expect(businessKey('Providence Place  Senior-Living')).toBe('providence place senior living');
  });

  it('names the notes Hunter leaves on a facility it could not place', () => {
    expect(hunterMisses).toEqual(['no_domain', 'no_person', 'domain_mismatch', 'domain_elsewhere', 'site_unconfirmed', 'site_unreadable']);
  });
});

describe('Instantly\'s people search in the client', () => {
  const listId = '0198a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
  const leadId = '0198a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a6c';
  function fake(routes) {
    const calls = [];
    const fetchImpl = vi.fn(async (url, init) => {
      const path = String(url).replace('https://api.instantly.ai/api/v2', '');
      calls.push([init.method, path, init.body ? JSON.parse(init.body) : undefined]);
      const answer = routes(init.method, path, calls);
      return { ok: true, status: 200, text: async () => JSON.stringify(answer ?? {}) };
    });
    return { calls, client: instantlyClient({ apiKey: 'key', fetchImpl }) };
  }

  it('reads the people search\'s preview, free, without owned leads left out', async () => {
    const { calls, client } = fake(() => ({ leads: [{ fullName: ' Pat  Doe ', firstName: 'Pat', lastName: 'Doe', jobTitle: 'Executive Director',
      location: 'Pottsville, Pennsylvania, United States', companyName: 'Providence Place Senior Living' }, { firstName: 'No', companyName: '' }] }));
    expect(await client.searchPeople({ company_name: { include: ['Providence Place'] } })).toEqual([{ fullName: 'Pat Doe', firstName: 'Pat', lastName: 'Doe',
      title: 'Executive Director', location: 'Pottsville, Pennsylvania, United States', companyName: 'Providence Place Senior Living' }]);
    expect(calls[0]).toEqual(['POST', '/supersearch-enrichment/preview-leads-from-supersearch', { search_filters: { company_name: { include: ['Providence Place'] } }, skip_owned_leads: false }]);
  });

  it('says so when Instantly found people but hides them all, as it did in Florida, Texas, Ohio and California', async () => {
    const { client } = fake(() => ({ number_of_leads: 0, number_of_redacted_results: 43, leads: [] }));
    await expect(client.searchPeople({ company_name: { include: ['HarborChase'] } })).rejects.toMatchObject({ code: 'instantly_redacted' });
    // Nobody there, and a page of people shown with the rest past it, are answers.
    expect(await fake(() => ({ number_of_leads: 0, number_of_redacted_results: 0, leads: [] })).client.searchPeople({})).toEqual([]);
    expect(await fake(() => ({ number_of_redacted_results: 485, leads: [{ fullName: 'Pat Doe', companyName: 'Brookdale' }] })).client.searchPeople({}))
      .toHaveLength(1);
  });

  it('looks one address up in a list of its own, reads it back and deletes the lead and the list', async () => {
    let reads = 0;
    const { calls, client } = fake((method, path) => {
      if (path === '/supersearch-enrichment/enrich-leads-from-supersearch') return { resource_id: listId };
      if (path === '/leads/list') return { items: (reads += 1) < 2 ? [] : [{ id: leadId, email: 'PDoe@ProvidencePlace.org', verification_status: 1, job_title: 'Executive Director', company_name: 'Providence Place Senior Living' }] };
      if (path === `/supersearch-enrichment/${listId}`) return { in_progress: true };
      return {};
    });
    const answer = await client.lookupEmail({ name: ['Pat Doe'] }, { label: 'Hub lookup: Providence Place Of Pottsville', sleep: async () => {}, pollMs: 0 });
    expect(answer).toEqual({ email: 'pdoe@providenceplace.org', verified: true, title: 'Executive Director', companyName: 'Providence Place Senior Living' });
    expect(calls[0]).toEqual(['POST', '/supersearch-enrichment/enrich-leads-from-supersearch', { search_filters: { name: ['Pat Doe'] }, limit: 1,
      work_email_enrichment: true, skip_rows_without_email: true, auto_update: false, list_name: 'Hub lookup: Providence Place Of Pottsville',
      search_name: 'Hub lookup: Providence Place Of Pottsville' }]);
    expect(calls.slice(-2)).toEqual([['DELETE', `/leads/${leadId}`, undefined], ['DELETE', `/lead-lists/${listId}`, undefined]]);
  });

  it('answers nobody once Instantly says it matched no one, and still deletes its list', async () => {
    const { calls, client } = fake((method, path) => {
      if (path === '/supersearch-enrichment/enrich-leads-from-supersearch') return { resource_id: listId };
      if (path === '/leads/list') return { items: [] };
      if (path === `/supersearch-enrichment/${listId}`) return { has_no_leads: true };
      return {};
    });
    expect(await client.lookupEmail({ name: ['Pat Doe'] }, { sleep: async () => {} })).toBeNull();
    expect(calls.at(-1)).toEqual(['DELETE', `/lead-lists/${listId}`, undefined]);
  });

  it('stops waiting after its time, and refuses an answer without a list', async () => {
    let clock = 0;
    const { client } = fake((method, path) => {
      if (path === '/supersearch-enrichment/enrich-leads-from-supersearch') return { resource_id: listId };
      if (path === '/leads/list') return { items: [] };
      return { in_progress: true };
    });
    expect(await client.lookupEmail({}, { sleep: async () => { clock += 10_000; }, now: () => clock, waitMs: 30_000 })).toBeNull();
    const { client: broken } = fake(() => ({}));
    await expect(broken.lookupEmail({}, { sleep: async () => {} })).rejects.toMatchObject({ code: 'instantly_invalid' });
  });
});
