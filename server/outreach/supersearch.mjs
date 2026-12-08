/**
 * Instantly's people search for a state launch's facilities Hunter could not place (owner, December 8, 2026: after Pennsylvania's
 * assisted living build found one person of 57, "is there a way to find more email addresses? 10-20% is way too small of a sample", and
 * "Ok" to adding Instantly's people search with a monthly limit). Hunter is asked by the facility's name and knows few assisted living
 * homes or small facilities; Instantly's people search knows the people of their operators by their LinkedIn company, such as Providence
 * Place Senior Living's executive director in Pottsville.
 *
 * For one facility: the people of the business named like it (its operator's name, its own name, and the part of its name before " of "
 * or " at "), in its state, with a title that decides. A person is kept only when the business's name is the facility's own
 * (`companyFits`), and then either works in the facility's town with a facility title (administrator, executive director …) or leads
 * the operator (chief executive, operations, marketing …). The one chosen is looked up for a work address Instantly checked
 * (`instantly.lookupEmail`, a credit when an address is found); an address at a free mail service, abroad, unchecked, or at a website that
 * is not a care provider's is not written to. A person at a business the launch already found someone at is not looked up: the campaign
 * keeps one person per business, so the credit would buy an address it drops (Pennsylvania's re-run spent 4 of its 20 lookups that way,
 * on Providence Place Senior Living's homes).
 */
import { distinctiveWords, searchName, stateNames } from '../growth/roster.mjs';
import { firstNameOf } from '../growth/sequence-batches.mjs';
import { buildingRank, corporateRank, facilityRank, foreignHost, properName } from './people.mjs';
import { chainBuilding } from './segment.mjs';

