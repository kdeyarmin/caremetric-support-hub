import { createHash } from 'node:crypto';
import { normalizePrice, normalizeProduct } from './stripe.mjs';
import { maxAmountCents } from '../src/billing/billingProtocol.ts';

/**
 * An application that sets its own prices publishes them (CareMetric Intel:
 * GET https://www.caremetricintel.com/api/billing/catalog, contract
 * caremetric.app-catalog.v1, built from Intel's src/lib/planCatalog.ts). The
 * Hub reads that catalog and keeps Stripe in step: a plan or add-on price that
 * is missing is created (an add-on's product too), and a price whose amount
 * changed is replaced through the same `price.change` command an administrator
 * uses: a lower price reaches everyone already subscribed at their next invoice,
 * and a higher one never does (they are grandfathered: Intel's founding member
 * pricing promises a subscriber's price never goes up), and a product's description
 * follows the catalog's (its name and unit label are left as they are, but for a rename the owner reviewed,
 * REVIEWED_RENAMES). The
 * application never talks to Stripe. The same catalog feeds the AI team's fact sheet
 * (server/agents/content/facts.mjs, useAppCatalogFacts).
 *
 * This module only decides; billing.mjs (syncAppCatalog) carries the plan out.
 */
export const APP_CATALOG_CONTRACT = 'caremetric.app-catalog.v1';

/** Where each application that publishes its prices serves them. Only Intel does. */
export const appCatalogSources = Object.freeze({
  'caremetric-intel': 'https://www.caremetricintel.com/api/billing/catalog',
});

/**
 * An automatic change outside this range is held for an administrator instead
 * of applied: a price cut by more than half or more than doubled is far more
 * likely a typo in the catalog than a decision.
 */
export const AUTOMATIC_CHANGE_RANGE = Object.freeze({ min: 0.5, max: 2 });

/**
 * Price moves the owner reviewed (any cut, and any move outside AUTOMATIC_CHANGE_RANGE): a held change is applied when the catalog's new
 * amount is listed here for that entitlement key, plan and interval. The pull request that adds an entry is the review.
 * Intel, 2026-11-28 (owner decision): plans repriced to a base plus each additional marketer (Starter, now Local, $349
 * to $99; Growth, now Team, $899 to $199; Pro, now Multi-state, $1,999 to $499), Local's additional marketer $59 to $29,
 * and extra locations and states halved.
 */
export const REVIEWED_PRICE_MOVES = Object.freeze({
  'caremetric-intel': Object.freeze([
    { entitlement_key: 'starter', interval: 'month', unit_amount: 9900 },
    { entitlement_key: 'starter', interval: 'year', unit_amount: 99000 },
    { entitlement_key: 'growth', interval: 'month', unit_amount: 19900 },
    { entitlement_key: 'growth', interval: 'year', unit_amount: 199000 },
    { entitlement_key: 'pro', interval: 'month', unit_amount: 49900 },
    { entitlement_key: 'pro', interval: 'year', unit_amount: 499000 },
    { entitlement_key: 'extra_seat', plan: 'starter', interval: 'month', unit_amount: 2900 },
    { entitlement_key: 'extra_seat', plan: 'starter', interval: 'year', unit_amount: 29000 },
    { entitlement_key: 'extra_branch', interval: 'month', unit_amount: 4900 },
    { entitlement_key: 'extra_branch', interval: 'year', unit_amount: 49000 },
    { entitlement_key: 'extra_state', interval: 'month', unit_amount: 9900 },
    { entitlement_key: 'extra_state', interval: 'year', unit_amount: 99000 },
  ]),
});

/**
 * Product renames the owner reviewed. A product's name is an administrator's, and the sync never changes one, except a
 * rename listed here, for an application's plan or add-on (and, for an add-on priced by plan, that plan): it is applied
 * once the catalog itself gives the item `catalog_name`, and only while the Stripe product still carries `from` exactly,
 * so a name an administrator chose is never overwritten. The pull request that adds an entry is the review.
 * Intel, 2026-11-28 (owner decision): Starter, Growth and Pro became Local, Team and Multi-state, and the extra seat an
 * additional marketer. Its plan products were named "CareMetric Intel Starter" and so on by hand (docs/PLATFORM_BILLING.md),
 * its seat products "Extra seat (Starter)" and so on by this sync.
 */
