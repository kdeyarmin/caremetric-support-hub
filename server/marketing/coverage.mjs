import { googleAnalyticsReader } from '../agents/scorecard/google-analytics.mjs';
import { searchConsoleReader } from '../agents/seo/search-console.mjs';
import { googleAdsClient } from '../agents/ads/google.mjs';
import { metaCampaignCategory, metaClient } from '../agents/social/meta.mjs';
import { linkedinClient } from '../agents/social/linkedin.mjs';
import { easternMidnight } from '../agents/accounts/week.mjs';
import { analyticsWindow } from '../agents/analytics.mjs';
import { checkPage } from './pages.mjs';
import { microsoftAccessFromEnv, microsoftDelivery } from './microsoft.mjs';
import { reportFailure } from './report-failure.mjs';
import { properties, sites, organizations, pages, intelPaidSources } from './inventory.mjs';
import { addBreakdowns, bingTraffic } from './performance.mjs';
const shift = (day, n) => new Date(Date.parse(day + 'T12:00Z') + n * 86400000).toISOString().slice(0,10);
const displayDate = s => s.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
const pageColumns = ['Destination','Check','HTTP','Final page'];
const noAccess = () => { throw Object.assign(new Error('Not configured'), {code:'not_configured'}); };
export async function collectCoverage({ env, settings, social, google, facts, visitors = null, microsoft = null, linkedinRenewal = null, fetchImpl = fetch, now = new Date(), signal = AbortSignal.timeout(150000) }) {
  const {start:since,end} = analyticsWindow('7',now);
  const until = shift(end,-1);
  const performanceSince = shift(end,-28);
  const first = easternMidnight(since).getTime(), last = easternMidnight(end).getTime();
  const ga = googleAnalyticsReader({ credentials:env.HUB_SEARCH_CONSOLE_CREDENTIALS, fetchImpl });
  const search = searchConsoleReader({ credentials:env.HUB_SEARCH_CONSOLE_CREDENTIALS, sites:sites.join(','), fetchImpl });
  const checks = [];
  const add = (name, account, columns, run) => checks.push(async () => {
    try {
      const result = await run();
      const rows = Array.isArray(result) ? result : result?.rows;
      if (!Array.isArray(rows) || rows.some(row => !Array.isArray(row) || row.length !== columns.length ||
        row.some(v => v != null && typeof v !== 'string' && !Number.isFinite(v)))) throw new Error('Invalid report');
      if (result?.readError) return {name,account,columns,rows,state:'Partial read',
        detail:[reportFailure(result.readError).detail,result.detail].filter(Boolean).join(' · ')};
      return {name,account,columns,rows,state:rows.length ? 'Reported' : result?.withheld ? 'Withheld' : columns===pageColumns ? 'No eligible URLs' : 'No rows',
        ...(result?.detail ? {detail:result.detail} : {})};
    } catch (error) {
      return {name,account,columns,rows:[],...reportFailure(error)};
    }
  });
  for (const [name,id] of Object.entries(properties)) {
    add(name + ' GA4 sessions',id,['Date','Sessions'],async () => {
      const rows = await ga.dailyReport(id,since,until,['date'],['sessions'],signal);
      return rows.map(([d,n]) => [displayDate(d),n]).sort();
    });
  }
  for (const event of ['generate_lead','sign_up']) {
    add('Intel ' + event,properties.Intel,['Date','Source / medium','Campaign','Raw events','Key events'], async () => {
      const rows = await ga.dailyReport(properties.Intel,since,until,['date','sessionSourceMedium','sessionCampaignName'],['eventCount','keyEvents'],signal,
        { filter:{fieldName:'eventName',stringFilter:{matchType:'EXACT',value:event}} });
      return rows.map(([d,...rest]) => [displayDate(d),...rest]).sort();
    });
  }
  add('Intel paid sessions',properties.Intel,['Source / medium','Campaign','Sessions'],() => ga.dailyReport(properties.Intel,since,until,
    ['sessionSourceMedium','sessionCampaignName'],['sessions'],signal,{filter:{fieldName:'sessionSourceMedium',
      inListFilter:{values:intelPaidSources}}}));
  add('Intel Hub acquisition','caremetric-intel',['Date','Record','Classification','Count'],facts.bind(null,since,end));
  // Where the week's traffic came from by country: automated browsers that hide what they are show up as foreign sessions that do
  // nothing (owner review, 2026-12-18: about a third of a month's GA4 users).
  add('Intel GA4 sessions by country',properties.Intel,['Country','Sessions','Engaged sessions'],async () =>
    // Every country GA4 returns (up to its 1,000 rows), never a top few: the share from abroad is worked out from all of them.
    (await ga.dailyReport(properties.Intel,since,until,['country'],['sessions','engagedSessions'],signal))
      .sort((a,b) => (b[1] ?? 0) - (a[1] ?? 0)));
  // The trial funnel, end to end (owner review, 2026-12-18: a month without a trial, and no way to see where people stopped). The
  // sign-up form has a password field, so GA4 never sees it; Intel counts its two steps itself (docs: Intel WEBSITE_SESSION_METRICS.md).
  let signupRead;
  const signupSteps = () => (signupRead ??= (async () => {
    if (!visitors?.configured || typeof visitors.read !== 'function') return { state:'not_configured' };
    const answer = await visitors.read({ before:easternMidnight(shift(since,-7)), since:easternMidnight(since), until:easternMidnight(end), signal });
    const intel = answer?.products?.['caremetric-intel'];
    return { state:intel?.state ?? 'unavailable', signup:intel?.signup ?? null, error:answer?.error ?? null };
  })().catch(error => ({ state:'unavailable', signup:null, error:String(error?.code ?? 'failed') })));
  add('Intel trial funnel','caremetric-intel',['Step','Count'],async () => {
    let clicks = null, readError = null;
    try {
      const rows = await ga.dailyReport(properties.Intel,since,until,['date'],['eventCount'],signal,
        { filter:{fieldName:'eventName',stringFilter:{matchType:'EXACT',value:'trial_cta_click'}} });
      clicks = rows.reduce((sum,[,n]) => sum + (n ?? 0),0);
    } catch (error) { clicks = null; readError = error; }
    const steps = await signupSteps();
    // Intel not answering (or not set up) is a partial read, so a finding it raised is kept rather than closed unmeasured. A week Intel
    // hasn't counted whole is not a failure: its counts are blank and the findings that need them wait (issuesFor).
    if (!readError && (steps.error || steps.state === 'not_configured'))
      readError = Object.assign(new Error('Intel sign-up steps unavailable'),{code:steps.state === 'not_configured' ? 'not_configured' : 'unavailable'});
    const trials = (await facts(since,end)).filter(([,kind,category]) => kind === 'Live billing trial' && category !== 'Internal or QA')
      .reduce((sum,[,,,count]) => sum + count,0);
    const missing = [clicks === null ? 'GA4 trial button clicks' : null,
      steps.signup?.opened == null ? 'Intel sign-up steps (' + (steps.error ?? steps.state) + ')' : null].filter(Boolean);
    return { rows:[['Trial button clicks (GA4)',clicks],['Sign-up form opened (Intel)',steps.signup?.opened ?? null],
      ['Sign-up form started (Intel)',steps.signup?.started ?? null],['Live billing trials (Hub)',trials]],
      ...(missing.length ? { detail:'Not read: ' + missing.join(', ') + '.' } : {}), ...(readError ? { readError } : {}) };
  });
  add('Intel sign-up form by link','caremetric-intel',['Link tag','Form opened','Started typing'],async () =>
    ((await signupSteps()).signup?.campaigns ?? []).map(row => [row.campaign,row.page,row.form]));
  add('Hub GA4 setting',properties.Intel,['Configured property','Check'],async () => {
    const value = String(settings('analytics.google_intel_property') ?? '').replace(/^properties\//,'');
    return [[/^\d+$/.test(value) ? value : null,value === properties.Intel ? 'Passed' : 'Failed']];
  });
  for (const site of sites) add('Google Search Console',site,['Final date','Clicks','Impressions'],async () =>
    (await search.daily(site,since,until,signal)).map(row => [row.keys[0],row.clicks,row.impressions]));
  let bingRead;
  const bing = () => (bingRead ??= bingTraffic(env.HUB_BING_WEBMASTER_API_KEY,sites[0],performanceSince,until,signal,fetchImpl));
  add('Bing Webmaster',sites[0],['Date','Clicks','Impressions'],async () => (await bing()).filter(([day]) => day >= since));
  add('Historical AI redirects','caremetricai.com', pageColumns, () => Promise.all(['https://caremetricai.com/','https://www.caremetricai.com/']
    .map(url => checkPage(url,AbortSignal.any([signal,AbortSignal.timeout(15000)]),fetchImpl,'caremetricadvisors.com'))));
  add('Intel public landing pages','www.caremetricintel.com',pageColumns,() => Promise.all(
    ['/county-report','/compare','/start'].map(path => checkPage('https://www.caremetricintel.com' + path,
      AbortSignal.any([signal,AbortSignal.timeout(15000)]),fetchImpl,'www.caremetricintel.com'))));
  const destinations = new Map();
  const campaigns = new Map();
  function remember(key,urls) { destinations.set(key,urls); }
  function paidRows(key,account,rows) {
    const totals = new Map(),urls = [];
    for (const row of rows) {
      if (String(row.account) !== account || !/^\d{4}-\d\d-\d\d$/.test(row.date) || row.date < since || row.date > until ||
        !/^[A-Z]{3}$/.test(row.currency) || [row.spend,row.clicks,row.impressions,row.conversions].some(n => !Number.isFinite(n) || n < 0)) throw new Error('Invalid delivery');
      if (key === 'Google Ads') {
        const id = row.campaign + ' (' + row.currency + ')';
        const campaign = campaigns.get(id) ?? [id,row.currency,0,0,0];
        campaign[2] += row.spend; campaign[3] += row.clicks; campaign[4] += row.conversions;
        campaigns.set(id,campaign);
      }
      const k = row.date + row.currency;
      const sum = totals.get(k) ?? [row.date,row.currency,0,0,0,0];
      [row.spend,row.impressions,row.clicks,row.conversions].forEach((n,i) => sum[i+2] += n);
      totals.set(k,sum);
      if (row.impressions > 0) urls.push(...(row.urls.length ? row.urls : [null]));
    }
    remember(key,urls);
    return [...totals.values()].sort().map(([date,currency,cost,...rest]) => [date,currency,Number(cost.toFixed(4)),...rest]);
  }
  const adColumns = ['Date','Currency','Spend','Impressions','Clicks'];
  add('Google Ads','3021386768',[...adColumns,'Primary conversions'],async () => {
    if (google.customerId !== '3021386768') noAccess();
    return paidRows('Google Ads','3021386768',await googleAdsClient(google).deliveredAds({since,until},signal));
  });
  add('Google Ads conversion settings','3021386768',['Setting','Value'],async () => {
    if (google.customerId !== '3021386768') noAccess();
    return googleAdsClient(google).conversionSettings(signal);
  });
  // Spend that buys nothing, over four weeks (owner review, 2026-12-18: an ad group spent $31 on searches such as "cerner market share").
  add('Google Ads ad group conversion coverage','3021386768',['Campaign','Ad group','Status','Currency','Spend','Clicks','Primary conversions'],async () => {
    if (google.customerId !== '3021386768') noAccess();
    return (await googleAdsClient(google).adGroupPerformance(performanceSince,until,signal)).sort((a,b) => (b[4] ?? 0) - (a[4] ?? 0));
  });
  add('Google Ads search terms without conversions','3021386768',['Search term','Ad group','Currency','Spend','Clicks'],async () => {
    if (google.customerId !== '3021386768') noAccess();
    return googleAdsClient(google).searchTermsWithoutConversions(performanceSince,until,signal);
  });
  // When each LinkedIn renewal token runs out, as Connect LinkedIn recorded it (owner, 2026-12-18): LinkedIn allows a year, so the
  // issues below warn a month ahead. No rows until a connection has been made with the button.
  if (linkedinRenewal) add('LinkedIn renewal','linkedin',['Connection','Renews until','Days left'],() => {
    const dates = linkedinRenewal() ?? {};
    return [['Company Page',dates.page],['Advertising',dates.ads]].filter(([,date]) => typeof date === 'string' && Number.isFinite(Date.parse(date)))
      .map(([name,date]) => [name,new Date(date).toISOString().slice(0,10),Math.floor((Date.parse(date) - now.getTime()) / 86400000)]);
  });
  add('Microsoft Ads','189422935',[...adColumns,'Platform conversions'],async () => paidRows('Microsoft Ads','189422935',await microsoftDelivery(microsoft ?? microsoftAccessFromEnv(env),since,until,AbortSignal.any([signal,AbortSignal.timeout(90000)]),fetchImpl)));
  for (const [name,id] of Object.entries(organizations)) {
    const client = linkedinClient({...social.linkedin,paidIdentity:null,organizationId:id, fetchImpl});
    add(name + ' LinkedIn videos',id,['Post ID','Media ID','Published','Video views'],() => client.publishedVideos(first,last,signal));
    add(name + ' LinkedIn page',id,['Date (UTC)','Organic share impressions','Organic share clicks'],() =>
      client.pageStatistics(Date.parse(since + 'T00:00Z'),Date.parse(end + 'T00:00Z'),signal,
        env['HUB_REPORTING_LINKEDIN_TOKEN_' + id] || env.HUB_REPORTING_LINKEDIN_TOKEN));
  }
  for (const [name,id] of Object.entries(pages)) {
    const client = metaClient({...social.meta,pageId:id,fetchImpl,reportingPageToken:env['HUB_REPORTING_META_PAGE_TOKEN_' + id]});
    add(name + ' Facebook posts',id,['Post ID','Published','Post views'],() => client.facebookPosts(first/1000,last/1000,signal));
    add(name + ' Facebook page',id,['Period ending','Page visits'],() => client.pageVisits(first/1000,last/1000,signal));
  }
  const ig = metaClient({...social.meta,pageId:pages.Advisors,instagramId:'17841480097789214',fetchImpl,
    reportingPageToken:env['HUB_REPORTING_META_PAGE_TOKEN_' + pages.Advisors]});
  add('Advisors Instagram reach','17841480097789214',['Unique accounts that saw content, including paid and organic'],() => ig.instagramReach(first/1000,last/1000,signal));
  add('Advisors Instagram media','17841480097789214',['Media ID','Published','Views'],() => ig.instagramMedia(first/1000,last/1000,signal));
  const adMeta = metaClient({...social.meta,adAccountId:'1184381443678342'});
  add('Meta Ads','act_1184381443678342',['Date','Campaign','Category','Currency','Spend','Impressions','Link clicks','Pixel leads'],() => adMeta.marketingCampaigns(since,until,signal));
  add('Meta delivered destinations','act_1184381443678342',pageColumns,async () => {
    const delivery = await adMeta.adsOverview({now:easternMidnight(end),signal,requireComplete:true});
    const adSets = new Map(delivery.adsets.map(set => [set.id, metaCampaignCategory(set.campaign)]));
    const ads = new Map(delivery.ads.map(ad => [ad.id, ad]));
    const destinations = [];
    for (const row of delivery.current) {
      const ad = ads.get(row.adId);
      if (row.impressions > 0 && adSets.get(ad?.adsetId) === 'CareMetric') destinations.push(ad.landingPage);
    }
    return probe(destinations);
  });
  for (const [id,brand] of [['561614589','Intel'],['559389115','CareBase'],['561678365','CareBase']]) {
    const client = linkedinClient({...social.linkedin,paidIdentity:null,adAccountId:id});
    add(brand + ' LinkedIn Ads',id,['Date','Currency','Spend','Impressions','Clicks','Website conversions'],() => client.paidCoverage(since,until,signal));
    add('LinkedIn delivered destinations',id,pageColumns,async () => {
      const result = await client.adsOverview({now:easternMidnight(end),signal,requireComplete:true});
      return probe(result.current.filter(row => row.impressions>0).map(row => result.ads.find(ad=>ad.id===row.adId)?.landingPage));
    });
  }
  async function probe(urls) {
    const result = [];
    for (const url of new Set(urls)) {
      if (signal.aborted || result.length >= 100) {result.push(['Remaining destinations','Incomplete',null,null]);break;}
      result.push(url ? await checkPage(url,AbortSignal.any([signal,AbortSignal.timeout(15000)]),fetchImpl) : ['Missing destination','Unavailable',null,null]);
    }
    return result;
  }
  const healthCount = checks.length;
  const platforms = [];
  addBreakdowns({ga, search, bing, social, google, env, microsoft, facts, since:performanceSince, until, end, fetchImpl, signal,
    add:(platform,name,account,columns,read) => { platforms.push(platform); add(name,account,columns,read); }});
  // Keep source health and its landing-page probes independent of slower detailed reports.
  async function run(tasks, concurrency) {
    const results = new Array(tasks.length);
    let next = 0;
    async function consume() {
      while (next < tasks.length) {
        const index = next++;
        results[index] = await tasks[index]();
      }
    }
    await Promise.all(Array.from({length:Math.min(concurrency,tasks.length)}, consume));
    return results;
  }
  const details = run(checks.splice(healthCount),3);
  const rows = await run(checks,6);
  for (const [key,account] of [['Google Ads','3021386768'],['Microsoft Ads','189422935']]) {
    const urls = destinations.get(key);
    rows.push({name:key+' landing pages',account,columns:pageColumns,rows:urls ? await probe(urls) : [],
      state:!urls ? 'Delivery unavailable' : urls.length ? 'Reported' : 'No eligible URLs'});
  }
  rows.push({name:'Google Ads campaign conversion coverage',account:'3021386768',columns:['Campaign','Currency','Spend','Clicks','Primary conversions'],
    rows:destinations.has('Google Ads') ? [...campaigns.values()] : [],
    detail:'The campaign threshold uses the Google Ads Conversions metric. See Intel lead actions by conversion date for All conversions.',
    state:!destinations.has('Google Ads') ? 'Delivery unavailable' : campaigns.size ? 'Reported' : 'No rows'});
  const performance = (await details).map((report,index) => ({...report,platform:platforms[index]}));
  return {since,until,checkedAt:new Date().toISOString(),reports:rows,performance:{since:performanceSince,until,reports:performance}};
}
