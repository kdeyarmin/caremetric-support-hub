import { createHash } from 'node:crypto';
import { operatorHost } from './playbook.mjs';

/**
 * LinkedIn company cohorts for CareMetric Intel's paid ads (issue #368, owner directive December 1, 2026).
 *
 * Intel serves five markets. An ad made for one market may only reach people who work for a company in that market, so each market has
 * its own company list for LinkedIn's company-list upload (Campaign Manager → Audiences → Upload a list → Company). A company that runs
 * more than one market goes to the all-markets list, which only the all-markets (flagship) creative may target. Nothing is inferred
 * toward a market: a company joins a market's list only on the record of the source that defines the market (the Medicare roster for
 * home health and hospice; Intel's company directory, `company_directory` in its marketing feed, for skilled nursing, personal care and
 * assisted living), and only once the team has confirmed its own website (the roster's graduation, by its CMS telephone number, its name
 * and place, or the owner's choice). Names are used only to leave a company out: when a company's name, or the name of the company that
 * runs it, is without words such as "home health" or "hospice" also the name of a provider in another market in the same state, or of a
 * customer anywhere, the two may be one business, so it goes on no list.
 *
 * Five-market corrections (December 4, 2026):
 * - a record is used only when its source's terms allow advertising use (Intel's audienceSourceUse.ts; every CMS record does, a state
 *   licensing list only where its terms were read and allow it), and never a family-home program or a home whose source withheld its name;
 * - a website on a shared host (a directory, a social network, a site builder's subdomain) is never a company's: LinkedIn would match it to
 *   the host's company;
 * - a customer is also known by its website and its name (hub.growth_linkedin_customer_markers()), not only by a linked organization;
 * - a record whose source doubts its identity (listed twice, one license number for two homes) or a website confirmed for providers of
 *   two different chains is on no list.
 *
 * The lists are files for the owner to upload: the Hub creates no LinkedIn audience (the app has no Matched Audiences access) and changes
 * no campaign.
 */

export const cohortMarkets = Object.freeze(['home_health', 'hospice', 'skilled_nursing', 'personal_care', 'assisted_living']);
/** Where each market's companies come from. A market the Hub has read no record of has no list; none is made up for it. */
export const cohortSources = Object.freeze({ home_health: 'medicare_roster', hospice: 'medicare_roster', skilled_nursing: 'medicare_directory',
  personal_care: 'state_licensing', assisted_living: 'state_licensing' });
const rosterMarkets = Object.freeze({ home_health: 'home_health', hospice: 'hospice' });
/** LinkedIn: "Your list must have at least 300 rows for a successful upload", and at most 300,000 companies. */
export const linkedinListMinimum = 300;
export const linkedinListMaximum = 300_000;
/** Why a record is on no list, in the order the Growth screen shows them. */
export const omissionReasons = Object.freeze(['closed', 'unverified', 'customer', 'internal', 'disqualified', 'name_overlap', 'conflicting_record',
  'unknown_market', 'source_terms', 'family_home', 'name_withheld', 'ambiguous_record', 'shared_website']);
/** What a source flags that leaves a record's identity in doubt (Intel's `source_issues`). */
export const identityIssues = Object.freeze(['listed_twice', 'duplicate_license_number', 'listed_under_two_types', 'missing_name']);

// Words that say what kind of provider or company a name is, not which one. A name left with fewer than three characters names nothing.
const genericWords = new Set(['inc', 'incorporated', 'llc', 'ltd', 'limited', 'corp', 'corporation', 'co', 'company', 'pc', 'pllc', 'plc', 'lp',
  'llp', 'dba', 'the', 'of', 'and', 'at', 'in', 'a', 'an', 'home', 'homes', 'health', 'healthcare', 'homecare', 'care', 'hospice', 'hospices',
  'palliative', 'service', 'services', 'agency', 'agencies', 'nursing', 'visiting', 'nurse', 'nurses', 'association', 'skilled', 'senior', 'seniors',
  'living', 'assisted', 'personal', 'residential', 'medical', 'center', 'centre', 'centers', 'group', 'network', 'solutions', 'system', 'systems',
  'hha', 'inhome', 'rehabilitation', 'rehab', 'facility', 'facilities', 'residence', 'residences', 'community', 'communities', 'manor', 'snf',
  'memory', 'adult', 'rest', 'retirement', 'program', 'programs', 'holdings']);
