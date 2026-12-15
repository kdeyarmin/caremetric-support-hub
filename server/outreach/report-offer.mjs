/**
 * The report offer in the home health and hospice owners' first email, one lead at a time (owner, 2026-12-13, "Do 1": send home health
 * and hospice agencies their own report, not their county's). The email writes `{{report_lead}} <a href="{{report_url}}">open it
 * here</a>{{report_tail}}` (copy.mjs REPORT_OFFER) and each lead carries the three variables:
 * - an agency Intel draws a report for (a home health agency or hospice with a CMS number, its report found to open: `agency_report` is
 *   'web' or 'pdf', agency-report.mjs) is asked where it ranks among its county's agencies (or hospices) and linked to its own report on
 *   Intel (`/report/<token>`, growth/report-link.mjs, the web view when Intel offers one), and "reply yes" still brings the county report,
 *   which is what a "yes" sends (replies.mjs);
 * - any other lead reads, and is linked, exactly as the email was before: its county report, beside "reply yes".
 * The agency's link carries the lead's own reference from its county link (`r`, link-refs.mjs), so Intel credits its opens to the lead,
 * and is signed again whenever that link is (link-refs.mjs linkRefSigner). The words name what Intel's agency report draws (its rank
 * among the county's agencies, the hospitals the county's residents use, the physicians it ranks highest for outreach) and never a figure.
 */
import { REPLY_YES, REPORT_AGENCY } from './copy.mjs';
import { countyReportBase, reportPathClaims } from './county-link.mjs';
import { reportLinkDays, reportOrigin, reportToken } from '../growth/report-link.mjs';

/** The kinds of lead Intel draws an agency report for, with the setting its link names and the words the email uses. */
export const agencyKinds = Object.freeze({
  home_health: Object.freeze({ setting: 'hha', one: 'agency', many: 'agencies' }),
  hospice: Object.freeze({ setting: 'hospice', one: 'hospice', many: 'hospices' }),
});
/** What a lead's `agency_report` holds once Intel answered its report with the PDF: its web view, or the PDF alone. */
export const agencyReportModes = Object.freeze(new Set(['web', 'pdf']));
const ccnPattern = /^[0-9A-Z]{6}$/;
const refPattern = /^[A-Za-z0-9_-]{1,40}$/;

/** A lead's county as its `county` variable holds it ("Cambria"), or '' when it has none. */
function countyOf(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().replace(/\s+County$/i, '').slice(0, 80);
}

/**
 * The lead's county named whole: its `place` variable ("Orleans Parish", places.mjs placeName) when it has one, else "<county> County",
 * as a lead added before December 15, 2026 has only `county`; '' when it has neither.
 */
function placeOf({ place, county }) {
  const whole = String(place ?? '').replace(/[<>{}]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (whole) return whole;
  const name = countyOf(county);
  return name ? `${name} County` : '';
}

/** Whether a lead can be offered its agency's own report once Intel answers it: a home health agency or hospice with a CMS number. */
export function agencyEligible(payload) {
  return Boolean(agencyKinds[payload?.setting]) && ccnPattern.test(String(payload?.ccn ?? ''));
}

/**
 * The three variables for one lead: its agency's own report when `report` is 'web' or 'pdf' and the feed secret `key` can sign it, else
 * its county report as the email offered it before. `reportPath` is the lead's county link part (county-link.mjs), `ref` its reference,
 * `place` its county named whole (placeOf).
 */
export function reportOffer({ county, place: placeGiven = '', setting, ccn, report = null, reportPath = '', ref = null, key = '', now = Date.now() } = {}) {
  const place = placeOf({ place: placeGiven, county });
  // "the county's residents" where the place is a county; a parish, a city or a borough's are "residents there".
  const residents = !place ? 'your county\'s residents' : / County$/.test(place) ? 'the county\'s residents' : 'residents there';
  const kind = agencyKinds[setting];
  const secret = typeof key === 'string' ? key.trim() : '';
  if (kind && ccnPattern.test(String(ccn ?? '')) && agencyReportModes.has(report) && secret.length >= 32) {
    const token = reportToken({ ccn, setting: kind.setting, expires: Math.floor(now / 1000) + reportLinkDays * 86_400,
      ref: refPattern.test(String(ref ?? '')) ? ref : null }, secret);
    return {
      report_url: `${reportOrigin}/report/${token}${report === 'web' ? '/view' : ''}`,
      report_lead: `Want to see where your ${kind.one} ranks among the ${kind.many} in ${place || 'your county'}? `
        + `Your free report also shows the hospitals ${residents} use most and the physicians to see first. You can`,
      report_tail: `, or reply "yes" and I'll send you the full ${place ? `${place} ` : 'county '}report too.`,
    };
  }
  return {
    report_url: `${countyReportBase}${typeof reportPath === 'string' ? reportPath : ''}`,
    report_lead: `Want a free ${place || 'county'} report? ${REPORT_AGENCY} ${REPLY_YES}`,
    report_tail: '.',
  };
}

/** The three variables from a lead's own Instantly variables: its county and place, kind, CMS number, `agency_report` and county link. */
export function offerFor(payload, { key = '', now = Date.now() } = {}) {
  const variables = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
  return reportOffer({ county: variables.county, place: variables.place, setting: variables.setting, ccn: variables.ccn, report: variables.agency_report,
    reportPath: variables.report_path, ref: reportPathClaims(variables.report_path).ref, key, now });
}
