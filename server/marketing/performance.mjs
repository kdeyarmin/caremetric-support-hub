import { googleAdsClient } from '../agents/ads/google.mjs';
import { linkedinClient } from '../agents/social/linkedin.mjs';
import { metaClient } from '../agents/social/meta.mjs';
import { easternMidnight } from '../agents/accounts/week.mjs';
import { accounts, pages, sites } from './inventory.mjs';
import { microsoftAccessFromEnv, microsoftDelivery } from './microsoft.mjs';

const traffic = ['sessions','engagedSessions','activeUsers','newUsers','screenPageViews','keyEvents'];
const trafficColumns = ['Sessions','Engaged sessions','Active users','New users','Page and screen views','GA4 key events'];
const audience = [
  ['Daily audience',['date'],['Date']], ['Acquisition channels',['sessionDefaultChannelGroup'],['Session channel']],
  ['Source, medium and campaign',['sessionSourceMedium','sessionCampaignName'],['Session source / medium','Session campaign']],
  ['Landing pages',['landingPage'],['Landing page']], ['Devices',['deviceCategory'],['Device']],
  ['Browsers and operating systems',['browser','operatingSystem'],['Browser','Operating system']],
  ['Countries and regions',['country','region'],['Country','Region']], ['New and returning audience',['newVsReturning'],['Visitor type']],
];
const googleSearch = {date:'Date',query:'Search query',page:'Search result page',country:'Country',device:'Device'};
const missing = () => Object.assign(new Error('Connection missing'),{code:'not_configured'});
const privateLabel = /@|(?:^|\D)\+?\d[\d ()-]{7,}\d(?:\D|$)|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|[\u0000-\u001f]/i;
const privatePath = /(?:^|\/)(?:admin|account|patients?|members?|reset-password|invite|auth|callback)(?:\/|$)|(?:^|\/)[a-z0-9_-]{48,}(?:\/|$)/i;

export function publicLabel(value, format) {
  if (typeof value !== 'string') return null;
  if (value === '(not set)' || value === '(other)') return value;
  if (format !== 'pagePath' && format !== 'landingPage' && format !== 'page') {
    return value.length <= 250 && !privateLabel.test(value) && !/[?#].*(?:=|@)/.test(value) ? value : null;
  }
  try {
    const url = new URL(value, 'https://report.invalid');
    if (format === 'page' && (!/^https?:$/.test(url.protocol) || url.hostname === 'report.invalid' || url.username || url.password)) return null;
    if (format !== 'page' && (!value.startsWith('/') || value.startsWith('//'))) return null;
    const path = decodeURIComponent(url.pathname);
    if (path.length > 400 || privateLabel.test(path) || privatePath.test(path) || /%[a-f0-9]{2}/i.test(path)) return null;
    return format === 'page' ? url.origin + url.pathname : url.pathname;
  } catch { return null; }
}

function publicRows(rows, dimensions, since, until) {
  return rows.flatMap(row => {
    const keys = dimensions.map((key,i) => {
      if (key !== 'date') return publicLabel(row[i],key);
      const day = row[i].replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
      if (!/^\d{4}-\d\d-\d\d$/.test(day) || day < since || day > until) throw new Error('Invalid report date');
      return day;
    });
    if (keys.includes(null)) return [];
    return [[...keys.map(key=>key === '' ? null : key),...row.slice(keys.length)]];
  });
}

export async function bingTraffic(key, site, since, until, signal, fetchImpl) {
  if (!key) throw missing();
  const url = new URL('https://ssl.bing.com/webmaster/api.svc/json/GetRankAndTrafficStats');
  url.search = new URLSearchParams({siteUrl:site,apikey:key}).toString();
  const response = await fetchImpl(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),redirect:'error'});
  if (!response.ok) throw Object.assign(new Error('Bing Webmaster read failed'),{status:response.status,
    code:response.status === 403 ? 'not_permitted' : response.status === 401 ? 'token_refused' : 'request_rejected'});
  const body = await response.json();
  if (!Array.isArray(body.d)) throw new Error('Invalid Bing report');
  return body.d.map(item => {
    const ms = /^\/Date\((\d+)(?:[+-]\d{4})?\)\/$/.exec(item.Date)?.[1];
    const date = new Date(ms ? Number(ms) : item.Date).toISOString().slice(0,10);
    if (![item.Clicks,item.Impressions].every(n=>Number.isSafeInteger(n) && n >= 0)) throw new Error('Invalid Bing counts');
    return [date,item.Clicks,item.Impressions];
  }).filter(([date])=>date >= since && date <= until).sort();
}