const INTEL_PLAN_RENAMES = [['starter', 'Starter', 'Local'], ['growth', 'Growth', 'Team'], ['pro', 'Pro', 'Multi-state']];
export const REVIEWED_RENAMES = Object.freeze({
  'caremetric-intel': Object.freeze([
    ...INTEL_PLAN_RENAMES.flatMap(([key, before, after]) => [
      { entitlement_key: key, catalog_name: after, from: `CareMetric Intel ${before}`, to: `CareMetric Intel ${after}` },
      { entitlement_key: key, catalog_name: after, from: before, to: after },
    ]),
    ...INTEL_PLAN_RENAMES.map(([key, before, after]) => (
      { entitlement_key: 'extra_seat', plan: key, catalog_name: 'Additional marketer', from: `Extra seat (${before})`, to: `Additional marketer (${after})` })),
  ].map(entry => Object.freeze(entry))),
});

/** The reviewed rename (REVIEWED_RENAMES) a product's current name is due, if any. */
export function reviewedRename(app, item, forPlan, currentName, renames = REVIEWED_RENAMES) {
  const name = String(currentName ?? '').trim();
  return (renames[app] ?? []).find(entry => entry.entitlement_key === item.entitlement_key && (entry.plan ?? '') === (forPlan ?? '')
    && entry.catalog_name === item.name && entry.from === name) ?? null;
}

/** Whether a move outside the automatic range is one the owner reviewed (REVIEWED_PRICE_MOVES). */
export function reviewedMove(app, entry, reviewed = REVIEWED_PRICE_MOVES) {
  return (reviewed[app] ?? []).some(move => move.entitlement_key === entry.entitlement_key && (move.plan ?? '') === (entry.plan ?? '')
    && move.interval === entry.interval && move.unit_amount === entry.unit_amount);
}

/**
 * How a replaced price treats the people already on it: a lower price reaches them at their next invoice, with no
 * proration of the period they paid for; a higher one never does (grandfathered).
 */
export const migrationFor = (from, to) => (to < from ? 'no_proration' : 'grandfather');

/** The Stripe product metadata naming the plan an add-on product is priced for (Intel's extra seat costs more on Starter). */
export const FOR_PLAN_KEY = 'hub_for_plan';

