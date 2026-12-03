import {legacyIntelSetting,isMedicareAgency,matchingLegacyRosterRecord} from './legacy-intel-setting.mjs';
import {currentOutreachEvidence} from './roster.mjs';
/**
 * A link to one agency's free market report on Intel (`https://www.caremetricintel.com/report/<token>`), for the Marketing Manager's
 * outreach (owner decision 2026-11-15: send each agency a really good report of its own). Intel draws the report from public CMS and
 * Census data: where the agency stands among the agencies in its county, the county's largest agencies and its demand, the hospitals
 * its residents use, the highest-ranked physicians for outreach, its public ratings and up to three moves the figures point to.
 *
 * The link names the agency by its CMS certification number, which the Medicare roster's public record on the opportunity carries
 * (roster.mjs `rosterClaim`: "... (CCN 397001) is a Medicare-certified home health agency ..."). A prospect found on the web gets the
 * same record once growth.match finds its CCN through Intel (agency-match.mjs); until then it gets no link. The email never states a
 * figure from the report; the reader opens it.
 *
 * The token is Intel's format (Intel `server/lib/agencyReportToken.ts`, `docs/HUB_MARKETING_FEED.md` "Agency report links"):
 * base64url(JSON claims) "." base64url(first 16 bytes of HMAC-SHA256(key, base64url(JSON claims))), where key is
 * HMAC-SHA256(HUB_INTEL_FEED_SECRET, "caremetric.agency-report.v1"): the marketing feed's shared secret, under a label of its own so a
 * feed signature and a report link can never stand in for each other. Claims: { v: 1, c: CCN, s: "hha" | "hospice", e: expiry in
 * Unix seconds, r: the opportunity id }. A test pins the same vector as Intel's.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const reportKeyLabel = 'caremetric.agency-report.v1';
export const reportOrigin = 'https://www.caremetricintel.com';
/** How long a link lives: a prospect reads an email weeks later, and re-asks come months after. Intel accepts up to 180 days. */
export const reportLinkDays = 150;

const b64 = value => Buffer.from(value).toString('base64url');
const ccnPattern = /^[0-9A-Z]{6}$/;
const refPattern = /^[A-Za-z0-9_-]{1,40}$/;

/** The token for `claims`, signed with `secret`. Throws on claims Intel would refuse. */
export function reportToken({ ccn, setting = null, expires, ref = null }, secret) {
  if (typeof secret !== 'string' || secret.length < 32) throw new TypeError('A report link needs the marketing feed secret (32 characters or more).');
  if (!ccnPattern.test(String(ccn ?? ''))) throw new TypeError('A report link names a six-character CCN.');
  if (setting !== null && setting !== 'hha' && setting !== 'hospice') throw new TypeError('A report link names home health or hospice.');
  if (!Number.isSafeInteger(expires) || expires <= 0) throw new TypeError('A report link needs an expiry.');
  if (ref !== null && !refPattern.test(String(ref))) throw new TypeError('A report link reference is short letters, digits, "-" or "_".');
  const body = b64(JSON.stringify({ v: 1, c: ccn, ...(setting ? { s: setting } : {}), e: expires, ...(ref ? { r: ref } : {}) }));
  const key = createHmac('sha256', secret).update(reportKeyLabel).digest();
  return `${body}.${b64(createHmac('sha256', key).update(body).digest().subarray(0, 16))}`;
}

// The roster's public record, as rosterClaim writes it: the CCN in brackets, then the setting.
/** An own-agency link requires a unique current matching subject and a single Medicare setting. */
export function rosterAgency(evidence,name,at=Date.now()) {
  const current=currentOutreachEvidence(evidence,at);
  const setting=legacyIntelSetting({name,evidence:current});
  if(!isMedicareAgency(setting))return null;
  const unique=new Map();
  for(const item of current){
    const row=matchingLegacyRosterRecord(item?.claim,name);
    if(row&&row.setting===setting&&ccnPattern.test(row.ccn))unique.set(row.ccn,row);
  }
  if(unique.size!==1)return null;
  const row=[...unique.values()][0];
  return {ccn:row.ccn,setting:row.setting==='hospice'?'hospice':'hha'};
}

/** How long the answer to "does this agency's report open?" is kept: a report that opens, and one that doesn't (Intel's data may change). */
export const reportOpensMs = 12 * 3_600_000;
export const reportMissingMs = 3_600_000;
const reportCheckTimeoutMs = 20_000;

/**
 * The report links the Marketing Manager may offer. `linkFor(opportunity)` is `{ label, url }` for a CareMetric Intel prospect whose
 * evidence carries its Medicare roster record, or null (another product, no record, no secret). `checkedLinkFor(opportunity)` is the
 * same link only once Intel has answered it with the PDF: an agency Intel has no report for (one Medicare's directory doesn't list
 * yet) gets null, so its email offers Intel's free county report page instead of a link that opens "No report for this link". The answer is
 * kept per agency (`reportOpensMs`, `reportMissingMs`); a timeout, a 429 or a 5xx counts as no report for that draft only.
 */
