import { createHash } from 'node:crypto';

/**
 * LinkedIn company cohorts for CareMetric Intel's paid ads (issue #368, owner directive December 1, 2026).
 *
 * Intel serves five markets. An ad made for one market may only reach people who work for a company in that market, so each market has
 * its own company list for LinkedIn's company-list upload (Campaign Manager → Audiences → Upload a list → Company). A company that runs
 * more than one market goes to the all-markets list, which only the all-markets (flagship) creative may target. Nothing is inferred
 * toward a market: a company joins a market's list only on its Medicare record, and only once the team has confirmed its own website
 * (the roster's graduation, by its CMS telephone number, its name and place, or the owner's choice). Names are used only to leave a
 * company out: when a company's name, without words such as "home health" or "hospice", is also the name of a provider in another
 * market, the two may be one business, so it goes on no list.
 *
 * The lists are built from the roster rows hub.growth_linkedin_cohort_rows() returns. They are files for the owner to upload: the Hub
 * creates no LinkedIn audience (the app has no Matched Audiences access) and changes no campaign.
 */

export const cohortMarkets = Object.freeze(['home_health', 'hospice', 'skilled_nursing', 'personal_care', 'assisted_living']);
/** Where each market's companies come from. A market with no source in the Hub yet has no list; none is made up for it. */
export const cohortSources = Object.freeze({ home_health: 'medicare_roster', hospice: 'medicare_roster', skilled_nursing: null, personal_care: null,
  assisted_living: null });
const rosterMarkets = Object.freeze({ home_health: 'home_health', hospice: 'hospice' });
/** LinkedIn: "Your list must have at least 300 rows for a successful upload", and at most 300,000 companies. */
export const linkedinListMinimum = 300;
export const linkedinListMaximum = 300_000;
/** Why a roster row is on no list, in the order the Growth screen shows them. */
export const omissionReasons = Object.freeze(['closed', 'unverified', 'customer', 'internal', 'disqualified', 'name_overlap', 'conflicting_record',
  'unknown_market']);

// Words that say what kind of provider or company a name is, not which one. A name left with fewer than three characters names nothing.
const genericWords = new Set(['inc', 'incorporated', 'llc', 'ltd', 'limited', 'corp', 'corporation', 'co', 'company', 'pc', 'pllc', 'plc', 'lp',
  'llp', 'dba', 'the', 'of', 'and', 'at', 'in', 'a', 'an', 'home', 'homes', 'health', 'healthcare', 'homecare', 'care', 'hospice', 'hospices',
  'palliative', 'service', 'services', 'agency', 'agencies', 'nursing', 'visiting', 'nurse', 'nurses', 'association', 'skilled', 'senior', 'seniors',
  'living', 'assisted', 'personal', 'residential', 'medical', 'center', 'centre', 'centers', 'group', 'network', 'solutions', 'system', 'systems',
  'hha', 'inhome']);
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

const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);
const domainPattern = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/;
const record = row => ({
  ccn: String(row?.ccn ?? ''), name: text(row?.name, 200), market: rosterMarkets[row?.setting] ?? null, city: text(row?.city, 100),
  state: typeof row?.state === 'string' && /^[A-Z]{2}$/.test(row.state) ? row.state : null, zip: typeof row?.zip === 'string' && /^[0-9]{5}$/.test(row.zip) ? row.zip : null,
  rank: Number.isInteger(row?.rank) ? row.rank : 0, status: row?.status, organizationId: text(row?.organizationId, 60), organization: text(row?.organization, 200),
  domain: typeof row?.domain === 'string' && domainPattern.test(row.domain) ? row.domain : null, internal: row?.internal === true,
  customer: row?.customer === true, disqualified: row?.disqualified === true,
});
const sameRecord = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The version of a list: the first 12 hex digits of the SHA-256 of the rows LinkedIn receives, so a changed list has a new version. */
export function cohortVersion(companies) {
  const rows = companies.map(c => [c.name, c.domain, c.city, c.state, c.zip]);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 12);
}

function cohort(market, companies) {
  const sorted = [...companies].sort((a, b) => a.domain.localeCompare(b.domain));
  return { market, source: market === 'all_markets' ? 'medicare_roster' : cohortSources[market], companies: sorted, count: sorted.length,
    version: sorted.length ? cohortVersion(sorted) : null, uploadable: sorted.length >= linkedinListMinimum && sorted.length <= linkedinListMaximum,
    states: [...new Set(sorted.flatMap(c => c.states))].sort() };
}

