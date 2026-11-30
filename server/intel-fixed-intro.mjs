// Intel's fixed first-paid-year offer. This is intentionally independent of the
// historical percentage coupons in founders-sale.mjs. All amounts come from a
// parsed application catalog; provider price and coupon identity are rechecked.
import { createHash } from 'node:crypto';
import { HttpError } from './sms-auth.mjs';
import { normalizers, withAllSubscriptionItems } from './stripe.mjs';

const APP = 'caremetric-intel';
const KIND = 'fixed_introductory_rate';
const MARK = 'hub_intel_intro';
const ref = v => typeof v === 'string' ? v : v?.id;
const discounts = o => o.discounts ?? (o.discount ? [o.discount] : []);
const couponOf = d => ref(d?.source?.coupon ?? d?.coupon);
const cents = n => Number.isSafeInteger(n) && n > 0;
const fail = message => new HttpError(409, message);
const unavailable = () => new HttpError(503, 'Intel introductory pricing is not ready. No subscription has been started; try again or contact billing.');
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,32);
export const fixedCouponId = rate => 'cm_intel_intro_' + digest([rate.product,rate.price,rate.interval,rate.regular_cents,rate.introductory_cents,12]);

export function paidYear(start) {
  if (!Number.isSafeInteger(start) || start <= 0) throw fail('Introductory service dates need reconciliation.');
  const end = new Date(start * 1000), day = end.getUTCDate();
  end.setUTCDate(1); end.setUTCFullYear(end.getUTCFullYear() + 1);
  end.setUTCDate(Math.min(day, new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth()+1,0)).getUTCDate()));
  return {start,end: Math.floor(end.getTime()/1000)};
}

export function fixedOfferMetadata(rate, origin, start = null) {
  return { [MARK]: 'v1', hub_intel_intro_catalog: rate.version, hub_intel_intro_price: rate.price,
    hub_intel_intro_product: rate.product, hub_intel_intro_plan: rate.plan, hub_intel_intro_interval: rate.interval,
    hub_intel_intro_regular: String(rate.regular_cents), hub_intel_intro_amount: String(rate.introductory_cents),
    hub_intel_intro_coupon: rate.coupon, hub_intel_intro_origin: origin, ...(start ? { hub_intel_intro_start: String(start) } : {}) };
}

export function fixedSubscriptionOffer(sub) {
  const m = sub.metadata ?? {};
  if (m[MARK] !== 'v1') return null;
  const rate = { version:m.hub_intel_intro_catalog, price:m.hub_intel_intro_price, product:m.hub_intel_intro_product,
    plan:m.hub_intel_intro_plan, interval:m.hub_intel_intro_interval, regular_cents:Number(m.hub_intel_intro_regular),
    introductory_cents:Number(m.hub_intel_intro_amount), coupon:m.hub_intel_intro_coupon, origin:m.hub_intel_intro_origin };
  if (m.app !== APP || !m.hub_tenant_id || !/^[a-z0-9_.-]{1,64}$/.test(rate.plan ?? '') ||
    !/^price_[A-Za-z0-9_]+$/.test(rate.price ?? '') || !/^prod_[A-Za-z0-9_]+$/.test(rate.product ?? '') ||
    !/^[0-9a-f]{8,64}$/.test(rate.version ?? '') || !['month','year'].includes(rate.interval) ||
    !['paid','trial'].includes(rate.origin) || !cents(rate.introductory_cents) || !cents(rate.regular_cents) ||
    rate.introductory_cents >= rate.regular_cents || rate.coupon !== fixedCouponId(rate)) throw fail('Intel introductory agreement needs reconciliation.');
  const start = Number(m.hub_intel_intro_start) || (rate.origin === 'trial' ? sub.trial_end : sub.start_date);
  return { ...rate, ...paidYear(start) };
}

/** Read-only confirmation for Intel's authenticated entitlement response.
 * Never infer an organization's commercial agreement from trial status alone.
 * Stripe object IDs and metadata stay in the Hub. Missing, ambiguous, stale
 * or unverified agreements are intentionally omitted from the response. */
