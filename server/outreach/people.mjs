/**
 * The person a state launch writes to at each facility, and that person's checked work address, as Pennsylvania's were found by hand
 * (docs/STATE_LAUNCHES.md, "Finding the people"):
 *
 * Free sources first, and Hunter only when they find no one (owner, December 8, 2026: spend as few Hunter credits as possible):
 *
 * 1. The facility's own website, for free: a web search (`webSite`; Brave), kept only when a page names the facility, its care and its
 *    place (`pageNamesFacility`). Hunter's Domain Search by company name runs only when that search cannot place a site. A chain's or
 *    group's head office stays on the company-name search: its page is not one building's.
 * 2. The confirmed site's contact, team and about pages. A named person with a title that decides, whose address those pages publish on
 *    that domain, is kept with no Hunter call (`site_published`). Never info@ or another role address. A domain that accepts every address
 *    still keeps a published address; Hunter's own accept-all result is kept only when Hunter saw it published, at a score of 90 or more.
 * 3. Names gathered for free: CMS individual owners, the license administrator or a person licensee, the team page, and the NPI
 *    authorized official. Hunter's Email Finder then looks up at most two of those names on the confirmed domain. A miss is free.
 * 4. Hunter's Domain Search, only when 1–3 found no one, and only within the state's Hunter searches. On a site found for free this is
 *    the search by domain. On a site the company-name search just returned, those addresses are already in hand, so they are used instead
 *    of a second search. A credit only when Hunter returns an address. A company-name hit on another business does not spend the cap.
 * 5. A chain or group whose head office has nobody to write to falls back to its largest building's administrator, as five chains did.
 * 6. A chain's or group's other buildings (segment.mjs chainBuilding) are written to their own administrator or executive director, never
 *    the chain's owner or chief executive. On the chain's own domain, only a name listed for the building itself.
 *
 * An address is kept only on the business's own domain. Hunter's is kept when its check calls it valid with a score of 80 or more, or,
 * for a domain that accepts every address, when it was published somewhere Hunter saw with a score of 90 or more. Never a guessed address.
 * The key goes in a header, never a URL, a log, an error or a result.
 */
import { live } from '../live.mjs';
import { roleLocalParts } from '../growth/contacts.mjs';
import { nameParts } from '../growth/mailbox.mjs';
import { ownerRank, publishedAddress } from '../growth/people.mjs';
import { titleRank } from '../growth/team.mjs';
import { operatorHost } from '../growth/playbook.mjs';
import { chooseSite, distinctiveWords, pageWords, resolutionQuery, searchName, stateNames, statesNamed } from '../growth/roster.mjs';
import { firstNameOf, hostedSite } from '../growth/sequence-batches.mjs';
import { userAgent } from './cms.mjs';
import { chainBuilding } from './segment.mjs';

const domainEndpoint = 'https://api.hunter.io/v2/domain-search';
const finderEndpoint = 'https://api.hunter.io/v2/email-finder';
const npiEndpoint = 'https://npiregistry.cms.hhs.gov/api/';
const timeoutMs = 20_000;
const maxBytes = 400_000;
const words = text => String(text ?? '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
const domainLabel = domain => String(domain ?? '').toLowerCase().replace(/^www\./, '').split('.').slice(0, -1).join('');
const onDomain = (email, domain) => { const at = email.slice(email.lastIndexOf('@') + 1); return at === domain || at.endsWith(`.${domain}`); };

// Two-letter top-level domains that US businesses use for no country of their own (.us, .co, .io and the like). Any other two-letter one is
// a country's, and so is .eu: a same-named business abroad, never a US facility or its head office. Hunter, asked by a facility's name, answered
// gracehouse.co.uk for a Florida "Grace House", unionhouse.pl and sweetcare.pt for others and purehealth.ae for a Texas nursing home's group,
// often with no country of its own to say so (December 7, 2026).
const usedWithoutCountry = new Set(['us', 'co', 'io', 'ai', 'me', 'tv', 'cc', 'ws', 'fm', 'ly']);
const countrySecondLevel = /\.(?:com|co|org|net|ac|gov|edu|or|ne|go|nhs|ltd|plc|sch)\.[a-z]{2}$/;
/** Whether `host` is a website of a business outside the United States, by its domain alone. */
export function foreignHost(host) {
  const value = String(host ?? '').trim().toLowerCase().replace(/^www\./, '');
  const tld = value.slice(value.lastIndexOf('.') + 1);
  if (tld === 'eu' || (countrySecondLevel.test(value) && tld !== 'us')) return true;
  return tld.length === 2 && !usedWithoutCountry.has(tld);
}

/** Whether `domain` is the business's own for `name`: an operator's host carrying most of its distinctive name, or filed under a name that does. */
export function domainFits(name, domain, organization = null) {
  const host = String(domain ?? '').trim().toLowerCase().replace(/^www\./, '');
  if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(host) || host.length > 253 || !operatorHost(host) || hostedSite(host) || foreignHost(host)) return false;
  const distinct = distinctiveWords(name);
  if (!distinct.length) return false;
  const label = domainLabel(host);
  const inDomain = distinct.filter(word => label.includes(word)).length / distinct.length;
  if (inDomain >= 0.5) return true;
  const filed = new Set(words(organization));
  return distinct.filter(word => filed.has(word)).length / distinct.length >= 0.67;
}