/**
 * The five market lists and the all-markets list from the roster rows, with every row that is on none counted by its reason.
 * `rows` are hub.growth_linkedin_cohort_rows()'s: { ccn, name, setting, city, state, zip, rank, status, organizationId, organization, domain,
 * internal, customer, disqualified }. Each company is on at most one list, once, whatever repeats in the rows.
 */
export function buildLinkedinCohorts(rows) {
  const omitted = new Map(omissionReasons.map(reason => [reason, new Set()]));
  const omit = (reason, ccn) => omitted.get(reason).add(ccn);

  // One record a CCN. The same CCN twice with different facts (a repeated import that disagrees) is on no list.
  const byCcn = new Map();
  const conflicting = new Set();
  for (const raw of Array.isArray(rows) ? rows : []) {
    const row = record(raw);
    if (!/^[0-9A-Z]{6,10}$/.test(row.ccn) || !row.name) continue;
    const seen = byCcn.get(row.ccn);
    if (!seen) byCcn.set(row.ccn, row);
    else if (!sameRecord(seen, row)) conflicting.add(row.ccn);
  }
  for (const ccn of conflicting) { byCcn.delete(ccn); omit('conflicting_record', ccn); }

  // Every open provider's name is evidence for leaving a company out, whether or not its own website was confirmed.
  const live = [...byCcn.values()].filter(row => row.status !== 'excluded');
  for (const row of byCcn.values()) if (row.status === 'excluded') omit('closed', row.ccn);
  const evidence = new Map();
  for (const row of live) {
    if (!row.market) continue;
    for (const key of new Set([brandKey(row.name), brandKey(row.organization)])) {
      if (!key) continue;
      if (!evidence.has(key)) evidence.set(key, []);
      evidence.get(key).push({ market: row.market, organizationId: row.organizationId, ccn: row.ccn });
    }
  }

  // Companies: the verified rows by organization (one website each).
  const organizations = new Map();
  for (const row of live) {
    if (!row.market) { omit('unknown_market', row.ccn); continue; }
    if (row.status !== 'graduated' || !row.organizationId || !row.domain) { omit('unverified', row.ccn); continue; }
    if (!organizations.has(row.organizationId)) organizations.set(row.organizationId, []);
    organizations.get(row.organizationId).push(row);
  }

  const lists = new Map([...cohortMarkets, 'all_markets'].map(market => [market, []]));
  for (const [organizationId, members] of organizations) {
    const ccns = members.map(row => row.ccn);
    const domains = new Set(members.map(row => row.domain));
    const reason = domains.size !== 1 ? 'conflicting_record' : members.some(row => row.customer) ? 'customer' : members.some(row => row.internal) ? 'internal'
      : members.some(row => row.disqualified) ? 'disqualified' : null;
    if (reason) { ccns.forEach(ccn => omit(reason, ccn)); continue; }
    const markets = new Set(members.map(row => row.market));
    let list = markets.size > 1 ? 'all_markets' : [...markets][0];
    if (list !== 'all_markets') {
      const keys = new Set(members.flatMap(row => [brandKey(row.name), brandKey(row.organization)]).filter(Boolean));
      const elsewhere = [...keys].some(key => (evidence.get(key) ?? []).some(item => item.market !== list && item.organizationId !== organizationId));
      if (elsewhere) { ccns.forEach(ccn => omit('name_overlap', ccn)); continue; }
    }
    const first = [...members].sort((a, b) => b.rank - a.rank || a.ccn.localeCompare(b.ccn))[0];
    lists.get(list).push({ name: first.organization ?? first.name, domain: first.domain, city: first.city, state: stateName(first.state), zip: first.zip,
      ccns: [...ccns].sort(), markets: [...markets].sort(), states: [...new Set(members.map(row => row.state).filter(Boolean))] });
  }

  return {
    cohorts: [...cohortMarkets, 'all_markets'].map(market => cohort(market, lists.get(market))),
    omitted: omissionReasons.map(reason => ({ reason, count: omitted.get(reason).size })).filter(item => item.count > 0),
    minimum: linkedinListMinimum,
  };
}
