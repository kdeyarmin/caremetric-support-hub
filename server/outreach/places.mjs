/**
 * Where a state launch sends from and when: each state's sending time zone, as Instantly names it (its schedule accepts only its own list:
 * US Eastern is "America/Detroit", as Pennsylvania's campaigns use). A state split between two zones sends on the time of most of its people.
 */
import { stateNames } from '../growth/roster.mjs';

export { stateNames };

const zones = {
  'America/Detroit': ['CT', 'DE', 'DC', 'FL', 'GA', 'IN', 'KY', 'ME', 'MD', 'MA', 'MI', 'NH', 'NJ', 'NY', 'NC', 'OH', 'PA', 'RI', 'SC', 'VT', 'VA', 'WV'],
  'America/Chicago': ['AL', 'AR', 'IL', 'IA', 'KS', 'LA', 'MN', 'MS', 'MO', 'NE', 'ND', 'OK', 'SD', 'TN', 'TX', 'WI'],
  'America/Boise': ['CO', 'ID', 'MT', 'NM', 'UT', 'WY'],
  // Arizona keeps standard time all year.
  'America/Creston': ['AZ'],
  // Instantly's Pacific time zone.
  'America/Dawson': ['CA', 'NV', 'OR', 'WA'],
  'America/Anchorage': ['AK'],
  'Etc/GMT+10': ['HI'],
};
const byState = new Map(Object.entries(zones).flatMap(([zone, states]) => states.map(state => [state, zone])));

/** The Instantly time zone a state's campaigns send on; Eastern when the state is unknown. */
export const sendingZone = state => byState.get(String(state ?? '').toUpperCase()) ?? 'America/Detroit';

/** True for a two-letter code of a state or the District of Columbia. */
export const isState = state => typeof state === 'string' && Object.hasOwn(stateNames, state) && byState.has(state);

/**
 * A county as the cold emails name it, from its Census name as Intel's feed sends it (geo_counties): "Cambria County", "Orleans Parish",
 * "Matanuska-Susitna Borough", "Bethel Census Area", "Capitol Planning Region". Until December 15, 2026 every email wrote
 * "{{county}} County" with the bare word, which reads "Orleans County" for a Louisiana parish, "Richmond city County" for a Virginia
 * city and "District of Columbia County" for Washington. So:
 * - an independent city, which Census writes in lower case ("Richmond city", "Baltimore city", "St. Louis city"), is "Richmond City", as
 *   Virginians and Marylanders say it, which also keeps it apart from the county of the same name (Richmond County, Baltimore County);
 * - Alaska's consolidated cities and municipalities ("Juneau City and Borough", "Anchorage Municipality") go by the city's own name;
 * - the District of Columbia is "Washington, DC";
 * - every other name is kept as Census writes it (Carson City included). Null for a blank name.
 */
export function placeName(censusName) {
  const name = String(censusName ?? '').replace(/[<>{}]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!name) return null;
  if (/^district of columbia$/i.test(name)) return 'Washington, DC';
  const bare = name.replace(/\s+(city and borough|municipality|municipio)$/i, '');
  if (bare !== name) return bare || null;
  return name.replace(/ city$/, ' City');
}

/**
 * The place for a launch's facility: its Census name from Intel (`names`, county code → name) when there is one, else what its stored
 * county word and code say (the word as segment.mjs countyWord keeps it: "Orleans" for Orleans Parish, "Richmond city"). Without Intel's
 * name an Alaska county-equivalent can't be told (a borough, a census area or a city), so it is null, as is a facility with no county.
 */
export function placeFor({ county, countyFips, state, names = null } = {}) {
  const fips = /^\d{5}$/.test(String(countyFips ?? '')) ? String(countyFips) : null;
  const known = fips && names instanceof Map ? placeName(names.get(fips)) : null;
  if (known) return known;
  const word = String(county ?? '').replace(/[<>{}]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const code = String(state ?? '').toUpperCase();
  if (code === 'DC' || fips === '11001') return 'Washington, DC';
  if (!/\p{L}/u.test(word)) return null;
  if (code === 'AK' || fips?.startsWith('02')) return null;
  if (code === 'LA' || fips?.startsWith('22')) return `${word} Parish`;
  if (/ planning region$/i.test(word)) return word;
  if (/ city$/.test(word)) return word.replace(/ city$/, ' City');
  // Carson City is Nevada's own; "James City" and "Charles City" are Virginia counties (James City County).
  if (fips === '32510') return 'Carson City';
  return `${word} County`;
}