export async function confirmedTrialIntroAgreement(live, entitlement, nowSeconds) {
  if (entitlement.app!==APP || entitlement.status!=='trialing' || !entitlement.entitled || !entitlement.tenant_id) return null;
  const plans=(entitlement.products??[]).filter(p=>p.kind==='plan'&&p.status==='trialing');
  if(plans.length!==1 || !/^sub_[A-Za-z0-9_]+$/.test(plans[0].subscription??'')) return null;
  const sub=await withAllSubscriptionItems(live,await live.get('/v1/subscriptions/'+plans[0].subscription,{expand:['discounts']}));
  if(sub.id!==plans[0].subscription || sub.status!=='trialing' || sub.metadata?.hub_tenant_id!==entitlement.tenant_id ||
    sub.cancel_at_period_end || sub.cancel_at || sub.schedule || discounts(sub).length) return null;
  const rate=fixedSubscriptionOffer(sub);
  if(!rate || rate.origin!=='trial' || rate.start!==sub.trial_end || rate.start<=nowSeconds || rate.plan!==plans[0].key) return null;
  const base=sub.items.data.filter(i=>ref(i.price)===rate.price);
  if(base.length!==1 || base[0].quantity!==1) return null;
  const price=await live.get('/v1/prices/'+rate.price);
  if(!price.active || ref(price.product)!==rate.product || price.unit_amount!==rate.regular_cents ||
    price.currency!=='usd' || price.recurring?.interval!==rate.interval || price.recurring?.interval_count!==1) return null;
  await verifyFixedCoupon(live,rate);
  if(!await fixedHistoryEligible(live,ref(sub.customer),{tenant:entitlement.tenant_id,ownSubscription:sub.id})) return null;
  return {kind:KIND,plan:rate.plan,interval:rate.interval,introductory_cents:rate.introductory_cents,
    regular_cents:rate.regular_cents,duration_months:12,starts_at:rate.start,ends_at:rate.end};
}

export function fixedActive(sub, nowSeconds) {
  const offer = fixedSubscriptionOffer(sub);
  return offer && nowSeconds < offer.end ? offer : null;
}

export function bindFixedRates(catalog, products, prices) {
  if (catalog.app !== APP || catalog.founding_offer?.kind !== KIND) throw unavailable();
  return catalog.founding_offer.rates.map(rate => {
    const matches = products.map(p => normalizers.product(p)).filter(p => p.active && p.app === APP && p.kind === 'plan' && p.entitlement_key === rate.plan);
    if (matches.length !== 1) throw unavailable();
    const product = matches[0].id;
    const candidates = prices.map(p => normalizers.price(p)).filter(p => p.product === product && p.active &&
      p.type === 'recurring' && p.interval === rate.interval && p.interval_count === 1 && !p.tenant_id && p.currency === 'usd');
    if (candidates.length !== 1 || candidates[0].unit_amount !== rate.regular_cents || candidates[0].pricing_model !== 'flat') throw unavailable();
    const entry = { ...rate, product, price:candidates[0].id, version:catalog.version };
    return { ...entry, coupon:fixedCouponId(entry) };
  });
}

export async function verifyFixedCoupon(live, rate, { create = false } = {}) {
  let coupon;
  try { coupon = await live.get('/v1/coupons/' + rate.coupon, {expand:['applies_to']}); }
  catch (error) {
    if (!create || error.status !== 404) throw error;
    await live.post('/v1/coupons', { id:rate.coupon, name:'Intel introductory year', amount_off:rate.regular_cents-rate.introductory_cents,
      currency:'usd', duration:'repeating', duration_in_months:12, applies_to:{products:[rate.product]},
      metadata:{app:APP, hub_managed:'true', hub_intel_intro:'v1', interval:rate.interval, price:rate.price} },
      {idempotencyKey:'hub-coupon-'+rate.coupon});
    coupon = await live.get('/v1/coupons/' + rate.coupon, {expand:['applies_to']});
  }
  if (coupon.id !== rate.coupon || coupon.valid !== true || coupon.percent_off != null ||
    coupon.amount_off !== rate.regular_cents-rate.introductory_cents || coupon.currency !== 'usd' ||
    coupon.duration !== 'repeating' || coupon.duration_in_months !== 12 ||
    JSON.stringify(coupon.applies_to?.products ?? []) !== JSON.stringify([rate.product]) ||
    coupon.metadata?.app !== APP || coupon.metadata?.hub_intel_intro !== 'v1' ||
    coupon.metadata?.interval !== rate.interval || coupon.metadata?.price !== rate.price) throw unavailable();
  return coupon;
}

