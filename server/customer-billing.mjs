import { createHash, randomUUID } from 'node:crypto';
import { HttpError, withSession, transaction } from './sms-auth.mjs';
import { live } from './live.mjs';
import { customerBillingRequest, customerBillingWorkspace } from '../src/billing/customerBillingProtocol.ts';
import { aggregateFacilityLines as aggregateLines, planFacilityChange } from '../src/billing/facilityAllocations.ts';
import { assertPlanFits } from '../src/billing/planSize.ts';
import { selfServiceApps } from '../src/self-service/protocol.ts';
import { normalizers, StripeError, withAllSubscriptionItems } from './stripe.mjs';
import { customerCheckoutService } from './customer-checkout.mjs';
import { fixedActive, fixedQuote, fixedOfferMetadata } from './intel-fixed-intro.mjs';
import { FOUNDERS_COUPON, foundersAmounts, foundersEligibility, foundersPrice, foundersWindow } from './founders-sale.mjs';
import { FOR_PLAN_KEY } from './app-catalog-sync.mjs';

/**
 * The applications whose per-unit add-ons are counted by the application itself and set through the Hub's add-on route (billing.mjs
 * appAddonApps): Intel's additional marketers and AI packs. A plan change carries them with their quantities.
 */
export const countedAddonApps = Object.freeze(['caremetric-intel']);

// A subscription can hold a price the customer catalog does not sell (a tiered or quarterly price set by an administrator).
// That is the customer's "refresh billing" answer, not a service failure. `quantities` gives a counted per-unit add-on its own
// quantity, which an allocation (one row per facility) can't express.
function aggregateFacilityLines(rows, catalog, quantities = null) {
  let lines;
  try { lines = aggregateLines(rows, catalog); }
  catch (error) { throw new HttpError(409, error.message); }
  return quantities ? lines.map(line => (quantities.has(line.price) ? { ...line, quantity: quantities.get(line.price) } : line)) : lines;
}

const rows = subscription => (subscription.items?.data ?? []).map(item => ({ price: item.price.id ?? item.price, quantity: item.quantity ?? 1 })).sort((a, b) => a.price.localeCompare(b.price));
export const sameBillingLines = (a, b) => JSON.stringify([...a].sort((x, y) => x.price.localeCompare(y.price))) === JSON.stringify([...b].sort((x, y) => x.price.localeCompare(y.price)));
export function subscriptionItemPatch(subscription, selected) {
  const current = subscription.items.data;
  if (new Set(current.map(item => item.price.id ?? item.price)).size !== current.length) throw new HttpError(409, 'Duplicate subscription prices need reconciliation before changing this account.');
  return [...current.map(item => {
    const next = selected.find(line => line.price === (item.price.id ?? item.price));
    return next ? { id: item.id, price: next.price, quantity: next.quantity } : { id: item.id, deleted: true };
  }), ...selected.filter(line => !current.some(item => (item.price.id ?? item.price) === line.price)).map(line => ({ ...line }))];
}
const reference = value => typeof value === 'string' ? value : value?.id;
const renewalOf = sub => sub.items.data[0]?.current_period_end ?? sub.current_period_end;
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const scheduleFingerprint = schedule => createHash('sha256').update(JSON.stringify(canonical({
  status: schedule.status, current_phase: schedule.current_phase, phases: schedule.phases, end_behavior: schedule.end_behavior, metadata: schedule.metadata,
}))).digest('hex');
const phaseLines = phase => (phase?.items ?? []).map(item => ({ price: reference(item.price), quantity: item.quantity ?? 1 }));
const defined = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null));
const accountIdentity = value => value ? defined({ type: value.type, account: reference(value.account) }) : undefined;
// Stripe read responses contain expanded identities and read-only tax fields.
// Retain the current commercial settings using the schedule update's input shape.
function phaseSettings(phase) {
  return defined({
    collection_method: phase.collection_method,
    default_payment_method: reference(phase.default_payment_method),
    default_tax_rates: phase.default_tax_rates?.map(reference),
    automatic_tax: phase.automatic_tax ? defined({ enabled: phase.automatic_tax.enabled, liability: accountIdentity(phase.automatic_tax.liability) }) : undefined,
    discounts: phase.discounts?.map(discount => {
      if (typeof discount === 'string') return { discount };
      if (reference(discount.discount)) return { discount: reference(discount.discount) };
      if (reference(discount.promotion_code)) return { promotion_code: reference(discount.promotion_code) };
      if (reference(discount.coupon)) return { coupon: reference(discount.coupon) };
      throw new HttpError(409, 'This subscription has a discount that needs a billing review.');
    }),
    invoice_settings: phase.invoice_settings ? defined({
      account_tax_ids: phase.invoice_settings.account_tax_ids?.map(reference),
      days_until_due: phase.invoice_settings.days_until_due,
      custom_fields: phase.invoice_settings.custom_fields?.map(field => ({ name: field.name, value: field.value })),
      description: phase.invoice_settings.description, footer: phase.invoice_settings.footer,
      issuer: accountIdentity(phase.invoice_settings.issuer),
    }) : undefined,
    transfer_data: phase.transfer_data ? defined({ amount_percent: phase.transfer_data.amount_percent, destination: reference(phase.transfer_data.destination) }) : undefined,
    application_fee_percent: phase.application_fee_percent,
    on_behalf_of: reference(phase.on_behalf_of),
  });
}
function verifyAccount(subscription, execution) {
  if (reference(subscription.customer) !== execution.customer || subscription.metadata?.app !== execution.app) throw new HttpError(409, 'The subscription account changed. Review a new preview.');
}

/**
 * Browser choices never supply prices, quantities, native permissions, or a provider mutation.
 * Two requesters run the same flow: a Hub customer session over its native connection, and an application server
 * acting, with its application key, for its own organization administrator.
 */