/**
 * Where Hunter's company record places a domain: { country, state } as two-letter codes where it says, else null for each. Hunter
 * writes a US state as its code or its name.
 */
export function hunterPlace(data) {
  const country = String(data?.country ?? '').trim().toUpperCase();
  const raw = String(data?.state ?? '').trim();
  const byName = Object.entries(stateNames).find(([, full]) => full.toLowerCase() === raw.toLowerCase())?.[0] ?? null;
  const state = /^[A-Za-z]{2}$/.test(raw) && stateNames[raw.toUpperCase()] ? raw.toUpperCase() : byName;
  return { country: /^[A-Z]{2}$/.test(country) ? country : null, state };
}

/**
 * Whether a facility's own domain can be the one Hunter found: a company Hunter places in another country or another US state is a
 * business of the same name elsewhere (Phase 1 review, November 28, 2026: "Heritage Home Health" in Ohio took a Texas agency's
 * domain, which would have had the Ohio facility's email and county report). Where Hunter says nothing, the name rule decides.
 */
export function placeFits(place, state) {
  if (!place) return true;
  if (place.country && place.country !== 'US') return false;
  return !(place.state && /^[A-Z]{2}$/.test(state ?? '') && place.state !== state);
}

// The words that say a page is a care provider's of each kind a state launch writes to; a head office's page needs any of them.
const careWords = Object.freeze({
  home_health: ['home health', 'home healthcare', 'home care', 'homecare', 'skilled nursing', 'nursing'],
  hospice: ['hospice', 'palliative', 'end of life'],
  nursing_home: ['nursing', 'skilled nursing', 'rehabilitation', 'rehab', 'post acute', 'long term care', 'care center', 'senior living'],
  assisted_living: ['assisted living', 'senior living', 'memory care', 'retirement', 'residents', 'personal care', 'care home'],
  personal_care: ['personal care', 'care home', 'residential care', 'assisted living', 'senior living', 'residents'],
});
const anyCare = [...new Set(Object.values(careWords).flat())];

/**
 * Whether one page of the domain Hunter named shows it is the facility's own business (December 7, 2026: of the people found for
 * Florida's and Texas's launches, about one in six was at a same-named business elsewhere: a Colorado charity for a Jacksonville
 * home, a Wisconsin hospice for a Houston one, an insurer, a training firm). The page must name the kind of care, and, for a facility,
 * its state (in full, or as a code before a ZIP code) or its town on a page that names no other state. A head office may be anywhere,
 * so its page needs only the care. `html` is the page as read; nothing of it is kept.
 */
export function siteFits(target, html, { corporate = false } = {}) {
  const page = pageWords(html);
  if (page.trim() === '') return false;
  const care = corporate ? anyCare : (careWords[target?.setting] ?? anyCare);
  if (!care.some(word => page.includes(` ${word} `))) return false;
  if (corporate) return true;
  const own = String(target?.state ?? '').toUpperCase();
  const named = statesNamed(page);
  if (named.has(own)) return true;
  const town = words(target?.city).join(' ');
  return town !== '' && page.includes(` ${town} `) && ![...named].some(code => code !== own);
}

// A state launch's kinds of care as the roster's website search words them (growth/roster.mjs settingWords).
const searchSettings = Object.freeze({ home_health: 'home_health', hospice: 'hospice', nursing_home: 'skilled_nursing', assisted_living: 'assisted_living',
  personal_care: 'personal_care' });