export function addBreakdowns({add,ga,search,bing,social,google,env,microsoft = null,facts,since,until,end,fetchImpl,signal}) {
  for (const id of Object.keys(accounts.GAWA)) {
    function addGa(name,dimensions,keys,metrics,labels) {
      add('GAWA',name,id,[...keys,...labels],async () => {
        const result = await ga.breakdown(id,since,until,dimensions,metrics,signal);
        const rows = publicRows(result.rows,dimensions,since,until);
        const detail = [result.detail,rows.length < result.rows.length ? 'Private or identifying dimension values were omitted.' : ''].filter(Boolean).join(' ');
        return {rows,detail,withheld:!rows.length && result.rows.length > 0};
      });
    }
    for (const [name,dimensions,keys] of audience) addGa(name,dimensions,keys,traffic,trafficColumns);
    addGa('Audience for the full period',[],[],[...traffic,'totalUsers','averageSessionDuration','userEngagementDuration'],
      [...trafficColumns,'Total users','Average session duration (seconds)','Engagement time (seconds)']);
    addGa('Content pages',['pagePath'],['Public page'],['screenPageViews','activeUsers','userEngagementDuration','keyEvents'],
      ['Page and screen views','Active users','Engagement time (seconds)','GA4 key events']);
    addGa('Events and key events',['eventName'],['Event'],['eventCount','keyEvents','totalUsers'],['Raw events','Key events','Total users']);
  }
  for (const site of sites) for (const [dimension,label] of Object.entries(googleSearch)) {
    add('GW','Web search by ' + label.toLowerCase(),site,[label,'Clicks','Impressions','CTR (%)','Average position'],async () => {
      const source = await search.breakdown(site,since,until,dimension,signal);
      const values = source.map(r=>[r.keys[0],r.clicks,r.impressions,r.ctr === null ? null : Number((r.ctr * 100).toFixed(3)),r.position]);
      const rows = publicRows(values,[dimension],since,until);
      const notes = ['Final Google web-search data.'];
      if (dimension === 'query') notes.push('Google omits anonymized queries.');
      if (source.length === 100) notes.push('Top 100 returned rows.');
      if (rows.length < source.length) notes.push('Private or identifying dimension values were omitted.');
      return {rows,detail:notes.join(' '),withheld:!rows.length && source.length > 0};
    });
  }
  add('BW','Bing web search by day',sites[0],['Date','Clicks','Impressions'],bing);
  add('HUB','Requests and live billing trials','caremetric-intel',['Eastern date','Record','Classification','Count'],() => facts(since,end));
  const columns = ['Date','Campaign ID','Campaign','Currency','Spend','Impressions','Clicks'];
  add('AW','Campaign delivery and conversions','3021386768',[...columns,'Primary conversions','All conversions','Reported conversion value'],async () => {
    if (google.customerId !== '3021386768') throw missing();
    return (await googleAdsClient({...google,fetchImpl}).campaignPerformance(since,until,signal))
      .map(row=>row.map((v,i)=>i === 2 ? publicLabel(v,'campaign') : v));
  });
  add('AW','Intel lead actions by conversion date','3021386768',
    ['Date','Campaign ID','Action ID','Conversion action','Primary conversions','All conversions'],async () => {
      if (google.customerId !== '3021386768') throw missing();
      return {
        rows:await googleAdsClient({...google,fetchImpl}).leadConversionPerformance(since,until,signal),
        detail:'Dates use the Google Ads account time zone. Both actions can credit the same request.',
      };
    });
  add('AC','Campaign delivery and conversions','189422935',[...columns,'Platform conversions'],async () =>
    (await microsoftDelivery(microsoft ?? microsoftAccessFromEnv(env),since,until,AbortSignal.any([signal,AbortSignal.timeout(90000)]),fetchImpl,true))
      .map(row=>row.map((v,i)=>i === 2 ? publicLabel(v,'campaign') : v)));
  for (const id of Object.keys(accounts.LIA)) {
    const client = linkedinClient({...social.linkedin,paidIdentity:null,adAccountId:id,fetchImpl});
    add('LIA','Campaign delivery and conversions',id,['Campaign ID','Currency','Spend','Impressions','Clicks','Landing-page clicks','Website conversions','Lead-form leads'],
      () => client.campaignPerformance(since,until,signal));
  }
  const meta = metaClient({...social.meta,adAccountId:'1184381443678342',fetchImpl});
  add('FA','Campaign delivery by category','act_1184381443678342',['Date','Campaign','Category','Currency','Spend','Impressions','Link clicks','Website pixel leads'],async () =>
    (await meta.marketingCampaigns(since,until,signal)).map(([day,name,category,...rest])=>[day,category === 'CareMetric' ? publicLabel(name,'campaign') : category,category,...rest]));
  const start = easternMidnight(since).getTime(), stop = easternMidnight(end).getTime();
  for (const id of Object.keys(accounts.LIP)) {
    const client = linkedinClient({...social.linkedin,paidIdentity:null,organizationId:id,fetchImpl});
    const token = env['HUB_REPORTING_LINKEDIN_TOKEN_' + id] || env.HUB_REPORTING_LINKEDIN_TOKEN;
    const utcFrom = Date.parse(since + 'T00:00Z'), utcEnd = Date.parse(end + 'T00:00Z');
    add('LIP','Organic Page engagement by day',id,['Date (UTC)','Share impressions','Share clicks','Likes','Comments','Shares'],
      async () => ({rows:await client.pageStatistics(utcFrom,utcEnd,signal,token,'engagement'),
        detail:'Organic likes can be negative after unlikes on sponsored shares.'}));
    add('LIP','Follower gains by day',id,['Date (UTC)','Organic followers gained','Sponsored followers gained'],
      () => client.pageStatistics(utcFrom,utcEnd,signal,token,'followers'));
    add('LIP','Published posts and engagement',id,['Post ID','Media ID','Published (UTC)','Reactions','Comments'],
      () => client.publishedContent(start,stop,signal));
    add('LIP','Published videos and views',id,['Post ID','Video ID','Published (UTC)','Video views'],() => client.publishedVideos(start,stop,signal));
  }
  for (const id of Object.keys(accounts.FB)) {
    const client = metaClient({...social.meta,pageId:id,fetchImpl,reportingPageToken:env['HUB_REPORTING_META_PAGE_TOKEN_' + id]});
    add('FB','Page activity by day',id,['Period ending','Page visits','Media views','Organic media views','Paid media views','Post engagements','Unique media viewers'],
      () => client.pageActivity(start/1000,stop/1000,signal));
    add('FB','Published posts and engagement',id,['Post ID','Published (UTC)','Post views','Reactions','Comments','Shares'],
      () => client.facebookPosts(start/1000,stop/1000,signal,true));
  }
  const instagram = metaClient({...social.meta,pageId:pages.Advisors,instagramId:'17841480097789214',fetchImpl,
    reportingPageToken:env['HUB_REPORTING_META_PAGE_TOKEN_' + pages.Advisors]});
  add('IGI','Audience for the full period','17841480097789214',['Unique accounts reached (paid and organic)','Account-wide content views'],
    () => instagram.instagramAudience(start/1000,stop/1000,signal));
  add('IGI','Published media and engagement','17841480097789214',['Media ID','Published (UTC)','Views','Accounts reached','Saves','Shares','Media type','Likes','Comments'],
    () => instagram.instagramMedia(start/1000,stop/1000,signal,true));
}
