import { accounts, intelPaidSources, platformNames, properties } from './inventory.mjs';

const week = 7;
const shift = (day, days) => new Date(Date.parse(day + 'T12:00Z') + days * 86400000).toISOString().slice(0, 10);
const count = value => Number.isFinite(value) && value >= 0 ? value : null;
const hasRows = report => ['Reported', 'Partial read'].includes(report?.state);
const currentRows = report => hasRows(report) ? report.rows : [];
const stateOf = report => report?.state === 'Reported' && /top \d+|sampled|withhold|grouped some|omitted/i.test(report.detail ?? '')
  ? 'Partial read' : report?.state ?? 'Unavailable';

function columnTotal(rows, index) {
  const values = rows.map(row => count(row[index]));
  return values.length && values.every(value => value !== null) ? values.reduce((a, b) => a + b, 0) : null;
}

function byDate(report) {
  const dates = new Map();
  const index = report?.columns.indexOf('Date');
  for (const row of currentRows(report)) {
    const date = row[index];
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < report.since || date > report.until) continue;
    // A daily report should have one row per date. Ambiguous duplicates cannot establish a measurement.
    dates.set(date, dates.has(date) ? null : row);
  }
  return dates;
}

function weekTotal(dates, index, period) {
  const values = [...dates].filter(([date]) => date >= period.since && date <= period.until)
    .map(([, row]) => count(row?.[index])).filter(value => value !== null);
  return {value:values.length ? values.reduce((a, b) => a + b, 0) : null,days:values.length};
}

function weekly(reports, inventory, labels, through) {
  if (!through) return null;
  const current = {since:shift(through, 1 - week),until:through};
  const previous = {since:shift(through, 1 - 2 * week),until:shift(through, -week)};
  return {current,previous,properties:Object.entries(inventory).map(([account,brand]) => {
    const report = reports.find(item => item.account === account);
    const state = stateOf(report);
    const dates = byDate(report);
    const metrics = labels.map(label => {
      const index = report?.columns.indexOf(label);
      const now = weekTotal(dates, index, current), prior = weekTotal(dates, index, previous);
      const comparable = state === 'Reported' && now.days === week && prior.days === week;
      return {label,current:now,previous:prior,change:comparable ? now.value - prior.value : null};
    });
    const last = [...dates].filter(([, row]) => labels.some(label => count(row?.[report.columns.indexOf(label)]) !== null))
      .map(([date]) => date).sort().at(-1) ?? null;
    return {account,brand,reportId:report?.id ?? null,state,last,metrics,note:report?.detail ?? null};
  })};
}

function latestSearchDate(reports) {
  return reports.flatMap(report => [...byDate(report)]
    .filter(([, row]) => ['Clicks','Impressions'].some(label => count(row?.[report.columns.indexOf(label)]) !== null))
    .map(([date]) => date)).sort().at(-1) ?? null;
}

function intelAcquisition(events, hub) {
  const eventState = stateOf(events);
  const analytics = ['generate_lead','sign_up'].map(event => {
    const matches = currentRows(events).filter(row => row[events.columns.indexOf('Event')] === event);
    const row = matches.length === 1 ? matches[0] : null;
    const state = !row && eventState === 'Reported' ? 'No event row' : eventState;
    return {event,raw:count(row?.[events?.columns.indexOf('Raw events')]),
      keyEvents:count(row?.[events?.columns.indexOf('Key events')]),state};
  });
  const records = ['county_report','demo_request','trial_signup','Live billing trial'].map(kind => {
    const rows = currentRows(hub).filter(row => row[hub.columns.indexOf('Record')] === kind);
    const classification = hub?.columns.indexOf('Classification') ?? -1;
    const amount = hub?.columns.indexOf('Count') ?? -1;
    function classified(category) {
      if (hub?.state !== 'Reported' || classification < 0 || amount < 0) return null;
      const matching = rows.filter(row => row[classification] === category);
      // The Hub aggregate groups all matching records by date, kind and classification.
      // An absent group inside a completed aggregate is a count of zero.
      return matching.length ? columnTotal(matching, amount) : 0;
    }
    return {kind,external:classified('External candidate'),internal:classified('Internal or QA'),
      test:kind === 'Live billing trial' ? null : classified('Test'),unclassified:classified('Unclassified')};
  });
  return {eventReport:events?.id ?? null,eventNote:events?.detail ?? null,hubReport:hub?.id ?? null,hubState:hub?.state ?? 'Unavailable',analytics,records};
}