/**
 * Whether one page of a website a web search found is the facility's own: it carries two in three of the words that tell the facility
 * apart, and fits as a Hunter domain must (`siteFits`: the kind of care, and the facility's state, or its town on a page that names no
 * other state). Stricter than `siteFits`, because the search, unlike Hunter, may answer any business's page.
 */
export function pageNamesFacility(target, html) {
  const distinct = distinctiveWords(target?.name, searchSettings[target?.setting] ?? null);
  if (!distinct.length) return false;
  const page = pageWords(html);
  if (distinct.filter(word => page.includes(` ${word} `)).length / distinct.length < 0.67) return false;
  return siteFits(target, html);
}

/**
 * The check of the domain Hunter named on the business's own pages, through the contact finder (growth/contacts.mjs: robots.txt
 * honoured, private addresses refused, redirects kept on the domain): 'confirmed' once a page fits (`siteFits`), 'unreadable' when
 * no page could be read, 'unconfirmed' otherwise.
 */
export function launchSiteCheck(finder) {
  if (!finder || typeof finder.find !== 'function') return null;
  const check = async (domain, judge, signal) => {
    const read = await finder.find(domain, { signal, judge: html => (judge(html) ? 'fits' : null) });
    if (read?.judged) return 'confirmed';
    return read?.reason === 'unreachable' || read?.reason === 'robots' ? 'unreadable' : 'unconfirmed';
  };
  return {
    confirm: (domain, target, { corporate = false, signal } = {}) => check(domain, html => siteFits(target, html, { corporate }), signal),
    /** The same read for a website a web search found: a page must name the facility as well (`pageNamesFacility`). */
    identify: (domain, target, { signal } = {}) => check(domain, html => pageNamesFacility(target, html), signal),
    /** The people the business's own pages name with a title that decides (growth/contacts.mjs team): names for the Email Finder. */
    team: async (domain, { signal } = {}) => (typeof finder.team === 'function' ? finder.team(domain, { signal }) : { people: [], addresses: [] }),
  };
}

/** A Hunter address entry's email when it may be written to: see the module's rule. */
export function acceptedEmail(entry, domain) {
  const email = String(entry?.value ?? entry?.email ?? '').trim().toLowerCase();
  if (!/^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) || email.length > 320 || !onDomain(email, domain)) return null;
  const score = Number(entry?.confidence ?? entry?.score);
  const status = String(entry?.verification?.status ?? '').toLowerCase();
  if (status === 'valid' && score >= 80) return email;
  if (status === 'accept_all' && score >= 90 && Array.isArray(entry?.sources) && entry.sources.length > 0) return email;
  return null;
}

// A head office's people: marketing and growth first, then operations, then the chief executive.
const corporateRanks = [
  [/\bchief (marketing|growth|business development|revenue|sales|strategy|strategic|development) officer\b|\b(cmo|cgo|cro)\b/i, 0],
  [/\b(svp|evp|vp|vice president|senior director|director|head)\b.{0,40}\b(marketing|business development|sales|admissions|growth|referral|partnerships|strategic)/i, 1],
  [/\b(coo|chief operating officer)\b|\b(svp|evp|vp|vice president)\b.{0,20}\boperations\b/i, 2],
  [/\b(ceo|chief executive)\b|(?<!vice )\bpresident\b/i, 3],
  [/\b(owner|founder)\b/i, 4],
];
export function corporateRank(title) {
  for (const [pattern, rank] of corporateRanks) if (pattern.test(String(title ?? ''))) return rank;
  return Infinity;
}
/** At a facility: owner, CEO or president, administrator, executive director, then admissions, marketing or business development. */
export function facilityRank(title) {
  const text = String(title ?? '');
  if (/\b(admissions?|intake)\b/i.test(text) && /\b(director|manager|coordinator|liaison)\b/i.test(text)) return 4;
  const rank = titleRank(text);
  return rank <= 4 ? rank : Infinity;
}

/**
 * At a chain's or group's building: its administrator or executive director, then admissions, marketing or business development; never
 * an owner or chief executive, who are the chain's and whom its own email reaches (owner, 2026-12-08: "yes chain and group").
 */
export function buildingRank(title) {
  const rank = facilityRank(title);
  return rank >= 2 ? rank : Infinity;
}

/**
 * Whether `domain` is a chain building's own website rather than its chain's: its name (the label before the top-level domain) carries a
 * word that tells the building apart from its chain ("Life Care Center of Raleigh": raleigh), or Hunter files it under a name carrying
 * most of those words. Hunter's people on the chain's domain work anywhere in the chain, so they are never taken for the building's.
 */