export async function fixedHistoryEligible(live, customer, { tenant, ownSubscription, ownQuote, ownRequest, ownInvoice } = {}) {
  if (!customer) return true; // provisional quote only; recheck after binding the customer.
  const account = await live.get('/v1/customers/' + customer, {expand:['discount']});
  if (account.deleted || account.metadata?.hub_tenant_id !== tenant || discounts(account).length) return false;
  const history = await live.list('/v1/subscriptions', {customer,status:'all',expand:['data.discounts']}, 1000);
  const invoices = await live.list('/v1/invoices', {customer,status:'paid'}, 1000);
  if (history.truncated || invoices.truncated) throw fail('Billing history needs reconciliation before the introductory rate can be verified.');
  // Unknown application ownership is conservative. Other products are unaffected.
  const relevant = history.filter(s => !s.metadata?.app || s.metadata.app === APP);
  const own = s => s.id === ownSubscription || (ownQuote && s.metadata?.hub_checkout_quote === ownQuote) ||
    (ownRequest && s.metadata?.hub_creation_request === ownRequest);
  if (relevant.some(s => !own(s) && (s.metadata?.[MARK] || s.metadata?.hub_founders_sale || discounts(s).length ||
    !['trialing','canceled','incomplete_expired'].includes(s.status)))) return false;
  const ids = new Set(relevant.map(s=>s.id));
  return !invoices.some(i=>i.id !== ownInvoice && (i.total > 0 || i.subtotal > 0) &&
    (ids.has(normalizers.invoice(i).subscription) || !normalizers.invoice(i).subscription && (!i.metadata?.app || i.metadata.app === APP)));
}

export function createIntelFixedIntro({ enabled = () => false } = {}) {
  let rates = null;
  return {
    enabled,
    clear: () => { rates = null; },
    async configure(live,catalog,products,prices) {
      rates = null;
      const bound = bindFixedRates(catalog,products,prices);
      for (const rate of bound) await verifyFixedCoupon(live,rate,{create:true});
      rates = bound;
    },
    async select(live, {app,tenant,customer,lines,ownQuote,ownRequest,ownSubscription,allowCustomContract=false}) {
      if (app !== APP || !enabled()) return null;
      const matched = (rates ?? []).filter(r=>lines.some(l=>ref(l.price)===r.price));
      // Only the administrator subscription workflow may bypass the public
      // offer for a verified private/Enterprise agreement. A stale public price
      // or an arbitrary unmatched line must still fail closed.
      if (!matched.length && allowCustomContract) {
        const items = [];
        for (const line of lines) {
          const p = await live.get('/v1/prices/' + ref(line.price), {expand:['product']});
          if (!p) throw unavailable();
          const product = typeof p.product === 'object' ? p.product : await live.get('/v1/products/'+ref(p.product));
          const view = normalizers.product(product), price = normalizers.price(p);
          if (!price.active || !view.active || view.app !== APP || price.type !== 'recurring' ||
            (price.tenant_id && price.tenant_id !== tenant) || !Number.isSafeInteger(line.quantity) || line.quantity < 1 ||
            !['plan','addon'].includes(view.kind)) throw unavailable();
          items.push({view,price,quantity:line.quantity});
        }
        const plans = items.filter(i=>i.view.kind==='plan');
        if (plans.length===1 && plans[0].quantity===1 &&
          (plans[0].price.tenant_id===tenant && !!tenant || plans[0].view.entitlement_key==='enterprise')) return null;
      }
      if (!rates) throw unavailable();
      // Exactly one public base plan. Validate every remaining line as an Intel
      // add-on to prevent another plan, private price or cadence being discounted.
      if (matched.length !== 1 || lines.filter(l=>ref(l.price)===matched[0].price).length !== 1 ||
        lines.find(l=>ref(l.price)===matched[0].price).quantity !== 1) throw unavailable();
      const rate = matched[0];
      for (const line of lines) {
        const p = await live.get('/v1/prices/' + ref(line.price), {expand:['product']});
        const product = typeof p.product === 'object' ? p.product : await live.get('/v1/products/'+ref(p.product));
        const view = normalizers.product(product), price = normalizers.price(p);
        if (!price.active || !view.active || view.app !== APP || price.currency !== 'usd' || price.interval !== rate.interval ||
          price.interval_count !== 1 || price.tenant_id || !Number.isSafeInteger(line.quantity) || line.quantity < 1 ||
          (ref(line.price) === rate.price ? view.kind !== 'plan' || view.id !== rate.product || price.unit_amount !== rate.regular_cents : view.kind !== 'addon'))
          throw unavailable();
      }
      if (!await fixedHistoryEligible(live,customer,{tenant,ownQuote,ownRequest,ownSubscription})) return null;
      await verifyFixedCoupon(live,rate);
      return rate;
    },
    async workspaceRates(live,workspace) {
      if (workspace.app !== APP || !enabled() || workspace.role !== 'organization_admin' || workspace.subscription) return [];
      if (!rates) return [];
      if (!await fixedHistoryEligible(live,workspace.customer,{tenant:workspace.tenant_id})) return [];
      return rates.map(r=>({price:r.price,introductory_cents:r.introductory_cents,regular_cents:r.regular_cents,months:12}));
    },
  };
}

