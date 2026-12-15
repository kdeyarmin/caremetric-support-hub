/**
 * Which campaign each facility of a state belongs in, and which are left out, by the rules Pennsylvania was built with by hand on
 * 2026-11-27 and 28 (docs/STATE_LAUNCHES.md, "Who gets which email"):
 *
 * Nursing homes (CMS):
 * - in a hospital, or run by a government: left out (they buy through their hospital or the state);
 * - in the owner's local counties (Settings → Customer growth → Your local counties): the local email, signed without "Dr.";
 * - a chain of 20 or more facilities: one corporate email for the chain (chains), sent to its leadership;
 * - a group of 2 to 19 facilities: one email to the group's leadership (regional groups);
 * - the other buildings of a chain or group, and every other nursing home: the administrator email (skilled nursing). A chain's or
 *   group's building is written to its own administrator, never its head office again (owner, 2026-12-08: "yes chain and group", to
 *   emailing each building's administrator as well as the head office; `chainBuilding`).
 * Home health agencies and hospices (Intel's feed):
 * - closed, or the owner's own: not listed;
 * - in Cambria County (the owner's home county, where his own agencies compete), a national chain, or run by a government: left out;
 * - two agencies of the same name (a home health agency and its hospice) are one business: the second is left out;
 * - every other one: the owners email (home health and hospice).
 * Assisted living and personal care homes (Intel's company directory; owner, 2026-12-06: "this software is designed for home health,
 * hospice, nursing homes, personal care and assisted living. Make sure marketing to all entities", for email "You can do assisted living",
 * then 2026-12-08: "Also do personal care homes"). Cambria County's homes get it too: only its home health agencies and hospices are left
 * out (owner, 2026-12-07: "no home health or hospice agencies in Cambria county should get an email. everybody else can"):
 * - fewer licensed beds than Settings → Customer growth → "Fewest beds for a home to be looked up" (40; owner, 2026-12-08: "Don't search
 *   any assisted living/personal care under 40 beds"), or no bed count from the state: left out;
 * - two or more homes of one operator: one email, to the operator first, its other homes left out;
 * - every other home: the assisted living email, or the personal care home email.
 */
import { createHash } from 'node:crypto';
import { displayName, ownAgencies, rosterClosed, searchName } from '../growth/roster.mjs';

/**
 * Cambria County: the owner's home county. Its home health agencies and hospices compete with his own and are never written to (as the
 * owner's batches); its nursing homes and assisted living homes are.
 */
export const homeCounty = '42021';
/** The fewest licensed beds a home needs to be looked up (owner, 2026-12-08: "Don't search any assisted living/personal care under 40 beds"). */
export const defaultResidentialMinBeds = 40;
/** The owner's local counties by default: Cambria and the seven around it, whose nursing homes refer to him and know him. */
export const defaultLocalCounties = Object.freeze(['42021', '42033', '42027', '42013', '42009', '42111', '42129', '42063']);
export const chainMinimum = 20;
// National home health and hospice chains: they buy centrally and were held in Pennsylvania (Bayada, Amedisys, Gentiva and the like).
const nationalChains = /\b(bayada|amedisys|enhabit|gentiva|kindred at home|lhc group|aveanna|vitas|compassus|accentcare|elara caring|help at home|addus|brightspring|centerwell|encompass health|heartland (home health|hospice)|southerncare|pruitthealth|traditions health|intrepid usa|optum)\b/i;

/**
 * A county's name without its kind ("Orleans" for Orleans Parish, "Juneau" for Juneau City and Borough): the lead's `county` variable,
 * and what launches and replies match county names by. The emails name the place whole (places.mjs placeName, the lead's `place`).
 */
export const countyWord = name => String(name ?? '').replace(/\s+/g, ' ').trim().replace(/\s+(city and borough|county|parish|borough|census area|municipality)$/i, '') || null;
const countyKey = name => String(countyWord(name) ?? '').toLowerCase().replace(/[^a-z]/g, '');

/** County name → FIPS within the state, from Intel's counties ([{ county_fips, county_name }]). */
export function countyIndex(counties) {
  const byName = new Map(); const byFips = new Map();
  for (const county of counties ?? []) {
    if (!/^\d{5}$/.test(county?.county_fips ?? '')) continue;
    byFips.set(county.county_fips, countyWord(county.county_name));
    byName.set(countyKey(county.county_name), county.county_fips);
  }
  return { fips: name => byName.get(countyKey(name)) ?? null, name: fips => byFips.get(fips) ?? null };
}

