import {describe,it,expect,vi} from 'vitest';
import {planFixedRollout,activateFixedRollout,reconcileExistingFixedTrial,reconcileFixedRolloutTrials} from './intel-fixed-rollout.mjs';
import {fixedCouponId} from './intel-fixed-intro.mjs';
const app='caremetric-intel',tenant='c1b3bfe9-b62e-4986-bda5-89e6db2d5e30';
const version='0123456789abcdef';
const rates=[['starter',9900,12900],['growth',19900,24900],['pro',49900,59900]].flatMap(([plan,i,r])=>['month','year'].map(interval=>({plan,interval,introductory_cents:i*(interval==='year'?10:1),regular_cents:r*(interval==='year'?10:1)})));
const catalog={app,version,founding_offer:{kind:'fixed_introductory_rate',rates}};
const products=['starter','growth','pro'].map(plan=>({id:'prod_'+plan,active:true,metadata:{app,kind:'plan',entitlement:plan}}));
const now=Date.parse('2026-11-29T00:00:00Z')/1000;
const trialEnd=now+15*86400;
function fixture() {
  const prices=rates.flatMap(rate=>{
    const id='price_'+rate.plan+'_'+rate.interval;
    const common={product:'prod_'+rate.plan,type:'recurring',currency:'usd',recurring:{interval:rate.interval,interval_count:1}};
    return [{...common,id:id+'_old',active:true,unit_amount:rate.introductory_cents,lookup_key:rate.plan+'_'+rate.interval},
      {...common,id:id+'_regular',active:false,unit_amount:rate.regular_cents,metadata:{app,hub_replaces:id+'_old',pricing_model:'flat',hub_intel_intro:'v1',release_stage:'pending_billing_verification'}}];
  });
  const plan=planFixedRollout(catalog,products,prices);
  const entry=plan.find(p=>p.rate.plan==='growth'&&p.rate.interval==='month');
  const sub={id:'sub_test',status:'trialing',customer:'cus_test',metadata:{app,hub_source:'app_trial',hub_tenant_id:tenant},
    trial_start:trialEnd-30*86400,trial_end:trialEnd,collection_method:'charge_automatically',
    trial_settings:{end_behavior:{missing_payment_method:'cancel'}},discounts:[],items:{data:[{id:'si_test',price:{id:entry.old.id},quantity:1}],has_more:false},latest_invoice:'in_zero'};
  const coupons=plan.map(({rate:r})=>({id:r.coupon,valid:true,currency:'usd',amount_off:r.regular_cents-r.introductory_cents,duration:'repeating',duration_in_months:12,percent_off:null,applies_to:{products:[r.product]},metadata:{app,hub_intel_intro:'v1',interval:r.interval,price:r.price}}));
  const paid=[];
  const clone=structuredClone;
  const live={
    get:vi.fn(async path=>{
      if(path==='/v1/subscriptions/'+sub.id)return clone(sub);
      if(path==='/v1/customers/cus_test')return {id:'cus_test',metadata:{hub_tenant_id:tenant}};
      if(path==='/v1/invoices/in_zero')return {id:'in_zero',amount_due:0,total:0};
      if(path.startsWith('/v1/prices/'))return clone(prices.find(p=>path.endsWith(p.id)));
      if(path.startsWith('/v1/coupons/'))return clone(coupons.find(c=>path.endsWith(c.id)));
      throw Error('unexpected GET '+path);
    }),
    list:vi.fn(async(path,params)=>{
      if(path==='/v1/invoices')return paid;
      if(path==='/v1/subscriptions')return !params.price||params.price===sub.items.data[0].price.id?[clone(sub)]:[];
      throw Error('unexpected list '+path);
    }),
    post:vi.fn(async(path,body)=>{
      if(path.startsWith('/v1/prices/')){
        const p=prices.find(p=>path.endsWith(p.id));
        const {metadata,...fields}=body; Object.assign(p,fields);Object.assign(p.metadata??={},metadata??{});
        if(body.transfer_lookup_key)for(const x of prices)if(x.id!==p.id&&x.lookup_key===p.lookup_key)x.lookup_key=null;
        return clone(p);
      }
      if(path==='/v1/subscriptions/'+sub.id){
        expect(body.proration_behavior).toBe('none');
        expect(body).not.toHaveProperty('trial_end');
        expect(body).not.toHaveProperty('discounts');
        Object.assign(sub.metadata,body.metadata);
        sub.items.data[0].price={id:body.items[0].price};
        return clone(sub);
      }
      throw Error('unexpected POST '+path);
    })
  };
  return {prices,plan,entry,sub,coupons,paid,live};
}
describe('staged Intel renewal release',()=>{
  it('binds all six staged prices and refuses ambiguous or missing predecessors',()=>{
    const f=fixture();
    expect(f.plan.map(({rate})=>rate.regular_cents)).toEqual([12900,129000,24900,249000,59900,599000]);
    expect(f.plan.every(({rate})=>rate.coupon===fixedCouponId(rate))).toBe(true);
    expect(()=>planFixedRollout(catalog,products,f.prices.slice(1))).toThrow(/predecessor/);
    const extra={...f.prices[1],id:'price_duplicate'};
    expect(()=>planFixedRollout(catalog,products,[...f.prices,extra])).toThrow(/exactly one/);
  });
  it('checks every coupon before writing, then activates staged prices and replays without duplicate prices',async()=>{
    const f=fixture(), mirror=vi.fn();
    f.coupons[5].amount_off++;
    await expect(activateFixedRollout(f.live,f.plan,mirror)).rejects.toThrow();
    expect(f.live.post).not.toHaveBeenCalled();
    f.coupons[5].amount_off--;
    await activateFixedRollout(f.live,f.plan,mirror);
    expect(f.live.post).toHaveBeenCalledTimes(12);
    expect(f.prices.filter(p=>p.active)).toHaveLength(6);
    expect(f.prices.filter(p=>p.active).map(p=>p.unit_amount)).toEqual(rates.map(r=>r.regular_cents));
    expect(f.prices.filter(p=>p.active).every(p=>p.metadata.release_stage==='verified_active')).toBe(true);
    await activateFixedRollout(f.live,planFixedRollout(catalog,products,f.prices),mirror);
    expect(f.live.post).toHaveBeenCalledTimes(12);
    expect(f.prices).toHaveLength(12);
  });
  it('previews and reconciles only the free trial, keeps dates and zero invoice, and replays safely',async()=>{
    const f=fixture();
    expect(await reconcileExistingFixedTrial(f.live,f.sub.id,f.entry,{nowSeconds:now,dryRun:true})).toMatchObject({state:'eligible'});
    expect(f.live.post).not.toHaveBeenCalled();
    await activateFixedRollout(f.live,f.plan);
    const result=await reconcileFixedRolloutTrials(f.live,f.plan,{nowSeconds:now});
    expect(result.reconciled).toBe(1);
    expect(result.already_reconciled).toBe(0);
    expect(f.sub.trial_end).toBe(trialEnd);
    expect(f.sub.trial_start).toBe(trialEnd-30*86400);
    expect(f.sub.discounts).toEqual([]);
    expect(f.sub.metadata.hub_intel_intro).toBe('v1');
    expect(f.sub.items.data[0].price.id).toBe(f.entry.rate.price);
    const replay=await reconcileFixedRolloutTrials(f.live,planFixedRollout(catalog,products,f.prices),{nowSeconds:now});
    expect(replay.already_reconciled).toBe(1);
    expect(replay.reconciled).toBe(0);
    expect(f.live.post.mock.calls.filter(([path])=>path.startsWith('/v1/subscriptions/'))).toHaveLength(1);
  });
  it('accepts an already-enrolled trial with valid add-ons without writing or changing its terms',async()=>{
    const f=fixture();
    await activateFixedRollout(f.live,f.plan);
    await reconcileExistingFixedTrial(f.live,f.sub.id,f.entry,{nowSeconds:now});
    const addOn={id:'price_extra',active:true,product:{id:'prod_extra',active:true,metadata:{app,kind:'addon',entitlement:'extra_seat'}},
      currency:'usd',type:'recurring',recurring:{interval:'month',interval_count:1},unit_amount:3900};
    f.prices.push(addOn);
    f.sub.items.data.unshift({id:'si_extra',price:{id:addOn.id},quantity:2});
    const before=structuredClone(f.sub);
    f.live.post.mockClear();
    expect(await reconcileExistingFixedTrial(f.live,f.sub.id,f.entry,{nowSeconds:now})).toEqual({state:'already_reconciled'});
    expect(f.sub).toEqual(before);
    expect(f.live.post).not.toHaveBeenCalled();
    addOn.recurring.interval='year';
    await expect(reconcileExistingFixedTrial(f.live,f.sub.id,f.entry,{nowSeconds:now})).rejects.toThrow(/add-on/);
    addOn.recurring.interval='month';
    addOn.product.metadata.kind='plan';
    await expect(reconcileExistingFixedTrial(f.live,f.sub.id,f.entry,{nowSeconds:now})).rejects.toThrow(/add-on/);
    expect(f.live.post).not.toHaveBeenCalled();
  });
  it('preserves historical agreements, refuses unsafe near-expiry trials and nonstandard changes',async()=>{
    const f=fixture();
    f.sub.metadata.hub_founders_sale='legacy';
    expect(await reconcileExistingFixedTrial(f.live,f.sub.id,f.entry,{nowSeconds:now})).toMatchObject({state:'protected_legacy'});
    delete f.sub.metadata.hub_founders_sale;
    f.paid.push({id:'in_paid',total:100,subtotal:100,subscription:f.sub.id});
    expect(await reconcileExistingFixedTrial(f.live,f.sub.id,f.entry,{nowSeconds:now})).toMatchObject({state:'protected_history'});
    f.paid.length=0;
    await expect(reconcileExistingFixedTrial(f.live,f.sub.id,f.entry,{nowSeconds:trialEnd-60})).rejects.toThrow(/review/);
    f.sub.items.data[0].quantity=2;
    await expect(reconcileExistingFixedTrial(f.live,f.sub.id,f.entry,{nowSeconds:now})).rejects.toThrow(/review/);
    expect(f.live.post).not.toHaveBeenCalled();
  });
});