const isAmount = value => Number.isInteger(value) && value > 0 && value <= maxAmountCents;
const keyPattern = /^[a-z0-9_.-]{1,64}$/;
/** Words the catalog may carry into the fact sheet and Stripe: printable text, no markup, bounded. */
const words = (value, max) => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f<>`{}]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** The catalog an application published, or an error naming what is wrong with it. Nothing is trusted unchecked. */
export function parseAppCatalog(body, app) {
  if (!body || typeof body !== 'object') throw new Error('The catalog is not a JSON object.');
  if (body.contract !== APP_CATALOG_CONTRACT) throw new Error(`The catalog contract is ${String(body.contract)}, not ${APP_CATALOG_CONTRACT}.`);
  if (body.app !== app) throw new Error(`The catalog is for ${String(body.app)}, not ${app}.`);
  if (body.currency !== 'usd') throw new Error('The catalog must be priced in usd.');
  if (typeof body.version !== 'string' || !/^[0-9a-f]{8,64}$/.test(body.version)) throw new Error('The catalog has no version.');
  if (!Array.isArray(body.products) || body.products.length > 50) throw new Error('The catalog lists no products.');
  const products = body.products.map((product, index) => {
    if (!product || !keyPattern.test(product.entitlement_key ?? '')) throw new Error(`Product ${index} has no entitlement key.`);
    if (!['plan', 'addon', 'fee'].includes(product.kind)) throw new Error(`${product.entitlement_key} has an unknown kind.`);
    if (!Array.isArray(product.prices) || product.prices.length > 20) throw new Error(`${product.entitlement_key} lists no prices.`);
    const prices = product.prices.map(price => {
      if (!price || !['month', 'year', 'once'].includes(price.interval) || !isAmount(price.unit_amount)) {
        throw new Error(`${product.entitlement_key} has a price that is not a positive amount in cents with an interval.`);
      }
      if (price.plan !== undefined && !keyPattern.test(price.plan)) throw new Error(`${product.entitlement_key} names an unknown plan.`);
      return { interval: price.interval, unit_amount: price.unit_amount, ...(price.plan ? { plan: price.plan } : {}) };
    });
    if (product.from_unit_amount !== undefined && !isAmount(product.from_unit_amount)) throw new Error(`${product.entitlement_key} has an invalid "from" price.`);
    return {
      entitlement_key: product.entitlement_key, kind: product.kind,
      name: words(product.name, 120) || product.entitlement_key, description: words(product.description, 400),
      unit_label: /^[a-z]{1,12}$/.test(product.unit_label ?? '') ? product.unit_label : '',
      self_serve: product.self_serve === true, prices,
      ...(product.from_unit_amount !== undefined ? { from_unit_amount: product.from_unit_amount } : {}),
    };
  });
  const trialDays = Number.isInteger(body.trial_days) && body.trial_days >= 1 && body.trial_days <= 90 ? body.trial_days : null;
  // Fixed introductory rates are never regular Stripe price changes or percentage coupons.
  // Reject malformed offers rather than silently dropping them and quoting the wrong amount.
  const rawOffer = body.founding_offer;
  let offer = null;
  if (rawOffer?.kind === 'fixed_introductory_rate') {
    const terms = words(rawOffer.terms, 1200);
    const eligible = products.filter(item => item.kind === 'plan' && item.self_serve);
    const keys = eligible.map(item => item.entitlement_key);
    const uniqueKeys = new Set(keys);
    if (app !== 'caremetric-intel' || !terms || uniqueKeys.size !== keys.length ||
        !trialDays || body.trial?.days !== trialDays || body.trial?.card_required_to_start !== false ||
        rawOffer.duration_months !== 12 || rawOffer.starts_at !== 'first_paid_service' ||
        rawOffer.one_per_organization !== true || rawOffer.includes_addons !== false ||
        !Array.isArray(rawOffer.plans) || rawOffer.plans.length !== keys.length ||
        new Set(rawOffer.plans).size !== keys.length || rawOffer.plans.some(key => !uniqueKeys.has(key)) ||
        !Array.isArray(rawOffer.rates) || rawOffer.rates.length !== keys.length * 2) {
      throw new Error('Invalid fixed introductory pricing policy.');
    }
    const seen = new Set();
    const rates = rawOffer.rates.map(rate => {
      const key = rate?.plan + ':' + rate?.interval;
      const plan = eligible.find(item => item.entitlement_key === rate?.plan);
      const prices = plan?.prices.filter(price => price.interval === rate?.interval && !price.plan);
      if (!plan || !['month', 'year'].includes(rate.interval) || seen.has(key) ||
          prices?.length !== 1 || rate.regular_cents !== prices[0].unit_amount ||
          !isAmount(rate.introductory_cents) || rate.introductory_cents >= rate.regular_cents) {
        throw new Error('Invalid or duplicate introductory rate: ' + key);
      }
      seen.add(key);
      return { plan: rate.plan, interval: rate.interval, regular_cents: rate.regular_cents, introductory_cents: rate.introductory_cents };
    });
    offer = { kind: rawOffer.kind, plans: keys, terms, duration_months: rawOffer.duration_months,
      starts_at: rawOffer.starts_at, one_per_organization: true, includes_addons: false, rates };
  } else if (rawOffer?.kind === 'price_lock') {
    // Backward-compatible parsing of the deployed catalog only; not a new fixed-rate offer.
    offer = { kind: 'price_lock', plans: (Array.isArray(rawOffer.plans) ? rawOffer.plans : []).filter(key => keyPattern.test(String(key))).slice(0, 10), terms: words(rawOffer.terms, 1200) };
  } else if (rawOffer != null) {
    throw new Error('Unknown founding offer kind.');
  }
  const saving = Number.isInteger(body.annual_saving_percent) && body.annual_saving_percent > 0 && body.annual_saving_percent < 100 ? body.annual_saving_percent : null;
  return {
    app, version: body.version, trial_days: trialDays, trial_includes: words(body.trial?.includes, 200), trial_card_required_to_start: body.trial?.card_required_to_start ?? null,
    annual_saving_percent: saving, free_onboarding: body.free_onboarding === true, founding_offer: offer, products,
  };
}

/** A version-4-shaped id derived from its parts, so a retried sync reuses the same Stripe idempotency keys. */
export function deterministicKey(...parts) {
  const hex = createHash('sha256').update(parts.join('\u0000')).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** A published price a plan or add-on is sold at: active, flat or per unit, recurring every one interval, not a customer's contract price. */
function publicRecurring(price) {
  const p = normalizePrice(price);
  return p.active && p.type === 'recurring' && p.interval_count === 1 && p.unit_amount !== null && !p.tenant_id
    && ['flat', 'per_unit'].includes(p.pricing_model) && p.currency === 'usd';
}

const productOf = price => (typeof price.product === 'string' ? price.product : price.product?.id);
/** Whether Stripe's description already says what the catalog's does, spacing aside. */
const sameDescription = (stripe, catalog) => stripe.replace(/\s+/g, ' ').trim() === catalog;

/**
 * What it takes to make Stripe match the catalog:
 * - `productCreates`: an add-on (per plan, when its price depends on the plan) with no Stripe product yet;
 * - `creates`: a plan or add-on product with no published price for an interval gets one;
 * - `changes`: a published price at another amount is replaced; `migrate` says whether the people on it move to the
 *   new amount (a lower price, `no_proration`) or keep theirs (a higher one, `grandfather`);
 * - `descriptions`: a plan or add-on product whose description differs from the
 *   catalog's gets the catalog's; a catalog item with no description clears
 *   nothing, and unit labels are never changed;
 * - `renames`: a product still named what a rename the owner reviewed replaces (REVIEWED_RENAMES) gets the new name;
 *   no other name is ever changed;
 * - `names`: a plan product whose name doesn't say the catalog's plan name (after any rename), for an administrator to
 *   rename on the Billing page; nothing is changed;
 * - `held`: a cut, or a change outside AUTOMATIC_CHANGE_RANGE, that REVIEWED_PRICE_MOVES doesn't list, or a product with several
 *   published prices for one interval, waits for an administrator;
 * - `missing`: a plan the catalog sells that has no Stripe product (plans are
 *   created by an administrator, because they decide entitlements and offers);
 * - `skipped`: one-time fees, which the Hub adds to a first invoice by hand.
 * Products and prices are Stripe objects as the API returns them.
 */
export function planCatalogSync(catalog, stripeProducts, stripePrices, reviewed = REVIEWED_PRICE_MOVES, renames = REVIEWED_RENAMES) {
  const products = stripeProducts.map(product => ({ raw: product, view: normalizeProduct(product) }))
    .filter(({ view }) => view.app === catalog.app && view.active && view.entitlement_key);
  const planNames = new Map(catalog.products.filter(item => item.kind === 'plan').map(item => [item.entitlement_key, item.name]));
  const plan = { productCreates: [], creates: [], changes: [], descriptions: [], renames: [], names: [], held: [], missing: [], skipped: [], archives: [], unchanged: 0 };
  const syncPrices = (item, product, forPlan, targets) => {
    for (const target of targets) {
      const current = stripePrices.filter(price => productOf(price) === product.id && publicRecurring(price) && price.recurring.interval === target.interval);
      const entry = { entitlement_key: item.entitlement_key, kind: item.kind, ...(forPlan ? { plan: forPlan } : {}), product: product.id, interval: target.interval, unit_amount: target.unit_amount };
      if (current.some(price => price.unit_amount === target.unit_amount)) {
        if (current.length > 1) plan.held.push({ ...entry, reason: `${current.length} published ${target.interval} prices; one already matches` });
        else plan.unchanged++;
        continue;
      }
      if (!current.length) { plan.creates.push(entry); continue; }
      if (current.length > 1) { plan.held.push({ ...entry, reason: `${current.length} published ${target.interval} prices, none at the catalog amount` }); continue; }
      const from = current[0].unit_amount;
      const ratio = target.unit_amount / from;
      const outside = ratio < AUTOMATIC_CHANGE_RANGE.min || ratio > AUTOMATIC_CHANGE_RANGE.max;
      // A lower price moves every subscriber onto it at their next invoice, and putting it back up is a rise, which never reaches them:
      // a typo in the catalog (19900 written 14900) was applied within 15 minutes and left everyone on the lower price for good
      // (review of November 29, 2026, cross-app contracts 3). So every cut waits for review, like a move outside the range; a rise,
      // which no current subscriber pays, is still applied on its own.
      const cut = target.unit_amount < from;
      if ((outside || cut) && !reviewedMove(catalog.app, entry, reviewed)) {
        plan.held.push({ ...entry, price: current[0].id, from, ...(cut ? { cut: true } : {}),
          reason: cut ? `a cut from ${from} to ${target.unit_amount} cents would move every subscriber, so it waits for review`
            : `a change from ${from} to ${target.unit_amount} cents is outside the automatic range` });
        continue;
      }
      plan.changes.push({ ...entry, price: current[0].id, from, migrate: migrationFor(from, target.unit_amount), ...(outside || cut ? { reviewed: true } : {}) });
    }
  };
  for (const item of catalog.products) {
    const recurring = item.prices.filter(price => price.interval === 'month' || price.interval === 'year');
    if (item.kind === 'fee') {
      if (item.prices.length) plan.skipped.push({ entitlement_key: item.entitlement_key, reason: 'one-time fees are added to a first invoice by an administrator' });
      continue;
    }
    if (!recurring.length) continue;
    const groups = new Map();
    for (const price of recurring) groups.set(price.plan ?? '', [...(groups.get(price.plan ?? '') ?? []), price]);
    for (const [forPlan, targets] of groups) {
      const matches = products.filter(({ view }) => view.kind === item.kind && view.entitlement_key === item.entitlement_key
        && (item.kind === 'plan' || (view.metadata[FOR_PLAN_KEY] ?? '') === forPlan));
      if (matches.length > 1) {
        plan.held.push({ entitlement_key: item.entitlement_key, ...(forPlan ? { plan: forPlan } : {}), reason: `${matches.length} active Stripe products carry this entitlement key` });
        continue;
      }
      if (!matches.length) {
        if (item.kind === 'plan') {
          plan.missing.push({ entitlement_key: item.entitlement_key, reason: 'no active Stripe product carries this entitlement key' });
        } else {
          const name = forPlan ? `${item.name} (${planNames.get(forPlan) ?? forPlan})` : item.name;
          plan.productCreates.push({ entitlement_key: item.entitlement_key, kind: item.kind, ...(forPlan ? { plan: forPlan } : {}),
            name, description: item.description, unit_label: item.unit_label, prices: targets });
        }
        continue;
      }
      const { view } = matches[0];
      const rename = reviewedRename(catalog.app, item, forPlan, view.name, renames);
      if (rename) {
        plan.renames.push({ entitlement_key: item.entitlement_key, kind: item.kind, ...(forPlan ? { plan: forPlan } : {}), product: view.id, from: rename.from, to: rename.to });
      }
      const name = rename ? rename.to : String(view.name ?? '');
      if (item.kind === 'plan' && !name.toLowerCase().includes(item.name.toLowerCase())) {
        plan.names.push({ entitlement_key: item.entitlement_key, product: view.id, name, catalog_name: item.name });
      }
      if (item.description && !sameDescription(view.description, item.description)) {
        plan.descriptions.push({ entitlement_key: item.entitlement_key, kind: item.kind, ...(forPlan ? { plan: forPlan } : {}), product: view.id,
          from: view.description, description: item.description });
      }
      syncPrices(item, matches[0].raw, forPlan, targets);
    }
  }
  // An add-on the catalog no longer sells, starting with extra seats, has its published prices archived.
  // That is not a held price change: nothing is created and nobody is moved onto a new seat price.
  const sold = new Set(catalog.products.map(item => item.entitlement_key));
  for (const { raw, view } of products) {
    if (view.kind !== 'addon' || sold.has(view.entitlement_key) || view.entitlement_key !== 'extra_seat') continue;
    for (const price of stripePrices.filter(price => productOf(price) === raw.id && publicRecurring(price))) {
      plan.archives.push({
        entitlement_key: view.entitlement_key, kind: 'addon', ...(view.metadata?.[FOR_PLAN_KEY] ? { plan: view.metadata[FOR_PLAN_KEY] } : {}),
        product: raw.id, price: price.id, interval: price.recurring.interval, unit_amount: price.unit_amount,
      });
    }
  }
  return plan;
}

/** Prices the sync writes. A leftover introductory offer is quoted at its introductory cents, never the later step-up. */
export function catalogForSync(catalog) {
  const offer = catalog.founding_offer?.kind === 'fixed_introductory_rate' ? catalog.founding_offer : null;
  if (!offer) return catalog;
  return {
    ...catalog,
    founding_offer: null,
    products: catalog.products.map(item => {
      if (item.kind !== 'plan') return item;
      return {
        ...item,
        prices: item.prices.map(price => {
          const intro = offer.rates.find(rate => rate.plan === item.entitlement_key && rate.interval === price.interval)?.introductory_cents;
          return intro ? { ...price, unit_amount: intro } : price;
        }),
      };
    }),
  };
}
