// Provider integration check. Deliberately refuses live keys. It uses the same
// provider client and invoice reconciliation function as the production Hub.
// Run: STRIPE_INTEL_TEST_KEY=<configured test-only secret> node scripts/verify-intel-stripe-test-clocks.mjs
// The receipt contains IDs of test objects, never payment or customer details.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {stripeClient,keyMode} from '../server/stripe.mjs';
import {fixedCouponId,fixedOfferMetadata,verifyFixedCoupon,reconcileFixedIntroInvoice,paidYear} from '../server/intel-fixed-intro.mjs';
const key=process.env.STRIPE_INTEL_TEST_KEY;
if(keyMode(key)!=='test')throw Error('A dedicated Stripe TEST-mode key is required. No requests were made.');
const stripe=stripeClient({secretKey:key});
const account=await stripe.get('/v1/account');
assert.equal(account.id,process.env.STRIPE_INTEL_TEST_ACCOUNT||'acct_1SinLKB06O2UFlNz','Wrong test account');
const catalog=JSON.parse(readFileSync(new URL('../server/fixtures/intel-fixed-catalog.json',import.meta.url),'utf8'));
const run=randomUUID();
const tag={app:'caremetric-intel',intel_clock_test:run};
const ref=v=>typeof v==='string'?v:v?.id;
const day=86400, hour=3600;
const started=Math.floor(Date.now()/1000)-60;
const post=(path,body,id)=>stripe.post(path,body,{idempotencyKey:'intel-clock-'+run+'-'+id});
const testObjects=[];
async function until(read,condition,label,timeout=240000){
  const deadline=Date.now()+timeout;
  do{const value=await read();if(condition(value))return value;await sleep(2000);}while(Date.now()<deadline);
  throw Error(label+' timed out; no verification receipt issued.');
}
async function advance(clock,frozen_time,step){
  await post('/v1/test_helpers/test_clocks/'+clock+'/advance',{frozen_time},clock+'-'+step);
  await until(()=>stripe.get('/v1/test_helpers/test_clocks/'+clock),v=>{
    if(v.status==='internal_failure')throw Error('Stripe test clock failed');
    return v.status==='ready'&&v.frozen_time===frozen_time;
  },'test clock '+step);
}
async function planProduct(plan){
  const p=await post('/v1/products',{name:'TEST Intel '+plan+' '+run,metadata:{...tag,kind:'plan',entitlement:plan}},'product-'+plan);
  assert.equal(p.livemode,false);testObjects.push(p.id);return p.id;
}
async function trialInvoice(sub,customer,periodStart){
  return until(async()=>{
    const invoices=await stripe.list('/v1/invoices',{customer,subscription:sub},1000);
    if(invoices.truncated)throw Error('Incomplete invoice history');
    return invoices.find(i=>i.billing_reason==='subscription_cycle'&&i.subtotal>0&&i.period_end>=periodStart);
  },v=>Boolean(v),'first paid or renewal invoice');
}
// A paid service interval comes from the actual provider line, not approximate
// 30-day arithmetic. This also handles month-end and leap-year anchors.
async function positivePlanLine(invoice,price){
  const lines=await stripe.list('/v1/invoices/'+invoice.id+'/lines',{},1000);
  const plan=lines.filter(l=>ref(l.price??l.pricing?.price_details?.price)===price&&l.amount>0);
  assert.equal(plan.length,1,'Exactly one positive base-plan line');
  return plan[0];
}
const results=[];
try {
  const products=Object.fromEntries(await Promise.all(['starter','growth','pro'].map(async p=>[p,await planProduct(p)])));
  for(const item of catalog.founding_offer.rates){
    const label=item.plan+'-'+item.interval, product=products[item.plan];
    const price=await post('/v1/prices',{product,currency:'usd',unit_amount:item.regular_cents,recurring:{interval:item.interval},metadata:{...tag,pricing_model:'flat'}},'price-'+label);
    assert.equal(price.livemode,false);
    const bound={...item,product,price:price.id,version:catalog.version};
    const rate={...bound,coupon:fixedCouponId(bound)};
    await verifyFixedCoupon(stripe,rate,{create:true});
    const clock=await post('/v1/test_helpers/test_clocks',{frozen_time:started,name:'Intel '+label+' '+run},'clock-'+label);
    testObjects.push(clock.id);
    const tenant=randomUUID();
    const customer=await post('/v1/customers',{name:'TEST ONLY '+label,test_clock:clock.id,metadata:{...tag,hub_tenant_id:tenant}},'customer-'+label);
    assert.equal(customer.livemode,false);
    const trialEnd=started+30*day;
    const sub=await post('/v1/subscriptions',{customer:customer.id,items:[{price:price.id,quantity:1}],trial_end:trialEnd,
      collection_method:'charge_automatically',trial_settings:{end_behavior:{missing_payment_method:'cancel'}},
      metadata:{...tag,hub_tenant_id:tenant,hub_source:'app_trial',...fixedOfferMetadata(rate,'trial')}},'trial-'+label);
    assert.equal(sub.livemode,false);assert.equal(sub.status,'trialing');assert.equal(sub.trial_end,trialEnd);
    assert.equal(sub.default_payment_method,null);
    const zero=await stripe.get('/v1/invoices/'+ref(sub.latest_invoice));assert.equal(zero.total,0);
    // Stripe's documented test-only payment method; no live card data is used.
    const pm=await post('/v1/payment_methods/pm_card_visa/attach',{customer:customer.id},'pm-'+label);
    await post('/v1/customers/'+customer.id,{invoice_settings:{default_payment_method:pm.id}},'default-card-'+label);
    await post('/v1/subscriptions/'+sub.id,{default_payment_method:pm.id},'subscription-card-'+label);
    const expectedCount=item.interval==='month'?12:1, anniversary=paidYear(trialEnd).end;
    let period=trialEnd;
    const receipts=[];
    for(let n=0;n<=expectedCount;n++){
      await advance(clock.id,period,'invoice-'+n);
      // The newly generated paid-period invoice must have the expected service start.
      const invoice=await until(async()=>{
        const listed=await stripe.list('/v1/invoices',{customer:customer.id,subscription:sub.id},1000);
        if(listed.truncated)throw Error('Incomplete invoice list');
        for(const inv of listed.filter(i=>i.billing_reason==='subscription_cycle'&&i.subtotal>0)){
          const line=await positivePlanLine(inv,price.id);
          if(line.period.start===period)return inv;
        }
        return null;
      },Boolean,'invoice for service period '+n);
      assert.equal(invoice.status,'draft','Invoice must be reviewed before auto-finalization');
      const line=await positivePlanLine(invoice,price.id);
      assert.equal(line.amount,item.regular_cents);
      assert.equal(n===expectedCount,period===anniversary,'The first regular invoice begins at the paid-year anniversary');
      await reconcileFixedIntroInvoice(stripe,invoice.id);
      // Replay provider reconciliation to exercise idempotency, then let Stripe
      // finalize and charge automatically under the test clock.
      await reconcileFixedIntroInvoice(stripe,invoice.id);
      const expected=n<expectedCount?item.introductory_cents:item.regular_cents;
      let checked=await stripe.get('/v1/invoices/'+invoice.id);
      assert.equal(checked.total,expected);
      assert.equal(checked.collection_method,'charge_automatically');
      await advance(clock.id,period+2*hour,'settle-'+n);
      checked=await until(()=>stripe.get('/v1/invoices/'+invoice.id),v=>v.status==='paid','automatic payment');
      assert.equal(checked.amount_paid,expected);assert.equal(checked.livemode,false);
      receipts.push({invoice:invoice.id,start:period,end:line.period.end,amount:checked.amount_paid,status:checked.status});
      period=line.period.end;
    }
    results.push({plan:item.plan,interval:item.interval,trial_end:trialEnd,anniversary,price:price.id,coupon:rate.coupon,test_clock:clock.id,receipts});
    console.log(JSON.stringify({plan:item.plan,interval:item.interval,paid_invoices:receipts.length,first:receipts[0].amount,renewal:receipts.at(-1).amount,verified:true}));
  }
  assert.equal(results.length,6);
  const receipt={kind:'intel-stripe-test-clocks-v1',run,livemode:false,account:account.id,verified:true,results};
  writeFileSync(process.env.STRIPE_INTEL_TEST_RECEIPT||'intel-stripe-test-clock-receipt.json',JSON.stringify(receipt,null,2)+'\n');
  console.log('All six Stripe test-clock scenarios passed.');
} catch(error) {
  // No success receipt on a partial run. Test objects are intentionally retained
  // for diagnosis; never delete or modify a live subscription.
  console.error('Stripe test-clock verification failed:',error.message);
  process.exitCode=1;
}
