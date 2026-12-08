/**
 * Names to look up once a facility's own domain is known (people.mjs `byName`), besides the team page and the NPI registry:
 *
 * - Nursing homes: the individuals CMS lists in the Ownership file (Provider Data Catalog, dataset y2hd-n93e). Public, no key. One facility
 *   at a time. An organization owner is not a person to email.
 * - Assisted living and personal care: the administrator Intel's company directory sends (`administrator`), or, when the licensee's name
 *   is a person's and not a company's, that licensee. Intel already sends the licensee as `operator`.
 */
import { userAgent } from './cms.mjs';
import { nameParts } from '../growth/mailbox.mjs';
import { searchName } from '../growth/roster.mjs';

export const ownershipDataset = 'y2hd-n93e';
const endpoint = `https://data.cms.gov/provider-data/api/1/datastore/query/${ownershipDataset}/0`;
const timeoutMs = 20_000;
const maxBytes = 400_000;
const companyWord = new Set(['llc', 'inc', 'incorporated', 'corp', 'corporation', 'company', 'co', 'ltd', 'lp', 'llp', 'pllc', 'pc',
  'group', 'homes', 'home', 'center', 'centre', 'care', 'living', 'health', 'healthcare', 'services', 'service', 'facility', 'facilities',
  'management', 'holdings', 'enterprises', 'enterprise', 'associates', 'association', 'partners', 'ministry', 'ministries', 'communities',
  'community', 'residence', 'residences', 'nursing', 'assisted', 'personal', 'operators', 'operator', 'rehab', 'rehabilitation', 'senior',
  'seniors', 'properties', 'property', 'systems', 'system', 'network', 'operations']);

/** The licensee as a person to look up, or null when the name is a company's or not a person's full name. */
export function licenseePerson(name) {
  const text = String(name ?? '').replace(/\s+/g, ' ').trim();
  if (!text || text.length > 80) return null;
  const tokens = text.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  if (tokens.some(word => companyWord.has(word))) return null;
  if (!nameParts(text)) return null;
  return { name: text, kind: 'individual', role: 'Owner' };
}

/** The individuals on CMS ownership rows, as people.mjs records an owner: at most eight, each name once. */
export function ownershipPeople(rows) {
  const people = [];
  const seen = new Set();
  for (const row of rows ?? []) {
    if (String(row?.owner_type ?? '').toLowerCase() !== 'individual') continue;
    const name = String(row?.owner_name ?? '').replace(/\s+/g, ' ').trim();
    if (!nameParts(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const role = String(row?.role_played_by_owner_or_manager_in_facility ?? 'Owner').replace(/\s+/g, ' ').trim().slice(0, 200);
    people.push({ name, kind: 'individual', role: role || 'Owner' });
    if (people.length >= 8) break;
  }
  return people;
}

/** The directory row's administrator, or its licensee when that licensee is a person. */
export function directoryPerson(item) {
  const named = String(item?.administrator?.name ?? '').replace(/\s+/g, ' ').trim();
  if (named && nameParts(named)) {
    const title = String(item?.administrator?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    return { name: named, kind: 'individual', role: title || 'Administrator' };
  }
  return licenseePerson(item?.operator);
}

/** Zip and name, so a launch facility matches the directory row it was gathered from. */
export function licenseKey(item) {
  const zip = /^\d{5}$/.test(String(item?.zip ?? '')) ? String(item.zip) : '';
  const name = searchName(item?.name ?? '');
  return name ? `${zip}|${name}` : '';
}

/** CMS Ownership for one nursing home: `forCcn(ccn)` answers the individual owners, or [] . */
export function nursingHomeOwners({ fetchImpl = globalThis.fetch } = {}) {
  return {
    async forCcn(ccn, { signal } = {}) {
      const id = String(ccn ?? '').trim().toUpperCase();
      if (!/^[0-9A-Z]{6}$/.test(id) || typeof fetchImpl !== 'function') return [];
      const url = new URL(endpoint);
      url.searchParams.set('limit', '40');
      url.searchParams.set('offset', '0');
      url.searchParams.set('count', 'false');
      url.searchParams.set('results', 'true');
      url.searchParams.set('schema', 'false');
      url.searchParams.set('keys', 'true');
      url.searchParams.set('conditions[0][property]', 'cms_certification_number_ccn');
      url.searchParams.set('conditions[0][operator]', '=');
      url.searchParams.set('conditions[0][value]', id);
      let response;
      try {
        response = await fetchImpl(url, { method: 'GET', redirect: 'error', headers: { accept: 'application/json', 'user-agent': userAgent },
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs) });
      } catch (error) {
        if (signal?.aborted) throw error;
        return [];
      }
      if (!response.ok) { await response.body?.cancel?.().catch(() => {}); return []; }
      const text = await response.text();
      if (text.length > maxBytes) return [];
      try { return ownershipPeople(JSON.parse(text)?.results); } catch { return []; }
    },
  };
}