export function buildingSite(target, domain, organization = null) {
  const chain = new Set(distinctiveWords(target?.chainName));
  const own = distinctiveWords(target?.name).filter(word => !chain.has(word));
  if (!own.length) return false;
  const label = String(domain ?? '').trim().toLowerCase().replace(/^www\./, '').split('.').slice(-2, -1)[0] ?? '';
  if (own.some(word => label.includes(word))) return true;
  const filed = new Set(words(organization));
  return own.filter(word => filed.has(word)).length / own.length >= 0.67;
}

/** The best person of Hunter's answer whose role decides and whose address may be written to, or null. */
export function choosePerson(emails, { domain, corporate = false, building = false } = {}) {
  const rank = corporate ? corporateRank : building ? buildingRank : facilityRank;
  const ranked = (emails ?? []).map(entry => {
    const email = acceptedEmail(entry, domain);
    const name = [entry?.first_name, entry?.last_name].filter(Boolean).join(' ').trim();
    return { email, name, title: String(entry?.position ?? '').trim().slice(0, 200), rank: rank(entry?.position), score: Number(entry?.confidence) || 0,
      type: entry?.type };
  }).filter(person => person.email && person.type !== 'generic' && nameParts(person.name) && Number.isFinite(person.rank));
  ranked.sort((a, b) => a.rank - b.rank || b.score - a.score);
  return ranked[0] ?? null;
}

async function getJson(fetchImpl, url, headers, signal) {
  let response;
  try {
    response = await fetchImpl(url, { method: 'GET', redirect: 'error', headers: { accept: 'application/json', 'user-agent': userAgent, ...headers },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (signal?.aborted) throw error;
    return { status: 0 };
  }
  if (!response.ok) { await response.body?.cancel?.().catch(() => {}); return { status: response.status }; }
  const text = await response.text();
  if (text.length > maxBytes) return { status: 0 };
  try { return { status: response.status, body: JSON.parse(text) }; } catch { return { status: 0 }; }
}

/**
 * Hunter, for a state launch: `company({ name })` is the Domain Search by company name, `domain({ domain })` the same search by a domain,
 * and `person({ name, domain })` the Email Finder.
 * Each answers { result: 'found' | 'not_found' | 'refused' | 'exhausted' | 'limited' | 'error', charged } with the domain and people, or the
 * address. Hunter's own codes (hunter.io/api-documentation/v2): 401 no valid key ('refused'), 429 the plan's usage limit reached
 * ('exhausted': no search answers until Hunter is topped up), 403 the per-second rate limit ('limited': wait and ask again). Until
 * December 19, 2026 the two were read the other way round: once Hunter's searches ran out, California's launch waited "for the rate" every
 * five minutes from December 14, never told anyone, and its 72 people found never reached a campaign.
 */
export function hunterSearch({ apiKey = '', fetchImpl = globalThis.fetch } = {}) {
  const key = () => String(live(apiKey) ?? '').trim();
  const failed = status => (status === 401 ? 'refused' : status === 429 ? 'exhausted' : status === 403 ? 'limited'
    : [400, 404, 451].includes(status) ? 'not_found' : 'error');
  return {
    get configured() { return key().length > 0 && typeof fetchImpl === 'function'; },
    async company({ name, signal } = {}) {
      const company = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!key()) return { result: 'refused', charged: 0 };
      if (company.length < 2) return { result: 'not_found', charged: 0 };
      const url = new URL(domainEndpoint);
      url.searchParams.set('company', company);
      url.searchParams.set('limit', '10');
      url.searchParams.set('type', 'personal');
      url.searchParams.set('seniority', 'senior,executive');
      const { status, body } = await getJson(fetchImpl, url, { 'x-api-key': key() }, signal);
      if (!body) return { result: failed(status), charged: 0 };
      const emails = Array.isArray(body?.data?.emails) ? body.data.emails : [];
      const domain = String(body?.data?.domain ?? '').trim().toLowerCase().replace(/^www\./, '');
      if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(domain)) return { result: 'not_found', charged: emails.length ? 1 : 0 };
      return { result: 'found', domain, organization: String(body?.data?.organization ?? '').slice(0, 200) || null, place: hunterPlace(body?.data),
        emails, charged: emails.length ? 1 : 0 };
    },
    /** The Domain Search by the business's domain (a website the web search found), with the same people as `company`. */
    async domain({ domain, signal } = {}) {
      const host = String(domain ?? '').trim().toLowerCase().replace(/^www\./, '');
      if (!key()) return { result: 'refused', charged: 0 };
      if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(host) || host.length > 253) return { result: 'not_found', charged: 0 };
      // No seniority filter: a facility's own site has few people, often without a seniority Hunter knows; `choosePerson` keeps only a
      // title that decides.
      const url = new URL(domainEndpoint);
      url.searchParams.set('domain', host);
      url.searchParams.set('limit', '10');
      url.searchParams.set('type', 'personal');
      const { status, body } = await getJson(fetchImpl, url, { 'x-api-key': key() }, signal);
      if (!body) return { result: failed(status), charged: 0 };
      const emails = Array.isArray(body?.data?.emails) ? body.data.emails : [];
      return { result: 'found', domain: host, emails, charged: emails.length ? 1 : 0 };
    },
    async person({ name, domain, signal } = {}) {
      if (!key()) return { result: 'refused', charged: 0 };
      const url = new URL(finderEndpoint);
      url.searchParams.set('domain', String(domain ?? '').trim().toLowerCase());
      url.searchParams.set('full_name', String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 200));
      const { status, body } = await getJson(fetchImpl, url, { 'x-api-key': key() }, signal);
      if (!body) return { result: failed(status), charged: 0 };
      const data = body?.data ?? {};
      const email = acceptedEmail({ value: data.email, confidence: data.score, verification: data.verification, sources: data.sources }, domain);
      return email ? { result: 'found', email, charged: 1 } : { result: 'not_found', charged: data.email ? 1 : 0 };
    },
  };
}

