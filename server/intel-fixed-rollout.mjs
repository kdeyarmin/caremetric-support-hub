// The approved Intel renewal prices are pre-provisioned but inactive until the
// release gate is enabled. Reuse those exact provider objects (and their coupons)
// instead of creating duplicate prices through ordinary catalog synchronization.
import { normalizers, withAllSubscriptionItems } from './stripe.mjs';
import { fixedCouponId, verifyFixedCoupon, fixedHistoryEligible, fixedOfferMetadata, fixedSubscriptionOffer } from './intel-fixed-intro.mjs';
import { HttpError } from './sms-auth.mjs';

const APP = 'caremetric-intel';
const fail = message => new HttpError(409, message);
const ref = value => typeof value === 'string' ? value : value?.id;
const discounts = object => object.discounts ?? (object.discount ? [object.discount] : []);
const stage = p => p.metadata?.app === APP && p.metadata?.hub_intel_intro === 'v1' &&
  ['pending_billing_verification','verified_active'].includes(p.metadata?.release_stage);

/** All six price pairs must be unambiguous before a single provider write. */
export function planFixedRollout(catalog, products, prices) {
  const offer = catalog.founding_offer;
  if (catalog.app !== APP || offer?.kind !== 'fixed_introductory_rate' || offer.rates?.length !== 6 ||
    new Set(offer.rates.map(r => r.plan + ':' + r.interval)).size !== 6)
    throw fail('A complete six-rate Intel catalog is required.');
  const byId = new Map(prices.map(p => [p.id,p]));
  return offer.rates.map(rate => {
    const matches = products.map(normalizers.product).filter(p => p.active && p.app === APP && p.kind === 'plan' && p.entitlement_key === rate.plan);
    if (matches.length !== 1) throw fail('Intel rollout has an ambiguous plan product.');
    const product = matches[0].id;
    const recurring = prices.filter(p => {
      const v = normalizers.price(p);
      return v.product === product && v.type === 'recurring' && v.interval === rate.interval && v.interval_count === 1 &&
        v.currency === 'usd' && v.pricing_model === 'flat' && !v.tenant_id;
    });
    const candidates = recurring.filter(p => p.unit_amount === rate.regular_cents && (p.active || stage(p)));
    if (candidates.length !== 1) throw fail('Stage exactly one approved regular price for ' + rate.plan + ' ' + rate.interval + '.');
    const target = candidates[0];
    const old = target.metadata?.hub_replaces ? byId.get(target.metadata.hub_replaces) : null;
    // An already-correct active price is acceptable, but a staged replacement
    // can only replace its own previously published introductory amount.
    if ((!target.active || old) && (!stage(target) || !old || !recurring.some(p => p.id === old.id) ||
        old.unit_amount !== rate.introductory_cents || old.id === target.id))
      throw fail('Intel staged renewal price has an unexpected predecessor.');
    if (recurring.some(p => p.active && p.id !== target.id && p.id !== old?.id))
      throw fail('Multiple published Intel prices require review.');
    const bound = {...rate, product, price:target.id, version:catalog.version};
    return {rate:{...bound,coupon:fixedCouponId(bound)},target,old};
  });
}

/** Read-only validation of all provider coupons before making changes. */
export async function verifyFixedRollout(live, plan) {
  for (const {rate} of plan) await verifyFixedCoupon(live,rate);
}

/** Idempotent release: provider writes are gated by the caller's reviewed flag
 * and serialized across Hub instances. Retrying a partial activation reuses the
 * staged object. Never change a price's amount or touch another application. */
export async function activateFixedRollout(live, plan, onPrice = async () => {}) {
  await verifyFixedRollout(live,plan);
  for (const {rate,target,old} of plan) {
    const current = await live.get('/v1/prices/'+target.id);
    if (current.unit_amount !== rate.regular_cents || ref(current.product) !== rate.product ||
      current.recurring?.interval !== rate.interval || current.currency !== 'usd' || current.recurring?.interval_count !== 1)
      throw fail('Staged Intel price changed during release.');
    if (!current.active) {
      const predecessor = await live.get('/v1/prices/'+old.id);
      if (ref(predecessor.product) !== rate.product || predecessor.unit_amount !== rate.introductory_cents ||
        predecessor.recurring?.interval !== rate.interval) throw fail('Intel predecessor changed during release.');
      const updated = await live.post('/v1/prices/'+target.id,{active:true,
        ...(predecessor.lookup_key ? {lookup_key:predecessor.lookup_key,transfer_lookup_key:true} : {}),
        metadata:{release_stage:'verified_active',hub_migrate:'grandfather'}},
        {idempotencyKey:'hub-intel-fixed-activate-'+target.id});
      if (!updated.active || updated.id !== target.id) throw fail('Intel renewal price did not activate.');
      await onPrice(updated);
    } else await onPrice(current);
    if (old) {
      const predecessor = await live.get('/v1/prices/'+old.id);
      if (predecessor.active) {
        const archived = await live.post('/v1/prices/'+old.id,{active:false},
          {idempotencyKey:'hub-intel-fixed-archive-'+old.id});
        if (archived.active || archived.id !== old.id) throw fail('Intel predecessor did not archive.');
        await onPrice(archived);
      } else await onPrice(predecessor);
    }
  }
}

/** Existing app-created no-card trials only. Keep original term, plan cadence,
 * quantity and missing-card cancellation. Do not attach a discount during the
 * free trial: the invoice.created handler starts it at the first paid period. */