/**
 * Whether a launch facility is a chain's or group's building written to as a nursing home of its own (segment snf with its chain named):
 * its person is the building's administrator or executive director, never the chain's leadership, which its own email reaches
 * (people.mjs findPerson, supersearch.mjs choosePeople), and its address may share the chain's domain (launch.mjs campaigns).
 */
export const chainBuilding = target => target?.segment === 'snf' && String(target?.chainName ?? '').trim() !== '' && !(Number(target?.chainSize) < 2);

// CMS writes "Government - County", "Government - State" and the like for both kinds of provider.
const government = ownership => /\bgovernment\b/i.test(String(ownership ?? ''));

/**
 * The launch's facilities as rows for private.state_launch_add_targets: { ccn, setting, name, city, zip, county, countyFips, ownership,
 * size, chainId, chainName, chainSize, segment, hold }. `hold` names why a facility is left out; null for one to look a person up for.
 */
export function launchTargets({ nursingHomes = [], agencies = [], residentialHomes = [], counties = [], localCounties = defaultLocalCounties,
  residentialMinBeds = defaultResidentialMinBeds, now = new Date() } = {}) {
  const index = countyIndex(counties);
  const local = new Set(localCounties ?? []);
  const rows = [];

  // Nursing homes, chains and groups first so each chain's representative is its largest building outside the owner's local counties.
  const homes = (nursingHomes ?? []).filter(home => home?.ccn).map(home => {
    const countyFips = index.fips(home.county);
    return { ...home, countyFips, county: countyWord(home.county) };
  }).sort((a, b) => (b.beds ?? 0) - (a.beds ?? 0) || a.name.localeCompare(b.name));
  const represented = new Set();
  for (const home of homes) {
    const row = { ccn: home.ccn, setting: 'nursing_home', name: home.name, city: home.city, zip: home.zip, county: home.county, countyFips: home.countyFips,
      ownership: home.ownership, size: home.beds, chainId: home.chainId, chainName: home.chainName, chainSize: home.chainSize, segment: 'snf', hold: null };
    const size = Number(home.chainSize ?? 0);
    const group = home.chainId && size >= 2 ? (size >= chainMinimum ? 'chain' : 'regional') : null;
    if (home.inHospital) row.hold = 'hospital_based';
    else if (government(home.ownership)) row.hold = 'government';
    else if (home.countyFips && local.has(home.countyFips)) row.segment = 'local';
    else if (group && !represented.has(home.chainId)) {
      // The chain's or group's largest building carries its head office's email; the others stay skilled nursing (`chainBuilding`).
      row.segment = group;
      represented.add(home.chainId);
    }
    rows.push(row);
  }

  // Home health agencies and hospices: the most Medicare patients first, so a business's larger agency is the one written to.
  const names = new Set();
  const list = (agencies ?? []).filter(item => item?.ccn && !rosterClosed(item, now) && !ownAgencies.has(item.ccn))
    .sort((a, b) => (b.volume?.medicare_patients ?? -1) - (a.volume?.medicare_patients ?? -1) || String(a.name).localeCompare(String(b.name)));
  for (const item of list) {
    const name = displayName(String(item.name ?? '').trim());
    if (!name) continue;
    const fips = item.county_fips ?? item.volume?.county_fips ?? null;
    const row = { ccn: item.ccn, setting: item.setting === 'hospice' ? 'hospice' : 'home_health', name, city: item.city ?? null, zip: item.zip ?? null,
      county: index.name(fips), countyFips: fips, ownership: item.control_type ?? null, size: item.volume?.medicare_patients ?? null,
      chainId: null, chainName: null, chainSize: null, segment: 'agency', hold: null };
    const key = searchName(name);
    if (fips === homeCounty) row.hold = 'home_area';
    else if (nationalChains.test(name)) row.hold = 'national_chain';
    else if (government(item.control_type)) row.hold = 'government';
    else if (names.has(key)) row.hold = 'same_name';
    names.add(key);
    rows.push(row);
  }

  // Assisted living and personal care homes (Intel's company directory, only the records its source's terms let us use).
  rows.push(...residentialTargets({ homes: residentialHomes, index, minBeds: residentialMinBeds }));
  return rows;
}