/**
 * The NPI registry's authorized official for a facility (public, no key): { name, title } for the organization of that name in its ZIP
 * code or city, or null. Used only to name the person Hunter's Email Finder looks up.
 */
export function npiOfficials({ fetchImpl = globalThis.fetch } = {}) {
  return {
    async official({ name, state, zip = null, city = null, signal } = {}) {
      const search = searchName(name).split(' ').slice(0, 4).join(' ');
      if (search.length < 3 || !/^[A-Z]{2}$/.test(state ?? '')) return null;
      const url = new URL(npiEndpoint);
      url.searchParams.set('version', '2.1');
      url.searchParams.set('enumeration_type', 'NPI-2');
      url.searchParams.set('organization_name', `${search}*`);
      url.searchParams.set('state', state);
      url.searchParams.set('limit', '20');
      const { body } = await getJson(fetchImpl, url, {}, signal);
      const town = words(city).join(' ');
      for (const result of Array.isArray(body?.results) ? body.results : []) {
        const place = (result?.addresses ?? []).find(address => address?.address_purpose === 'LOCATION') ?? {};
        const sameZip = zip && String(place.postal_code ?? '').slice(0, 5) === zip;
        const sameCity = town && words(place.city).join(' ') === town;
        if (!sameZip && !sameCity) continue;
        const b = result?.basic ?? {};
        const person = [b.authorized_official_first_name, b.authorized_official_last_name].filter(Boolean).join(' ').trim();
        if (!nameParts(person)) continue;
        return { name: person, title: String(b.authorized_official_title_or_position ?? '').trim().slice(0, 200) || null };
      }
      return null;
    },
  };
}