const paidSources = {
  AW:{clicks:'Clicks',conversions:['Primary conversions','All conversions']},
  AC:{clicks:'Clicks',conversions:['Platform conversions']},
  LIA:{clicks:'Clicks',conversions:['Website conversions','Lead-form leads']},
  FA:{clicks:'Link clicks',conversions:['Website pixel leads']},
};

function paidOverview(reports) {
  return Object.entries(paidSources).flatMap(([source, {clicks,conversions}]) => Object.entries(accounts[source]).map(([account,brand]) => {
    const name = source === 'FA' ? 'Campaign delivery by category' : 'Campaign delivery and conversions';
    const report = reports.find(item => item.account === account && item.platform === platformNames[source] && item.name === name);
    const rows = currentRows(report);
    const careMetric = source !== 'FA' ? rows : rows.filter(row => row[report.columns.indexOf('Category')] === 'CareMetric');
    const groups = new Map();
    for (const row of careMetric) {
      const unit = row[report.columns.indexOf('Currency')];
      const currency = typeof unit === 'string' && /^[A-Z]{3}$/.test(unit) ? unit : null;
      const items = groups.get(currency) ?? [];
      items.push(row);
      groups.set(currency,items);
    }
    const totals = [...groups].map(([currency,items]) => {
      const sum = field => columnTotal(items, report.columns.indexOf(field));
      return {currency,spend:currency ? sum('Spend') : null,impressions:sum('Impressions'),
        clicks:sum(clicks),conversions:conversions.map(label => ({label,value:sum(label)}))};
    });
    const state = rows.length && !careMetric.length ? 'No CareMetric campaign rows' : report?.state ?? 'Unavailable';
    return {platform:platformNames[source],brand,account,clicksLabel:clicks,state,reportId:report?.id ?? null,totals};
  }));
}

function paidSessions(report) {
  const sourceIndex = report?.columns.indexOf('Session source / medium');
  const campaignIndex = report?.columns.indexOf('Session campaign');
  const sessionsIndex = report?.columns.indexOf('Sessions');
  const rows = currentRows(report).filter(row => intelPaidSources.includes(row[sourceIndex])).map(row => ({
    source:row[sourceIndex],campaign:row[campaignIndex] ?? null,sessions:count(row[sessionsIndex]),
  })).sort((a, b) => (b.sessions ?? -1) - (a.sessions ?? -1));
  return {state:stateOf(report),note:report?.detail ?? null,reportId:report?.id ?? null,rows};
}

export function marketingOverview(receipt, entries) {
  const period = receipt?.report.performance;
  if (!period) return null;
  // Detailed reports share a window. The seven-day checks can also supply direct links to landing-page receipts.
  const detail = entries.slice(receipt.report.reports?.length ?? 0);
  const traffic = detail.filter(item => item.platform === platformNames.GAWA && item.name === 'Daily audience');
  const search = detail.filter(item => item.platform === platformNames.GW && item.name === 'Web search by date');
  const events = detail.find(item => item.account === properties.Intel && item.name === 'Events and key events');
  const sessionCampaigns = detail.find(item => item.account === properties.Intel && item.name === 'Source, medium and campaign');
  const hub = detail.find(item => item.name === 'Requests and live billing trials');
  const googleAds = entries.filter(item => item.platform === platformNames.AW && item.account === '3021386768');
  const leadActions = googleAds.find(item => item.name === 'Intel lead actions by conversion date');
  const leadSettings = googleAds.find(item => item.name === 'Google Ads conversion settings');
  const landing = entries.filter(item => item.platform === platformNames.SITE).flatMap(report =>
    currentRows(report).map(([destination,status,http,final]) => ({destination,status,http,final,reportId:report.id})));
  const access = new Map();
  for (const report of detail) {
    if (!['Not configured','Read failed','Partial read'].includes(report.state)) continue;
    const key = report.platform + '/' + report.account;
    const item = access.get(key) ?? {platform:report.platform,account:report.account,brand:report.brand,reports:[]};
    item.reports.push({id:report.id,name:report.name,state:report.state});
    access.set(key,item);
  }
  const {since,until} = period;
  const activeProperties = Object.fromEntries(Object.entries(accounts.GAWA).filter(([account]) => account !== properties['Historical AI']));
  return {since,until,capturedAt:new Date(receipt.completed_at).toISOString(),
    traffic:weekly(traffic,activeProperties,['Sessions'],until),
    search:weekly(search,accounts.GW,['Clicks','Impressions'],latestSearchDate(search)),
    acquisition:intelAcquisition(events,hub),paid:paidOverview(detail),paidSessions:paidSessions(sessionCampaigns),
    googleAdsLeads:{actions:leadActions?.id ?? null,settings:leadSettings?.id ?? null},
    landing,access:[...access.values()]};
}
