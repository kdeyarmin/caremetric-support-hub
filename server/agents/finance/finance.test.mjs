import {describe,it,expect,vi} from 'vitest';
import {allocate,monthlyReport,defaultProducts,requiredFamilies,yearToDate} from './model.mjs';
import {financialDashboard,financeMonths} from './index.mjs';
import {stripeLedgerControls} from './stripe-ledger.mjs';
import {agentAdmin} from '../admin.mjs';
const now=()=>new Date('2026-11-29T12:00:00Z');
const w=financeMonths('2026-10',1,now())[0];
const policy={version:'v1',approved:true,approvalReceipt:'approval-1',products:defaultProducts,sources:requiredFamilies.map(f=>({source:f,family:f,account:f==='stripe'?'acct_1SinLKB06O2UFlNz':'account-'+f,domain:f==='stripe'?'both':'expense',scope:'included'}))};
const row=(id,kind,minor,weights={'caremetric-intel':1},extra={})=>({economicId:id,evidenceId:'e-'+id,kind,minor,weights,currency:'USD',at:w.start,basis:'canonical',scope:'platform',scopeVerified:true,...(kind==='expense'?{category:'software'}:{}),...extra});
const receipt=(source,rows=[])=>({source,account:policy.sources.find(s=>s.source===source).account,start:w.start,end:w.end,currency:'USD',mode:'live',policyVersion:'v1',complete:true,reconciled:true,reconciliationReceipt:'independent-'+source,reviewReceipt:'review-'+source,rows,control:{count:rows.length,...Object.fromEntries(['collection','customer_return','tax','expense'].map(k=>[k,rows.filter(r=>r.kind===k).reduce((a,r)=>a+r.minor,0)]))}});
const all=(stripe=[],railway=[])=>requiredFamilies.map(f=>receipt(f,f==='stripe'?stripe:f==='railway'?railway:[]));
const report=(receipts, p=policy)=>monthlyReport({window:w,policy:p,receipts});
describe('monthly owner finance',()=>{
  it('keeps missing/unapproved inventory unavailable',()=>{
    expect(report([]).portfolio.operatingResult).toBeNull();
    expect(report(all(),{...policy,approved:false}).portfolio.netCollected).toBeNull();
    expect(report(all(),{...policy,sources:policy.sources.slice(0,2)}).portfolio.operatingResult).toBeNull();
  });
  it('reports independently verified zero, signed adjustments and a margin only with complete sources',()=>{
    expect(report(all()).portfolio.netCollected).toBe(0);
    expect(report(all()).portfolio.operatingMarginPct).toBeNull();
    const result=report(all([row('a','collection',10000),row('b','customer_return',1000),row('c','tax',500),row('d','expense',300)], [row('e','expense',2000)]));
    expect(result.portfolio).toMatchObject({netCollected:8500,operatingExpenses:2300,operatingResult:6200,burn:0});
    expect(result.portfolio.operatingMarginPct).toBeCloseTo(72.941);
  });
  it('withholds totals when one provider is absent; retains verified revenue independently',()=>{
    const result=report(all([row('a','collection',1000)]).filter(r=>r.source!=='railway'));
    expect(result.portfolio.netCollected).toBe(1000);
    expect(result.portfolio.operatingExpenses).toBeNull();
    expect(result.portfolio.operatingResult).toBeNull();
  });
  it('deduplicates across sources by quarantining both copies',()=>{
    const result=report(all([row('same','expense',300)],[row('same','expense',300)]));
    expect(result.expenseComplete).toBe(false);expect(result.portfolio.observed).toBeNull();
  });
  it('rejects duplicate receipt, invalid control, test mode, wrong account, mixed currency and unknown scopes',()=>{
    const valid=receipt('stripe',[row('a','collection',100)]);
    for(const bad of [{...valid,mode:'test'},{...valid,account:'wrong'},{...valid,currency:'EUR'},{...valid,control:{...valid.control,collection:99}},{...valid,rows:[{...valid.rows[0],scopeVerified:false}]}]){
      expect(report([bad,...all().filter(r=>r.source!=='stripe')]).portfolio.netCollected).toBeNull();
    }
    expect(report([valid,valid,...all().filter(r=>r.source!=='stripe')]).portfolio.netCollected).toBeNull();
  });
  it('conserves signed cents; blocks product-level loaded results for shared costs',()=>{
    expect(allocate(-5,{carebase:1,breathe:1},defaultProducts)).toEqual({breathe:-3,carebase:-2});
    const result=report(all([row('a','collection',1000)],[row('b','expense',400,{shared:1})]));
    expect(result.portfolio.operatingResult).toBe(600);
    expect(result.products['caremetric-intel'].operatingResult).toBeNull();
    expect(result.products['caremetric-intel'].netCollected).toBe(1000);
    expect(result.products['caremetric-intel'].operatingExpenses).toBeNull();
    expect(result.products.shared.observed.expense).toBe(400);
  });
  it('excludes affirmatively verified unrelated expenses without omitting them from invoice controls',()=>{
    const result=report(all([],[row('a','expense',500,{}, {scope:'excluded'})]));
    expect(result.expenseComplete).toBe(true);expect(result.portfolio.operatingExpenses).toBe(0);
  });
  it('rejects unreviewed extra feeds and noncanonical diagnostics',()=>{
    expect(report([...all(),{source:'duplicate-import'}]).expenseComplete).toBe(false);
    expect(report(all([],[row('a','expense',500,{}, {basis:'diagnostic'})])).expenseComplete).toBe(false);
  });
  it('uses completed Eastern days and month boundary, with no first-day zero',()=>{
    const windows=financeMonths('2026-11',2,now());
    expect(windows[1]).toMatchObject({month:'2026-11',start:'2026-11-01T04:00:00.000Z',end:'2026-11-29T05:00:00.000Z',calendarClosed:false});
    expect(financeMonths('2026-12',1,new Date('2026-12-01T05:00:00Z'))[0].empty).toBe(true);
    expect(()=>financeMonths('2026-12',1,now())).toThrow();
  });
  it('isolates a missing month and does not expose receipt identities or details',async()=>{
    const read=vi.fn(async month=>month==='2026-10'?{policy,receipts:all([row('private-event','collection',100)])}:null);
    const dashboard=financialDashboard({read,now});
    const data=await dashboard('2026-11',2);
    expect(data.reports[0].portfolio.netCollected).toBe(100);
    expect(data.reports[1].portfolio.netCollected).toBeNull();
    expect(JSON.stringify(data)).not.toContain('private-event');
    await dashboard('2026-11',2);expect(read).toHaveBeenCalledTimes(2);
  });
  it('authorizes every read before access, including repeated requests',async()=>{
    const financialAnalytics=vi.fn(async()=>({version:1}));
    const query=vi.fn(async()=>({rows:[{result:{}}]}));
    const admin=agentAdmin({actions:{},financialAnalytics,session:async(_token,work)=>work({query})});
    await expect(admin.financialAnalytics('token',{month:'2026-99',count:1})).rejects.toBeTruthy();
    await admin.financialAnalytics('token',{month:'2026-10',count:1});
    query.mockRejectedValueOnce(Object.assign(new Error('forbidden'),{code:'42501'}));
    await expect(admin.financialAnalytics('token',{month:'2026-10',count:1})).rejects.toBeTruthy();
    expect(financialAnalytics).toHaveBeenCalledTimes(1);
  });
  it('withholds YTD for omitted months and weights margins by revenue',()=>{
    const monthly=(month,revenue,expense)=>({month,portfolio:{netCollected:revenue,operatingExpenses:expense},products:{}});
    const reports=[monthly('2026-01',100,80),monthly('2026-02',900,180)];
    expect(yearToDate(reports,'2026-02').portfolio).toMatchObject({netCollected:1000,operatingExpenses:260,operatingResult:740,operatingMarginPct:74});
    expect(yearToDate(reports.slice(1),'2026-02').portfolio.netCollected).toBeNull();
    expect(yearToDate([reports[0],monthly('2026-02',900,null)],'2026-02').portfolio.operatingMarginPct).toBeNull();
  });
  it('requires actual Stripe controls when live audit is selected, with no fallback on mismatch',async()=>{
    const livePolicy={...policy,sources:policy.sources.map(s=>s.family==='stripe'?{...s,verification:'live_ledger'}:s)};
    const ledgerControls={'usd:charge':{count:1,gross:100,fee:0,net:100}};
    const stripe={...receipt('stripe',[row('a','collection',100)]),ledgerControls,ledgerControlReceipt:'independent-stripe'};
    const read=async()=>({policy:livePolicy,receipts:[stripe,...all().filter(s=>s.source!=='stripe')]});
    const audit=vi.fn(async()=>({account:stripe.account,start:w.start,end:w.end,complete:true,controls:ledgerControls}));
    expect((await financialDashboard({read,now,audit})('2026-10',1)).reports[0].portfolio.netCollected).toBe(100);
    expect((await financialDashboard({read,now,audit:null,stripeKey:null})('2026-10',1)).reports[0].portfolio.netCollected).toBeNull();
    expect((await financialDashboard({read,now,audit:async()=>({account:stripe.account,start:w.start,end:w.end,complete:true,controls:{}})})('2026-10',1)).reports[0].portfolio.netCollected).toBeNull();
  });
  it('reads Stripe with GET only, no payout/customer details returned; refuses general and wrong-account keys',async()=>{
    const fetchImpl=vi.fn(async url=>({ok:true,json:async()=>url.pathname==='/v1/account'?{id:'acct_1SinLKB06O2UFlNz'}:{object:'list',has_more:false,data:[{id:'txn_abc',created:Date.parse(w.start)/1000,amount:1000,fee:30,net:970,currency:'usd',reporting_category:'charge',source:'private_customer'}]}}));
    const result=await stripeLedgerControls({key:'rk_live_fixture',start:w.start,end:w.end,fetchImpl});
    expect(result.controls['usd:charge']).toEqual({count:1,gross:1000,fee:30,net:970});
    expect(JSON.stringify(result)).not.toContain('private_customer');
    expect(fetchImpl.mock.calls.every(call=>call[1].method==='GET')).toBe(true);
    await expect(stripeLedgerControls({key:'sk_live_fixture',start:w.start,end:w.end,fetchImpl})).rejects.toThrow();
    await expect(stripeLedgerControls({key:'rk_live_fixture',start:w.start,end:w.end,fetchImpl:async()=>({ok:true,json:async()=>({id:'acct_wrong'})})})).rejects.toThrow();
  });
});