/** A provider's name without the words every provider of its kind uses: "Penn Home Health, Inc." and "Penn Hospice" are both "penn". */
export function brandKey(name) {
  const words = String(name ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(word => word && !genericWords.has(word));
  const key = words.join(' ');
  return key.length >= 3 ? key : '';
}

const stateNames = Object.freeze({ AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico',
  NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island',
  SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
  WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico', GU: 'Guam', VI: 'U.S. Virgin Islands', AS: 'American Samoa',
  MP: 'Northern Mariana Islands' });
/** A state as LinkedIn's company-list template writes it ("California"); an unknown code is left as it is. */
export const stateName = code => stateNames[code] ?? code ?? null;

// Hosts where anyone may publish a page: a site there is not a company's own domain, and LinkedIn would match the host's company.
const siteBuilders = ['weebly.com', 'wixsite.com', 'wix.com', 'square.site', 'business.site', 'godaddysites.com', 'wordpress.com', 'blogspot.com',
  'squarespace.com', 'sites.google.com', 'google.com', 'site123.me', 'webnode.com', 'jimdosite.com', 'strikingly.com', 'carrd.co', 'mystrikingly.com',
  'yolasite.com', 'homestead.com', 'myshopify.com', 'netlify.app', 'vercel.app', 'github.io', 'wixstudio.com', 'webflow.io', 'ueniweb.com'];
/** Whether a confirmed website can be a company's own on LinkedIn: an operator's host (playbook.mjs), never a site builder's subdomain. */
export function ownCompanyWebsite(domain) {
  const host = String(domain ?? '').toLowerCase().replace(/^www\./, '');
  if (!operatorHost(host)) return false;
  return !siteBuilders.some(builder => host === builder || host.endsWith(`.${builder}`));
}

// The family-home programs Intel withholds (licensedMarketScope.ts), by the category words a source gives them, in case one arrives.
const familyCategory = /\b(?:adult family|foster family|family care home|community care foster)\b/i;
// The neutral name Intel stores for a home a person owns (Connecticut: "Residential care home (license RCH.0002001)").
const withheldName = /\(license [^)]+\)\s*$/i;

const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);
const domainPattern = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/;
const confirmations = new Set(['phone', 'name', 'owner']);
const place = row => ({ city: text(row?.city, 100), state: typeof row?.state === 'string' && /^[A-Z]{2}$/.test(row.state) ? row.state : null,
  zip: typeof row?.zip === 'string' && /^[0-9]{5}$/.test(row.zip) ? row.zip : null });
const verification = row => ({ status: row?.status, organizationId: text(row?.organizationId, 60), organization: text(row?.organization, 200),
  domain: typeof row?.domain === 'string' && domainPattern.test(row.domain) ? row.domain : null,
  confirmation: confirmations.has(row?.confirmation) ? row.confirmation : null, internal: row?.internal === true, customer: row?.customer === true,
  disqualified: row?.disqualified === true });

/** A roster row (hub.growth_linkedin_cohort_rows()): a Medicare home health agency or hospice. A graduated agency's site was confirmed. */
const rosterRecord = row => ({
  key: `ccn:${String(row?.ccn ?? '')}`, ccn: String(row?.ccn ?? ''), name: text(row?.name, 200), market: rosterMarkets[row?.setting] ?? null,
  ...place(row), rank: Number.isInteger(row?.rank) ? row.rank : 0, ...verification(row), use: 'permitted', operator: null, chainId: null,
  issues: [], familyHome: false, nameWithheld: false, roster: true,
});
/** A row of Intel's company directory, with what the Hub confirmed about its website when anything was. */
const directoryRecord = row => ({
  key: typeof row?.key === 'string' && /^(?:ccn:[0-9A-Z]{6,10}|license:[A-Z]{2}\|[a-z_]{1,60}\|.{1,64})$/.test(row.key) ? row.key : '',
  ccn: text(row?.ccn, 10), name: text(row?.name, 200), market: cohortMarkets.includes(row?.market) ? row.market : null, ...place(row), rank: 0,
  ...verification(row), use: ['permitted', 'restricted', 'unreviewed'].includes(row?.use) ? row.use : 'unreviewed', operator: text(row?.operator, 200),
  chainId: text(row?.chainId, 40),
  issues: Array.isArray(row?.sourceIssues) ? row.sourceIssues.filter(issue => typeof issue === 'string').slice(0, 12) : [],
  familyHome: row?.familyHome === true || familyCategory.test(String(row?.category ?? '')),
  nameWithheld: row?.nameWithheld === true || withheldName.test(String(row?.name ?? '')), roster: false,
});
const sameRecord = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The version of a list: the first 12 hex digits of the SHA-256 of the rows LinkedIn receives, so a changed list has a new version. */
export function cohortVersion(companies) {
  const rows = companies.map(c => [c.name, c.domain, c.city, c.state, c.zip]);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 12);
}

