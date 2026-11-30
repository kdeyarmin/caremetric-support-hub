import { describe, it, expect, vi } from 'vitest';
import { bindFixedRates, createIntelFixedIntro, fixedCouponId, fixedOfferMetadata, fixedQuote, fixedHistoryEligible, fixedSubscriptionOffer, paidYear, reconcileFixedIntroInvoice, confirmedTrialIntroAgreement } from './intel-fixed-intro.mjs';

const app = 'caremetric-intel', tenant = 'c1b3bfe9-b62e-4986-bda5-89e6db2d5e30';
const catalog = {app, version:'0123456789abcdef', founding_offer:{kind:'fixed_introductory_rate', rates:[
  ['starter',9900,12900], ['growth',19900,24900], ['pro',49900,59900],
].flatMap(([plan,introductory_cents,regular_cents])=>[
  {plan,interval:'month',introductory_cents,regular_cents},
  {plan,interval:'year',introductory_cents:introductory_cents*10,regular_cents:regular_cents*10},
])}};
const products = ['starter','growth','pro'].map(plan=>({id:'prod_'+plan,active:true,metadata:{app,kind:'plan',entitlement:plan}}));
const prices = catalog.founding_offer.rates.map(r=>({id:'price_'+r.plan+'_'+r.interval,product:'prod_'+r.plan,active:true,type:'recurring',currency:'usd',unit_amount:r.regular_cents,recurring:{interval:r.interval,interval_count:1}}));
const bound = bindFixedRates(catalog,products,prices);
const seconds = iso=>Date.parse(iso)/1000;
const trialEnd=seconds('2027-01-01T00:00:00Z'), end=seconds('2028-01-01T00:00:00Z');
const couponObject = rate=>({id:rate.coupon,valid:true,percent_off:null,amount_off:rate.regular_cents-rate.introductory_cents,currency:'usd',duration:'repeating',duration_in_months:12,applies_to:{products:[rate.product]},metadata:{app,hub_intel_intro:'v1',interval:rate.interval,price:rate.price}});
// Current Stripe discount shape; repeating coupons are not valid direct
// invoice discounts. The subscription's existing discount ID is reusable.
const discount = rate=>({id:'di_intro',source:{type:'coupon',coupon:rate.coupon}});
function fixture({interval='month',start=trialEnd,periodEnd=seconds('2027-02-01T00:00:00Z'),applied=false,origin='trial',marker=true}={}) {
  const rate=bound.find(r=>r.plan==='growth'&&r.interval===interval);
  const sub={id:'sub_test',customer:'cus_test',metadata:{app,hub_tenant_id:tenant,...(marker?fixedOfferMetadata(rate,origin):{})},trial_end:trialEnd,start_date:trialEnd,status:'active',discounts:applied?[discount(rate)]:[],items:{data:[{id:'si_plan',price:{id:rate.price},quantity:1}],has_more:false}};
  const invoice={id:'in_test',subscription:sub.id,customer:sub.customer,billing_reason:'subscription_cycle',currency:'usd',status:'draft',subtotal:rate.regular_cents,total:rate.regular_cents,auto_advance:true,discounts:applied?[discount(rate)]:[],total_discount_amounts:applied?[{amount:rate.regular_cents-rate.introductory_cents}]:[],metadata:{}};
  const lines=[{price:{id:rate.price},quantity:1,amount:rate.regular_cents,period:{start,end:periodEnd}}];
  const history=[sub], invoices=[];
  const account={id:sub.customer,metadata:{hub_tenant_id:tenant},discount:null};
  const live={
    get:vi.fn(async path=>{
      if(path==='/v1/invoices/in_test')return invoice;
      if(path==='/v1/subscriptions/sub_test')return sub;
      if(path==='/v1/customers/cus_test')return account;
      if(path.startsWith('/v1/coupons/'))return couponObject(bound.find(r=>path.endsWith(r.coupon)));
      if(path.startsWith('/v1/prices/'))return prices.find(p=>path.endsWith(p.id));
      if(path.startsWith('/v1/products/'))return products.find(p=>path.endsWith(p.id));
      throw Error('unexpected GET '+path);
    }),
    list:vi.fn(async path=>{if(path==='/v1/invoices/in_test/lines')return lines;if(path==='/v1/subscriptions')return history;if(path==='/v1/invoices')return invoices;throw Error('unexpected list '+path)}),
    post:vi.fn(async(path,body)=>{
      const target=path==='/v1/subscriptions/sub_test'?sub:path==='/v1/invoices/in_test'?invoice:null;
      if(!target)throw Error('unexpected POST '+path);
      if(body.metadata)Object.assign(target.metadata,body.metadata);
      if(body.auto_advance!==undefined)target.auto_advance=body.auto_advance;
      if(body.discounts){
        if(target===invoice && body.discounts.some(d=>d.coupon))throw Error('Repeating coupon cannot be applied to a one-time object');
        target.discounts=body.discounts.map(d=>d.coupon?discount(rate):d.discount==='di_intro'?discount(rate):{id:d.discount,coupon:'other'});
        if(target===invoice){
          invoice.total_discount_amounts=target.discounts.filter(d=>(d.source?.coupon??d.coupon)===rate.coupon).map(()=>({amount:rate.regular_cents-rate.introductory_cents}));
          invoice.total=invoice.subtotal-invoice.total_discount_amounts.reduce((sum,d)=>sum+d.amount,0);
        }
      }
      return target;
    }),
  };
  return {rate,sub,invoice,lines,history,invoices,account,live};
}