/**
 * The state-licensed homes a launch writes to, by Intel's directory market (its assisted_living market holds assisted living and memory
 * care, its personal_care market personal care and domiciliary care homes) and the campaign each goes in. Assisted living first (owner,
 * 2026-12-06: "We aren't sending emails to pch's right now", then "You can do assisted living"), personal care homes since 2026-12-08
 * ("Also do personal care homes"), in a campaign of their own so a state that already had its assisted living campaign gets theirs.
 */
export const residentialMarkets = Object.freeze({ assisted_living: 'residential', personal_care: 'personal_care' });

/** A home's licensed beds as Intel sends them (`beds`), or null: Intel leaves it out where the state publishes no bed count. */
const bedsOf = item => (Number.isInteger(item?.beds) && item.beds > 0 ? item.beds : null);

/**
 * A licensed home's launch id: the launch keys every facility by a CMS number, and a licensed home has none, so its Intel directory key
 * ("license:PA|personal_care_home|…") is hashed to "L" and nine letters or digits. Never six characters, so nothing that reads a CMS
 * number (the do-not-contact list, the agencies' owners) ever takes it for one.
 */
export function residentialId(key) {
  const digest = createHash('sha256').update(String(key)).digest();
  const value = digest.readUIntBE(0, 6) % 101559956668416; // 36 ** 9
  return `L${value.toString(36).toUpperCase().padStart(9, '0')}`;
}

const operatorKey = name => searchName(String(name ?? '').replace(/\b(inc|llc|l\.l\.c|corp|corporation|co|company|ltd|lp|llp|pc)\b\.?/gi, ' '));

/**
 * Assisted living and personal care homes as launch rows, by the rules the nursing homes and agencies follow:
 * - Cambria County's homes included: only its home health agencies and hospices are left out (owner, 2026-12-07);
 * - fewer licensed beds than `minBeds` (too_few_beds), or no bed count (beds_unknown): left out, so Hunter's searches go to homes large
 *   enough to have someone to find (0 looks every home up); `size` is the home's licensed beds;
 * - two or more homes of one operator (the licensee the state names): one email, written to the operator first, the other homes left out,
 *   the operator's email going with one of its homes that is looked up;
 * - every other home: the assisted living email.
 * Intel leaves out a family-home program, a home whose name its source withheld and any state whose list may not be used this way.
 */
export function residentialTargets({ homes = [], index = countyIndex([]), minBeds = defaultResidentialMinBeds } = {}) {
  const fewest = Number.isInteger(minBeds) && minBeds >= 0 ? minBeds : defaultResidentialMinBeds;
  const tooSmall = item => (fewest === 0 ? null : bedsOf(item) === null ? 'beds_unknown' : bedsOf(item) < fewest ? 'too_few_beds' : null);
  const items = (homes ?? []).filter(item => item?.key && item.use === 'permitted' && residentialMarkets[item.market])
    .map(item => ({ ...item, name: displayName(String(item.name ?? '').trim()) })).filter(item => item.name)
    .sort((a, b) => a.name.localeCompare(b.name) || String(a.key).localeCompare(String(b.key)));
  const byOperator = new Map();
  for (const item of items) {
    const key = item.operator ? operatorKey(item.operator) : '';
    if (key) byOperator.set(key, (byOperator.get(key) ?? 0) + 1);
  }
  const seen = new Set(); const represented = new Set(); const rows = [];
  for (const item of items) {
    const id = residentialId(item.key);
    if (seen.has(id)) continue;
    seen.add(id);
    const fips = /^\d{5}$/.test(item.county_fips ?? '') ? item.county_fips : null;
    const operator = item.operator ? operatorKey(item.operator) : '';
    const size = operator ? byOperator.get(operator) ?? 1 : 1;
    const row = { ccn: id, setting: item.market, name: item.name, city: item.city ?? null, zip: item.zip ?? null, county: index.name(fips),
      countyFips: fips, ownership: null, size: bedsOf(item), chainId: size >= 2 ? `operator:${operator}`.slice(0, 40) : null,
      chainName: size >= 2 ? displayName(String(item.operator).trim()).slice(0, 300) : null, chainSize: size >= 2 ? size : null,
      segment: residentialMarkets[item.market], hold: tooSmall(item) };
    if (size >= 2 && !row.hold) {
      if (represented.has(operator)) row.hold = 'same_operator';
      else represented.add(operator);
    }
    rows.push(row);
  }
  return rows;
}