function cohort(market, companies, sourced) {
  const sorted = [...companies].sort((a, b) => a.domain.localeCompare(b.domain));
  const source = market === 'all_markets' ? (sorted.length ? 'mixed' : 'medicare_roster') : sourced ? cohortSources[market] : null;
  return { market, source, companies: sorted, count: sorted.length,
    version: sorted.length ? cohortVersion(sorted) : null, uploadable: sorted.length >= linkedinListMinimum && sorted.length <= linkedinListMaximum,
    states: [...new Set(sorted.flatMap(c => c.states))].sort() };
}

/** Whether a website is a customer's: the same host, or one under the other (mail.acme.example and acme.example). */
const sameSite = (domain, customer) => domain === customer || domain.endsWith(`.${customer}`) || customer.endsWith(`.${domain}`);

/**
 * The five market lists and the all-markets list, with every record that is on none counted by its reason.
 *
 * `rows` are hub.growth_linkedin_cohort_rows()'s roster rows: { ccn, name, setting, city, state, zip, rank, status, organizationId,
 * organization, domain, confirmation, internal, customer, disqualified }. `directory` are Intel company_directory rows the Hub keeps:
 * { key, ccn, market, name, operator, chainId, category, city, state, zip, use, sourceIssues, and once a website is confirmed status
 * 'graduated', organizationId, organization, domain, confirmation, internal, customer, disqualified }. `customers` are the customers'
 * websites and names (hub.growth_linkedin_customer_markers()). Each company is on at most one list, once, whatever repeats in the rows.
 */