export function customerBillingService({ pool, stripe, mirrorSubscription, mirrorCustomer, mirrorInvoice, publicOrigin, authorize, now = () => Date.now(), purchasingEnabled = false, log = console, fixedIntro = null }) {
  // Whether customers may buy subscriptions: the Hub setting (Settings → Billing). `purchasingEnabled` may be a function, read on each request.
  const purchasing = () => live(purchasingEnabled) === true;
  const one = async (db, query, values) => (await db.query(query, values)).rows[0]?.result;
  const rpc = (session, name, values) => withSession(pool, session, async db => {
    await db.query('reset role');
    return one(db, `select private.${name}(${values.map((_, i) => `$${i + 1}`).join(',')}) as result`, values);
  });
  const service = (name, values) => transaction(pool, db => one(db, `select private.${name}(${values.map((_, i) => `$${i + 1}`).join(',')}) as result`, values));
  const checkout = customerCheckoutService({ stripe, service, mirrorCustomer, mirrorSubscription, mirrorInvoice, publicOrigin, now, fixedIntro });
  const settle = (id, state, sub = null, schedule = null) => service('settle_customer_billing_quote', [id, state, sub, schedule, null]);
  // A Hub customer: the SMS session, the native connection and the application's purchasing authority for each request.
  const sessionRequester = session => ({
    context: connection => rpc(session, 'customer_billing_context', [connection]),
    authorize: (connection, facility) => authorize(session, connection, facility),
    saveQuote: (id, connection, facility, requestId, quote, execution, version, subscription) =>
      rpc(session, 'save_customer_billing_quote', [id, connection, facility, requestId, JSON.stringify(quote), JSON.stringify(execution), version, subscription]),
    claimQuote: (id, claim) => rpc(session, 'claim_customer_billing_quote', [id, claim]),
    checkoutStatus: (id, connection) => rpc(session, 'customer_checkout_status', [id, connection]),
  });
  // An application's organization administrator: the application has just verified the administrator, and reports
  // the facilities it bills and their plan-size facts, as its purchasing authority answer does for the Hub. Quotes
  // belong to that administrator; a pending Checkout belongs to the organization, as it does in the Hub.
  const appRequester = (app, { account, actor, scope, return_url }) => ({
    // Intel customers manage subscriptions inside Intel; the Hub customer-center purchase switch stays independent.
    selfServiceEnabled: app.slug === 'caremetric-intel',
    returnUrl: return_url,
    context: () => service('app_customer_billing_context', [app.product_id, account, JSON.stringify(scope.facilities)]),
    authorize: async (_connection, facility) => ({ authorized: true, facility_id: facility, capabilities: [],
      facilities: scope.facilities.map(site => site.id), plan_size: scope.plan_size }),
    saveQuote: (id, _connection, facility, requestId, quote, execution, version, subscription) => service('app_save_customer_billing_quote',
      [app.product_id, account, actor.id, id, facility, requestId, JSON.stringify(quote), JSON.stringify(execution), version, subscription]),
    claimQuote: (id, claim) => service('app_claim_customer_billing_quote', [app.product_id, account, actor.id, id, claim]),
    checkoutStatus: id => service('app_customer_checkout_status', [app.product_id, account, id]),
  });
  const context = async (requester, connection) => {
    const workspace = customerBillingWorkspace.parse(await requester.context(connection));
    if (workspace.app === 'pennsync') throw new HttpError(403, 'PennSync does not accept payments.');
    if (!selfServiceApps.includes(workspace.app)) throw new HttpError(403, 'This application is independent of the centralized Hub.');
    if (workspace.app === 'caremetric-intel' && fixedIntro?.enabled() && !workspace.subscription) workspace.fixed_intro_prices = await fixedIntro.workspaceRates(await stripe(),workspace);
    const salePlan = workspace.catalog.find(price => price.active && price.kind === 'plan' && foundersPrice(price.id));
    if (salePlan && workspace.role === 'organization_admin' && (!workspace.subscription || workspace.subscription.status === 'trialing')) {
      const live = await stripe();
      const current = workspace.subscription ? await live.get(`/v1/subscriptions/${workspace.subscription.id}`, { expand: ['discounts'] }) : null;
      if (!current?.discounts?.length && await foundersEligibility(live, { app: workspace.app, customer: workspace.customer,
        lines: [{ price: salePlan.id, quantity: 1 }], ownSubscription: current?.id })) {
        workspace.founders_sale_price_ids = workspace.catalog.filter(price => price.active && foundersPrice(price.id)).map(price => price.id);
      }
    }
    // Individual and flat organization products need no fabricated native facility.
    // Quantity-based products require their app-owned usage adapter instead.
    if (workspace.mode === 'legacy' && !workspace.facilities.length && !workspace.allocations.length && workspace.subscription?.items.length) {
      const catalog = new Map(workspace.catalog.map(price => [price.id, price]));
      const items = workspace.subscription.items;
      const plans = items.filter(item => catalog.get(item.price)?.kind === 'plan');
      // An application's own per-unit add-ons (Intel's marketer seats and AI packs) ride along with their quantities, so a plan
      // change keeps them: once one was bought, the organization could no longer change its plan itself (cross-app contracts
      // review of November 29, 2026, 1).
      const counted = item => countedAddonApps.includes(workspace.app) && catalog.get(item.price)?.kind === 'addon' && catalog.get(item.price)?.model === 'per_unit';
      if (plans.length === 1 && items.every(item => counted(item) || (item.quantity === 1 && catalog.get(item.price)?.model === 'flat'))) {
        workspace.allocations = [{ facility_id: 'organization', facility_name: 'Organization subscription', plan: plans[0].price,
          addons: items.filter(item => catalog.get(item.price)?.kind === 'addon').map(item => item.price), version: 0 }];
      }
    }
    const intelOrganization = workspace.app === 'caremetric-intel' && workspace.mode === 'legacy' && !workspace.facilities.length;
    if (intelOrganization) {
      workspace.trial_plan_changes = true;
      workspace.billing_interval_changes = true;
    }
    return workspace;
  };
  /**
   * The seat price of `plan` for a counted seat now on `seat`'s price: a product made for the plan (`hub_for_plan`), on the same
   * cycle and currency. Null when the add-on isn't priced by plan (an AI pack) or the plan has no seat price of its own.
   */
  async function seatPriceFor(live, workspace, seat, plan) {
    if (!seat || !plan || seat.key !== 'extra_seat') return null;
    const candidates = workspace.catalog.filter(entry => entry.kind === 'addon' && entry.key === seat.key && entry.active && entry.model === 'per_unit'
      && entry.interval === seat.interval && entry.interval_count === 1 && entry.currency === seat.currency);
    const forPlan = [];
    for (const productId of [...new Set(candidates.map(entry => entry.product))]) {
      const product = await live.get(`/v1/products/${productId}`);
      if ((product.metadata?.[FOR_PLAN_KEY] ?? '') === plan.key) forPlan.push(productId);
    }
    const prices = forPlan.length === 1 ? candidates.filter(entry => entry.product === forPlan[0]) : [];
    return prices.length === 1 ? prices[0].id : null;
  }
  async function verifyScope(requester, workspace, facility) {
    if (workspace.mode === 'legacy' && (facility !== null || workspace.role !== 'organization_admin')) throw new HttpError(403, 'Only the organization administrator can change the shared plan.');
    if (workspace.mode === 'facility' && !workspace.facilities.some(site => site.id === facility && (workspace.role === 'organization_admin' || site.permissions.includes('billing.manage')))) throw new HttpError(403, 'Facility purchasing is not authorized.');
    return requester.authorize(workspace.connection_id, facility);
  }
  function publicWorkspace(workspace) {
    if (workspace.role === 'organization_admin') return workspace;
    const permitted = new Set(workspace.facilities.filter(site => site.permissions.includes('billing.manage')).map(site => site.id));
    return { ...workspace, allocations: workspace.allocations.filter(row => permitted.has(row.facility_id)), customer: null, pending_checkout: null,
      subscription: workspace.subscription ? { ...workspace.subscription, items: [] } : null };
  }
  async function readSubscription(live, id, params) {
    try {
      return await withAllSubscriptionItems(live, await live.get(`/v1/subscriptions/${id}`, params));
    } catch (error) {
      if (error instanceof StripeError && error.code === 'subscription_items_incomplete') {
        throw new HttpError(409, 'This subscription has more prices than one change can read. Refresh billing before continuing.');
      }
      throw error;
    }
  }
  async function providerSubscription(live, workspace) {
    if (!workspace.subscription) throw new HttpError(409, 'A current organization subscription is required before changing its plan.');
    const sub = await readSubscription(live, workspace.subscription.id, { expand: ['latest_invoice', 'discounts'] });
    if (reference(sub.customer) !== workspace.customer || sub.metadata?.app !== workspace.app) throw new HttpError(409, 'The subscription account changed. Refresh billing.');
    const trialChange = workspace.trial_plan_changes && sub.status === 'trialing';
    if (!(sub.status === 'active' || trialChange) || sub.pause_collection || sub.cancel_at_period_end || sub.cancel_at || sub.pending_update) throw new HttpError(409, 'Resolve the pending payment or cancellation in the online billing portal before changing this subscription.');
    return sub;
  }
  // Intel changes preserve add-on quantities, trial time and verified introductory pricing.
  async function intelSelection(live, workspace, sub, input) {
    const catalog = new Map(workspace.catalog.map(price => [price.id, price]));
    const plan = catalog.get(input.plan);
    if (!plan?.active || plan.kind !== 'plan' || plan.model !== 'flat' || plan.interval_count !== 1 || plan.currency !== workspace.subscription.currency) throw new HttpError(400, 'Choose an available plan and billing interval.');
    if (new Set(input.addons).size !== input.addons.length) throw new HttpError(400, 'Choose each add-on once.');
    const quantities = new Map(rows(sub).map(line => [line.price, line.quantity]));
    const current = workspace.allocations;
    if (current.length !== 1 || !sameBillingLines(aggregateFacilityLines(current, catalog, quantities), rows(sub))) throw new HttpError(409, 'Refresh billing to confirm the subscription quantities before changing the plan.');
    const addons = [], lines = [{ price: plan.id, quantity: 1 }];
    for (const id of input.addons) {
      const source = catalog.get(id);
      if (!source || source.kind !== 'addon' || !quantities.has(id)) throw new HttpError(400, 'Only existing add-ons can be carried to another billing interval.');
    if (plan.key === 'enterprise' && ['extra_seat','extra_branch','extra_state'].includes(source.key)) continue;
      let candidates = workspace.catalog.filter(p => p.active && p.kind === 'addon' && p.key === source.key && p.model === source.model && p.interval === plan.interval && p.interval_count === 1 && p.currency === plan.currency);
      if (source.key === 'extra_seat') {
        const products = [];
        for (const productId of [...new Set(candidates.map(p => p.product))]) {
          if ((await live.get(`/v1/products/${productId}`)).metadata?.[FOR_PLAN_KEY] === plan.key) products.push(productId);
        }
        candidates = candidates.filter(p => products.includes(p.product));
      } else candidates = candidates.filter(p => p.product === source.product);
      if (candidates.length !== 1) throw new HttpError(409, 'An add-on price is temporarily unavailable for that plan and billing interval. Choose another interval or retry.');
      addons.push(candidates[0].id); lines.push({ price: candidates[0].id, quantity: quantities.get(id) });
    }
    return { plan, lines: lines.sort((a,b) => a.price.localeCompare(b.price)), next: [{ ...current[0], plan: plan.id, addons }] };
  }
  async function previewIntelChange(requester, input, workspace, live, sub, fixed) {
    const { plan, lines: nextLines, next } = await intelSelection(live, workspace, sub, input);
    if (sameBillingLines(rows(sub), nextLines)) throw new HttpError(400, 'That is already your plan and billing interval.');
    const trial = sub.status === 'trialing';
    const effective = trial ? sub.trial_end : renewalOf(sub);
    if (!Number.isSafeInteger(effective) || effective <= now()/1000) throw new HttpError(409, 'Refresh billing to confirm the next billing date.');
    if (trial && sub.schedule) throw new HttpError(409, 'Review the scheduled subscription change before changing the trial plan.');
    let priorSchedule = null;
    if (sub.schedule) {
      priorSchedule = await live.get(`/v1/subscription_schedules/${reference(sub.schedule)}`);
      if (priorSchedule.metadata?.hub_self_service !== 'true') throw new HttpError(409, 'This subscription has a separate billing schedule. Refresh billing to review it.');
    }
    let rate = null;
    if (trial && fixed) {
      rate = await fixedIntro?.select(live, { app: workspace.app, tenant: workspace.tenant_id, customer: workspace.customer, lines: nextLines, ownSubscription: sub.id, allowCustomContract: plan.key === 'enterprise' });
      if (!rate && plan.key !== 'enterprise') throw new HttpError(503, 'The introductory price could not be verified for that plan. Retry the price preview.');
    }
    const endsIntro = !!fixed && (!trial || !rate);
    const renewal = new Date(effective*1000).toISOString();
    const catalog = new Map(workspace.catalog.map(p => [p.id,p]));
    const quote = { id: randomUUID(), kind: 'change', facility_name: 'Organization subscription', due_now: 0, currency: plan.currency,
      recurring_subtotal: nextLines.reduce((sum,line) => sum + catalog.get(line.price).amount*line.quantity,0),
      effective_at: renewal, expires_at: new Date(now()+300000).toISOString(), has_immediate_change: false, has_scheduled_change: true,
      trial_ends_at: trial ? renewal : null, ends_introductory_offer: endsIntro,
      summary: nextLines.map(line => ({ name: catalog.get(line.price).name, quantity: line.quantity, amount: catalog.get(line.price).amount*line.quantity })) };
    if (rate) Object.assign(quote, fixedQuote(rate,quote.recurring_subtotal));
    const execution = { kind: 'change', trialChange: trial, mode: workspace.mode, app: workspace.app, customer: workspace.customer,
      billing_revision: workspace.billing_revision, facility_id: null, intent: { plan: input.plan, addons: [...input.addons].sort() },
      originalLines: rows(sub), immediate: workspace.allocations, next, immediateLines: rows(sub), nextLines,
      purchaseItems: subscriptionItemPatch(sub,nextLines), renewal, interval: plan.interval, hasImmediate: false, hasScheduled: !trial,
      cancelSchedule: false, currency: plan.currency, schedule: reference(sub.schedule) ?? null, scheduleFingerprint: priorSchedule ? scheduleFingerprint(priorSchedule) : null,
      ...(trial ? { trialEnd: sub.trial_end, trialMetadata: rate ? fixedOfferMetadata(rate,'trial',sub.trial_end) : endsIntro ? { hub_intel_intro: '' } : {} } : {}),
      ...(endsIntro ? { nextMetadata: { ...sub.metadata, hub_intel_intro: '' }, nextDiscounts: (sub.discounts ?? []).filter(d => reference(d.source?.coupon ?? d.coupon) !== fixed.coupon).map(d => ({ discount: reference(d) })) } : {}) };
    return requester.saveQuote(quote.id,input.connection_id,null,input.request_id,quote,execution,workspace.subscription.version,sub.id);
  }
  async function preview(requester, input) {
    let workspace = await context(requester, input.connection_id);
    const authority = await verifyScope(requester, workspace, input.facility_id);
    workspace = await context(requester, input.connection_id);
    if (!workspace.subscription) return checkout.preview(requester, input, workspace, authority);
    const live = await stripe(), sub = await providerSubscription(live, workspace);
    const fixed = fixedActive(sub,Math.floor(now()/1000));
    const target = workspace.catalog.find(p => p.id === input.plan);
    if (workspace.billing_interval_changes && input.facility_id === null && target &&
        (sub.status === 'trialing' || target.key === 'enterprise' || target.interval !== workspace.subscription.interval || fixed && input.plan !== fixed.price)) {
      return previewIntelChange(requester,input,workspace,live,sub,fixed);
    }
    if (fixed && input.plan && input.plan !== fixed.price) throw new HttpError(409,'Changing the base plan or billing interval during the introductory year requires billing support. Your current agreement stays in place.');
    const catalog = new Map(workspace.catalog.map(price => [price.id, price]));
    // The application's counted per-unit add-ons on the subscription, with their quantities; their price ids are the allocation's.
    const counted = new Map(countedAddonApps.includes(workspace.app) && workspace.mode === 'legacy'
      ? rows(sub).filter(line => catalog.get(line.price)?.kind === 'addon' && catalog.get(line.price)?.model === 'per_unit').map(line => [line.price, line.quantity])
      : []);
    if ([input.plan, ...input.addons].filter(Boolean).some(id => {
      const price = catalog.get(id);
      return price?.model === 'per_unit' && !counted.has(id) && (!workspace.facilities.length || !/^facilit(?:y|ies)$/i.test(price.unit_label));
    })) {
      throw new HttpError(409, 'This product uses quantity-based billing. Its native usage must be verified before changing the subscription.');
    }
    // A seat priced by plan moves to the new plan's own seat price, with its quantity (cross-app contracts review, 2): the old
    // plan's seat price stayed on, so the next seat was quoted at one price and charged at another.
    const quantities = new Map(counted);
    const replaced = new Map();
    const addons = [];
    for (const id of input.addons) {
      const moved = counted.has(id) ? await seatPriceFor(live, workspace, catalog.get(id), catalog.get(input.plan)) : null;
      if (moved && moved !== id) { quantities.set(moved, counted.get(id)); replaced.set(id, moved); addons.push(moved); } else addons.push(id);
    }
    input = { ...input, addons };
    // An upgrade keeps the add-ons the new plan doesn't include; a seat price replaced above is not one of them.
    const withoutReplaced = row => ({ ...row, addons: row.addons.filter(id => !replaced.has(id) || !row.addons.includes(replaced.get(id))) });
    let immediate = workspace.allocations, next = workspace.allocations;
    const targets = workspace.mode === 'legacy' ? workspace.allocations : workspace.allocations.filter(row => row.facility_id === input.facility_id);
    if (!targets.length) throw new HttpError(409, 'Complete facility setup before selecting a subscription.');
    // A facility already on a size-limited plan keeps it; only moving onto one is checked.
    if (targets.some(prior => prior.plan !== input.plan)) {
      try { assertPlanFits(catalog.get(input.plan), authority, workspace.mode === 'legacy' ? null : input.facility_id); }
      catch (error) { throw new HttpError(400, error.message); }
    }
    if (!sameBillingLines(aggregateFacilityLines(workspace.allocations, catalog, quantities), rows(sub))) throw new HttpError(409, 'Current quantities need reconciliation before changing this account. Existing prices and access are retained.');
    for (const prior of targets) {
      let change;
      try { change = planFacilityChange(immediate, { ...prior, plan: input.plan, addons: input.addons }, workspace.catalog, workspace.subscription); }
      catch (error) { throw new HttpError(400, error.message); }
      immediate = change.immediate.map(withoutReplaced);
      next = next.map(row => row.facility_id === prior.facility_id ? { ...row, plan: input.plan, addons: input.addons } : row.pending_at ? { ...row, plan: row.pending_plan ?? null, addons: row.pending_addons ?? [] } : row);
    }
    const immediateLines = aggregateFacilityLines(immediate, catalog, quantities), nextLines = aggregateFacilityLines(next, catalog, quantities);
    const hasImmediate = !sameBillingLines(rows(sub), immediateLines), hasScheduled = !sameBillingLines(immediateLines, nextLines);
    const cancelSchedule = Boolean(sub.schedule) && !hasImmediate && !hasScheduled;
    if (!hasImmediate && !hasScheduled && !cancelSchedule) throw new HttpError(400, 'The selected services already match your subscription.');
    if (sub.schedule && hasImmediate) throw new HttpError(409, 'This subscription has a scheduled change. Review it before making an immediate purchase.');
    let priorSchedule = null;
    if (sub.schedule) {
      priorSchedule = await live.get(`/v1/subscription_schedules/${reference(sub.schedule)}`);
      if (priorSchedule.metadata?.hub_self_service !== 'true') throw new HttpError(409, 'This contract has a managed billing schedule. Its existing terms are retained.');
    }
    const prorationDate = Math.floor(now() / 1000);
    const invoice = hasImmediate ? await live.post('/v1/invoices/create_preview', { subscription: sub.id,
      subscription_details: { items: subscriptionItemPatch(sub, immediateLines), proration_behavior: 'always_invoice', proration_date: prorationDate } }) : null;
    const id = randomUUID(), renewal = new Date(renewalOf(sub) * 1000).toISOString();
    const visibleLines = workspace.role === 'organization_admin' ? nextLines : aggregateFacilityLines(next.filter(row => row.facility_id === input.facility_id), catalog, quantities);
    const quote = { id, facility_name: input.facility_id ? targets[0].facility_name : workspace.facilities.length ? 'All facilities in this organization' : 'Organization subscription', due_now: invoice?.amount_due ?? 0,
      currency: workspace.subscription.currency, recurring_subtotal: visibleLines.reduce((sum, line) => sum + catalog.get(line.price).amount * line.quantity, 0),
      effective_at: hasScheduled ? renewal : null, expires_at: new Date(now() + 300000).toISOString(), has_immediate_change: hasImmediate, has_scheduled_change: hasScheduled, cancels_scheduled_change: cancelSchedule,
      summary: visibleLines.map(line => ({ name: catalog.get(line.price).name, quantity: line.quantity, amount: catalog.get(line.price).amount * line.quantity })) };
    if (fixed && (hasScheduled ? renewalOf(sub) : now()/1000) < fixed.end && visibleLines.some(line=>line.price===fixed.price && line.quantity===1)) Object.assign(quote,fixedQuote(fixed,quote.recurring_subtotal));
    const saleWindow = foundersWindow(sub);
    if (saleWindow && (hasScheduled ? renewalOf(sub) : now() / 1000) < saleWindow.end && visibleLines.every(line => foundersPrice(line.price))
      && sub.discounts?.length === 1 && reference(sub.discounts[0].source?.coupon ?? sub.discounts[0].coupon) === FOUNDERS_COUPON) {
      Object.assign(quote, foundersAmounts(visibleLines));
    }
    const execution = { mode: workspace.mode, app: workspace.app, customer: workspace.customer, billing_revision: workspace.billing_revision, facility_id: input.facility_id, immediate, next, immediateLines, nextLines,
      intent: { plan: input.plan, addons: [...input.addons].sort() }, originalLines: rows(sub), purchaseItems: subscriptionItemPatch(sub, immediateLines), renewal, prorationDate, interval: workspace.subscription.interval, hasImmediate, hasScheduled, cancelSchedule, maximumDue: quote.due_now, currency: quote.currency, schedule: reference(sub.schedule) ?? null, scheduleFingerprint: priorSchedule ? scheduleFingerprint(priorSchedule) : null };
    return requester.saveQuote(id, input.connection_id, input.facility_id, input.request_id, quote, execution, workspace.subscription.version, sub.id);
  }
  async function scheduleChange(live, quote, subscription) {
    const execution = quote.execution;
    const trialCancellation = subscription.status === 'trialing' && !execution.hasImmediate && !execution.nextLines.length
      && subscription.trial_end === Math.floor(Date.parse(execution.renewal) / 1000);
    if (!(subscription.status === 'active' || trialCancellation) || subscription.pause_collection || subscription.cancel_at_period_end || subscription.cancel_at || subscription.pending_update) throw new HttpError(409, 'The subscription changed after the preview. Refresh billing before confirming.');
    const key = `hub-customer-${quote.id}`;
    // Replaying creation recovers our schedule after a lost response. Never adopt
    // a schedule attached by somebody else between preview and confirmation.
    if (execution.schedule && reference(subscription.schedule) !== execution.schedule && !(execution.cancelSchedule && !subscription.schedule)) throw new HttpError(409, 'The subscription schedule changed. Review a new preview.');
    let schedule = execution.schedule ? await live.get(`/v1/subscription_schedules/${execution.schedule}`)
      : await live.post('/v1/subscription_schedules', { from_subscription: subscription.id }, { idempotencyKey: `${key}-schedule` });
    const baseline = execution.schedule ? execution.scheduleFingerprint : scheduleFingerprint(schedule);
    if (!execution.schedule) schedule = await live.get(`/v1/subscription_schedules/${schedule.id}`);
    if (execution.cancelSchedule && !subscription.schedule && schedule.status === 'released' && reference(schedule.released_subscription) === subscription.id && schedule.metadata?.hub_self_service === 'true') {
      await settle(quote.id, 'applied', subscription.id); return { state: 'applied' };
    }
    if (execution.schedule && schedule.metadata?.hub_self_service !== 'true') throw new HttpError(409, 'The subscription has a managed schedule.');
    if (reference(schedule.subscription) !== subscription.id) throw new HttpError(409, 'The schedule belongs to another subscription.');
    const phase = schedule.phases.find(item => item.start_date === schedule.current_phase?.start_date);
    if (!phase || phase.end_date !== Math.floor(Date.parse(execution.renewal) / 1000)) throw new HttpError(409, 'The renewal date changed. Review a new preview.');
    if (scheduleFingerprint(schedule) !== baseline) {
      const future = schedule.phases.filter(item => item.start_date >= phase.end_date);
      if (!execution.cancelSchedule && schedule.metadata?.hub_self_service_quote === quote.id
        && sameBillingLines(phaseLines(phase), execution.immediateLines)
        && (!trialCancellation || phase.trial_end === subscription.trial_end)
        && future.length === (execution.nextLines.length ? 1 : 0)
        && (!future.length || future[0].start_date === phase.end_date && sameBillingLines(phaseLines(future[0]), execution.nextLines))
        && schedule.end_behavior === (execution.nextLines.length ? 'release' : 'cancel')) {
        await settle(quote.id, 'scheduled', subscription.id, schedule.id); return { state: 'scheduled', effective_at: execution.renewal };
      }
      throw new HttpError(409, 'The scheduled selection changed after this preview. Review it again.');
    }
    if (execution.cancelSchedule) {
      await live.post(`/v1/subscription_schedules/${schedule.id}/release`, { preserve_cancel_date: false }, { idempotencyKey: `${key}-release` });
      await settle(quote.id, 'applied', subscription.id); return { state: 'applied' };
    }
    const settings = phaseSettings(phase);
    const phases = [{ ...settings, start_date: phase.start_date, end_date: phase.end_date, items: execution.immediateLines, proration_behavior: 'none',
      ...(trialCancellation ? { trial_end: subscription.trial_end } : {}) }];
    if (execution.nextLines.length) phases.push({ ...settings, start_date: phase.end_date, duration: { interval: execution.interval, interval_count: 1 }, items: execution.nextLines, proration_behavior: 'none', metadata: execution.nextMetadata ?? { ...subscription.metadata },
      ...(execution.nextDiscounts ? { discounts: execution.nextDiscounts } : {}) });
    schedule = await live.post(`/v1/subscription_schedules/${schedule.id}`, { metadata: { hub_self_service: 'true', hub_self_service_quote: quote.id }, proration_behavior: 'none',
      end_behavior: execution.nextLines.length ? 'release' : 'cancel', phases }, { idempotencyKey: `${key}-phases` });
    await settle(quote.id, 'scheduled', subscription.id, schedule.id);
    return { state: 'scheduled', effective_at: execution.renewal };
  }
  async function finish(live, quote, subscription) {
    const execution = quote.execution;
    verifyAccount(subscription, execution);
    if (execution.trialChange === true) {
      if (!sameBillingLines(rows(subscription),execution.nextLines)) throw new HttpError(409, 'The trial selection changed. Review a new price preview.');
      await settle(quote.id,'applied',subscription.id);
      return { state: 'applied', trial_ends_at: new Date(execution.trialEnd*1000).toISOString() };
    }
    if (quote.state === 'scheduled' && quote.schedule
      && (reference(subscription.schedule) && reference(subscription.schedule) !== quote.schedule
        || !subscription.schedule && now() < Date.parse(execution.renewal))) {
      await settle(quote.id, 'superseded', subscription.id);
      return { state: 'superseded' };
    }
    let invoice = null;
    if (execution.hasImmediate && quote.payment_invoice) {
      invoice = await live.get(`/v1/invoices/${quote.payment_invoice}`);
      const receipt = normalizers.invoice(invoice);
      if (receipt.customer !== execution.customer || receipt.subscription !== subscription.id) throw new HttpError(409, 'The payment receipt belongs to another subscription.');
      if (['void', 'uncollectible'].includes(invoice.status) && !subscription.pending_update && sameBillingLines(rows(subscription), execution.originalLines)) {
        await settle(quote.id, 'failed', subscription.id); return { state: 'failed' };
      }
    }
    if (['canceled', 'incomplete_expired'].includes(subscription.status)) {
      const state = subscription.status === 'canceled' && !execution.nextLines.length && now() >= Date.parse(execution.renewal) ? 'applied' : 'failed';
      await settle(quote.id, state, subscription.id); return { state };
    }
    if (!['active', 'trialing'].includes(subscription.status) || subscription.pending_update) {
      await settle(quote.id, 'pending_payment', subscription.id); return { state: 'pending_payment', url: subscription.latest_invoice?.hosted_invoice_url ?? null };
    }
    if (!execution.cancelSchedule && (!execution.hasImmediate || invoice?.status === 'paid') && now() >= Date.parse(execution.renewal) && sameBillingLines(rows(subscription), execution.nextLines)) {
      await settle(quote.id, 'applied', subscription.id); return { state: 'applied' };
    }
    if (!sameBillingLines(rows(subscription), execution.immediateLines)) return { state: 'pending_payment' };
    if (execution.hasImmediate && invoice?.status !== 'paid') {
      await settle(quote.id, 'pending_payment', subscription.id); return { state: 'pending_payment', url: invoice?.hosted_invoice_url ?? null };
    }
    if (execution.hasScheduled || execution.cancelSchedule) return quote.state === 'scheduled' ? { state: 'scheduled', effective_at: execution.renewal } : scheduleChange(live, quote, subscription);
    await settle(quote.id, 'applied', subscription.id); return { state: 'applied' };
  }
  async function confirm(requester, input) {
    // This committed reservation survives a provider timeout; retries reuse exactly one provider idempotency key.
    let quote = await requester.claimQuote(input.quote_id, false);
    if (['applied', 'scheduled', 'failed', 'superseded'].includes(quote.state)) return { state: quote.state,
      ...(quote.state === 'applied' && quote.execution.trialChange === true ? { trial_ends_at: new Date(quote.execution.trialEnd*1000).toISOString() } : {}) };
    const workspace = await context(requester, quote.connection_id);
    await verifyScope(requester, workspace, quote.execution.facility_id);
    quote = await requester.claimQuote(input.quote_id, true);
    if (quote.execution.kind === 'checkout') return checkout.start(quote, await context(requester, quote.connection_id));
    const live = await stripe();
    let sub = await readSubscription(live, quote.subscription, { expand: ['latest_invoice', 'discounts'] });
    try { verifyAccount(sub, quote.execution); } catch (error) { await settle(quote.id, 'failed', sub.id); throw error; }
    if (quote.execution.trialChange === true) {
        const execution = quote.execution;
        if (sub.status !== 'trialing' || sub.trial_end !== execution.trialEnd || sub.pause_collection || sub.cancel_at_period_end || sub.cancel_at || sub.pending_update || sub.schedule ||
            (!sameBillingLines(rows(sub),execution.originalLines) && !sameBillingLines(rows(sub),execution.nextLines))) {
          await settle(quote.id,'failed',sub.id); throw new HttpError(409, 'The trial changed after this preview. Review it again.');
        }
        if (now()/1000 >= execution.trialEnd) throw new HttpError(409, 'The trial has ended. Review a new plan price.');
        await live.post(`/v1/subscriptions/${sub.id}`, { items: execution.purchaseItems, trial_end: execution.trialEnd, proration_behavior: 'none', metadata: execution.trialMetadata },
          { idempotencyKey: `hub-customer-${quote.id}-trial` });
        sub = await readSubscription(live,sub.id,{ expand: ['latest_invoice','discounts'] });
        if (sub.status !== 'trialing' || sub.trial_end !== execution.trialEnd) throw new HttpError(409, 'Refresh billing to confirm the trial selection.');
        await mirrorSubscription(sub);
        return finish(live,quote,sub);
      }
    if (quote.payment_invoice) return finish(live, quote, sub);
    if (quote.execution.hasImmediate) {
      if ((!sameBillingLines(rows(sub), quote.execution.originalLines) && !sameBillingLines(rows(sub), quote.execution.immediateLines)) || reference(sub.schedule) !== (quote.execution.schedule ?? undefined) || sub.status !== 'active' || sub.pause_collection || sub.cancel_at_period_end) {
        await settle(quote.id, 'failed', sub.id); throw new HttpError(409, 'The subscription changed after this preview. Refresh before continuing.');
      }
      if (now() - Date.parse(quote.confirmed_at) >= 23 * 60 * 60 * 1000) throw new HttpError(409, 'This purchase needs payment reconciliation before it can be retried. Open a billing support request.');
      if (!quote.payment_request_started_at) {
        const invoice = await live.post('/v1/invoices/create_preview', { subscription: sub.id,
          subscription_details: { items: quote.execution.purchaseItems, proration_behavior: 'always_invoice', proration_date: quote.execution.prorationDate } });
        if (invoice.currency !== quote.execution.currency || invoice.amount_due > quote.execution.maximumDue) {
          await settle(quote.id, 'failed', sub.id);
          throw new HttpError(409, 'The payment amount increased. Review a new preview before purchasing.');
        }
        await service('mark_customer_purchase_started', [quote.id]);
      }
      let receipt;
      try { receipt = await live.post(`/v1/subscriptions/${sub.id}`, { items: quote.execution.purchaseItems,
        payment_behavior: 'pending_if_incomplete', proration_behavior: 'always_invoice', proration_date: quote.execution.prorationDate,
        expand: ['latest_invoice', 'discounts'] }, { idempotencyKey: `hub-customer-${quote.id}-purchase` }); }
      catch (error) {
        // Transport/5xx/decline outcomes may be ambiguous. Preserve their
        // reservation and key; a definitive invalid request can be re-quoted.
        if (error instanceof StripeError && [400, 404].includes(error.status) && error.type !== 'idempotency_error') await settle(quote.id, 'failed', sub.id);
        throw error;
      }
      verifyAccount(receipt, quote.execution);
      quote.payment_invoice = reference(receipt.latest_invoice);
      await service('record_customer_payment_invoice', [quote.id, quote.payment_invoice]);
      // An idempotent replay can return an old response. Settlement uses the
      // current provider subscription and this purchase's exact invoice.
      sub = await readSubscription(live, quote.subscription, { expand: ['latest_invoice', 'discounts'] });
    }
    await mirrorSubscription(sub);
    return finish(live, quote, sub);
  }
  /**
   * Brings every open quote on a subscription up to date; Stripe's webhook calls this for each event on the subscription. A quote
   * that can never finish (a 409: the subscription, its account, schedule or renewal no longer match what was confirmed) is settled
   * here rather than failing the event: before, one such quote failed every event for its subscription until Stripe gave up on the
   * endpoint. With nothing charged it fails, as confirming it would, and the customer reviews a new preview; one with a payment
   * receipt is left for billing support, since money moved. Anything else (Stripe or the database unavailable) still fails, so Stripe
   * sends the event again.
   */
  async function reconcileSubscription(subscription) {
    if (!selfServiceApps.includes(subscription.metadata?.app)) return;
    const quotes = await service('customer_quotes_for_subscription', [subscription.id]);
    if (!quotes?.length) return;
    const live = await stripe();
    const latest = await readSubscription(live, subscription.id, { expand: ['latest_invoice', 'discounts'] });
    let retry = null;
    for (const quote of quotes) {
      if (quote.execution.kind === 'checkout') continue;
      // A webhook can read the unchanged subscription after the quote was reserved and before the trial update
      // reaches Stripe. Keep that operation in progress; the confirmation or a later webhook will settle it.
      if (quote.execution.trialChange === true && latest.status === 'trialing' && latest.trial_end === quote.execution.trialEnd
        && sameBillingLines(rows(latest), quote.execution.originalLines)) continue;
      try { await finish(live, quote, latest); }
      catch (error) {
        if (!(error instanceof HttpError && error.status === 409)) { retry ??= error; continue; }
        if (!quote.payment_invoice) await settle(quote.id, 'failed', subscription.id);
        log.warn(`Customer billing quote ${quote.id} no longer matches its subscription; ${quote.payment_invoice ? 'it has a payment receipt and needs billing support' : 'nothing was charged, so it was marked failed'}.`);
      }
    }
    if (retry) throw retry;
  }
  // One flow for both requesters: reading and previewing work while purchasing is off; confirming does not, and a
  // pending Checkout can be checked or cancelled but never newly created.
  async function run(requester, request) {
    const canPurchase = () => requester.selfServiceEnabled === true || purchasing();
    if (request.action === 'workspace') {
      const workspace = await context(requester, request.connection_id);
      const facility = workspace.role === 'organization_admin' ? null : workspace.facilities.find(site => site.permissions.includes('billing.manage'))?.id;
      if (facility === undefined) throw new HttpError(403, 'Purchasing permission is required.');
      await requester.authorize(request.connection_id, facility);
      return { ...publicWorkspace(await context(requester, request.connection_id)), purchasing_enabled: canPurchase() };
    }
    if (request.action === 'quote') return preview(requester, request);
    if (request.action === 'checkout_resume' || request.action === 'checkout_cancel') {
      const workspace = await context(requester, request.connection_id);
      await verifyScope(requester, workspace, null);
      const quote = await requester.checkoutStatus(request.quote_id, request.connection_id);
      const fresh = await context(requester, request.connection_id);
      return request.action === 'checkout_cancel' ? checkout.cancel(quote, fresh) : checkout.start(quote, fresh, { allowCreate: canPurchase() });
    }
    if (!canPurchase()) throw new HttpError(503, 'Subscription purchasing is not yet enabled. Your existing subscription and payment services remain available.');
    return confirm(requester, request);
  }
  async function handle(session, input) {
    const parsed = customerBillingRequest.safeParse(input);
    if (!parsed.success) throw new HttpError(400, 'Review your subscription selection.');
    const request = parsed.data;
    if (request.action !== 'activate_facility_billing') return run(sessionRequester(session), request);
    if (!purchasing()) throw new HttpError(503, 'Subscription purchasing is not yet enabled. Your existing subscription and payment services remain available.');
    const workspace = await context(sessionRequester(session), request.connection_id);
    const authority = await authorize(session, request.connection_id, null);
    if (!workspace.can_activate || !authority.capabilities?.includes('facility.entitlements.v1')) throw new HttpError(409, 'Separate facility plans are not yet enabled by this application.');
    if (JSON.stringify([...authority.facilities].sort()) !== JSON.stringify(workspace.allocations.map(row => row.facility_id).sort())) throw new HttpError(409, 'Facility setup changed. Reopen the customer center.');
    const live = await stripe(), sub = await providerSubscription(live, workspace);
    if (sub.schedule) throw new HttpError(409, 'Resolve the scheduled subscription change before enabling separate facility plans.');
    if (!sameBillingLines(rows(sub), aggregateFacilityLines(workspace.allocations, new Map(workspace.catalog.map(price => [price.id, price]))))) throw new HttpError(409, 'Existing billing quantities must match the facility allocation.');
    await rpc(session, 'activate_facility_billing', [request.connection_id, request.expected_version, JSON.stringify(workspace.allocations)]);
    return { state: 'activated' };
  }
  /**
   * An application's request for one of its own linked accounts (`appBillingRequestSchema`, already parsed). The
   * workspace leaves out the Hub's own tenant, connection and Stripe customer identities.
   */
  async function handleApp(app, body) {
    const result = await run(appRequester(app, body), { ...body.request, connection_id: null });
    if (body.request.action !== 'workspace') return result;
    const { connection_id: _connection, tenant_id: _tenant, customer: _customer, ...workspace } = result;
    return workspace;
  }
  return { handle, handleApp, reconcileSubscription, reconcileCheckout: checkout.reconcile, reconcileCheckouts: checkout.reconcileAll };
}
