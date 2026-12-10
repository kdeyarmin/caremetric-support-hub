import { easternDate, easternMidnight } from '../accounts/week.mjs';

const product = 'caremetric-intel';
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const dateBefore = date => {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
};

/** Complete Eastern calendar days also fit GA4's date-only API; a 5 PM boundary would overlap its date ranges. */
export function launchWindow(now) {
  const end = easternDate(now), start = dateBefore(end);
  return { before: easternMidnight(dateBefore(start)), since: easternMidnight(start), until: easternMidnight(end) };
}

const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const validPeriod = (facts, since, until) => facts && instant(facts.since) === since.getTime() && instant(facts.until) === until.getTime();
const productFacts = facts => Array.isArray(facts?.products) ? facts.products.find(row => row?.product === product) : null;
const beside = (current, previous) => `${current ?? 'Unavailable'} (previous day ${previous ?? 'unavailable'})`;

/** Instantly's day: the Eastern dates of the reported day and the day before, inclusive (YYYY-MM-DD), as Instantly's analytics takes them. */
export function instantlyDays(window) {
  return { current: easternDate(window.since), previous: easternDate(window.before) };
}

const instantlyFigure = (day, name) => (day && typeof day === 'object' ? count(day[name]) : null);

/**
 * Only established aggregate facts are formatted. Missing sources, fields and prospective coverage remain unknown.
 * `instantly` is { current, previous }, each { sent, replies, bounced } or null when it could not be read; leave it out when this server
 * has no Instantly key, and the Instantly lines are left out with it.
 */
export function composeLaunchMetrics({ current = null, previous = null, visitors = null, verifiedLifecycle = false, instantly = undefined, window }) {
  const periods = [validPeriod(current, window.since, window.until) ? current : null,
    validPeriod(previous, window.before, window.since) ? previous : null];
  const rowsFor = periods.map(productFacts);
  const instantlyPair = name => [instantlyFigure(instantly?.current, name), instantlyFigure(instantly?.previous, name)];
  const pair = name => rowsFor.map(row => count(row?.[name]));
  const lifecyclePair = name => periods.map((period, index) => {
    const start = instant(period?.lifecycleStartedAt);
    return verifiedLifecycle && start !== null && start <= [window.since, window.before][index].getTime()
      ? count(rowsFor[index]?.[name]) : null;
  });
  const source = visitors?.products?.[product];
  const states = ['read', 'partial'];
  const readable = states.includes(source?.state) && states.includes(visitors?.state);
  const seen = readable ? [count(source.visitors), count(source.previous)] : [null, null];
  const google = visitors?.sources?.[product] === 'google_analytics' || source?.metric === 'active_users';
  const native = !google && (visitors?.metric === 'anonymous_sessions' || source?.metric === 'anonymous_sessions');
  // An unknown metric must not be relabeled as visits or people.
  const visitorValues = native || google ? seen : [null, null];
  const rows = [
    [native ? 'Website visits (anonymous tab sessions)' : google ? 'Website audience (GA4 active users)' : 'Website visits',
      source?.state === 'not_configured' || visitors?.state === 'not_configured' ? 'Not connected' : beside(...visitorValues)],
    ['Trial signup forms', beside(...pair('trialStarts'))],
    ['Verified trial starts', beside(...lifecyclePair('verifiedTrialStarts'))],
    ['Recorded first-value activations', beside(...pair('activated'))],
    ['New paying customers (verified)', beside(...lifecyclePair('verifiedPaid'))],
    ['County reports requested', beside(...pair('countyReports'))],
    ...(instantly === undefined ? [] : [
      ['Instantly emails sent', beside(...instantlyPair('sent'))],
      ['Instantly replies (people)', beside(...instantlyPair('replies'))],
      ['Instantly bounces', beside(...instantlyPair('bounced'))],
    ]),
    ['Hub email delivered / replies', `${beside(...pair('delivered'))} delivered; ${beside(...pair('replies'))} replies`],
    ['Hub email bounces / complaints', `${beside(...pair('bounces'))} bounces; ${beside(...pair('complaints'))} complaints`],
  ];
  const title = `CareMetric Intel launch metrics — ${easternDate(window.since)} (Eastern), compared with ${easternDate(window.before)}`;
  const notes = [
    'These figures cover the last completed calendar day. Team activity below covers the period since the last summary.',
    native ? 'Website visits count anonymous browser-tab sessions, not unique people.' : google ? 'Google Analytics counts active users, not sessions; recent figures may settle later.' : null,
    'Signup forms, verified trials and paid customers are separate measures. Paid customers require a first confirmed positive invoice payment; renewals are excluded.',
    instantly === undefined ? null
      : 'Cold email goes out through Instantly; Instantly counts its own calendar day, and its replies count people, automatic replies left out. Hub email is the Hub\'s own sending.',
    'Forms exclude test submissions; lifecycle and activity figures exclude known internal organizations. Unavailable means missing data or incomplete measurement coverage, not zero.',
  ].filter(Boolean);
  const periodState = index => ({
    facts: rowsFor[index] && ['trialStarts', 'activated', 'countyReports', 'delivered', 'replies', 'bounces', 'complaints'].every(name => pair(name)[index] !== null)
      ? 'read' : 'unavailable',
    lifecycle: ['verifiedTrialStarts', 'verifiedPaid'].every(name => lifecyclePair(name)[index] !== null) ? 'read' : 'unavailable',
  });
  const websiteState = source?.state === 'not_configured' || visitors?.state === 'not_configured' ? 'not_configured'
    : visitorValues.every(value => value !== null) ? 'read' : visitorValues.some(value => value !== null) ? 'partial' : 'unavailable';
  return { rows, notes, result: {
    since: window.since.toISOString(), until: window.until.toISOString(), previousSince: window.before.toISOString(),
    website: { metric: native ? 'anonymous_sessions' : google ? 'active_users' : null, state: websiteState },
    current: periodState(0), previous: periodState(1),
    instantly: instantly === undefined ? 'not_configured' : instantly?.current && instantly?.previous ? 'read'
      : instantly?.current || instantly?.previous ? 'partial' : 'unavailable',
  }, body: `${title}:\n${rows.map(([label, value]) => `- ${label}: ${value}`).join('\n')}\n${notes.join(' ')}`,
    blocks: [{ type: 'paragraph', text: title }, { type: 'details', rows }, ...notes.map(text => ({ type: 'paragraph', text }))] };
}
