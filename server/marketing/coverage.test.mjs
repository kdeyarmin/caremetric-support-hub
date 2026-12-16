import { describe, expect, it, vi } from 'vitest';
import { metaCampaignCategory } from '../agents/social/meta.mjs';
import { linkedinClient } from '../agents/social/linkedin.mjs';
import { checkPage } from './pages.mjs';
import { collectCoverage } from './coverage.mjs';
import { issuesFor, reportingWorker } from './worker.mjs';
import { parseMicrosoftReport } from './microsoft.mjs';

describe('native marketing health', () => {
  it('keeps Marketplace boosts and unidentified campaigns outside CareMetric destination checks', () => {
    expect(['CareMetric Intel launch','CareBase', 'CareMetric Marketplace boost','Local boost',null].map(metaCampaignCategory))
      .toEqual(['CareMetric','CareMetric','Marketplace','Unclassified','Unclassified']);
  });
  it('revalidates the host on redirect and keeps query strings out of receipts', async () => {
    const get = vi.fn(async () => new Response(null,{status:302,headers:{location:'https://example.org/private'}}));
    expect(await checkPage('https://caremetricintel.com/start?click=private',undefined,get))
      .toEqual(['https://caremetricintel.com/start','Outside monitored sites',null]);
    expect(get).toHaveBeenCalledTimes(1);
  });
  it('checks the final redirect destination for both AI hosts',async () => {
    const get = vi.fn(async url => url.hostname==='caremetricadvisors.com' ? new Response(null) :
      new Response(null,{status:301,headers:{location:'https://caremetricadvisors.com/'}}));
    for (const host of ['caremetricai.com','www.caremetricai.com']) {
      expect((await checkPage('https://'+host,undefined,get,'caremetricadvisors.com'))[1]).toBe('Passed');
    }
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
    const tsv = 'TimePeriod\tAccountId\tCurrencyCode\tFinalUrl\tSpend\tImpressions\tClicks\tConversions\n';
    const data = tsv+'2026-12-15\t189422935\tUSD\thttps://caremetricintel.com/\t9.44\t149\t7\t0';
    expect(parseMicrosoftReport(data)[0]).toMatchObject({spend:9.44,impressions:149,clicks:7,conversions:0});
    expect(parseMicrosoftReport(tsv)).toEqual([]);
    expect(()=>parseMicrosoftReport(data.replace('189422935','123'))).toThrow();
  });
  it('keeps billing facts and redirects available when provider credentials are missing',async () => {
    const report = await collectCoverage({env:{}, settings:()=>null, social:{meta:{},linkedin:{}}, google:{},
      now:new Date('2026-12-16T14:00Z'),facts:async()=>[['2026-12-14','Live billing trial','Unclassified',1]],
      fetchImpl:async url => ['caremetricadvisors.com','www.caremetricintel.com'].includes(url.hostname) ? new Response(null) :
        new Response(null,{status:302,headers:{location:'https://caremetricadvisors.com/'}})});
    expect([report.since,report.until]).toEqual(['2026-12-09','2026-12-15']);
    expect(report.reports.find(r=>r.name==='Historical AI redirects')?.rows).toHaveLength(2);
    expect(report.reports.find(r=>r.name==='Intel public landing pages')?.rows).toEqual(
      ['/county-report','/compare','/start'].map(path => ['https://www.caremetricintel.com' + path,'Passed',200]));
    expect(report.reports.find(r=>r.name==='Microsoft Ads landing pages')?.state).toBe('Delivery unavailable');
    expect(report.reports.find(r=>r.name==='Intel Hub acquisition')?.rows[0][3]).toBe(1);
    expect(report.reports.filter(r=>r.name.endsWith('GA4 sessions')).every(r=>r.state==='Not configured')).toBe(true);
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
});
