import { googleAnalyticsReader } from '../agents/scorecard/google-analytics.mjs';
import { searchConsoleReader } from '../agents/seo/search-console.mjs';
import { googleAdsClient } from '../agents/ads/google.mjs';
import { metaCampaignCategory, metaClient } from '../agents/social/meta.mjs';
import { linkedinClient } from '../agents/social/linkedin.mjs';
import { easternMidnight } from '../agents/accounts/week.mjs';
import { analyticsWindow } from '../agents/analytics.mjs';
import { checkPage } from './pages.mjs';
import { microsoftDelivery } from './microsoft.mjs';
import { reportFailure } from './report-failure.mjs';

const properties = { Intel:'564321623', Advisors:'564313870', CareBase:'564318607', 'Historical AI':'519325745' };
const sites = ['https://www.caremetricintel.com/','sc-domain:caremetricadvisors.com','sc-domain:cmcarebase.com','sc-domain:caremetricai.com'];
const organizations = { Intel:'147049306', Advisors:'111034576', Practice:'144098881', Breathe:'144119176', CareBase:'144120143' };
const pages = { Advisors:'921764454357420','Penn Home Health':'965649979963863','Penn Hospice':'858105510970282','Breeder Exchange':'876688485521294' };
const shift = (day, n) => new Date(Date.parse(day + 'T12:00Z') + n * 86400000).toISOString().slice(0,10);
const displayDate = s => s.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
const pageColumns = ['Destination','Check','HTTP','Final page'];
const noAccess = () => { throw Object.assign(new Error('Not configured'), {code:'not_configured'}); };
export async function collectCoverage({ env, settings, social, google, facts, fetchImpl = fetch, now = new Date(), signal = AbortSignal.timeout(150000) }) {
  const {start:since,end} = analyticsWindow('7',now);
  const until = shift(end,-1);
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
      if (result?.readError) return {name,account,columns,rows,state:'Partial read',detail:reportFailure(result.readError).detail};
      return {name,account,columns,rows,state:rows.length ? 'Reported' : columns===pageColumns ? 'No eligible URLs' : 'No rows'};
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
      inListFilter:{values:['google / cpc','bing / cpc','linkedin / paid','linkedin / paid-social','facebook / paid','facebook / cpc','instagram / paid']}}}));
  add('Intel Hub acquisition','caremetric-intel',['Date','Record','Classification','Count'],facts.bind(null,since,end));
  add('Hub GA4 setting',properties.Intel,['Configured property','Check'],async () => {
    const value = String(settings('analytics.google_intel_property') ?? '').replace(/^properties\//,'');
    return [[/^\d+$/.test(value) ? value : null,value === properties.Intel ? 'Passed' : 'Failed']];
  });
  for (const site of sites) add('Google Search Console',site,['Final date','Clicks','Impressions'],async () =>
    (await search.daily(site,since,until,signal)).map(row => [row.keys[0],row.clicks,row.impressions]));
  add('Bing Webmaster',sites[0],['Date','Clicks','Impressions'],async () => {
    if (!env.HUB_BING_WEBMASTER_API_KEY) noAccess();
    const url = new URL('https://ssl.bing.com/webmaster/api.svc/json/GetRankAndTrafficStats');
    url.search = new URLSearchParams({siteUrl:sites[0],apikey:env.HUB_BING_WEBMASTER_API_KEY}).toString();
    const response = await fetchImpl(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),redirect:'error'});
    if (!response.ok) throw Object.assign(new Error('Bing Webmaster read failed'), {status:response.status,
      code:response.status === 403 ? 'not_permitted' : response.status === 401 ? 'token_refused' : 'request_rejected'});
    const body = await response.json();
    if (!Array.isArray(body.d)) throw new Error('Invalid Bing Webmaster report');
    return body.d.map(item => {
      const ms = /^\/Date\((\d+)(?:[+-]\d{4})?\)\/$/.exec(item.Date)?.[1];
      const date = new Date(ms ? Number(ms) : item.Date).toISOString().slice(0,10);
      if (!Number.isSafeInteger(item.Clicks) || !Number.isSafeInteger(item.Impressions)) throw new Error('Invalid Bing counts');
      return [date,item.Clicks,item.Impressions];
    }).filter(([date]) => date >= since && date <= until);
  });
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
  const adColumns = ['Date','Currency','Spend','Impressions','Clicks','Platform conversions'];
  add('Google Ads','3021386768',adColumns,async () => {
    if (google.customerId !== '3021386768') noAccess();
    return paidRows('Google Ads','3021386768',await googleAdsClient(google).deliveredAds({since,until},signal));
  });
  add('Google Ads conversion settings','3021386768',['Setting','Value'],async () => {
    if (google.customerId !== '3021386768') noAccess();
    return googleAdsClient(google).conversionSettings(signal);
  });
  add('Microsoft Ads','189422935',adColumns,async () => paidRows('Microsoft Ads','189422935',await microsoftDelivery(env,since,until,AbortSignal.any([signal,AbortSignal.timeout(90000)]),fetchImpl)));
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
  const rows = new Array(checks.length);
  // A slow reporting job occupies only one slot. Other platforms can keep collecting.
  let next = 0;
  async function consume() {
    while (next < checks.length) {
      const index = next++;
      rows[index] = await checks[index]();
    }
  }
  await Promise.all(Array.from({length:Math.min(6,checks.length)}, consume));
  for (const [key,account] of [['Google Ads','3021386768'],['Microsoft Ads','189422935']]) {
    const urls = destinations.get(key);
    rows.push({name:key+' landing pages',account,columns:pageColumns,rows:urls ? await probe(urls) : [],
      state:!urls ? 'Delivery unavailable' : urls.length ? 'Reported' : 'No eligible URLs'});
  }
  rows.push({name:'Google Ads campaign conversion coverage',account:'3021386768',columns:['Campaign','Currency','Spend','Clicks','Platform conversions'],
    rows:destinations.has('Google Ads') ? [...campaigns.values()] : [],
    state:!destinations.has('Google Ads') ? 'Delivery unavailable' : campaigns.size ? 'Reported' : 'No rows'});
  return {since,until,checkedAt:new Date().toISOString(),reports:rows};
}