export async function reconcileExistingFixedTrial(live, subscriptionId, entry, {nowSeconds=Math.floor(Date.now()/1000),dryRun=false}={}) {
  const {rate,old} = entry;
  if (!old) return {state:'not_applicable'};
  const sub = await withAllSubscriptionItems(live,await live.get('/v1/subscriptions/'+subscriptionId,{expand:['discounts']}));
  if (sub.metadata?.app !== APP || sub.status !== 'trialing') return {state:'not_applicable'};
  const recorded = fixedSubscriptionOffer(sub);
  if (recorded) {
    const base = sub.items.data.filter(i=>ref(i.price)===rate.price);
    if (recorded.price !== rate.price || recorded.origin !== 'trial' || recorded.product !== rate.product ||
      recorded.coupon !== rate.coupon || base.length !== 1 || base[0].quantity !== 1)
      throw fail('A marked Intel trial requires review.');
    // New marked trials may include recurring add-ons. Validate their provider
    // identity without modifying any existing line, quantity or billing terms.
    for (const item of sub.items.data) {
      if (item===base[0]) continue;
      const p = await live.get('/v1/prices/'+ref(item.price),{expand:['product']});
      if (!p) throw fail('A marked Intel trial has an unknown add-on.');
      const product = typeof p.product==='object' ? p.product : await live.get('/v1/products/'+ref(p.product));
      const v = normalizers.product(product), price = normalizers.price(p);
      if (v.app!==APP || v.kind!=='addon' || price.type!=='recurring' || price.tenant_id ||
        price.currency!=='usd' || price.interval!==rate.interval || price.interval_count!==1 ||
        !Number.isSafeInteger(item.quantity) || item.quantity<1)
        throw fail('A marked Intel trial has an unexpected add-on.');
    }
    return {state:'already_reconciled'};
  }
  // Existing historical discounts or cancellation agreements are not changed.
  if (sub.metadata?.hub_founders_sale || discounts(sub).length) return {state:'protected_legacy'};
  if (sub.metadata?.hub_source !== 'app_trial' || !sub.metadata?.hub_tenant_id || !sub.trial_end ||
    sub.trial_end <= nowSeconds + 600 || sub.schedule || sub.cancel_at_period_end || sub.pause_collection || sub.pending_update ||
    sub.collection_method !== 'charge_automatically' || sub.trial_settings?.end_behavior?.missing_payment_method !== 'cancel' ||
    sub.items.data.length !== 1 || ref(sub.items.data[0].price) !== old.id || sub.items.data[0].quantity !== 1)
    throw fail('An Intel trial has changed or requires manual billing review.');
  if (!await fixedHistoryEligible(live,ref(sub.customer),{tenant:sub.metadata.hub_tenant_id,ownSubscription:sub.id}))
    return {state:'protected_history'};
  await verifyFixedCoupon(live,rate);
  if (dryRun) return {state:'eligible'};
  const previousInvoice=ref(sub.latest_invoice);
  const updated=await live.post('/v1/subscriptions/'+sub.id,{
    items:[{id:sub.items.data[0].id,price:rate.price,quantity:1}],
    proration_behavior:'none',
    metadata:fixedOfferMetadata(rate,'trial'),
  },{idempotencyKey:'hub-intel-fixed-trial-'+sub.id+'-'+rate.price});
  const next=await withAllSubscriptionItems(live,await live.get('/v1/subscriptions/'+updated.id,{expand:['discounts']}));
  if (next.id!==sub.id || next.status!=='trialing' || next.trial_end!==sub.trial_end || next.trial_start!==sub.trial_start ||
    ref(next.customer)!==ref(sub.customer) || next.trial_settings?.end_behavior?.missing_payment_method!=='cancel' ||
    discounts(next).length || next.items.data.length!==1 || ref(next.items.data[0].price)!==rate.price ||
    fixedSubscriptionOffer(next)?.coupon!==rate.coupon) throw fail('Intel trial changed unexpectedly; stop rollout and reconcile.');
  if (ref(next.latest_invoice) && ref(next.latest_invoice)!==previousInvoice) {
    const invoice=await live.get('/v1/invoices/'+ref(next.latest_invoice));
    if (invoice.amount_due!==0 || invoice.total!==0) throw fail('Intel trial generated a nonzero invoice; stop rollout.');
  }
  return {state:'reconciled',subscription:next};
}

export async function reconcileFixedRolloutTrials(live, plan, options={}, onSubscription=async()=>{}) {
  const counts={eligible:0,reconciled:0,already_reconciled:0,protected_legacy:0,protected_history:0,not_applicable:0};
  for (const entry of plan) {
    if (!entry.old) continue;
    // Include both prices for retry safety, including a trial whose Stripe
    // update succeeded but whose mirror was not yet refreshed.
    const seen=new Set();
    for (const price of [entry.old.id,entry.rate.price]) {
      const list=await live.list('/v1/subscriptions',{price,status:'trialing'},1000);
      if (list.truncated) throw fail('Intel trial list is incomplete.');
      for (const listed of list) {
        if (seen.has(listed.id)) continue;
        seen.add(listed.id);
        // A new trial on the approved rate already has the enrollment marker;
        // an unmarked one must be held for review, not silently accepted.
        const result=await reconcileExistingFixedTrial(live,listed.id,entry,options);
        counts[result.state]++;
        if(result.subscription) await onSubscription(result.subscription);
        else if (result.state==='already_reconciled' && !options.dryRun)
          await onSubscription(await live.get('/v1/subscriptions/'+listed.id,{expand:['discounts']}));
      }
    }
  }
  return counts;
}