export function reportLinks({ key = null, now = () => Date.now(), fetchImpl = globalThis.fetch } = {}) {
  const configured = typeof key === 'string' && key.length >= 32;
  const opened = new Map();
  async function opens(ccn, url, signal) {
    const known = opened.get(ccn);
    if (known && now() - known.at < (known.mode ? reportOpensMs : reportMissingMs)) return known.mode;
    let mode = null;
    // Only Intel's own answer is kept: a report (200) or none for this agency (any other 2xx, 404, 410). A refusal to slow down (429),
    // a failure on Intel's side (5xx) or no answer at all says nothing about the agency, so the next draft asks again; it was kept for
    // an hour, and every email of that hour lost the agency's own report (Phase 1 review, November 28, 2026).
    let definite = false;
    try {
      const timeout = AbortSignal.timeout(reportCheckTimeoutMs);
      const response = await fetchImpl(url, { method: 'GET', redirect: 'error', headers: { accept: 'application/pdf' },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      if (response.status === 200 && /application\/pdf/i.test(response.headers.get('content-type') ?? '')) {
        const alternate = `<${new URL(url).pathname}/view>; rel="alternate"; type="text/html"`;
        mode = response.headers.get('link') === alternate ? 'web' : 'pdf';
      }
      definite = (response.status >= 200 && response.status < 300) || response.status === 404 || response.status === 410;
      try { await response.body?.cancel(); } catch { /* The answer is already known. */ }
    } catch (error) {
      if (signal?.aborted) throw error;
      mode = null;
    }
    if (definite) opened.set(ccn, { mode, at: now() });
    return mode;
  }
  function agencyFor(opportunity,at) {
    return configured&&opportunity?.product==='caremetric-intel'?rosterAgency(opportunity.evidence,opportunity.name,at):null;
  }
  function issueLink(opportunity,agency,at) {
    if (!agency) return null;
    const ref = refPattern.test(String(opportunity.id ?? '')) ? String(opportunity.id) : null;
    const expires = Math.floor(at / 1000) + reportLinkDays * 86_400;
    const name = String(opportunity.name ?? '').trim();
    return {
      label: `Free market report${name ? ` for ${name.slice(0, 120)}` : ''}`,
      url: `${reportOrigin}/report/${reportToken({ ...agency, expires, ref }, key)}`,
    };
  }
  function linkFor(opportunity){
    const at=now();
    return issueLink(opportunity,agencyFor(opportunity,at),at);
  }
  return {
    configured,
    /**
     * An owner sequence's link (owner-sequence.mjs): one agency's report signed with the owner's own reference and lifetime, given only
     * once Intel answers it with the PDF (the web view when Intel advertises it), or null. The check is signed without the reference, so
     * Intel never records it as an open.
     */
    async checkedAgencyLink({ ccn, setting, ref, days }, { signal } = {}) {
      if (!configured) return null;
      if (!Number.isSafeInteger(days) || days < 1 || days > 180) throw new TypeError('A report link lives 1 to 180 days.');
      const url = `${reportOrigin}/report/${reportToken({ ccn, setting, expires: Math.floor(now() / 1000) + days * 86_400, ref }, key)}`;
      const probe = `${reportOrigin}/report/${reportToken({ ccn, setting, expires: Math.floor(now() / 1000) + 3_600 }, key)}`;
      const mode = await opens(ccn, probe, signal);
      return mode === 'web' ? `${url}/view` : mode === 'pdf' ? url : null;
    },
    // Rendering only: drafting still allows exactly the report issued for that opportunity.
    accepts(url) {
      if (!configured || typeof url !== 'string') return false;
      const match = /^https:\/\/www\.caremetricintel\.com\/report\/([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{22})(?:\/view)?$/.exec(url);
      if (!match) return false;
      try {
        const claims = JSON.parse(Buffer.from(match[1], 'base64url').toString('utf8'));
        if (claims.v !== 1 || claims.e <= Math.floor(now() / 1000)) return false;
        const expected = reportToken({ ccn: claims.c, setting: claims.s ?? null, expires: claims.e, ref: claims.r ?? null }, key);
        const token = `${match[1]}.${match[2]}`;
        return token.length === expected.length && timingSafeEqual(Buffer.from(token), Buffer.from(expected));
      } catch { return false; }
    },
    linkFor,
    async checkedLinkFor(opportunity, { signal } = {}) {
      const at=now();
      const agency=agencyFor(opportunity,at);
      const link=issueLink(opportunity,agency,at);
      if (!link) return null;
      // The check opens a link for the same agency signed without the reference, so Intel never records the Hub's own check as an open
      // of the agency's report (Intel docs/HUB_MARKETING_FEED.md "Report views").
      const probe = `${reportOrigin}/report/${reportToken({ ...agency, expires: Math.floor(at / 1000) + 3_600 }, key)}`;
      const mode = await opens(agency.ccn, probe, signal);
      return mode === 'web' ? { ...link, url: `${link.url}/view` } : mode === 'pdf' ? link : null;
    },
  };
}