export function fixedQuote(rate, standard) {
  const savings = rate.regular_cents-rate.introductory_cents;
  return {standard_recurring_subtotal:standard, recurring_subtotal:standard-savings,
    introductory_offer:{kind:KIND, months:12, savings, plan:rate.plan, interval:rate.interval,
      introductory_cents:rate.introductory_cents, regular_cents:rate.regular_cents}};
}

const HOLD = 'hub_intel_intro_hold';
async function hold(live, invoice, reason) {
  if (invoice.status === 'draft') await live.post('/v1/invoices/'+invoice.id,{auto_advance:false,metadata:{[HOLD]:'held'}},
    {idempotencyKey:'hub-intel-intro-hold-'+invoice.id});
  throw fail(reason);
}
const savingsOf = invoice => (invoice.total_discount_amounts ?? []).reduce((sum,d)=>sum+d.amount,0);
const linePrice = line => ref(line.price ?? line.pricing?.price_details?.price);
const invoiceCoupon = (invoice,rate) => discounts(invoice).some(d=>couponOf(d)===rate.coupon);

/** Reconcile before automatic finalization. Never attach this offer to an unmarked
 * legacy subscription. Retry uses immutable metadata and provider idempotency keys. */
export async function reconcileFixedIntroInvoice(live, invoiceId) {
  let invoice = await live.get('/v1/invoices/'+invoiceId,{expand:['discounts']});
  const subscription = normalizers.invoice(invoice).subscription;
  if (!subscription || !['subscription_create','subscription_cycle','subscription_update'].includes(invoice.billing_reason)) return false;
  let sub = await withAllSubscriptionItems(live,await live.get('/v1/subscriptions/'+subscription,{expand:['discounts']}));
  if (sub.metadata?.[MARK] !== 'v1') return false;
  let rate;
  try { rate = fixedSubscriptionOffer(sub); }
  catch (error) { return hold(live,invoice,error.message); }
  if (ref(invoice.customer) !== ref(sub.customer) || invoice.currency !== 'usd') return hold(live,invoice,'Invoice ownership or currency changed.');
  const lines = await live.list('/v1/invoices/'+invoiceId+'/lines',{},1000);
  if (lines.truncated) return hold(live,invoice,'Incomplete introductory invoice lines.');
  const planLines = lines.filter(l=>linePrice(l)===rate.price && l.amount>0);
  if (!planLines.length) {
    if (invoice.billing_reason==='subscription_update' && sub.items.data.some(i=>ref(i.price)===rate.price)) return true;
    if (invoice.subtotal<=0) return true;
    // After the recorded offer expires, ordinary plan changes no longer use this rate.
    if (lines.filter(l=>l.amount>0).every(l=>Number.isSafeInteger(l.period?.start)&&l.period.start>=rate.end) &&
      !discounts(sub).some(d=>couponOf(d)===rate.coupon) && !invoiceCoupon(invoice,rate)) return true;
    return hold(live,invoice,'Introductory plan changed; billing review is required.');
  }
  const inside = planLines.every(l=>l.period?.start>=rate.start && l.period?.end<=rate.end);
  const outside = planLines.every(l=>l.period?.start>=rate.end);
  if (!inside && !outside) return hold(live,invoice,'Invoice crosses the introductory anniversary.');
  const active = discounts(sub).some(d=>couponOf(d)===rate.coupon), applied = invoiceCoupon(invoice,rate);
  const others = discounts(sub).some(d=>couponOf(d)!==rate.coupon)||discounts(invoice).some(d=>couponOf(d)!==rate.coupon);
  if (inside) {
    if (others || planLines.length!==1 || planLines[0].quantity!==1 || planLines[0].amount!==rate.regular_cents ||
      !sub.items.data.some(i=>ref(i.price)===rate.price && (i.quantity??1)===1)) return hold(live,invoice,'Introductory plan or discount changed.');
    if (!active || !applied) {
      if (invoice.status!=='draft' || rate.origin!=='trial' || planLines[0].period.start!==rate.start ||
        invoice.billing_reason!=='subscription_cycle') return hold(live,invoice,'Introductory discount is missing; reconcile before payment.');
      try {
        if (!await fixedHistoryEligible(live,ref(sub.customer),{tenant:sub.metadata.hub_tenant_id,ownSubscription:sub.id,ownInvoice:invoice.id}))
          return hold(live,invoice,'This organization has previously paid for Intel.');
        await verifyFixedCoupon(live,rate);
      } catch (error) { return hold(live,invoice,error.message); }
      try {
        if (!active) await live.post('/v1/subscriptions/'+sub.id,{discounts:[{coupon:rate.coupon}],proration_behavior:'none',
          metadata:fixedOfferMetadata(rate,'trial',rate.start)},{idempotencyKey:'hub-intel-intro-sub-'+sub.id});
        if (!applied) {
          // Stripe rejects a repeating coupon applied directly to a one-time
          // invoice. Reuse the subscription's existing Discount object instead
          // (verified in the connected Sandbox on November 29, 2026).
          sub = await withAllSubscriptionItems(live,await live.get('/v1/subscriptions/'+subscription,{expand:['discounts']}));
          const attached = discounts(sub).filter(d=>couponOf(d)===rate.coupon);
          if (attached.length!==1 || discounts(sub).length!==1 || !/^di_[A-Za-z0-9_]+$/.test(ref(attached[0])??''))
            throw fail('Introductory subscription discount could not be verified.');
          await live.post('/v1/invoices/'+invoice.id,{discounts:[{discount:ref(attached[0])}]},{idempotencyKey:'hub-intel-intro-invoice-discount-'+invoice.id});
        }
        invoice = await live.get('/v1/invoices/'+invoice.id,{expand:['discounts']});
      } catch (error) {
        return hold(live,invoice,'Introductory discount could not be reconciled before payment.');
      }
    }
    if (!invoiceCoupon(invoice,rate) || savingsOf(invoice)!==rate.regular_cents-rate.introductory_cents)
      return hold(live,invoice,'Introductory invoice discount does not match the agreement.');
  } else {
    // Never remove another agreement's discount. A repeating coupon may expire
    // itself; explicit reconciliation prevents a delayed 13th discounted bill.
    if (invoice.status!=='draft' && applied) return hold(live,invoice,'Expired introductory coupon appears on a finalized renewal.');
    // A provider failure here must not leave the renewal draft free to finalize with the expired discount (Stripe
    // finalizes a draft whose invoice.created never succeeded after 72 hours): hold it, as the conversion path does,
    // and let the redelivered event remove the discount and release it. Seen in the isolated Sandbox acceptance run
    // (November 30, 2026): both anniversary drafts kept the discount and auto-advance after a failed first attempt.
    try {
      if (active) await live.post('/v1/subscriptions/'+sub.id,{discounts:discounts(sub).filter(d=>couponOf(d)!==rate.coupon).map(d=>({discount:ref(d)})),
        proration_behavior:'none'},{idempotencyKey:'hub-intel-intro-expire-sub-'+sub.id});
      if (applied) await live.post('/v1/invoices/'+invoice.id,{discounts:discounts(invoice).filter(d=>couponOf(d)!==rate.coupon).map(d=>({discount:ref(d)}))},
        {idempotencyKey:'hub-intel-intro-expire-invoice-'+invoice.id});
    } catch {
      return hold(live,invoice,'The expired introductory discount could not be removed before renewal.');
    }
    invoice = await live.get('/v1/invoices/'+invoice.id,{expand:['discounts']});
    if (invoiceCoupon(invoice,rate)) return hold(live,invoice,'Introductory coupon did not expire.');
  }
  if (invoice.status==='draft' && invoice.auto_advance===false && invoice.metadata?.[HOLD]==='held')
    await live.post('/v1/invoices/'+invoice.id,{auto_advance:true,metadata:{[HOLD]:''}},{idempotencyKey:'hub-intel-intro-release-'+invoice.id});
  return true;
}