/** A name written all in capitals or all in lower case as people write it ("MARY MCDONALD-SMITH" → "Mary McDonald-Smith"); mixed case is kept. */
export function properName(name) {
  const text = String(name ?? '').replace(/\s+/g, ' ').trim();
  if (text !== text.toUpperCase() && text !== text.toLowerCase()) return text;
  return text.toLowerCase().replace(/(^|[\s'’-])([a-z])/g, (_, gap, letter) => gap + letter.toUpperCase()).replace(/\bMc([a-z])/g, (_, letter) => `Mc${letter.toUpperCase()}`);
}
const found = (domain, person, source, searches) => {
  const name = properName(person.name);
  const parts = name.split(' ');
  return { status: 'found', domain, email: person.email, personName: name, firstName: firstNameOf(name), lastName: parts.length > 1 ? parts.at(-1) : null,
    title: person.title || null, source, searches };
};

/**
 * The search provider turned the search away, whatever was asked: no credits left or a key it refuses (401, 402, 403), its rate or
 * quota limit (429), or an outage (500 and up). growth/research.mjs puts the status on its error.
 */
export const searchRefused = error => error?.code === 'research_unavailable' && Number.isInteger(error.status)
  && ([401, 402, 403, 429].includes(error.status) || error.status >= 500);

// Hunter's notes on a facility it gave no domain of its own for: a web search may find the website (`webSite`).
const noOwnDomain = Object.freeze(['no_domain', 'domain_mismatch', 'domain_elsewhere', 'site_unconfirmed', 'site_unreadable']);

/**
 * The facility's own website by a web search (growth/research.mjs, Brave): its name, town and state, and its kind of care when the name
 * does not say it (roster.mjs resolutionQuery). The result that carries its name and clearly beats any other (roster.mjs chooseSite), an
 * operator's own site in the United States (never a directory, a page builder or a website abroad) that Hunter did not already give, is
 * kept only once one of its pages names the facility where it is (`site.identify`). The domain, or null. Nothing of a page is kept.
 * A search the provider refuses (`searchRefused`) throws { code: 'search_unavailable' } instead: "no website" would be a wrong answer.
 * On December 10, 2026 a search account with no credits left gave it for every New York facility (620 lookups, no website from the
 * search; the first 23 looked up again with credits gave 4). Any other failed search (a time-out, a query the provider cannot read) is
 * still no website for this one facility.
 */
export async function webSite(target, { research, site, state, tried = new Set(), signal } = {}) {
  const setting = searchSettings[target?.setting];
  if (!setting || !research?.configured || typeof site?.identify !== 'function') return null;
  const subject = { name: target.name, city: target.city ?? null, state, setting };
  let rows;
  try { rows = await research.search('caremetric-intel', { query: resolutionQuery(subject), count: 10, signal }); }
  catch (error) {
    if (signal?.aborted) throw error;
    if (searchRefused(error)) throw Object.assign(new Error('The web search is not answering'), { code: 'search_unavailable', status: error.status });
    return null;
  }
  const choice = chooseSite(subject, rows);
  const host = String(choice?.domain ?? '').toLowerCase().replace(/^www\./, '');
  if (!host || tried.has(host) || hostedSite(host) || foreignHost(host)) return null;
  let checked;
  try { checked = await site.identify(host, { ...target, state }, { signal }); }
  catch (error) { if (signal?.aborted) throw error; return null; }
  return checked === 'confirmed' ? host : null;
}

/**
 * Looks one facility's person up: { status: 'found', domain, email, personName, firstName, lastName, title, source, searches } or
 * { status: 'not_found', note, searches }; `web: true` when the domain came from the web search. Throws { code: 'hunter_refused' |
 * 'hunter_exhausted' | 'hunter_limited' } when Hunter refuses the key, has no searches left on its plan, or asks to slow down, and
 * { code: 'search_unavailable' } when the web search is refused before anything else was asked: the facility is then not looked up at
 * all, and stays to look up. With `budget()` at 0 no Hunter search is made: a published address is still kept, and a website that needs
 * Hunter to name its person is saved (`site_found`).
 * `owners`: the agency's CMS owners (Intel's agency_facts); `npi`: npiOfficials(); `research`: the web search (growth/research.mjs);
 * `budget()`: the searches the launch may still use.
 */
export async function findPerson(target, { hunter, npi = null, site = null, research = null, owners = [], state, budget = () => Infinity, signal, webFirst = false } = {}) {
  let searches = 0;
  const stop = answer => {
    if (answer.result === 'refused') throw Object.assign(new Error('Hunter refused the key'), { code: 'hunter_refused' });
    if (answer.result === 'exhausted') throw Object.assign(new Error('Hunter has no searches left'), { code: 'hunter_exhausted' });
    if (answer.result === 'limited') throw Object.assign(new Error('Hunter asked to slow down'), { code: 'hunter_limited', retryable: true });
  };
  // A chain's or group's building is written to its own administrator. On the chain's own domain Hunter lists the chain's people, not
  // which building each works at, so there only a name listed for the building itself is looked up.
  const building = chainBuilding(target);
  const chainDomain = (domain, organization = null) => building && !buildingSite(target, domain, organization);
  // A chain or group's head office, and an operator of two or more personal care or assisted living homes, are written to first.
  const corporateTarget = target.segment === 'chain' || target.segment === 'regional' || ((target.segment === 'residential' || target.segment === 'personal_care') && Number(target.chainSize) >= 2);
  const attempts = corporateTarget && target.chainName ? [{ name: target.chainName, corporate: true }, { name: target.name, corporate: false }] : [{ name: target.name, corporate: false }];
  const titleOf = corporate => (corporate ? corporateRank : building ? buildingRank : facilityRank);
  const readTeam = async domain => {
    if (typeof site?.team !== 'function') return null;
    try { return await site.team(domain, { signal }); }
    catch (error) { if (signal?.aborted) throw error; return null; }
  };
  // A named person with a title that decides, whose address the site publishes on its own domain. Role addresses (info@) are not a person.
  const publishedPerson = (domain, page, { corporate = false } = {}) => {
    if (!page) return null;
    const rank = titleOf(corporate);
    const people = (page.people ?? []).map(person => ({ name: String(person?.name ?? '').trim(), title: String(person?.title ?? '').trim().slice(0, 200), rank: rank(person?.title) }))
      .filter(person => nameParts(person.name) && Number.isFinite(person.rank)).sort((a, b) => a.rank - b.rank);
    const addresses = (page.addresses ?? []).filter(address => !roleLocalParts.includes(String(address?.email ?? '').split('@')[0]));
    const match = publishedAddress(addresses, people, domain);
    return match?.email ? { name: match.person.name, title: match.person.title, email: match.email } : null;
  };
  // The names looked up with the Email Finder, at most two, best first: an individual owner CMS lists (or the license administrator or a
  // person licensee, passed in the same way), the person the business's own pages name with a title that decides, and the official the
  // NPI registry lists. `listed` is the team page already read, so it is not read again. On a chain's own domain its pages name the
  // chain's people, so a building there takes the NPI registry's name alone.
  const byName = async (domain, { ownPages = true, listed = null, corporate = false } = {}) => {
    const named = (owners ?? []).filter(owner => owner?.kind === 'individual' && nameParts(owner.name) && ownerRank(owner.role) <= 2)
      .sort((a, b) => ownerRank(a.role) - ownerRank(b.role)).map(owner => ({ name: owner.name, title: owner.role || 'Owner' }));
    const people = listed ?? (ownPages ? (await readTeam(domain))?.people : null);
    if (people) {
      const rank = titleOf(corporate);
      const decided = people.map(person => ({ name: String(person?.name ?? '').trim(), title: String(person?.title ?? '').trim().slice(0, 200), rank: rank(person?.title) }))
        .filter(person => nameParts(person.name) && Number.isFinite(person.rank)).sort((a, b) => a.rank - b.rank);
      if (decided[0]) named.push({ name: decided[0].name, title: decided[0].title });
    }
    if (npi) {
      try {
        const official = await npi.official({ name: target.name, state, zip: target.zip, city: target.city, signal });
        if (official) named.push(official);
      } catch (error) { if (signal?.aborted) throw error; }
    }
    const seen = new Set();
    for (const candidate of named) {
      const key = String(candidate.name).toLowerCase().replace(/[^a-z]+/g, ' ').trim();
      if (seen.has(key)) continue;
      if (seen.size >= 2 || budget() - searches < 1) break;
      seen.add(key);
      const lookup = await hunter.person({ name: candidate.name, domain, signal });
      stop(lookup); searches += lookup.charged ?? 0;
      if (lookup.result === 'found') return found(domain, { ...candidate, email: lookup.email }, 'hunter_finder', searches);
    }
    return null;
  };
  let note = 'no_domain';
  // The domains whose own pages did not show the facility: the web search does not read them again.
  const tried = new Set();
  // People on a domain already known to be the facility's. A published address costs nothing. Email Finder (a miss is free) comes before
  // a Domain Search when the site was found for free. A company-name search that already returned this domain's addresses is used as it
  // stands: another Email Finder would spend a second credit for the same people.
  const peopleOn = async (domain, { fromWeb = false, knownEmails = null, corporate = false, organization = null } = {}) => {
    const web = fromWeb ? { web: true } : {};
    const ownPages = !chainDomain(domain, organization);
    const page = ownPages ? await readTeam(domain) : null;
    const published = publishedPerson(domain, page, { corporate });
    if (published) return { ...found(domain, published, 'site_published', searches), ...web };
    const paid = Array.isArray(knownEmails);
    if (paid && !chainDomain(domain, organization)) {
      const person = choosePerson(knownEmails, { domain, corporate, building });
      if (person) return { ...found(domain, person, 'hunter_domain', searches), ...web };
    }
    if (budget() - searches >= 1) {
      const named = await byName(domain, { ownPages, listed: page ? page.people ?? [] : null, corporate });
      if (named) return { ...named, ...web };
    } else if (!paid) return { status: 'not_found', note: 'site_found', domain, searches, ...web };
    if (paid) return { status: 'not_found', note: 'no_person', domain, searches, ...web };
    if (budget() - searches < 1 || typeof hunter.domain !== 'function' || chainDomain(domain, organization)) {
      return { status: 'not_found', note: budget() - searches < 1 ? 'site_found' : 'no_person', domain, searches, ...web };
    }
    const answer = await hunter.domain({ domain, signal });
    stop(answer); searches += answer.charged ?? 0;
    const person = answer.result === 'found' ? choosePerson(answer.emails, { domain, corporate, building }) : null;
    if (person) return { ...found(domain, person, 'hunter_domain', searches), ...web };
    return { status: 'not_found', note: 'no_person', domain, searches, ...web };
  };
  // The facility's own website, before any Hunter call. A chain's or group's head office is not one building, so its company name is asked
  // first; the web search is its fallback. A website saved once the cap was spent (`site_found`) is not searched for again.
  const headOffice = target.segment === 'chain' || target.segment === 'regional';
  if (!headOffice) {
    const known = target.note === 'site_found' ? String(target.domain ?? '').trim().toLowerCase() : '';
    const domain = known || await webSite(target, { research, site, state, tried, signal });
    if (domain) return peopleOn(domain, { fromWeb: !known });
    // No website, and no Hunter searches left: record that on a website pass and keep going. A first build stops, so the rest stay to look up.
    if (budget() - searches < 1) return webFirst ? { status: 'not_found', note: 'no_domain', searches: 0 } : { status: 'not_found', note: 'search_limit', searches: 0 };
  }
  // On a website pass with no Hunter search left (its cap spent, or Hunter's own plan used up), a head office is not stopped at the
  // company-name search: its website is still looked for and read below, for free.
  const freeOnly = webFirst && budget() < 1;
  for (const attempt of attempts) {
    if (freeOnly) break;
    if (budget() - searches < 1) return { status: 'not_found', note: 'search_limit', searches };
    signal?.throwIfAborted();
    const answer = await hunter.company({ name: attempt.name, signal });
    stop(answer);
    if (answer.result !== 'found') continue;
    if (!domainFits(attempt.name, answer.domain, answer.organization)) { note = 'domain_mismatch'; continue; }
    // A chain's head office may be anywhere; a facility's own business is in its state.
    if (!attempt.corporate && !placeFits(answer.place, state)) { note = 'domain_elsewhere'; continue; }
    // Hunter places few companies, so the business's own pages say whether the domain is the facility's (or, for a head office, a care
    // provider's). A domain Hunter places in the facility's own state needs no page.
    const placed = !attempt.corporate && answer.place?.state && answer.place.state === String(state ?? '').toUpperCase();
    if (site && !placed) {
      const checked = await site.confirm(answer.domain, { ...target, state }, { corporate: attempt.corporate, signal });
      if (checked !== 'confirmed') { if (!attempt.corporate) tried.add(answer.domain); note = checked === 'unreadable' ? 'site_unreadable' : 'site_unconfirmed'; continue; }
    }
    // A domain that is not this facility's does not spend the state's Hunter cap. Hunter may still have billed the search.
    searches += answer.charged ?? 0;
    const result = await peopleOn(answer.domain, { knownEmails: answer.emails ?? [], corporate: attempt.corporate, organization: answer.organization });
    if (result.status === 'found') return result;
    note = result.note === 'site_found' ? 'no_person' : result.note;
    if (attempt.corporate) continue;
    return result;
  }
  // A head office the company-name search could not place: its website by a web search, then the same free-then-Hunter order.
  if (headOffice && noOwnDomain.includes(note) && (budget() - searches >= 1 || freeOnly)) {
    // Hunter was already asked here, so a refused web search does not undo the lookup: its searches are counted and the note stands.
    // With nothing asked of Hunter (`freeOnly`), a refused web search leaves the head office to look up, as for any facility.
    let domain = null;
    try { domain = await webSite(target, { research, site, state, tried, signal }); }
    catch (error) { if (error?.code !== 'search_unavailable' || freeOnly) throw error; }
    if (domain) return peopleOn(domain, { fromWeb: true, corporate: true });
  }
  return { status: 'not_found', note, searches };
}
