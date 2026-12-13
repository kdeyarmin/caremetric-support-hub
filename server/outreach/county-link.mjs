/**
 * A state launch lead's link to its county's free report on Intel (owner request, 2026-12-08: "add a link to the email to their county
 * report in addition to replying yes ... so they can at least click on it if they don't want to send an email"). The first and second
 * emails link the report beside "reply yes", so one click opens the PDF.
 *
 * The emails' links are written `https://www.caremetricintel.com/county-report{{report_path}}`: the address is fixed in the copy and
 * each lead's own part is its Instantly variable `report_path` (instantly.mjs `leadFor`), so a lead without one still gets a working
 * link, to the free report form. With Intel's feed secret, the part is `/<token>`, which opens that county's PDF
 * (Intel `GET /county-report/<token>`, `server/routes/countyReportLink.ts`); without it, `?state=XX&county=FIPS` opens the form with the
 * county already chosen.
 *
 * The token is Intel's format (Intel `server/lib/countyReportToken.ts`, `docs/HUB_MARKETING_FEED.md` "County report links"):
 * base64url(JSON claims) "." base64url(first 16 bytes of HMAC-SHA256(key, base64url(JSON claims))), where key is
 * HMAC-SHA256(HUB_INTEL_FEED_SECRET, "caremetric.county-report.v1"). Claims: { v: 1, f: county FIPS, e: expiry in Unix seconds }.
 * An optional `r` is that Instantly lead's hidden reference: 16 random bytes as base64url with the padding removed (22 characters),
 * stored in outreach_link_refs and stable for the lead. No email or name is in the token. A token without `r` is unchanged, and a test
 * pins the same vector as Intel's.
 */
import { createHmac } from 'node:crypto';

export const countyReportKeyLabel = 'caremetric.county-report.v1';
/** The address the emails link, before each lead's own part. */
export const countyReportBase = 'https://www.caremetricintel.com/county-report';
/** How long a link lives: a prospect reads a cold email weeks later. Intel accepts up to 180 days. */
export const countyLinkDays = 150;

const b64 = value => Buffer.from(value).toString('base64url');
const fipsPattern = /^\d{5}$/;
/** The hidden reference Intel accepts on a county-report token (`r`). */
export const countyLinkRefPattern = /^[A-Za-z0-9_-]{16,40}$/;

/** The token for one county, signed with `secret`. Throws on claims Intel would refuse. `ref` is included only when it is passed. */
export function countyReportToken({ countyFips, expires, ref = null }, secret) {
  if (typeof secret !== 'string' || secret.length < 32) throw new TypeError('A county report link needs the marketing feed secret (32 characters or more).');
  if (!fipsPattern.test(String(countyFips ?? ''))) throw new TypeError('A county report link names a five-digit county code.');
  if (!Number.isSafeInteger(expires) || expires <= 0) throw new TypeError('A county report link needs an expiry.');
  if (ref != null && !countyLinkRefPattern.test(String(ref))) throw new TypeError('A county report reference is 16 to 40 letters, digits, underscores or hyphens.');
  const claims = { v: 1, f: countyFips, e: expires, ...(ref != null ? { r: ref } : {}) };
  const body = b64(JSON.stringify(claims));
  const key = createHmac('sha256', secret).update(countyReportKeyLabel).digest();
  return `${body}.${b64(createHmac('sha256', key).update(body).digest().subarray(0, 16))}`;
}

/**
 * A lead's own part of the link (its `report_path`): `/<token>` for its county with the secret, else the form's `?state=..&county=..`
 * (or `?state=..`, or nothing) so the form opens on what is known.
 */
export function countyReportPath({ countyFips, state, secret, ref = null, now = Date.now() } = {}) {
  const fips = fipsPattern.test(String(countyFips ?? '')) ? countyFips : null;
  const key = typeof secret === 'string' ? secret.trim() : '';
  if (fips && key.length >= 32) {
    return `/${countyReportToken({ countyFips: fips, expires: Math.floor(now / 1000) + countyLinkDays * 86_400, ref }, key)}`;
  }
  const code = /^[A-Z]{2}$/.test(String(state ?? '')) ? state : null;
  if (!code) return '';
  return fips ? `?state=${code}&county=${fips}` : `?state=${code}`;
}

/**
 * What a lead's `report_path` names: the county its link opens and the reference it carries. `/<token>` is Intel's signed link
 * (its claims are read, not checked: the Hub signs it again); `?state=..&county=..` is the free report form.
 */
export function reportPathClaims(path) {
  const value = String(path ?? '').trim();
  const fipsOf = raw => (/^\d{5}$/.test(String(raw ?? '')) ? String(raw) : null);
  if (value.startsWith('/')) {
    try {
      const claims = JSON.parse(Buffer.from(value.slice(1).split('.')[0], 'base64url').toString('utf8'));
      return { fips: fipsOf(claims?.f), ref: typeof claims?.r === 'string' && claims.r ? claims.r : null };
    } catch { return { fips: null, ref: null }; }
  }
  if (value.startsWith('?')) return { fips: fipsOf(new URLSearchParams(value.slice(1)).get('county')), ref: null };
  return { fips: null, ref: null };
}
