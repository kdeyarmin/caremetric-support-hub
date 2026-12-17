import { expect, it } from 'vitest';
import { marketingOverview } from './overview.mjs';

const since = '2026-11-18', until = '2026-12-15';
const intel = '564321623', activeSite = 'https://www.caremetricintel.com/';
const receipt = {completed_at:'2026-12-16T22:42:34Z',report:{reports:[],performance:{since,until}}};

function report(platform, account, name, columns, rows, state = 'Reported') {
  return {id:`${platform}/${account}/${name}`,platform,account,brand:account,name,columns,rows,state,since,until,detail:null};
}

const day = n => `2026-12-${String(n).padStart(2,'0')}`;

it('compares complete weeks and retains missing dates, zeros, and the latest final search date', () => {
  const full = Array.from({length:14}, (_, i) => [day(i+2),i < 7 ? 2 : i === 7 ? 0 : 5]);
  const sparse = [[day(2),0],[day(10),3],[day(11),6],[day(11),6]];
  const search = Array.from({length:14}, (_, i) => [day(i+1),i < 7 ? 0 : 1,10]);
  const data = marketingOverview(receipt,[
    report('Google Analytics 4',intel,'Daily audience',['Date','Sessions'],full),
    report('Google Analytics 4','564318607','Daily audience',['Date','Sessions'],sparse),
    report('Google Analytics 4','519325745','Daily audience',['Date','Sessions'],[[day(15),9]]),
    report('Google Search Console',activeSite,'Web search by date',['Date','Clicks','Impressions'],search),
  ]);
  expect(data.traffic.properties.map(row => row.account)).not.toContain('519325745');
  expect(data.traffic.properties.find(row => row.account === intel).metrics[0]).toMatchObject({
    current:{value:30,days:7},previous:{value:14,days:7},change:16,
  });
  expect(data.traffic.properties.find(row => row.account === '564318607').metrics[0]).toMatchObject({
    current:{value:3,days:1},previous:{value:0,days:1},change:null,
  });
  expect(data.search.current).toEqual({since:day(8),until:day(14)});
  expect(data.search.properties.find(row => row.account === activeSite).metrics[0]).toMatchObject({
    current:{value:7,days:7},previous:{value:0,days:7},change:7,
  });
});

it('keeps GA events, saved requests, and billing trials distinct when a metric or source is missing', () => {
  const events = report('Google Analytics 4',intel,'Events and key events',['Event','Raw events','Key events'],[['generate_lead',5,0]]);
  const hub = report('Support Hub','caremetric-intel','Requests and live billing trials',['Eastern date','Record','Classification','Count'],[
    [day(9),'county_report','External candidate',4],[day(10),'county_report','Test',2],[day(12),'Live billing trial','Internal or QA',1],
  ]);
  const data = marketingOverview(receipt,[events,hub]).acquisition;
  expect(data.analytics).toEqual([{event:'generate_lead',raw:5,keyEvents:0,state:'Reported'},
    {event:'sign_up',raw:null,keyEvents:null,state:'No event row'}]);
  expect(data.records.find(row => row.kind === 'county_report')).toMatchObject({external:4,internal:0,test:2,unclassified:0});
  expect(data.records.find(row => row.kind === 'Live billing trial')).toMatchObject({external:0,internal:1,test:null,unclassified:0});
  const missing = marketingOverview(receipt,[{...hub,state:'Read failed',rows:[]}]);
  expect(missing.acquisition.records.every(row => row.external === null)).toBe(true);
  expect(missing.access[0].reports[0].state).toBe('Read failed');
});

it('keeps paid currency and platform results distinct and reports both LinkedIn attribution tags', () => {
  const google = report('Google Ads','3021386768','Campaign delivery and conversions',
    ['Currency','Spend','Impressions','Clicks','Primary conversions','All conversions'],
    [['USD',4,500,10,0,1],['CAD',3,100,1,null,null],['USD',2,0,0,1,2]]);
  const googleActions = report('Google Ads','3021386768','Intel lead actions by conversion date',
    ['Date','Action ID','Primary conversions','All conversions'],[[day(14),'7909754311',0,1],[day(14),'7937439569',0,1]]);
  const meta = report('Meta Ads','act_1184381443678342','Campaign delivery by category',
    ['Category','Currency','Spend','Impressions','Link clicks','Website pixel leads'],[
      ['Marketplace','USD',100,1000,20,2],['Unclassified','USD',45,500,8,0],['CareMetric','USD',12,200,15,0],
    ]);
  const sessions = report('Google Analytics 4',intel,'Source, medium and campaign',
    ['Session source / medium','Session campaign','Sessions'],[
      ['linkedin / paid','Launch',5],['linkedin / paid-social','Launch',2],['linkedin / organic','Article',20],
    ]);
  const data = marketingOverview(receipt,[google,googleActions,meta,sessions]);
  expect(data.paid[0].totals).toEqual([
    {currency:'USD',spend:6,impressions:500,clicks:10,conversions:[{label:'Primary conversions',value:1},{label:'All conversions',value:3}]},
    {currency:'CAD',spend:3,impressions:100,clicks:1,conversions:[{label:'Primary conversions',value:null},{label:'All conversions',value:null}]},
  ]);
  expect(data.googleAdsLeads).toEqual({actions:googleActions.id,settings:null});
  expect(data.paid.find(row => row.platform === 'Meta Ads').totals[0]).toMatchObject({spend:12,impressions:200,clicks:15});
  expect(data.paidSessions.rows.map(row => row.source)).toEqual(['linkedin / paid','linkedin / paid-social']);
});

it('retains source limits when filtering a paid breakdown or looking up a GA event', () => {
  const sessions = {...report('Google Analytics 4',intel,'Source, medium and campaign',
    ['Session source / medium','Session campaign','Sessions'],[['linkedin / organic','Article',20]]),detail:'Top 50 of 80 reported rows.'};
  const events = {...report('Google Analytics 4',intel,'Events and key events',['Event','Raw events','Key events'],
    [['generate_lead',4,4]]),detail:'Google may withhold low-volume rows.'};
  const data = marketingOverview(receipt,[sessions,events]);
  expect(data.paidSessions).toMatchObject({state:'Partial read',note:sessions.detail,rows:[]});
  expect(data.acquisition.eventNote).toBe(events.detail);
  expect(data.acquisition.analytics.find(item => item.event === 'sign_up')).toMatchObject({state:'Partial read',raw:null,keyEvents:null});
});