export function buildLinkedinCohorts(rows, { directory = [], customers = {} } = {}) {
  const omitted = new Map(omissionReasons.map(reason => [reason, new Set()]));
  const omit = (reason, key) => omitted.get(reason).add(key);
  const customerDomains = [...new Set((Array.isArray(customers?.domains) ? customers.domains : [])
    .map(domain => String(domain ?? '').toLowerCase().replace(/^www\./, '')).filter(domain => domainPattern.test(domain)))];
  const customerBrands = new Set((Array.isArray(customers?.names) ? customers.names : []).map(brandKey).filter(Boolean));

  // One record a key. The same key twice with different facts (a repeated import that disagrees) is on no list. The roster's record of
  // a CCN wins over the directory's: it is the one whose website the team looks up.
  const byKey = new Map();
  const conflicting = new Set();
  const take = record => {
    if (!record.key || record.key === 'ccn:' || !record.name) return;
    const seen = byKey.get(record.key);
    if (!seen) byKey.set(record.key, record);
    else if (seen.roster && !record.roster) return;
    else if (!sameRecord(seen, record)) conflicting.add(record.key);
  };
  for (const raw of Array.isArray(rows) ? rows : []) {
    const record = rosterRecord(raw);
    if (/^[0-9A-Z]{6,10}$/.test(record.ccn)) take(record);
  }
  for (const raw of Array.isArray(directory) ? directory : []) take(directoryRecord(raw));
  for (const key of conflicting) { byKey.delete(key); omit('conflicting_record', key); }

  // What may not be used, or is no company in a market, is set aside before anything else, and is no evidence either.
  const live = [];
  for (const record of byKey.values()) {
    if (record.status === 'excluded' || record.issues.includes('past_expiration')) omit('closed', record.key);
    else if (!record.market) omit('unknown_market', record.key);
    else if (record.use !== 'permitted') omit('source_terms', record.key);
    else if (record.familyHome) omit('family_home', record.key);
    else if (record.nameWithheld) omit('name_withheld', record.key);
    else live.push(record);
  }
  const sourced = new Set(live.map(record => record.market));

  // Every open provider's name, and the name of the company that runs it, is evidence for leaving a company out, whether or not its own
  // website was confirmed, in its own state: a business that runs two markets runs them in a state they share. Across states, a name
  // left once the kind words are gone is mostly a common word ("Premier", "Liberty", "Heritage"): 54 of 67 confirmed roster agencies
  // that matched a nursing home's name nationwide on December 4, 2026 matched only in another state.
  const brandsOf = record => [...new Set([brandKey(record.name), brandKey(record.organization), brandKey(record.operator)])].filter(Boolean);
  const evidence = new Map();
  for (const record of live) {
    for (const key of brandsOf(record)) {
      if (!evidence.has(key)) evidence.set(key, []);
      evidence.get(key).push({ market: record.market, organizationId: record.organizationId, key: record.key, state: record.state });
    }
  }

  // Companies: the verified records by organization (one website each).
  const organizations = new Map();
  for (const record of live) {
    if (record.issues.some(issue => identityIssues.includes(issue))) { omit('ambiguous_record', record.key); continue; }
    // A roster agency graduates only with a phone, name or owner's confirmation (growth_roster_resolved); a directory record must name one.
    if (record.status !== 'graduated' || !record.organizationId || !record.domain || (!record.roster && !record.confirmation)) {
      omit('unverified', record.key); continue;
    }
    if (!ownCompanyWebsite(record.domain)) { omit('shared_website', record.key); continue; }
    if (!organizations.has(record.organizationId)) organizations.set(record.organizationId, []);
    organizations.get(record.organizationId).push(record);
  }

  const lists = new Map([...cohortMarkets, 'all_markets'].map(market => [market, []]));
  for (const [organizationId, members] of organizations) {
    const keys = members.map(record => record.key);
    const domains = new Set(members.map(record => record.domain));
    const chains = new Set(members.map(record => record.chainId).filter(Boolean));
    const brands = new Set(members.flatMap(brandsOf));
    const customer = members.some(record => record.customer) || [...domains].some(domain => customerDomains.some(c => sameSite(domain, c)))
      || [...brands].some(key => customerBrands.has(key));
    const reason = domains.size !== 1 ? 'conflicting_record' : customer ? 'customer' : members.some(record => record.internal) ? 'internal'
      : members.some(record => record.disqualified) ? 'disqualified' : chains.size > 1 ? 'ambiguous_record' : null;
    if (reason) { keys.forEach(key => omit(reason, key)); continue; }
    const markets = new Set(members.map(record => record.market));
    let list = markets.size > 1 ? 'all_markets' : [...markets][0];
    if (list !== 'all_markets') {
      // A record with no state could be anywhere, so it counts wherever the company is.
      const states = new Set(members.map(record => record.state));
      const elsewhere = [...brands].some(key => (evidence.get(key) ?? []).some(item => item.market !== list && item.organizationId !== organizationId
        && (!item.state || states.has(item.state) || states.has(null))));
      if (elsewhere) { keys.forEach(key => omit('name_overlap', key)); continue; }
    }
    const first = [...members].sort((a, b) => b.rank - a.rank || a.key.localeCompare(b.key))[0];
    lists.get(list).push({ name: first.organization ?? first.name, domain: first.domain, city: first.city, state: stateName(first.state), zip: first.zip,
      ccns: members.map(record => record.ccn).filter(Boolean).sort(), keys: [...keys].sort(), markets: [...markets].sort(),
      states: [...new Set(members.map(record => record.state).filter(Boolean))] });
  }

  return {
    cohorts: [...cohortMarkets, 'all_markets'].map(market => cohort(market, lists.get(market),
      rosterMarkets[market] !== undefined || sourced.has(market))),
    omitted: omissionReasons.map(reason => ({ reason, count: omitted.get(reason).size })).filter(item => item.count > 0),
    minimum: linkedinListMinimum,
  };
}