describe('Intel fixed introductory billing',()=>{
  it('binds the six exact catalog prices and computes the discount independently of add-ons',()=>{
    expect(bound.map(r=>[r.introductory_cents,r.regular_cents])).toEqual([[9900,12900],[99000,129000],[19900,24900],[199000,249000],[49900,59900],[499000,599000]]);
    expect(new Set(bound.map(fixedCouponId)).size).toBe(6);
    expect(fixedQuote(bound[2],25900)).toMatchObject({recurring_subtotal:20900,standard_recurring_subtotal:25900,introductory_offer:{savings:5000,months:12}});
    expect(()=>bindFixedRates(catalog,products,prices.slice(1))).toThrow();
    expect(()=>bindFixedRates(catalog,products,[...prices, {...prices[0],id:'price_duplicate'}])).toThrow();
  });
  it('uses a calendar anniversary with leap-day clamping',()=>expect(paidYear(seconds('2028-02-29T12:00:00Z')).end).toBe(seconds('2029-02-28T12:00:00Z')));
  it('requires verified coupons and eligible billing history before enrollment',async()=>{
    const f=fixture(), offer=createIntelFixedIntro({enabled:()=>true});
    await expect(offer.select(f.live,{app,tenant,customer:null,lines:[{price:f.rate.price,quantity:1}]})).rejects.toThrow();
    await offer.configure(f.live,catalog,products,prices);
    expect(await offer.select(f.live,{app,tenant,customer:null,lines:[{price:f.rate.price,quantity:1}]})).toEqual(f.rate);
    await expect(offer.select(f.live,{app,tenant,customer:null,lines:[{price:f.rate.price,quantity:2}]})).rejects.toThrow();
    expect(await fixedHistoryEligible(f.live,f.sub.customer,{tenant})).toBe(false);
    expect(await fixedHistoryEligible(f.live,f.sub.customer,{tenant,ownSubscription:f.sub.id})).toBe(true);
    f.account.metadata.hub_tenant_id='different';
    expect(await fixedHistoryEligible(f.live,f.sub.customer,{tenant,ownSubscription:f.sub.id})).toBe(false);
  });
  it('allows verified administrator private and Enterprise contracts without discounting or bypassing public rates',async()=>{
    const f=fixture(), offer=createIntelFixedIntro({enabled:()=>true});
    await offer.configure(f.live,catalog,products,prices);
    const original=f.live.get.getMockImplementation();
    const enterprise={id:'prod_enterprise',active:true,metadata:{app,kind:'plan',entitlement:'enterprise'}};
    const privatePrice={...prices[2],id:'price_private',product:products[1],metadata:{hub_tenant_id:tenant}};
    const enterprisePrice={...prices[3],id:'price_enterprise',product:enterprise};
    const stalePublic={...prices[2],id:'price_stale_public'};
    f.live.get.mockImplementation(async(path,...args)=>{
      const p=[privatePrice,enterprisePrice,stalePublic].find(p=>path==='/v1/prices/'+p.id);
      return p ?? original(path,...args);
    });
    const select=(price,options={})=>offer.select(f.live,{app,tenant,customer:null,lines:[{price,quantity:1}],allowCustomContract:true,...options});
    expect(await select(privatePrice.id)).toBeNull();
    expect(await select(enterprisePrice.id)).toBeNull();
    await expect(select(privatePrice.id,{tenant:'c1b3bfe9-b62e-4986-bda5-89e6db2d5e31'})).rejects.toThrow();
    await expect(select(privatePrice.id,{allowCustomContract:false})).rejects.toThrow();
    await expect(select(stalePublic.id)).rejects.toThrow();
    expect(await select(f.rate.price)).toEqual(f.rate);
    await expect(offer.select(f.live,{app,tenant,customer:null,allowCustomContract:true,lines:[{price:f.rate.price,quantity:1},{price:privatePrice.id,quantity:1}]})).rejects.toThrow();
    expect(f.live.post).not.toHaveBeenCalled();
  });
  it('confirms only a scoped, current provider-backed trial agreement, without provider writes',async()=>{
    const f=fixture();
    f.sub.status='trialing';
    const entitlement={app,status:'trialing',entitled:true,tenant_id:tenant,products:[{kind:'plan',status:'trialing',key:'growth',subscription:f.sub.id}]};
    expect(await confirmedTrialIntroAgreement(f.live,entitlement,trialEnd-60)).toEqual({
      kind:'fixed_introductory_rate',plan:'growth',interval:'month',introductory_cents:19900,regular_cents:24900,duration_months:12,starts_at:trialEnd,ends_at:end,
    });
    expect(await confirmedTrialIntroAgreement(f.live,{...entitlement,tenant_id:'other'},trialEnd-60)).toBeNull();
    expect(await confirmedTrialIntroAgreement(f.live,entitlement,trialEnd)).toBeNull();
    f.sub.metadata.hub_intel_intro='';
    expect(await confirmedTrialIntroAgreement(f.live,entitlement,trialEnd-60)).toBeNull();
    expect(f.live.post).not.toHaveBeenCalled();
  });
  it('starts the first paid month at conversion, attaches the exact discount, and replays without a second mutation',async()=>{
    const f=fixture();
    expect(fixedSubscriptionOffer(f.sub).start).toBe(trialEnd);
    expect(await reconcileFixedIntroInvoice(f.live,f.invoice.id)).toBe(true);
    expect(f.invoice.total_discount_amounts).toEqual([{amount:5000}]);
    expect(f.sub.metadata.hub_intel_intro_start).toBe(String(trialEnd));
    expect(f.live.post).toHaveBeenCalledTimes(2);
    expect(f.live.post).toHaveBeenNthCalledWith(2,'/v1/invoices/in_test',{discounts:[{discount:'di_intro'}]},expect.objectContaining({idempotencyKey:'hub-intel-intro-invoice-discount-in_test'}));
    expect(f.invoice.total).toBe(19900);
    await reconcileFixedIntroInvoice(f.live,f.invoice.id);
    expect(f.live.post).toHaveBeenCalledTimes(2);
  });
  it('retries a partially reconciled trial by reusing its existing discount without redeeming the coupon twice',async()=>{
    const f=fixture();
    f.sub.discounts=[discount(f.rate)];
    expect(await reconcileFixedIntroInvoice(f.live,f.invoice.id)).toBe(true);
    expect(f.live.post).toHaveBeenCalledTimes(1);
    expect(f.live.post).toHaveBeenCalledWith('/v1/invoices/in_test',{discounts:[{discount:'di_intro'}]},expect.anything());
    expect(f.invoice.total).toBe(19900);
  });
  it('holds a draft invoice when Stripe rejects the discount update, then safely retries',async()=>{
    const f=fixture(), original=f.live.post.getMockImplementation();
    f.live.post.mockImplementation(async(path,body,...args)=>{
      if(path==='/v1/invoices/in_test' && body.discounts)throw Error('provider failure');
      return original(path,body,...args);
    });
    await expect(reconcileFixedIntroInvoice(f.live,f.invoice.id)).rejects.toThrow(/could not be reconciled/);
    expect(f.invoice.auto_advance).toBe(false);
    expect(f.invoice.metadata.hub_intel_intro_hold).toBe('held');
    expect(f.sub.discounts).toEqual([discount(f.rate)]);
    f.live.post.mockImplementation(original);
    await expect(reconcileFixedIntroInvoice(f.live,f.invoice.id)).resolves.toBe(true);
    expect(f.invoice.total).toBe(19900);
    expect(f.invoice.auto_advance).toBe(true);
    expect(f.invoice.metadata.hub_intel_intro_hold).toBe('');
  });
  it('discounts an annual first paid invoice and restores the exact regular amount at the anniversary',async()=>{
    const f=fixture({interval:'year',periodEnd:end});
    await reconcileFixedIntroInvoice(f.live,f.invoice.id);
    expect(f.invoice.total_discount_amounts).toEqual([{amount:50000}]);
    f.lines[0].period={start:end,end:seconds('2029-01-01T00:00:00Z')};
    await reconcileFixedIntroInvoice(f.live,f.invoice.id);
    expect(f.invoice.discounts).toEqual([]);
    expect(f.sub.discounts).toEqual([]);
    expect(f.invoice.subtotal).toBe(249000);
  });
  it('removes the discount at the monthly anniversary without removing other discounts',async()=>{
    const f=fixture({start:end,periodEnd:seconds('2028-02-01T00:00:00Z'),applied:true});
    f.sub.discounts.push({id:'di_other',coupon:'other'});
    f.invoice.discounts.push({id:'di_other',coupon:'other'});
    await reconcileFixedIntroInvoice(f.live,f.invoice.id);
    expect(f.sub.discounts).toEqual([{id:'di_other',coupon:'other'}]);
    expect(f.invoice.discounts).toEqual([{id:'di_other',coupon:'other'}]);
    expect(f.invoice.subtotal).toBe(24900);
  });
  it('holds an anniversary draft when Stripe rejects the expiry, then removes the discount and releases it on retry',async()=>{
    const f=fixture({start:end,periodEnd:seconds('2028-02-01T00:00:00Z'),applied:true}), original=f.live.post.getMockImplementation();
    f.invoice.total=f.invoice.subtotal-5000;
    f.live.post.mockImplementation(async(path,body,...args)=>{
      if(path==='/v1/subscriptions/sub_test' && body.discounts)throw Error('provider failure');
      return original(path,body,...args);
    });
    await expect(reconcileFixedIntroInvoice(f.live,f.invoice.id)).rejects.toThrow(/could not be removed before renewal/);
    expect(f.invoice.auto_advance).toBe(false);
    expect(f.invoice.metadata.hub_intel_intro_hold).toBe('held');
    expect(f.invoice.discounts).toEqual([discount(f.rate)]);
    f.live.post.mockImplementation(original);
    await expect(reconcileFixedIntroInvoice(f.live,f.invoice.id)).resolves.toBe(true);
    expect(f.sub.discounts).toEqual([]);
    expect(f.invoice.discounts).toEqual([]);
    expect(f.invoice.total).toBe(24900);
    expect(f.invoice.auto_advance).toBe(true);
    expect(f.invoice.metadata.hub_intel_intro_hold).toBe('');
  });
  it('holds a draft that crosses the anniversary or bills an unexpected amount',async()=>{
    const f=fixture({start:seconds('2027-12-01T00:00:00Z'),periodEnd:seconds('2028-02-01T00:00:00Z'),applied:true});
    await expect(reconcileFixedIntroInvoice(f.live,f.invoice.id)).rejects.toThrow(/anniversary/);
    expect(f.invoice.auto_advance).toBe(false);
    const g=fixture({applied:true});g.lines[0].amount++;
    await expect(reconcileFixedIntroInvoice(g.live,g.invoice.id)).rejects.toThrow(/changed/);
    expect(g.invoice.auto_advance).toBe(false);
  });
  it('does not modify an existing unmarked agreement',async()=>{
    const f=fixture({marker:false});
    expect(await reconcileFixedIntroInvoice(f.live,f.invoice.id)).toBe(false);
    expect(f.live.post).not.toHaveBeenCalled();
  });
});