const words = text => String(text ?? '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
const singular = word => (word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : word);
// Words in a LinkedIn company's name that say nothing about which business it is ("Country Meadows Retirement Communities").
const companyWords = new Set(['communities', 'community', 'careers', 'network', 'networks', 'partners', 'management', 'holdings', 'system', 'systems',
  'ministries', 'organization', 'enterprises', 'companies', 'properties', 'seniorlife', 'senior', 'seniors', 'living', 'retirement', 'llc', 'inc']);
const free = /(^|\.)(gmail|yahoo|aol|hotmail|outlook|live|msn|icloud|me|comcast|verizon|att|sbcglobal|bellsouth|charter|cox|earthlink|frontier|windstream|ymail|protonmail)\.(com|net)$/;
const market = setting => (setting === 'assisted_living' || setting === 'personal_care' ? setting : setting === 'nursing_home' ? 'skilled_nursing' : null);
// Titles worth reading: the rest of a business's people are left to the search to drop.
const decidingTitles = ['Executive Director', 'Administrator', 'Director', 'President', 'Chief', 'Owner', 'Founder', 'CEO', 'COO', 'Vice President', 'General Manager'];
const notDeciding = ['Assistant', 'Activities', 'Dining', 'Maintenance', 'Housekeeping', 'Environmental', 'Intern', 'Aide', 'Recruit', 'Human Resources',
  'Information Technology', 'IT Director', 'Payroll', 'Accounts'];
/** The key a LinkedIn company is remembered by: its name's words, lower case ("Providence Place Senior Living" → "providence place senior living"). */
export const businessKey = name => words(name).join(' ');

/** The notes Hunter leaves on a facility it could not place, which Instantly's people search may still answer. */
export const hunterMisses = Object.freeze(['no_domain', 'no_person', 'domain_mismatch', 'domain_elsewhere', 'site_unconfirmed', 'site_unreadable']);

/**
 * The business names to ask the people search for: the operator's (a chain or group), the part of the facility's name before " of ", " at ",
 * a dash or a comma ("Providence Place Of Pottsville" → "Providence Place"), the words that tell it apart ("Rosecrest Assisted Living
 * Residence" → "Rosecrest"), its name without its town ("Columbia Cottage Hanover" → "Columbia Cottage") and its whole name, without
 * legal forms, at most three. The search matches a business whose name contains one.
 */
export function companyQueries(target) {
  const name = String(target?.name ?? '');
  const town = new Set(words(target?.city));
  const head = name.split(/\s+(?:of|at)\s+|\s+-\s+|\s*,\s*|(?<=[a-z])-(?=[a-z])/i)[0];
  const withoutTown = searchName(words(searchName(name)).filter(word => !town.has(word)).join(' '));
  const core = distinctiveWords(name, market(target?.setting)).filter(word => !town.has(word) && !companyWords.has(word)).join(' ');
  const names = [target?.chainName ? searchName(target.chainName) : '', searchName(head), core, withoutTown, searchName(name)]
    .map(item => properName(item.replace(/\s+/g, ' ').trim()))
    .filter(item => item.length >= 4 && distinctiveWords(item, market(target?.setting)).some(word => !companyWords.has(word)));
  const seen = new Set();
  return names.filter(item => { const key = item.toLowerCase(); if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, 3);
}

/** The words that tell a business apart, without the words every operator's LinkedIn name shares. */
const telling = (name, setting) => distinctiveWords(name, market(setting)).filter(word => !companyWords.has(word)).map(singular);

/**
 * Whether a LinkedIn company is the facility's own business: every word that tells the company apart is in the facility's name (or its
 * operator's), and the company names two such words, or the facility has only one ("Rosecrest"). "Providence Place Senior Living" fits
 * "Providence Place Of Pottsville"; "Providence" alone, "Erickson Senior Living" for "Ann's Choice", or "Tapestry Senior Living" for
 * "Tapestry Senior Living Moon Township" (one word of three) do not.
 */
export function companyFits(target, companyName) {
  const company = telling(companyName, target?.setting);
  if (!company.length) return false;
  const town = new Set(words(target?.city).map(singular));
  for (const name of [target?.name, target?.chainName].filter(Boolean)) {
    const own = new Set(words(name).map(singular));
    if (!company.every(word => own.has(word))) continue;
    const facility = telling(name, target?.setting).filter(word => !town.has(word));
    if (company.length >= 2 || facility.length <= 1) return true;
  }
  return false;
}

/** The town of a people search location ("Pottsville, Pennsylvania, United States" → "pottsville"), or '' when it names none. */
export function locationTown(location) {
  const parts = String(location ?? '').split(',').map(part => part.trim()).filter(Boolean);
  if (parts.length < 3) return '';
  return words(parts[0]).join(' ');
}

/** How much a title at the facility itself decides: people.mjs facilityRank, but never a head office's vice president who lives in town. */
export function ownRank(title) {
  const text = String(title ?? '');
  if (/\b(vice president|vp|svp|evp)\b/i.test(text) && !/\b(executive director|administrator)\b/i.test(text)) return Infinity;
  return facilityRank(text);
}

/**
 * The person to write to, or null: at an operator of two or more homes (and at a chain's or group's facility) the operator's leaders
 * first, then the facility's own; elsewhere the facility's own first. A facility's own works in its town with a facility title. A
 * chain's or group's other building (segment.mjs chainBuilding) has its own only: its administrator or executive director in its town,
 * never the chain's leaders, whom the chain's own email reaches.
 */
export function choosePeople(target, people) {
  const town = words(target?.city).join(' ');
  const building = chainBuilding(target);
  const fitting = (people ?? []).filter(person => companyFits(target, person.companyName));
  const rankOwn = title => (building ? Math.max(ownRank(title), buildingRank(title)) : ownRank(title));
  const own = town ? fitting.filter(person => locationTown(person.location) === town).map(person => ({ ...person, level: 'facility', rank: rankOwn(person.title) }))
    .filter(person => Number.isFinite(person.rank)).sort((a, b) => a.rank - b.rank) : [];
  if (building) return own[0] ?? null;
  const leaders = fitting.map(person => ({ ...person, level: 'corporate', rank: corporateRank(person.title) })).filter(person => Number.isFinite(person.rank))
    .sort((a, b) => a.rank - b.rank);
  const corporate = target?.segment === 'chain' || target?.segment === 'regional' || Number(target?.chainSize) >= 2;
  return (corporate ? [...leaders, ...own] : [...own, ...leaders])[0] ?? null;
}

/** The people search's filters for one facility's businesses in its state. */
export function searchFilters(target, state) {
  return { company_name: { include: companyQueries(target) }, locations: [{ state: stateNames[state], country: 'United States' }],
    title: { include: decidingTitles, exclude: notDeciding } };
}

/**
 * The adapter the launch uses: `find(target, { state, taken })` answers { status: 'found', domain, email, personName, firstName, lastName,
 * title, source: 'instantly_search', business, lookups } or { status: 'not_found', note, lookups }, where `lookups` is 1 when a work address
 * was asked for (what the monthly limit counts) and `business` is the LinkedIn company the person was found at. `taken(companyName)` says
 * whether the launch already found someone at that business: then no address is asked for (note instantly_same_business). Instantly's
 * refusals throw with its code (instantly_limited, instantly_plan …).
 */
export function instantlyPeople({ instantly = null, site = null } = {}) {
  return {
    get configured() { return instantly?.configured === true && typeof instantly.searchPeople === 'function' && typeof instantly.lookupEmail === 'function'; },
    async find(target, { state, signal, taken = null } = {}) {
      if (!stateNames[state] || !companyQueries(target).length) return { status: 'not_found', note: 'instantly_none', lookups: 0 };
      const people = await instantly.searchPeople(searchFilters(target, state), { signal });
      const person = choosePeople(target, people);
      if (!person) return { status: 'not_found', note: 'instantly_none', lookups: 0 };
      if (typeof taken === 'function' && taken(person.companyName)) return { status: 'not_found', note: 'instantly_same_business', lookups: 0 };
      const answer = await instantly.lookupEmail({ name: [person.fullName], company_name: { include: [person.companyName] },
        locations: [{ state: stateNames[state], country: 'United States' }] }, { label: `Hub lookup: ${target.name}`.slice(0, 100), signal });
      const email = String(answer?.email ?? '');
      const domain = email.slice(email.lastIndexOf('@') + 1);
      if (!answer || !/^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) || email.length > 320 || !answer.verified || free.test(domain) || foreignHost(domain)) {
        return { status: 'not_found', note: 'instantly_no_email', lookups: 1 };
      }
      // The business's own pages must be a care provider's (people.mjs siteFits for a head office); a site that cannot be read is left to
      // the name, town and title already checked.
      if (site && await site.confirm(domain, { ...target, state }, { corporate: true, signal }) === 'unconfirmed') {
        return { status: 'not_found', note: 'instantly_unconfirmed', lookups: 1 };
      }
      const name = properName(person.fullName);
      const parts = name.split(' ');
      return { status: 'found', domain, email, personName: name, firstName: firstNameOf(name), lastName: parts.length > 1 ? parts.at(-1) : null,
        title: (answer.title || person.title || '').slice(0, 200) || null, source: 'instantly_search', business: person.companyName, lookups: 1 };
    },
  };
}
