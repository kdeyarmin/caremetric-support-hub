import { collectCoverage } from './coverage.mjs';

const interval = 6 * 3600000;
const lockId = 149422935;
export function issuesFor(reports, until, previousIssues = []) {
  const issues = [];
  for (const r of reports) {
    const label = r.name + ' (' + r.account + ')';
    if (['Read failed','Not configured','Delivery unavailable'].includes(r.state)) issues.push(label + ': ' + r.state);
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
    if (r.name === 'Google Ads campaign conversion coverage') {
      for (const [campaign,currency,spend,clicks,conversions] of r.rows) {
        if (conversions === 0 && (clicks >= 20 || (currency === 'USD' && spend >= 25))) issues.push(label + ': campaign ' + campaign + ' has spend or clicks without conversions');
      }
    }
    if (r.name === 'Google Ads conversion settings' && r.state === 'Reported') {
      for (const [key,value] of r.rows) {
        if ((key === 'Auto-tagging' && value !== 'On') || (key.endsWith('status') && value !== 'ENABLED') ||
          (key.endsWith('included') && value !== 'Yes')) issues.push(label + ': ' + key + ' = ' + (value ?? 'unknown'));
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
    const result = await pool.query('select report from private.marketing_reporting_runs order by slot desc limit 1');
    return result.rows[0]?.report ?? null;
  }
  async function tick() {
    if (busy) return;
    busy = true;
    let client, locked = false, discard = false;
    try {
      client = await pool.connect();
      const slot = Math.floor(now() / interval);
      locked = (await client.query('select pg_try_advisory_lock($1) as locked',[lockId])).rows[0].locked;
      if (!locked) return;
      const previous = (await client.query('select slot,report from private.marketing_reporting_runs order by slot desc limit 1')).rows[0];
      if (previous && Number(previous.slot) >= slot) return;
      const facts = async (from,to) => (await client.query(
        'select day::text,record_kind,category,quantity::text from private.marketing_acquisition_counts($1,$2)',[from,to])).rows
        .map(r=>[r.day,r.record_kind,r.category,Number(r.quantity)]);
      const snapshot = await collect({...options(),facts,now:new Date(now())});
      const prior = previous?.report?.issues ?? [];
      snapshot.issues = issuesFor(snapshot.reports,snapshot.until,prior);
      snapshot.opened = snapshot.issues.filter(v=>!prior.includes(v));
      snapshot.resolved = prior.filter(v=>!snapshot.issues.includes(v));
      await client.query('insert into private.marketing_reporting_runs(slot,report) values($1,$2) on conflict do nothing',[slot,JSON.stringify(snapshot)]);
      await client.query('delete from private.marketing_reporting_runs where slot < $1',[slot-360]);
    } catch (error) {
      log(error?.code === '42P01' ? 'Marketing reporting migration pending.' : 'Marketing reporting collection failed.');
    } finally {
      if (locked) try { await client.query('select pg_advisory_unlock($1)',[lockId]); } catch { discard = true; }
      client?.release(discard);
      busy = false;
    }
  }
  return {tick,latest};
}
