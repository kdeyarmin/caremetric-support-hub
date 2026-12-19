import { describe, expect, it, vi } from 'vitest';
import { metaCampaignCategory, metaClient } from '../agents/social/meta.mjs';
import { reportFailure } from './report-failure.mjs';
import { linkedinClient } from '../agents/social/linkedin.mjs';
import { checkPage } from './pages.mjs';
import { collectCoverage } from './coverage.mjs';
import { issuesFor, reportingWorker } from './worker.mjs';
import { parseMicrosoftReport } from './microsoft.mjs';
import { marketingExplorer } from './explorer.mjs';
import { publicLabel } from './performance.mjs';
import { agentAdmin } from '../agents/admin.mjs';

describe('native marketing health', () => {
  it('uses the native media-view distribution and retains missing bins separately from zero', async () => {
    const day = '2026-12-15T08:00:00Z';
    const calls = [];
    const client = metaClient({pageId:'701', reportingPageToken:'synthetic-reporting-page-token',fetchImpl:async input => {
      const url = new URL(input);
      const metric = url.searchParams.get('metric'), breakdown = url.searchParams.get('breakdown');
      calls.push([metric,breakdown]);
      if (metric === 'page_views_total') return Response.json({data:[]});
      const value = breakdown ? {paid:0} : metric === 'page_total_media_view_unique' ? 12 : metric === 'page_post_engagements' ? 2 : 19;
      return Response.json({data:[{name:metric,values:[{end_time:day,value}]}]});
    }});
    const result = await client.pageActivity(Date.parse('2026-12-14T00:00Z')/1000,Date.parse('2026-12-16T00:00Z')/1000);
    expect(calls).toContainEqual(['page_media_view','is_from_ads']);
    expect(calls.some(([metric])=>['page_media_view_paid','page_media_view_organic'].includes(metric))).toBe(false);
    expect(result.rows).toEqual([['2026-12-15T08:00:00.000Z',null,19,null,0,2,12]]);
    expect(result.readError).toBeUndefined();
  });
  it('loads a retained performance day and its report when routine health receipts have expired', async () => {
    const until = '2026-12-15';
    const item = {name:'Daily audience',platform:'GAWA',account:'564321623',columns:['Sessions'],rows:[[12]],state:'Reported'};
    const receipt = {slot:4200,attempt:2,completed_at:'2026-12-16T14:00Z',report:{until,
      performance:{since:'2026-11-18',until,reports:[item]}}};
    const db = {query:vi.fn(async sql=>{
      if (sql.includes(' union select ')) return {rows:[{day:until}]};
      if (sql.includes('marketing_performance_days')) return {rows:[receipt]};
      return {rows:[]};
    })};
    const explorer = marketingExplorer(db);
    const catalog = await explorer.catalog(until);
    expect(catalog.days).toEqual([until]);
    expect(catalog.reports.map(r=>r.id)).toEqual(['n.4200.2.1.0']);
    expect((await explorer.read('n.4200.2.1.0')).rows).toEqual([[12]]);
    expect(await explorer.read('n.4200.2.0.0')).toBeNull();
  });
  it('omits private dimensions and keeps public paths without their tracking or identifying parameters', () => {
    expect(publicLabel('/start?contact=user%40example.org','landingPage')).toBe('/start');
    expect(publicLabel('https://example.org/services?q=one','page')).toBe('https://example.org/services');
    expect(publicLabel('/patients/private','pagePath')).toBeNull();
    expect(publicLabel('person@example.org','query')).toBeNull();
    expect(publicLabel('(not set)','query')).toBe('(not set)');
  });
  it('reads the selected collection and preserves blank, missing and measured values', async () => {
    const item = {name:'Daily audience',platform:'GAWA',account:'564321623',columns:['Date','Sessions','Key events'],rows:[['2026-12-15',0,null]],state:'Reported'};
    const run = {slot:42,attempt:2,completed_at:'2026-12-16T12:00Z',report:{since:'2026-12-09',until:'2026-12-15',reports:[],
      performance:{since:'2026-11-18',until:'2026-12-15',reports:[item]}}};
    const archived = {id:'00000000-0000-4000-8000-000000000002',provider:'Supermetrics',platform:'FB',account:'876688485521294',name:'Post views',
      since_date:'2026-11-18',until_date:'2026-12-15',captured_at:'2026-12-16T13:00Z',columns:['Post ID','Views'],count:0,blank_rows:1};
    const db = {query:vi.fn(async (sql,args)=> {
      if (sql.includes('distinct report')) return {rows:[{day:run.report.until}]};
      if (sql.includes('performance_archive')) return {rows:[sql.includes('where id=') ? {...archived,data_rows:[]} : archived]};
      return {rows:sql.includes('where slot=') && String(args[1])!=='2' ? [] : [run]};
    })};
    const explorer = marketingExplorer(db);
    const {reports} = await explorer.catalog('2026-12-15');
    expect(reports.map(r=>[r.brand,r.state,r.rowCount])).toEqual([['CareMetric Intel','Reported',1],['Breeder Exchange','Blank result',0]]);
    expect(reports.every(r=>!Object.hasOwn(r,'rows'))).toBe(true);
    expect((await explorer.read(reports[0].id)).rows).toEqual(item.rows);
    expect(await explorer.read('n.42.3.1.0')).toBeNull();
    expect((await explorer.read(reports[1].id)).rows).toEqual([]);
  });
  it('authorizes the caller before accessing either report path', async () => {
    const marketingReports = {catalog:vi.fn(),read:vi.fn()};
    const denied = agentAdmin({marketingReports,session:async()=>{throw Object.assign(new Error('Denied'),{code:'42501'});}});
    await expect(denied.marketingPerformance('token',{})).rejects.toMatchObject({status:403});
    await expect(denied.marketingPerformance('token',{id:'n.12.1.0.2'})).rejects.toMatchObject({status:403});
    expect(marketingReports.catalog).not.toHaveBeenCalled();
    expect(marketingReports.read).not.toHaveBeenCalled();
  });
  it('keeps only safe provider evidence on a failed read', () => {
    expect(reportFailure({code:'meta_permission',metaCode:200,metaSubcode:42,metaHttpStatus:403,message:'private'}))
      .toEqual({state:'Read failed',detail:'Access denied · HTTP 403 · provider 200/42'});
    expect(reportFailure({code:'some private provider text',status:200,message:'private'}).detail).toBe('Read failed');
  });
  it('preserves identified publications, missing views and measured zero when an individual insight fails', async () => {
    const pageToken = 'synthetic-page-token-for-testing';
    const start = Date.parse('2026-12-09T05:00Z') / 1000, end = Date.parse('2026-12-16T05:00Z') / 1000;
    const calls = [];
    const fetchImpl = async input => {
      const url = new URL(input);
      expect(url.searchParams.get('access_token')).toBe(pageToken);
      calls.push(url.pathname);
      if (url.pathname.endsWith('/media')) return Response.json({data:[
        {id:'1',timestamp:'2026-12-09T04:59Z'}, {id:'2',timestamp:'2026-12-09T05:00Z'},
        {id:'3',timestamp:'2026-12-15T15:00Z'}, {id:'4',timestamp:'2026-12-15T20:00Z'}, {id:'5',timestamp:'2026-12-16T05:00Z'}]});
      if (url.pathname.endsWith('/2/insights')) return Response.json({data:[{name:'views',values:[{value:0}]}]});
      if (url.pathname.endsWith('/3/insights')) return Response.json({data:[]});
      return Response.json({error:{code:200}},{status:403});
    };
    const client = metaClient({reportingPageToken:pageToken,pageId:'900',instagramId:'800',fetchImpl});
    const {rows, readError} = await client.instagramMedia(start,end);
    expect(calls.map(path => path.split('/').slice(-2).join('/'))).toEqual(['800/media','2/insights','3/insights','4/insights']);
    expect(rows.map(([id,,count]) => [id,count])).toEqual([['2',0],['3',null],['4',null]]);
    expect(readError.code).toBe('meta_permission');
  });
  it('uses the actual LinkedIn publication date even when a video was drafted outside the window',async () => {
    const start = Date.parse('2026-12-09T05:00Z'), end = start + 86400000;
    const id = 'urn:li:ugcPost:7281999999000001', mediaId = 'urn:li:video:abcd001';
    const li = linkedinClient({token:'synthetic-page-token-for-testing',organizationId:'701',fetchImpl:async input => {
      if (new URL(input).pathname.endsWith('/posts')) return Response.json({elements:[{author:'urn:li:organization:701',
        id,content:{media:{id:mediaId}},lifecycleState:'PUBLISHED',createdAt:start-86400000,publishedAt:start+1000,lastModifiedAt:start+2000}]});
      return Response.json({elements:[{value:0}]});
    }});
    expect((await li.publishedVideos(start,end)).rows).toEqual([[id,mediaId,new Date(start+1000).toISOString(),0]]);
  });
  it('uses the Page token for Instagram reach and reports numeric timestamps for the requested LinkedIn organization', async () => {
    const meta = metaClient({token:'synthetic-business-token-for-testing',pageId:'900',instagramId:'800',fetchImpl:async input => {
      const url = new URL(input);
      if (url.pathname.endsWith('/900')) return Response.json({id:'900',access_token:'synthetic-page-token-for-testing'});
      expect(url.searchParams.get('access_token')).toBe('synthetic-page-token-for-testing');
      return Response.json({data:[{name:'reach',total_value:{value:0}}]});
    }});
    expect(await meta.instagramReach(100,200)).toEqual([[0]]);
    const start = Date.parse('2026-12-09T00:00Z'), end = start + 86400000;
    let organization = 'urn:li:organization:701';
    const li = linkedinClient({organizationId:'701', fetchImpl:async url => {
      expect(new URL(url).searchParams.get('timeIntervals')).toBe(`(timeRange:(start:${start},end:${end}),timeGranularityType:DAY)`);
      return Response.json({elements:[{organizationalEntity:organization,timeRange:{start:String(start)},
        totalShareStatistics:{impressionCount:'0',clickCount:null,likeCount:'-12',commentCount:'1',shareCount:'0'}}]});
    }});
    expect(await li.pageStatistics(start,end,undefined,'synthetic-organization-reporting-token')).toEqual([['2026-12-09',0,null]]);
    expect(await li.pageStatistics(start,end,undefined,'synthetic-organization-reporting-token','engagement'))
      .toEqual([['2026-12-09',0,null,-12,1,0]]);
    organization = 'urn:li:organization:999';
    await expect(li.pageStatistics(start,end,undefined,'synthetic-organization-reporting-token')).rejects.toMatchObject({code:'linkedin_response_invalid'});
  });
  it('keeps Marketplace boosts and unidentified campaigns outside CareMetric destination checks', () => {
    expect(['CareMetric Intel launch','CareBase', 'CareMetric Marketplace boost','Local boost',null].map(metaCampaignCategory))
      .toEqual(['CareMetric','CareMetric','Marketplace','Unclassified','Unclassified']);
  });
  it('revalidates the host on redirect and keeps query strings out of receipts', async () => {
    const get = vi.fn(async () => new Response(null,{status:302,headers:{location:'https://example.org/private'}}));
    expect(await checkPage('https://caremetricintel.com/start?click=private',undefined,get))
      .toEqual(['https://caremetricintel.com/start','Outside monitored sites',null,null]);
    expect(get).toHaveBeenCalledTimes(1);
  });
  it('checks the final redirect destination for both AI hosts',async () => {
    const get = vi.fn(async url => url.hostname==='caremetricadvisors.com' ? new Response(null) :
      new Response(null,{status:301,headers:{location:'https://caremetricadvisors.com/'}}));
    for (const host of ['caremetricai.com','www.caremetricai.com']) {
      expect((await checkPage('https://'+host,undefined,get,'caremetricadvisors.com'))[1]).toBe('Passed');
    }
  });
  it('reports the actual page when an allowed redirect returns HTTP 200 on the wrong route or brand', async () => {
    const cases = [
      ['https://www.caremetricintel.com/county-report', 'https://www.caremetricintel.com/'],
      ['https://www.caremetricintel.com/start', 'https://www.caremetricintel.com/login'],
      ['https://caremetricai.com/', 'https://caremetricadvisors.com/other'],
      ['https://www.caremetricintel.com/compare', 'https://cmcarebase.com/compare'],
    ];
    for (const [from, to] of cases) {
      const get = vi.fn().mockResolvedValueOnce(new Response(null, {status:302,headers:{location:to + '?utm_source=private'}}))
        .mockResolvedValueOnce(new Response(null));
      expect(await checkPage(from + '?utm_source=private', undefined, get))
        .toEqual([from, 'Unexpected destination', 200, to]);
      expect(get).toHaveBeenLastCalledWith(expect.any(URL), expect.objectContaining({method:'GET',credentials:'omit',redirect:'manual'}));
    }
  });
  it('recognizes canonical host and trailing slash redirects and identifies a timed out request', async () => {
    const get = vi.fn().mockResolvedValueOnce(new Response(null, {status:301,
      headers:{location:'https://www.caremetricintel.com/compare/?utm_source=private#ref'}})).mockResolvedValueOnce(new Response(null));
    expect(await checkPage('https://caremetricintel.com/compare', undefined, get))
      .toEqual(['https://caremetricintel.com/compare','Passed',200,'https://www.caremetricintel.com/compare/']);
    const signal = AbortSignal.abort(new DOMException('expired', 'TimeoutError'));
    expect(await checkPage('https://www.caremetricintel.com/start', signal, async () => { throw signal.reason; }))
      .toEqual(['https://www.caremetricintel.com/start','Timed out',null,null]);
  });
  it('separates missing mature rows from a reported zero and excludes historical AI', () => {
    const intel = {name:'Intel GA4 sessions',account:'564321623',state:'Reported',columns:['Date','Sessions'],
      rows:['09','10','11','12'].map(d => ['2026-12-'+d,10])};
    const ai = {...intel,name:'Historical AI GA4 sessions',account:'519325745',rows:[],state:'No rows'};
    expect(issuesFor([intel,ai],'2026-12-15')).toHaveLength(1);
    expect(issuesFor([{...intel,rows:[...intel.rows,['2026-12-13',0]]},ai],'2026-12-15')).toEqual([]);
    const opened = issuesFor([intel],'2026-12-15');
    const ongoing = {...intel,rows:intel.rows.slice(2)};
    expect(issuesFor([ongoing],'2026-12-17',opened)).toEqual(opened);
    expect(issuesFor([{...intel,state:'No rows',rows:[]}],'2026-12-22',opened)).toContain(opened[0]);
    expect(issuesFor([{...intel,state:'Read failed',rows:[]}],'2026-12-22',opened)).toContain(opened[0]);
    expect(issuesFor([{...intel,rows:[['2026-12-21',0]]}],'2026-12-22',opened)).toEqual([]);
  });
  it('keeps the existing Hub action alert and accepts the expected secondary GA4 goal', () => {
    const rows = [['Auto-tagging','On'],['7909754311 status','ENABLED'],['7909754311 included','No'],
      ['7909754311 primary','No'],['7937439569 status','ENABLED'],['7937439569 included','No'],['7937439569 primary','No']];
    const report = {name:'Google Ads conversion settings',account:'3021386768',state:'Reported',columns:['Setting','Value'],rows};
    const until = '2026-12-16';
    expect(issuesFor([report],until)).toEqual(['Google Ads conversion settings (3021386768): 7909754311 included = No']);
    rows[2][1] = 'Yes';
    rows[3][1] = 'Yes';
    expect(issuesFor([report],until)).toEqual([]);
    rows[6][1] = 'Yes';
    expect(issuesFor([report],until)).toEqual(['Google Ads conversion settings (3021386768): 7937439569 can count as an additional primary lead']);
  });
  it('reads destinations of delivered LinkedIn creatives even after a pause or beyond the active-ad review limit', async () => {
    const creative = i => `urn:li:sponsoredCreative:${820001+i}`;
    const post = i => `urn:li:share:${7100000000000000000n+BigInt(i)}`;
    const used = [];
    const fetchImpl = async url => {
      const path = decodeURIComponent(new URL(url).pathname);
      if (path.endsWith('/creatives')) return Response.json({elements:Array.from({length:22}, (_,i) => ({
        id:creative(i),campaign:'urn:li:sponsoredCampaign:610001',intendedStatus:i === 21 ? 'PAUSED' : 'ACTIVE',content:{reference:post(i)}
      }))});
      if (path.endsWith('/adAnalytics')) return Response.json({elements:[20,21].map(i => ({pivotValues:[creative(i)],impressions:1}))});
      if (path.includes('/posts/')) { used.push(path.split('/').at(-1)); return Response.json({contentLandingPage:'https://www.caremetricintel.com/county-report'}); }
      return Response.json({elements:[]});
    };
    const li = linkedinClient({token:'AQX-synthetic-ad-token-0123456789',organizationId:'5550001',adAccountId:'5080001',fetchImpl});
    const result = await li.adsOverview({requireComplete:true});
    expect(used).toEqual([post(20),post(21)]);
    expect(result.ads.filter(ad => ad.landingPage).map(ad => ad.id)).toEqual(['820021','820022']);
  });
  it('preserves Microsoft account, currency, spend and delivery and rejects incompatible files',() => {
    const tsv = 'TimePeriod\tAccountId\tCurrencyCode\tFinalUrl\tDestinationUrl\tSpend\tImpressions\tClicks\tConversionsQualified\n';
    const data = tsv+'2026-12-15\t189422935\tUSD\thttps://caremetricintel.com/\t\t9.44\t149\t7\t0';
    expect(parseMicrosoftReport(data)[0]).toMatchObject({urls:['https://caremetricintel.com/'],spend:9.44,impressions:149,clicks:7,conversions:0});
    // An ad with only a destination URL (no final URL) still names its page; the old header (no DestinationUrl) is refused.
    expect(parseMicrosoftReport(tsv+'2026-12-15\t189422935\tUSD\t\thttps://caremetricintel.com/pricing\t1.5\t10\t1\t0.5')[0])
      .toMatchObject({urls:['https://caremetricintel.com/pricing'],spend:1.5,conversions:0.5});
    expect(()=>parseMicrosoftReport('TimePeriod\tAccountId\tCurrencyCode\tFinalUrl\tSpend\tImpressions\tClicks\tConversions\n')).toThrow();
    const campaigns = 'TimePeriod\tAccountId\tCurrencyCode\tCampaignId\tCampaignName\tSpend\tImpressions\tClicks\tConversionsQualified\n'
      +'2026-12-15\t189422935\tUSD\t555\tIntel search\t2.25\t40\t3\t1';
    expect(parseMicrosoftReport(campaigns,true)).toEqual([['2026-12-15','555','Intel search','USD',2.25,40,3,1]]);
    expect(parseMicrosoftReport(tsv)).toEqual([]);
    expect(()=>parseMicrosoftReport(data.replace('189422935','123'))).toThrow();
  });
  it('keeps billing facts and redirects available when provider credentials are missing',async () => {
    const report = await collectCoverage({env:{}, settings:()=>null, social:{meta:{},linkedin:{}}, google:{},
      now:new Date('2026-12-16T14:00Z'),facts:async()=>[['2026-12-14','Live billing trial','Unclassified',1]],
      fetchImpl:async url => ['caremetricadvisors.com','www.caremetricintel.com'].includes(url.hostname) ? new Response(null) :
        new Response(null,{status:302,headers:{location:'https://caremetricadvisors.com/'}})});
    expect([report.since,report.until]).toEqual(['2026-12-09','2026-12-15']);
    expect(report.performance.since).toBe('2026-11-18');
    expect(report.performance.reports.filter(r=>r.name==='Daily audience').map(r=>r.account).sort()).toEqual(['519325745','564313870','564318607','564321623']);
    expect(report.performance.reports.filter(r=>r.name==='Web search by search query')).toHaveLength(4);
    expect(report.performance.reports.filter(r=>r.name==='Follower gains by day')).toHaveLength(5);
    // Only the Advisors Facebook Page is read: Penn Home Health, Penn Hospice and Breeder Exchange are not in the reports (owner, 2026-12-18).
    expect(report.performance.reports.filter(r=>r.name==='Page activity by day').map(r=>r.account)).toEqual(['921764454357420']);
    expect(report.reports.filter(r=>/Facebook (page|posts)$/.test(r.name)).map(r=>r.account)).toEqual(['921764454357420','921764454357420']);
    expect(JSON.stringify(report)).not.toMatch(/965649979963863|858105510970282|876688485521294/);
    expect(report.reports.find(r=>r.name==='Historical AI redirects')?.rows).toHaveLength(2);
    expect(report.reports.find(r=>r.name==='Intel public landing pages')?.rows).toEqual(
      ['/county-report','/compare','/start'].map(path => ['https://www.caremetricintel.com' + path,'Passed',200,'https://www.caremetricintel.com' + path]));
    expect(report.reports.find(r=>r.name==='Microsoft Ads landing pages')?.state).toBe('Delivery unavailable');
    expect(report.reports.find(r=>r.name==='Intel Hub acquisition')?.rows[0][3]).toBe(1);
    expect(report.reports.filter(r=>r.name.endsWith('GA4 sessions')).every(r=>r.state==='Not configured')).toBe(true);
  });
  // Owner review, 2026-12-18: a month of trial button clicks and no trial, with nothing showing where people stopped.
  it('reports the trial funnel end to end, with the sign-up form steps Intel counts, and by the link people came from', async () => {
    const reads = [];
    const visitors = {configured:true, read:async input => { reads.push(input); return {state:'read',products:{'caremetric-intel':{state:'read',visitors:90,previous:70,
      signup:{startedAt:'2026-12-01T05:00:00.000Z',opened:5,started:2,campaigns:[{campaign:'cold-email-pa-snf',page:3,form:1}]}}}}; }};
    const report = await collectCoverage({env:{}, settings:()=>null, social:{meta:{},linkedin:{}}, google:{}, visitors,
      now:new Date('2026-12-16T14:00Z'),facts:async()=>[['2026-12-14','Live billing trial','Internal or QA',1]],
      fetchImpl:async () => new Response(null)});
    expect(reads).toHaveLength(1);
    expect(reads[0].since.toISOString()).toBe('2026-12-09T05:00:00.000Z');
    expect(reads[0].until.toISOString()).toBe('2026-12-16T05:00:00.000Z');
    expect(reads[0].before.toISOString()).toBe('2026-12-02T05:00:00.000Z');
    const funnel = report.reports.find(r=>r.name==='Intel trial funnel');
    // GA4 isn't configured here: its count is unknown, never 0, and the report says so. A QA trial is not a trial.
    expect(funnel.rows).toEqual([['Trial button clicks (GA4)',null],['Sign-up form opened (Intel)',5],['Sign-up form started (Intel)',2],['Live billing trials (Hub)',0]]);
    // GA4 unread is a partial read, said with what wasn't read.
    expect(funnel.state).toBe('Partial read');
    expect(funnel.detail).toContain('Not read: GA4 trial button clicks.');
    expect(report.reports.find(r=>r.name==='Intel sign-up form by link').rows).toEqual([['cold-email-pa-snf',3,1]]);
    expect(issuesFor(report.reports,report.until)).toContain('Intel trial funnel: people started the sign-up form this week with no live trial; check sign-up errors');
  });
  it('flags a trial funnel that stops, foreign traffic and ad spend that buys nothing, in words that stay the same run to run', () => {
    const funnel = (clicks,opened,started,trials) => ({name:'Intel trial funnel',account:'caremetric-intel',columns:['Step','Count'],state:'Reported',
      rows:[['Trial button clicks (GA4)',clicks],['Sign-up form opened (Intel)',opened],['Sign-up form started (Intel)',started],['Live billing trials (Hub)',trials]]});
    expect(issuesFor([funnel(3,2,0,0)],'2026-12-15')).toEqual(['Intel trial funnel: the sign-up form was opened this week with no live trial']);
    expect(issuesFor([funnel(3,0,0,0)],'2026-12-15')).toEqual(['Intel trial funnel: trial buttons were clicked this week but the sign-up form was never counted as opened']);
    expect(issuesFor([funnel(3,2,1,1)],'2026-12-15')).toEqual([]);
    // Unknown counts (Intel not counting the whole week yet) raise nothing.
    expect(issuesFor([funnel(null,null,null,0)],'2026-12-15')).toEqual([]);
    const countries = rows => ({name:'Intel GA4 sessions by country',account:'564321623',columns:['Country','Sessions','Engaged sessions'],state:'Reported',rows});
    expect(issuesFor([countries([['United States',60,30],['France',20,0],['Netherlands',10,0]])],'2026-12-15'))
      .toEqual(['Intel GA4 sessions by country (564321623): 30% or more of sessions from outside the United States; check the bot and internal traffic filters']);
    expect(issuesFor([countries([['United States',90,30],['France',10,0]])],'2026-12-15')).toEqual([]);
    expect(issuesFor([countries([['France',30,0]])],'2026-12-15')).toEqual([]);
    // Spread over many countries, the share abroad still counts every one of them.
    expect(issuesFor([countries([['United States',100,50],...Array.from({length:60},(_,i) => ['Country ' + i,1,0])])],'2026-12-15')).toHaveLength(1);
    const groups = {name:'Google Ads ad group conversion coverage',account:'3021386768',state:'Reported',
      columns:['Campaign','Ad group','Status','Currency','Spend','Clicks','Primary conversions'],
      rows:[['Search','Market entry','PAUSED','USD',31.2,5,0],['Search','Home health','ENABLED','USD',40,12,0],['Search','Hospice','ENABLED','USD',40,12,1],
        ['Search','Skilled nursing','ENABLED','USD',8,16,0],['Search','Assisted living','ENABLED','USD',8,3,0]]};
    const terms = {name:'Google Ads search terms without conversions',account:'3021386768',state:'Reported',columns:['Search term','Ad group','Currency','Spend','Clicks'],
      rows:[['health insurance profits','Market entry','USD',11.5,2],['cerner market share','Market entry','USD',6,1]]};
    expect(issuesFor([groups,terms],'2026-12-15')).toEqual([
      'Google Ads ad group conversion coverage (3021386768): ad group Home health has spend or clicks without conversions over four weeks',
      'Google Ads ad group conversion coverage (3021386768): ad group Skilled nursing has spend or clicks without conversions over four weeks',
      'Google Ads search terms without conversions (3021386768): searches that cost $10 or more without a conversion over four weeks; review them and add negative keywords']);
    expect(issuesFor([{...terms,rows:[['cerner market share','Market entry','USD',6,1]]}],'2026-12-15')).toEqual([]);
  });
  it('keeps a trial funnel finding until a measurement shows the funnel recovered, never closing it on a failed or unwhole read', () => {
    const funnel = (state,clicks,opened,started,trials) => ({name:'Intel trial funnel',account:'caremetric-intel',columns:['Step','Count'],state,
      rows:state === 'Read failed' ? [] : [['Trial button clicks (GA4)',clicks],['Sign-up form opened (Intel)',opened],
        ['Sign-up form started (Intel)',started],['Live billing trials (Hub)',trials]]});
    const stalled = issuesFor([funnel('Reported',3,2,1,0)],'2026-12-15');
    expect(stalled).toEqual(['Intel trial funnel: people started the sign-up form this week with no live trial; check sign-up errors']);
    // Intel stops answering, or the week isn't counted whole: the finding stays open.
    expect(issuesFor([funnel('Partial read',3,null,null,0)],'2026-12-16',stalled)).toEqual(expect.arrayContaining(stalled));
    expect(issuesFor([funnel('Reported',3,null,null,0)],'2026-12-16',stalled)).toEqual(stalled);
    expect(issuesFor([funnel('Read failed')],'2026-12-16',stalled)).toEqual(expect.arrayContaining(stalled));
    // A measured week with a trial closes it.
    expect(issuesFor([funnel('Reported',3,2,1,1)],'2026-12-16',stalled)).toEqual([]);
    // GA4 unread leaves the click finding as it was, while the form findings are still judged.
    const clicked = ['Intel trial funnel: trial buttons were clicked this week but the sign-up form was never counted as opened'];
    expect(issuesFor([funnel('Partial read',null,0,0,0)],'2026-12-16',clicked)).toEqual(['Intel trial funnel (caremetric-intel): Read failed',...clicked]);
    expect(issuesFor([funnel('Reported',4,0,0,0)],'2026-12-16',clicked)).toEqual(clicked);
    expect(issuesFor([funnel('Reported',0,0,0,0)],'2026-12-16',clicked)).toEqual([]);
  });
  it('persists a slot once and suppresses repeated findings across later slots', async () => {
    let timestamp=0, previous;
    const client={release:vi.fn(),query:vi.fn(async (sql,args) => {
      if(sql.includes('pg_try'))return {rows:[{locked:true}]};
      if(sql.startsWith('select slot'))return {rows:previous?[previous]:[]};
      if(sql.startsWith('insert'))previous={slot:args[0],report:JSON.parse(args[1])};
      return {rows:[]};
    })};
    const collect=vi.fn(async()=>({reports:[{name:'Test',account:'1',columns:[],rows:[],state:'Read failed'}]}));
    const worker=reportingWorker({pool:{connect:async()=>client},options:()=>({}),now:()=>timestamp,collect});
    await worker.tick(); await worker.tick();
    expect(collect).toHaveBeenCalledTimes(1);
    expect(previous.report.opened).toHaveLength(1);
    timestamp+=21600000;
    await worker.tick();
    expect(previous.report.opened).toEqual([]);
  });
  it('preserves the first receipt on upgrade and bounds manual rechecks within a slot', async () => {
    let clock = 3600000;
    const receipts = [{slot:0,attempt:1,completed_at:0,report:{issues:[]}}];
    const client = {release:vi.fn(), query:async (sql,args) => {
      if (sql.includes('pg_try')) return {rows:[{locked:true}]};
      if (sql.startsWith('select slot')) return {rows:receipts.slice(-1)};
      if (sql.startsWith('insert')) receipts.push({slot:args[0],report:JSON.parse(args[1]),attempt:args[2],completed_at:clock});
      return {rows:[]};
    }};
    const worker = reportingWorker({pool:{connect:async()=>client},options:()=>({}),now:()=>clock,collect:async()=>({reports:[]})});
    expect(await worker.tick()).toBe('collected');
    expect(await worker.tick({requested:true})).toBe('recent');
    clock += 11 * 60000;
    expect(await worker.tick()).toBe('recent');
    expect(await worker.tick({requested:true})).toBe('collected');
    clock += 11 * 60000;
    expect(await worker.tick({requested:true})).toBe('limit');
    expect(receipts.map(r=>r.attempt)).toEqual([1,2,3]);
    expect(receipts[0].report).toEqual({issues:[]});
  });
});
