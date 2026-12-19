import { collectCoverage } from './coverage.mjs';
import { marketingExplorer } from './explorer.mjs';
import { intelLeadActionIds } from '../agents/ads/google.mjs';

const interval = 6 * 3600000;
const collectorVersion = 8;
const lockId = 149422935;
export function issuesFor(reports, until, previousIssues = []) {
  const issues = [];
  for (const r of reports) {
    const label = r.name + ' (' + r.account + ')';
    if (['Read failed','Partial read','Not configured','Delivery unavailable'].includes(r.state)) {
      const accessIssue = r.state === 'Partial read' ? 'Read failed' : r.state;
      issues.push(label + ': ' + accessIssue);
      for (const issue of previousIssues) {
        if (issue.startsWith(label + ': ') && !['Read failed','Not configured','Delivery unavailable'].includes(issue.slice(label.length + 2)))
          issues.push(issue);
      }
    }
    if (r.name.endsWith('GA4 sessions') && r.state === 'No rows' && r.account !== '519325745') issues.push(label + ': no session rows this week');
    if (r.name === 'Intel GA4 sessions') {
      const daily = new Map(r.rows.filter(([,sessions]) => Number.isFinite(sessions)));
      const prefix = label + ': two missing mature days beginning ';
      const previousGap = previousIssues.find(issue => issue.startsWith(prefix));
      // A read failure or a moving window can hide the original evidence. Close the gap only after observing another dated measurement.
      if (previousGap && ![...daily.keys()].some(day => day >= previousGap.slice(prefix.length))) issues.push(previousGap);
      const date = n => new Date(Date.parse(until + 'T12:00Z') - n * 86400000).toISOString().slice(0,10);
      for (const age of [1,2]) {
        if (!daily.has(date(age)) && !daily.has(date(age+1)) && [age+2,age+3,age+4].every(n => daily.get(date(n)) > 0)) {
          issues.push(prefix + date(age+1));
        }
      }
    }
    if (r.name === 'LinkedIn renewal') {
      for (const [connection, until, days] of r.rows) {
        if (days <= 30) issues.push(label + ': ' + connection + ' renewal ends ' + until + '; choose Connect LinkedIn in Settings → Social media');
      }
    }
    if (r.name === 'Google Ads campaign conversion coverage') {
      for (const [campaign,currency,spend,clicks,conversions] of r.rows) {
        if (conversions === 0 && (clicks >= 20 || (currency === 'USD' && spend >= 25))) issues.push(label + ': campaign ' + campaign + ' has spend or clicks without conversions');
      }
    }
    if (r.name === 'Google Ads ad group conversion coverage') {
      for (const [, adGroup, status, currency, spend, clicks, conversions] of r.rows) {
        if (status === 'ENABLED' && conversions === 0 && (clicks >= 15 || (currency === 'USD' && spend >= 25)))
          issues.push(label + ': ad group ' + adGroup + ' has spend or clicks without conversions over four weeks');
      }
    }
    if (r.name === 'Google Ads search terms without conversions' && r.rows.some(([, , currency, spend]) => currency === 'USD' && spend >= 10)) {
      issues.push(label + ': searches that cost $10 or more without a conversion over four weeks; review them and add negative keywords');
    }
    if (r.name === 'Intel GA4 sessions by country' && r.state === 'Reported') {
      const total = r.rows.reduce((sum, [, sessions]) => sum + (sessions ?? 0), 0);
      const abroad = r.rows.filter(([country]) => country !== 'United States').reduce((sum, [, sessions]) => sum + (sessions ?? 0), 0);
      if (total >= 50 && abroad / total >= 0.3) issues.push(label + ': 30% or more of sessions from outside the United States; check the bot and internal traffic filters');
    }
    if (r.name === 'Intel trial funnel') {
      const step = new Map(r.state === 'Reported' || r.state === 'Partial read' ? r.rows : []);
      const [clicks, opened, started, trials] = ['Trial button clicks (GA4)', 'Sign-up form opened (Intel)', 'Sign-up form started (Intel)',
        'Live billing trials (Hub)'].map(key => step.get(key));
      // Each finding is judged only on counts that were measured. One whose counts couldn't be read (a failed or not yet whole week)
      // stays as it was, so it closes only when a measurement shows the funnel recovered.
      const findings = [
        ['Intel trial funnel: people started the sign-up form this week with no live trial; check sign-up errors', [started, trials],
          () => trials === 0 && started > 0],
        ['Intel trial funnel: the sign-up form was opened this week with no live trial', [opened, started, trials],
          () => trials === 0 && opened > 0 && !(started > 0)],
        ['Intel trial funnel: trial buttons were clicked this week but the sign-up form was never counted as opened', [clicks, opened],
          () => clicks > 0 && opened === 0],
      ];
      for (const [text, inputs, raised] of findings) {
        if (inputs.every(Number.isFinite)) { if (raised()) issues.push(text); }
        else if (previousIssues.includes(text)) issues.push(text);
      }
    }
    if (r.name === 'Google Ads conversion settings' && r.state === 'Reported') {
      const {hub,ga4} = intelLeadActionIds;
      const expectations = new Map([['Auto-tagging','On'],[hub + ' status','ENABLED'],[hub + ' included','Yes']]);
      for (const [key,value] of r.rows) {
        if (expectations.has(key) && value !== expectations.get(key)) issues.push(label + ': ' + key + ' = ' + (value ?? 'unknown'));
      }
      const settings = new Map(r.rows);
      if (settings.get(hub + ' primary') === 'No' && settings.get(hub + ' included') === 'Yes') {
        issues.push(label + ': ' + hub + ' primary = No');
      }
      if (settings.get(ga4 + ' primary') === 'Yes' || settings.get(ga4 + ' included') === 'Yes') {
        issues.push(label + ': ' + ga4 + ' can count as an additional primary lead');
      }
    }
    if (r.columns.includes('Check')) {
      for (const row of r.rows) if (row[1] !== 'Passed') issues.push(label + ': ' + row[0] + ' - ' + row[1]);
    }
  }
  const facts = reports.find(r => r.name === 'Intel Hub acquisition');
  const signup = reports.find(r => r.name === 'Intel sign_up');
  if (facts?.state === 'Reported' && ['Reported','No rows'].includes(signup?.state)) {
    const mature = new Date(Date.parse(until + 'T12:00Z') - 2 * 86400000).toISOString().slice(0,10);
    for (const [day,kind,category,count] of facts.rows) {
      if (kind === 'Live billing trial' && category !== 'Internal or QA' && count > 0 && day <= mature &&
          !signup.rows.some(row => row[0] === day && row[3] > 0)) {
        issues.push('Intel: live trial on ' + day + ' without a same-day GA4 signup; review consent and timing');
      }
    }
  }
  return [...new Set(issues)].sort();
}
export function reportingWorker({ pool, options, collect = collectCoverage, now = Date.now, log = console.warn }) {
  let busy = false;
  async function latest() {
    const result = await pool.query("select report - 'performance' as report from private.marketing_reporting_runs order by slot desc, attempt desc limit 1");
    return result.rows[0]?.report ?? null;
  }
  async function tick({ requested = false } = {}) {
    if (busy) return 'busy';
    busy = true;
    let client, locked = false, discard = false;
    try {
      client = await pool.connect();
      const slot = Math.floor(now() / interval);
      locked = (await client.query('select pg_try_advisory_lock($1) as locked',[lockId])).rows[0].locked;
      if (!locked) return 'busy';
      const previous = (await client.query('select slot,attempt,completed_at,report from private.marketing_reporting_runs order by slot desc, attempt desc limit 1')).rows[0];
      if (previous && Number(previous.slot) > slot) return 'recent';
      if (previous && Number(previous.slot) === slot && (previous.report.version ?? 1) >= collectorVersion) {
        if (!requested || now() - new Date(previous.completed_at).getTime() < 10 * 60_000) return 'recent';
        if (Number(previous.attempt) >= 3) return 'limit';
      }
      const attempt = previous && Number(previous.slot) === slot ? Number(previous.attempt ?? 1) + 1 : 1;
      const facts = async (from,to) => (await client.query(
        'select day::text,record_kind,category,quantity::text from private.marketing_acquisition_counts($1,$2)',[from,to])).rows
        .map(r=>[r.day,r.record_kind,r.category,Number(r.quantity)]);
      const snapshot = await collect({...options(),facts,now:new Date(now())});
      snapshot.version = collectorVersion;
      const prior = previous?.report?.issues ?? [];
      snapshot.issues = issuesFor(snapshot.reports,snapshot.until,prior);
      snapshot.opened = snapshot.issues.filter(v=>!prior.includes(v));
      snapshot.resolved = prior.filter(v=>!snapshot.issues.includes(v));
      await client.query('insert into private.marketing_reporting_runs(slot,report,attempt) values($1,$2,$3) on conflict do nothing',[slot,JSON.stringify(snapshot),attempt]);
      await client.query('delete from private.marketing_reporting_runs where slot < $1',[slot-360]);
      return 'collected';
    } catch (error) {
      log(error?.code === '42P01' ? 'Marketing reporting migration pending.' : 'Marketing reporting collection failed.');
      return 'failed';
    } finally {
      if (locked) try { await client.query('select pg_advisory_unlock($1)',[lockId]); } catch { discard = true; }
      client?.release(discard);
      busy = false;
    }
  }
  return {tick,latest,...marketingExplorer(pool)};
}
