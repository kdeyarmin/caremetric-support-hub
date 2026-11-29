import { createHash, randomBytes } from 'node:crypto';
import { live } from './live.mjs';
import { HttpError, transaction, withSession } from './sms-auth.mjs';
import { billingCommandSchema, localBillingActions, entitlementRequestSchema, usageReportSchema, trialRequestSchema, appPortalRequestSchema, appBillingRequestSchema, appAddonRequestSchema } from '../src/billing/billingProtocol.ts';
import { customerBillingWorkspace } from '../src/billing/customerBillingProtocol.ts';
import { stripeClient, StripeError, STRIPE_ACCOUNT_ID, verifyStripeSignature, eventTarget, retrievePaths, normalizers, withAllSubscriptionItems } from './stripe.mjs';
import { customerBillingService } from './customer-billing.mjs';
import { createIntelFixedIntro, fixedOfferMetadata, fixedActive, reconcileFixedIntroInvoice, confirmedTrialIntroAgreement } from './intel-fixed-intro.mjs';
import { planFixedRollout, verifyFixedRollout, activateFixedRollout, reconcileFixedRolloutTrials } from './intel-fixed-rollout.mjs';
import { FOUNDERS_COUPON, applyFoundersToInvoice, followFoundersReplacements, foundersEligibility, foundersFollowLoaded, foundersFollowProducts, foundersMetadata } from './founders-sale.mjs';
import { FOR_PLAN_KEY, appCatalogSources, deterministicKey, parseAppCatalog, planCatalogSync } from './app-catalog-sync.mjs';
import { useAppCatalogFacts } from './agents/content/facts.mjs';
import { facilityEntitlementRequest, facilityEntitlementSnapshot } from '../src/billing/facilityEntitlements.ts';
import { selfServiceApps } from '../src/self-service/protocol.ts';
import { trialCardOnFile } from './trial-card.mjs';
import { invitationsFeature } from './customer-invitations.mjs';

/**
 * Platform billing for CareMetric applications that accept payments. Stripe is the source of
 * truth; this service changes Stripe for an authorized administrator, mirrors
 * what Stripe returns, applies signed webhook events once, opens the customer
 * portal for a tenant administrator or, from inside an application, for that
 * application's own customer, changes that customer's plan and add-ons for the
 * application's organization administrator, and answers the applications'
 * entitlement, usage and trial requests.
 */
export const appKeyPattern = /^cmb_[A-Za-z0-9_-]{43}$/;
const trialDays = { carebase: 30, breathe: 14, 'caremetric-emr': 14, 'caremetric-go': 14, 'caremetric-intel': 30 };
export const entitlementCacheSeconds = 300;
/** Stripe's trial card answers kept in the database (20261116020000_billing_trial_cards.sql), so they outlast a restart. */
export const trialCardsFeature = 'billing.trial-cards.v1';
const sha256 = value => createHash('sha256').update(value).digest('hex');
// The CareMetric AI Assistant: the actor of every billing change the AI team makes (hub.profiles row seeded with the AI team).
const aiAssistant = 'a1a00000-a1a0-4000-8000-000000000001';
const easternClock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
function easternStamp(ms) {
  const parts = Object.fromEntries(easternClock.formatToParts(new Date(ms)).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}
/** A date from an administrator's calendar runs through 23:59:59 America/New_York, the Hub's operational day. */
export function unixEndOfDay(day) {
  const target = Date.parse(`${day}T23:59:59Z`);
  let ms = target;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const delta = target - Date.parse(`${easternStamp(ms)}Z`);
    if (delta === 0) break;
    ms += delta;
  }
  return Math.floor(ms / 1000);
}

function firstIssue(error) {
  const issue = error?.issues?.[0];
  return typeof issue?.message === 'string' && issue.code === 'custom' ? issue.message : 'Check the billing form and try again.';
}
/** The applications that set their own add-on quantities through the Hub (appAddons): Intel counts its marketer seats. */
export const appAddonApps = Object.freeze(['caremetric-intel']);

/**
 * Why private.billing_audit would refuse this row, or null (20261027120000_platform_billing.sql): an action of
 * `billing.` and one to three lowercase words, at most 20 keys of lowercase letters and underscores, and values that
 * are numbers, booleans, null or identifiers (letters, digits and `_.:-`, at most 255). A product's name is not an
 * identifier; `auditName` turns one into one. Tests run their fake audit through this, so a refused row fails a test
 * as it fails in production: the Nov 28 renames all reached Stripe and were then refused here.
 */
export function billingAuditProblem(action, metadata) {
  if (typeof action !== 'string' || !/^billing(\.[a-z_]+){1,3}$/.test(action)) return 'invalid_action';
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return 'invalid_metadata';
  const entries = Object.entries(metadata);
  if (entries.length > 20) return 'too_many_keys';
  for (const [key, value] of entries) {
    if (!/^[a-z_]{1,40}$/.test(key)) return `invalid_key:${key}`;
    if (value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) continue;
    if (typeof value === 'string' && /^[A-Za-z0-9_.:-]{0,255}$/.test(value)) continue;
    return `invalid_value:${key}`;
  }
  return null;
}

/** A name as the billing audit can carry it: "Additional marketer (Local)" is "Additional-marketer-Local". */
export const auditName = name => String(name ?? '').replace(/[^A-Za-z0-9_.:-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 255);

/** What an application is told when Stripe took an add-on change and the Hub could not finish recording it (appAddons). */
const unknownAddonOutcome = 'Stripe accepted the add-on change, but the Hub could not finish recording it. Check the subscription before changing it again; sending the same quantity again cannot charge twice.';

function asHttpError(error) {
  if (error instanceof HttpError) return error;
  if (error instanceof StripeError) {
    if (error.code === 'subscription_items_incomplete') return new HttpError(409, error.message);
    return error.status >= 500 || error.type === 'api_connection_error'
      ? new HttpError(503, 'Stripe is temporarily unavailable. Try again.')
      : new HttpError(400, `Stripe: ${error.message}`);
  }
  if (error?.code === '28000') return new HttpError(401, 'Sign in with an SMS code to continue.');
  if (error?.code === '42501') return new HttpError(403, 'You do not have access to this billing account.');
  if (error?.code === '40001') return new HttpError(409, 'Billing changed. Refresh and review before saving.');
  if (error?.code === 'P0002') return new HttpError(404, 'That billing record was not found.');
  if (error?.code === '23505') return new HttpError(409, 'That account is already linked to another tenant.');
  if (error?.code === '22023' && typeof error.message === 'string' && error.message.length < 200) return new HttpError(400, error.message);
  return error;
}

export function platformBilling({ pool, secretKey, webhookSecrets = [], accountId = STRIPE_ACCOUNT_ID, portalConfiguration,
  publicOrigin, fetchImpl = fetch, apiBase, now = () => Date.now(), log = console, authorizeCustomerBilling, customerPurchasingEnabled = false, features = new Set(),
  // A Checkout session an owner's invitation started (customer-invitations.mjs): its events record the paid plan on the invitation.
  onInvitationCheckout = null, intelFixedIntroEnabled = () => process.env.INTEL_FIXED_INTRO_ENABLED === 'true' }) {
  // The customer portal configuration (Settings → Billing); `portalConfiguration` may be a function, read on each use.
  const portal = () => { const value = live(portalConfiguration); return typeof value === 'string' && /^bpc_[A-Za-z0-9]+$/.test(value) ? value : undefined; };
  const client = stripeClient({ secretKey, fetchImpl, ...(apiBase ? { apiBase } : {}) });
  let state = client ? 'pending' : 'unconfigured';
  let verifying = null;
  // Trial lengths an application's own catalog states (syncAppCatalog); trialDays is the fallback.
  const catalogTrialDays = new Map();
  const fixedIntro = createIntelFixedIntro({enabled: intelFixedIntroEnabled});

  // A key is used only after GET /v1/account proves it belongs to the CareMetric account.
  async function verify() {
    if (!client) return false;
    if (state === 'ready') return true;
    if (state === 'account_mismatch') return false;
    verifying ??= (async () => {
      try {
        const account = await client.get('/v1/account');
        if (account?.id !== accountId) {
          state = 'account_mismatch';
          log.warn('STRIPE_SECRET_KEY belongs to a different Stripe account; platform billing is disabled.');
          return false;
        }
        await transaction(pool, db => db.query('select private.billing_set_account($1,$2)', [account.id, client.mode === 'live']));
        state = 'ready';
        return true;
      } catch {
        state = 'unreachable';
        return false;
      } finally { verifying = null; }
    })();
    return verifying;
  }
  async function stripe() {
    if (!client) throw new HttpError(503, 'Stripe is not configured. Set STRIPE_SECRET_KEY on the Hub service.');
    if (!(await verify())) {
      throw new HttpError(503, state === 'account_mismatch'
        ? 'The Stripe key on the Hub service belongs to a different Stripe account.'
        : 'Stripe could not be verified. Try again shortly.');
    }
    return client;
  }

  const one = async (db, sql, values) => (await db.query(sql, values)).rows[0];
  const lookup = async (db, kind, id) => (await one(db, 'select private.billing_lookup($1,$2) as v', [kind, id])).v;
  const audit = (db, actor, action, tenant, product, metadata) =>
    db.query('select private.billing_audit($1,$2,$3,$4,$5::jsonb)', [actor ?? null, action, tenant ?? null, product ?? null, JSON.stringify(metadata ?? {})]);
  const lock = (db, kind, id, version) => db.query('select private.billing_lock($1,$2,$3)', [kind, id, version]);

  /** Mirrors one Stripe object, first loading the customer or product it depends on. */
  async function mirror(db, kind, object, seen, { livemode = object?.livemode, live } = {}) {
    if (kind === 'subscription' && object?.items?.has_more && live) object = await withAllSubscriptionItems(live, object);
    const record = normalizers[kind](object, livemode);
    const apply = async () => (await one(db, 'select private.billing_sync($1,$2::jsonb,$3) as outcome', [kind, JSON.stringify(record), seen])).outcome;
    let outcome = await apply();
    if (outcome === 'ignored' && live) {
      if ((kind === 'subscription' || kind === 'invoice') && record.customer) {
        const customer = await live.get(`/v1/customers/${record.customer}`);
        if (!customer.deleted) await mirror(db, 'customer', customer, new Date(now()), { live });
        outcome = await apply();
      } else if (kind === 'price' && record.product) {
        await mirror(db, 'product', await live.get(`/v1/products/${record.product}`), new Date(now()), { live });
        outcome = await apply();
      }
    }
    return outcome;
  }
  /** Loads the latest state of an object from Stripe and mirrors it. */
  async function refresh(db, live, kind, id) {
    const [path, params] = retrievePaths[kind](id);
    // Seen as of the moment it was asked for: a read that started later (a webhook's) is newer and wins (H4).
    const seen = new Date(now());
    const object = await live.get(path, params);
    await mirror(db, kind, object, seen, { live });
    return object;
  }

  const customerSelfService = customerBillingService({ pool, stripe, now, publicOrigin, purchasingEnabled: customerPurchasingEnabled, log, fixedIntro,
    authorize: authorizeCustomerBilling ?? (() => { throw new HttpError(503, 'Native purchasing verification is unavailable.'); }),
    mirrorSubscription: subscription => transaction(pool, db => mirror(db, 'subscription', subscription, new Date(now()), { live: client })),
    mirrorCustomer: customer => transaction(pool, db => mirror(db, 'customer', customer, new Date(now()), { live: client })),
    mirrorInvoice: invoice => transaction(pool, db => mirror(db, 'invoice', invoice, new Date(now()), { live: client })),
  });

  // ---------------------------------------------------------------------------
  // Webhook: verified, applied once by event id, latest state from Stripe when
  // the key is available (so delivery order never matters), else the event's own
  // snapshot, applied only when newer than what the mirror holds.
  async function webhook(rawBody, signature) {
    if (!webhookSecrets.length) throw new HttpError(503, 'Billing webhooks are not configured.');
    if (!verifyStripeSignature(rawBody, signature, webhookSecrets, { now: now() })) throw new HttpError(400, 'Invalid signature.');
    let event;
    try { event = JSON.parse(rawBody.toString('utf8')); } catch { throw new HttpError(400, 'Invalid event.'); }
    if (typeof event?.id !== 'string' || !/^evt_[A-Za-z0-9]{1,250}$/.test(event.id) || typeof event.type !== 'string'
      || !Number.isInteger(event.created) || !event.data?.object) throw new HttpError(400, 'Invalid event.');
    const live = client && (await verify()) ? client : null;
    try {
      if (live && event.type === 'invoice.created' && event.data.object.subtotal > 0) {
        // The Founders prices that replacements keep are read before an invoice is judged: in the minutes after a start
        // they weren't yet, and a renewal on a replacement price was held as if it had left the sale (review of November 28).
        if (!await reconcileFixedIntroInvoice(live, event.data.object.id)) {
          if (!foundersFollowLoaded()) await refreshFounders();
          await applyFoundersToInvoice(live, event.data.object.id);
        }
      }
      const receipt = await transaction(pool, async db => {
        await db.query("select pg_advisory_xact_lock(hashtextextended('billing_event:'||$1,0))", [event.id]);
        if ((await one(db, 'select private.billing_event_seen($1) as seen', [event.id])).seen) return { received: true, duplicate: true };
        const target = eventTarget(event);
        let outcome = 'ignored';
        if (target?.id && target.kind !== 'checkout') outcome = await applyEvent(db, live, event, target);
        if (/^[a-z_]+(\.[a-z_]+){1,4}$/.test(event.type)) {
          await db.query('select private.billing_record_event($1,$2,$3,$4,$5,$6)', [event.id, event.type, event.livemode === true,
            target?.id && /^[A-Za-z0-9_-]{1,255}$/.test(target.id) ? target.id : null, new Date(event.created * 1000), outcome]);
        }
        return { received: true };
      });
      // A duplicate receipt can retry reconciliation after a prior provider/database timeout. A conflict (a 409: a paid checkout whose
      // receipt does not match its quote) is permanent, so retrying the event cannot help: it is logged and the event acknowledged, and
      // the one-minute Checkout sweep keeps reporting it for billing support. Before, it failed every event Stripe sent about that quote
      // until Stripe stopped calling the endpoint. Subscription quotes settle their own conflicts (customer-billing.mjs). Anything else
      // fails the event, so Stripe sends it again.
      try {
        if (eventTarget(event)?.kind === 'checkout') await customerSelfService.reconcileCheckout(event.data.object.id);
        if (eventTarget(event)?.kind === 'checkout' && typeof event.data.object.metadata?.hub_invitation === 'string' && onInvitationCheckout) {
          await onInvitationCheckout(event.data.object.id);
        }
        if (live && event.data.object.metadata?.app !== 'caremetric-go' && normalizers.invoice(event.data.object).app !== 'caremetric-go') {
          const target = eventTarget(event);
          if (target?.kind === 'subscription') await customerSelfService.reconcileSubscription(await live.get(`/v1/subscriptions/${target.id}`, { expand: ['latest_invoice', 'discounts'] }));
          if (target?.kind === 'invoice') {
            const invoice = normalizers.invoice(event.data.object);
            if (invoice.subscription) await customerSelfService.reconcileSubscription(await live.get(`/v1/subscriptions/${invoice.subscription}`, { expand: ['latest_invoice', 'discounts'] }));
          }
        }
      } catch (error) {
        if (!(error instanceof HttpError && error.status === 409)) throw error;
        log.warn(`Billing webhook ${event.type} was recorded, but a customer quote it touches needs billing support: ${error.message}`);
      }
      return receipt;
    } catch (error) {
      // A failure rolls back and returns an error so Stripe retries the same event.
      log.warn(`Billing webhook ${event.type} could not be applied; Stripe will retry.`);
      throw error instanceof HttpError ? error : new HttpError(503, 'The event could not be applied. Stripe will retry.');
    }
  }
  async function applyEvent(db, live, event, { kind, id }) {
    if (event.type === 'invoice.deleted') {
      await db.query('select private.billing_forget_invoice($1)', [id]);
      return 'applied';
    }
    const deleted = event.type.endsWith('.deleted') && ['customer', 'product', 'price', 'coupon'].includes(kind);
    if (live && !deleted) {
      try {
        const [path, params] = retrievePaths[kind](id);
        const latest = await live.get(path, params);
        return mirror(db, kind, latest, new Date(now()), { live, livemode: event.livemode });
      } catch (error) {
        if (!(error instanceof StripeError && error.status === 404)) throw error;
      }
    }
    if (kind === 'coupon' && deleted) { await db.query('select private.billing_mark_coupon_deleted($1)', [id]); return 'applied'; }
    const snapshot = deleted ? { ...event.data.object, deleted: true } : event.data.object;
    return mirror(db, kind, snapshot, new Date(event.created * 1000), { livemode: event.livemode, live });
  }

  // ---------------------------------------------------------------------------
  // Administrator commands.
  async function command(sessionToken, input) {
    let request;
    try { request = billingCommandSchema.parse(input); } catch (error) { throw new HttpError(400, firstIssue(error)); }
    const live = localBillingActions.has(request.action) ? null : await stripe();
    let followUp = null;
    try {
      const result = await withSession(pool, sessionToken, async db => {
        const actor = (await one(db, 'select hub.authorize_app_command() as actor')).actor;
        await db.query('reset role');
        const outcome = await run(db, live, actor.user_id, request);
        followUp = outcome.followUp ?? null;
        return outcome.result;
      });
      if (followUp) Object.assign(result, await followUp());
      // A changed Founders price keeps the offer once its replacement is followed (server/founders-sale.mjs).
      if (request.action === 'price.change') void refreshFounders().catch(() => log.warn('Founders Sale replacements could not be refreshed after a price change; the next sync will.'));
      return result;
    } catch (error) { throw asHttpError(error); }
  }

  const idem = (request, suffix = '') => `hub-${request.action}-${request.request_key}${suffix}`;
  async function subscriptionFor(db, request) {
    const subscription = await lookup(db, 'subscription', request.subscription);
    if (!subscription) throw new HttpError(404, 'That subscription was not found. Refresh and try again.');
    await lock(db, 'subscription', request.subscription, request.expected_version);
    return subscription;
  }
  async function priceFor(db, priceId, { app, tenant }) {
    const price = await lookup(db, 'price', priceId);
    if (!price || !price.active || !price.product_active) throw new HttpError(400, 'Choose an active price.');
    if (app && price.app !== app) throw new HttpError(400, 'Choose a price from this application.');
    if (price.tenant_id && price.tenant_id !== tenant) throw new HttpError(400, 'That custom price belongs to another customer.');
    return price;
  }
  const appId = async (db, slug) => {
    const app = await lookup(db, 'app', slug);
    if (!app) throw new HttpError(400, 'Choose an application that bills.');
    return app.id;
  };

  async function run(db, live, actor, request) {
    const done = (extra = {}) => ({ result: { ok: true, ...extra } });
    switch (request.action) {
      case 'customer.save': {
        const context = await one(db, 'select private.billing_context($1) as c', [request.tenant_id]).then(row => row.c);
        await lock(db, 'customer', request.tenant_id, request.expected_version);
        const fields = { email: request.email, name: request.name, metadata: { hub_tenant_id: request.tenant_id } };
        const customer = context.stripe_customer_id
          ? await live.post(`/v1/customers/${context.stripe_customer_id}`, fields, { idempotencyKey: idem(request) })
          : await live.post('/v1/customers', fields, { idempotencyKey: idem(request) });
        await mirror(db, 'customer', customer, new Date(now()), { live });
        await audit(db, actor, 'billing.customer.save', request.tenant_id, null, { customer: customer.id, created: !context.stripe_customer_id });
        return done({ id: customer.id });
      }
      case 'subscription.create': {
        const context = await one(db, 'select private.billing_context($1) as c', [request.tenant_id]).then(row => row.c);
        if (!context.stripe_customer_id) throw new HttpError(400, "Save the customer's billing contact first.");
        if (context.tenant_status !== 'active') throw new HttpError(400, 'Only an active tenant can start a subscription.');
        const app = await appId(db, request.app);
        // One-time prices (onboarding, setup) go on the first invoice; the subscription needs a recurring price.
        const recurring = [], fees = [];
        for (const item of request.items) {
          const price = await priceFor(db, item.price, { app: request.app, tenant: request.tenant_id });
          (price.type === 'recurring' ? recurring : fees).push({ price: item.price, quantity: item.quantity });
        }
        if (!recurring.length) throw new HttpError(400, 'Choose at least one plan or add-on with a recurring price.');
        if (request.app === 'caremetric-intel' && (request.coupon || request.promotion_code)) throw new HttpError(409, 'New Intel subscriptions use the verified fixed introductory offer; manual coupon or promotion overrides are not allowed.');
        const charge = request.collection_method === 'charge_automatically';
        const founders = !request.coupon && !request.promotion_code && await foundersEligibility(live,
          { app: request.app, customer: context.stripe_customer_id, lines: recurring, ownRequest: request.request_key });
        const fixed = !request.coupon && !request.promotion_code && !fees.length ? await fixedIntro.select(live, {app:request.app,tenant:request.tenant_id,customer:context.stripe_customer_id,lines:recurring,ownRequest:request.request_key,allowCustomContract:true}) : null;
        const subscription = await live.post('/v1/subscriptions', {
          customer: context.stripe_customer_id, items: recurring, ...(fees.length ? { add_invoice_items: fees } : {}),
          collection_method: request.collection_method, ...(charge ? { payment_behavior: 'allow_incomplete' } : { days_until_due: request.days_until_due }),
          ...(request.trial_days ? { trial_period_days: request.trial_days, trial_settings: { end_behavior: { missing_payment_method: 'create_invoice' } } } : {}),
          ...(request.coupon || request.promotion_code ? { discounts: [request.coupon ? { coupon: request.coupon } : { promotion_code: request.promotion_code }] }
            : fixed && !request.trial_days ? { discounts: [{ coupon: fixed.coupon }] } : founders && !request.trial_days ? { discounts: [{ coupon: FOUNDERS_COUPON }] } : {}),
          payment_settings: { save_default_payment_method: 'on_subscription' },
          metadata: { app: request.app, hub_tenant_id: request.tenant_id, hub_creation_request: request.request_key,
            ...(fixed ? fixedOfferMetadata(fixed,request.trial_days ? 'trial' : 'paid') : founders ? { ...foundersMetadata, hub_founders_origin: request.trial_days ? 'trial' : 'paid' } : {}) }, expand: ['discounts'],
        }, { idempotencyKey: idem(request) });
        await mirror(db, 'subscription', subscription, new Date(now()), { live });
        if (subscription.latest_invoice) await refresh(db, live, 'invoice', typeof subscription.latest_invoice === 'string' ? subscription.latest_invoice : subscription.latest_invoice.id);
        await audit(db, actor, 'billing.subscription.create', request.tenant_id, app, {
          subscription: subscription.id, status: subscription.status, items: recurring.length, fees: fees.length, trial_days: request.trial_days,
          collection_method: request.collection_method, coupon: request.coupon ?? (!request.trial_days ? (fixed?.coupon ?? (founders ? FOUNDERS_COUPON : null)) : null), promotion_code: request.promotion_code,
          ...(fixed ? { automatic_offer: 'intel_fixed_intro_v1' } : founders ? { automatic_offer: 'founders_sale_20261108' } : {}),
        });
        return done({ id: subscription.id });
      }
      case 'subscription.item.add':
      case 'subscription.item.update':
      case 'subscription.item.remove': {
        const subscription = await subscriptionFor(db, request);
        const isItem = request.action !== 'subscription.item.add';
        if (isItem && !subscription.items.some(item => item.id === request.item)) throw new HttpError(400, 'That item is not on this subscription.');
        const price = request.price ? await priceFor(db, request.price, { app: subscription.app, tenant: subscription.tenant_id }) : null;
        if (price && price.type !== 'recurring' && request.action !== 'subscription.item.add') throw new HttpError(400, 'Choose a recurring price.');
        if (request.action === 'subscription.item.add' && price.type !== 'recurring') {
          // A one-time fee is charged on the subscription's next invoice.
          await live.post(`/v1/subscriptions/${request.subscription}`, { add_invoice_items: [{ price: request.price, quantity: request.quantity }], proration_behavior: 'none' }, { idempotencyKey: idem(request) });
        } else if (request.action === 'subscription.item.add') {
          await live.post('/v1/subscription_items', { subscription: request.subscription, price: request.price, quantity: request.quantity, proration_behavior: request.proration }, { idempotencyKey: idem(request) });
        } else if (request.action === 'subscription.item.update') {
          await live.post(`/v1/subscription_items/${request.item}`, {
            ...(request.price ? { price: request.price } : {}), ...(request.quantity ? { quantity: request.quantity } : {}), proration_behavior: request.proration,
          }, { idempotencyKey: idem(request) });
        } else {
          if (subscription.items.length < 2) throw new HttpError(400, 'A subscription keeps at least one item. Cancel it instead.');
          await live.del(`/v1/subscription_items/${request.item}`, { proration_behavior: request.proration });
        }
        const latest = await refresh(db, live, 'subscription', request.subscription);
        await audit(db, actor, `billing.${request.action}`, subscription.tenant_id, null, {
          subscription: request.subscription, item: isItem ? request.item : null, price: request.price ?? null,
          quantity: request.quantity ?? null, proration: request.proration, status: latest.status,
        });
        return done();
      }
      case 'subscription.trial': {
        const subscription = await subscriptionFor(db, request);
        const trialEnd = request.trial_end === 'now' ? 'now' : unixEndOfDay(request.trial_end);
        if (trialEnd !== 'now' && trialEnd <= Math.floor(now() / 1000)) throw new HttpError(400, 'Choose a trial end date in the future.');
        await live.post(`/v1/subscriptions/${request.subscription}`, { trial_end: trialEnd, proration_behavior: 'none' }, { idempotencyKey: idem(request) });
        const latest = await refresh(db, live, 'subscription', request.subscription);
        await audit(db, actor, 'billing.subscription.trial', subscription.tenant_id, null, { subscription: request.subscription, trial_end: latest.trial_end, status: latest.status });
        return done();
      }
      case 'subscription.cancel': {
        const subscription = await subscriptionFor(db, request);
        let latest;
        if (request.when === 'immediately') {
          latest = await live.del(`/v1/subscriptions/${request.subscription}`, { prorate: request.prorate, invoice_now: request.prorate });
          await mirror(db, 'subscription', latest, new Date(now()), { live });
        } else {
          await live.post(`/v1/subscriptions/${request.subscription}`, { cancel_at_period_end: request.when === 'period_end' }, { idempotencyKey: idem(request) });
          latest = await refresh(db, live, 'subscription', request.subscription);
        }
        await audit(db, actor, 'billing.subscription.cancel', subscription.tenant_id, null, { subscription: request.subscription, when: request.when, prorate: request.prorate, status: latest.status });
        return done();
      }
      case 'subscription.pause':
      case 'subscription.resume': {
        const subscription = await subscriptionFor(db, request);
        const pause = request.action === 'subscription.pause'
          ? { behavior: request.behavior, ...(request.resumes_at ? { resumes_at: unixEndOfDay(request.resumes_at) } : {}) } : null;
        await live.post(`/v1/subscriptions/${request.subscription}`, { pause_collection: pause }, { idempotencyKey: idem(request) });
        const latest = await refresh(db, live, 'subscription', request.subscription);
        await audit(db, actor, `billing.${request.action}`, subscription.tenant_id, null, { subscription: request.subscription, behavior: pause?.behavior ?? null, status: latest.status });
        return done();
      }
      case 'subscription.discount': {
        const subscription = await subscriptionFor(db, request);
        if (subscription.app === 'caremetric-intel' && request.op === 'apply') throw new HttpError(409,'Intel discounts are managed by the verified pricing lifecycle, not manual promotions. Existing agreements are unchanged.');
        const keep = subscription.discounts.filter(discount => request.op === 'apply'
          || (request.coupon ? discount.coupon !== request.coupon : discount.promotion_code !== request.promotion_code));
        if (request.op === 'remove' && keep.length === subscription.discounts.length) throw new HttpError(400, 'That discount is not on this subscription.');
        const discounts = [...keep.map(discount => ({ discount: discount.id })),
          ...(request.op === 'apply' ? [request.coupon ? { coupon: request.coupon } : { promotion_code: request.promotion_code }] : [])];
        await live.post(`/v1/subscriptions/${request.subscription}`, { discounts: discounts.length ? discounts : null }, { idempotencyKey: idem(request) });
        const latest = await refresh(db, live, 'subscription', request.subscription);
        // Redemption counts change without a catalog event; refresh what was applied.
        if (request.op === 'apply') {
          const applied = latest.discounts?.map?.(entry => entry?.source?.coupon ?? entry?.coupon).map(value => typeof value === 'string' ? value : value?.id).filter(Boolean) ?? [];
          for (const coupon of new Set([request.coupon, ...applied].filter(Boolean))) await refresh(db, live, 'coupon', coupon);
          if (request.promotion_code) await refresh(db, live, 'promotion_code', request.promotion_code);
        }
        await audit(db, actor, `billing.discount.${request.op}`, subscription.tenant_id, null, { subscription: request.subscription, coupon: request.coupon, promotion_code: request.promotion_code });
        return done();
      }
      case 'product.create': {
        const app = await appId(db, request.app);
        const product = await live.post('/v1/products', {
          name: request.name, ...(request.description ? { description: request.description } : {}), ...(request.unit_label ? { unit_label: request.unit_label } : {}),
          metadata: { app: request.app, kind: request.kind, entitlement: request.entitlement_key, hub_managed: 'true' },
        }, { idempotencyKey: idem(request) });
        await mirror(db, 'product', product, new Date(now()), { live });
        await audit(db, actor, 'billing.product.create', null, app, { product: product.id, kind: request.kind });
        return done({ id: product.id });
      }
      case 'product.update': {
        const product = await lookup(db, 'product', request.product);
        if (!product) throw new HttpError(404, 'That product was not found. Refresh and try again.');
        await lock(db, 'product', request.product, request.expected_version);
        const app = request.app ?? product.app;
        if (!app) throw new HttpError(400, 'Choose the application this product belongs to.');
        const updated = await live.post(`/v1/products/${request.product}`, {
          name: request.name, description: request.description || null, unit_label: request.unit_label || null, active: request.active,
          metadata: { app, kind: request.kind, entitlement: request.entitlement_key },
        }, { idempotencyKey: idem(request) });
        await mirror(db, 'product', updated, new Date(now()), { live });
        await audit(db, actor, 'billing.product.update', null, await appId(db, app), { product: request.product, active: request.active, kind: request.kind });
        return done();
      }
      case 'price.create': {
        const product = await lookup(db, 'product', request.product);
        if (!product?.active || !product.app) throw new HttpError(400, 'Choose an active product that belongs to an application.');
        if (request.tenant_id) await one(db, 'select private.billing_context($1) as c', [request.tenant_id]);
        const price = await live.post('/v1/prices', {
          product: request.product, currency: 'usd', unit_amount: request.unit_amount,
          ...(request.type === 'recurring' ? { recurring: { interval: request.interval } } : {}),
          ...(request.nickname ? { nickname: request.nickname } : {}),
          metadata: { app: product.app, pricing_model: request.pricing_model, billing_metric: request.pricing_model === 'per_unit' ? (product.unit_label || 'unit') : 'flat',
            ...(request.tenant_id ? { hub_tenant_id: request.tenant_id } : {}) },
        }, { idempotencyKey: idem(request) });
        await mirror(db, 'price', price, new Date(now()), { live });
        await audit(db, actor, request.tenant_id ? 'billing.price.custom' : 'billing.price.create', request.tenant_id, await appId(db, product.app), {
          price: price.id, unit_amount: request.unit_amount, interval: request.interval, pricing_model: request.pricing_model,
        });
        return done({ id: price.id });
      }
      case 'price.change': {
        const price = await lookup(db, 'price', request.price);
        if (!price?.active) throw new HttpError(400, 'Choose an active price.');
        if (price.unit_amount === null) throw new HttpError(400, 'Tiered and customer-entered prices change in the Stripe Dashboard.');
        await lock(db, 'price', request.price, request.expected_version);
        const current = await live.get(`/v1/prices/${request.price}`);
        // `hub_migrate` says whether the people on the old price move to this one (reconcilePriceMoves retries those who
        // didn't); a move the old price finished (`hub_moved`) is the old price's, never this one's.
        const { hub_moved: _finished, ...kept } = current.metadata ?? {};
        const replacement = await live.post('/v1/prices', {
          product: price.product, currency: current.currency, unit_amount: request.unit_amount,
          ...(current.recurring ? { recurring: { interval: current.recurring.interval, interval_count: current.recurring.interval_count } } : {}),
          ...(current.nickname ? { nickname: current.nickname } : {}),
          ...(current.lookup_key ? { lookup_key: current.lookup_key, transfer_lookup_key: true } : {}),
          ...(current.tax_behavior && current.tax_behavior !== 'unspecified' ? { tax_behavior: current.tax_behavior } : {}),
          metadata: { ...kept, hub_replaces: request.price, hub_migrate: request.migrate },
        }, { idempotencyKey: idem(request) });
        const archived = await live.post(`/v1/prices/${request.price}`, { active: false }, { idempotencyKey: idem(request, '-archive') });
        await mirror(db, 'price', replacement, new Date(now()), { live });
        await mirror(db, 'price', archived, new Date(now()), { live });
        await audit(db, actor, 'billing.price.change', price.tenant_id, price.app ? await appId(db, price.app) : null, {
          price_from: request.price, price_to: replacement.id, unit_amount_from: price.unit_amount, unit_amount_to: request.unit_amount, migrate: request.migrate,
        });
        if (request.migrate === 'grandfather' || current.type !== 'recurring') return done({ id: replacement.id, migrated: 0, failed: 0 });
        return { result: { ok: true, id: replacement.id }, followUp: () => migrateSubscribers(live, actor, request, replacement.id, price) };
      }
      case 'price.archive': {
        const price = await lookup(db, 'price', request.price);
        if (!price) throw new HttpError(404, 'That price was not found. Refresh and try again.');
        await lock(db, 'price', request.price, request.expected_version);
        const updated = await live.post(`/v1/prices/${request.price}`, { active: request.active }, { idempotencyKey: idem(request) });
        await mirror(db, 'price', updated, new Date(now()), { live });
        await audit(db, actor, request.active ? 'billing.price.restore' : 'billing.price.archive', price.tenant_id, null, { price: request.price });
        return done();
      }
      case 'coupon.create': {
        const products = request.products.length ? request.products : request.app ? await lookup(db, 'app_products', request.app) : [];
        if (request.app && !products.length) throw new HttpError(400, 'That application has no active products to discount yet.');
        for (const product of request.products) {
          const found = await lookup(db, 'product', product);
          if (!found || (request.app && found.app !== request.app)) throw new HttpError(400, 'Choose products from the selected application.');
        }
        const coupon = await live.post('/v1/coupons', {
          name: request.name, duration: request.duration,
          ...(request.percent_off !== null ? { percent_off: request.percent_off } : { amount_off: request.amount_off, currency: 'usd' }),
          ...(request.duration_in_months ? { duration_in_months: request.duration_in_months } : {}),
          ...(request.max_redemptions ? { max_redemptions: request.max_redemptions } : {}),
          ...(request.redeem_by ? { redeem_by: unixEndOfDay(request.redeem_by) } : {}),
          ...(products.length ? { applies_to: { products } } : {}),
          metadata: { ...(request.app ? { app: request.app } : {}), hub_managed: 'true' },
        }, { idempotencyKey: idem(request) });
        await refresh(db, live, 'coupon', coupon.id);
        await audit(db, actor, 'billing.coupon.create', null, request.app ? await appId(db, request.app) : null, {
          coupon: coupon.id, percent_off: request.percent_off, amount_off: request.amount_off, duration: request.duration,
          duration_in_months: request.duration_in_months, products: products.length,
        });
        return done({ id: coupon.id });
      }
      case 'coupon.update':
      case 'coupon.delete': {
        const coupon = await lookup(db, 'coupon', request.coupon);
        if (!coupon || coupon.deleted) throw new HttpError(404, 'That coupon was not found. Refresh and try again.');
        await lock(db, 'coupon', request.coupon, request.expected_version);
        if (request.action === 'coupon.update') {
          await live.post(`/v1/coupons/${request.coupon}`, { name: request.name }, { idempotencyKey: idem(request) });
          await refresh(db, live, 'coupon', request.coupon);
        } else {
          await live.del(`/v1/coupons/${request.coupon}`);
          await db.query('select private.billing_mark_coupon_deleted($1)', [request.coupon]);
        }
        await audit(db, actor, `billing.${request.action}`, null, null, { coupon: request.coupon });
        return done();
      }
      case 'promotion_code.create': {
        const coupon = await lookup(db, 'coupon', request.coupon);
        if (!coupon?.valid) throw new HttpError(400, 'Choose a valid coupon.');
        const customer = request.tenant_id ? (await one(db, 'select private.billing_context($1) as c', [request.tenant_id])).c.stripe_customer_id : null;
        if (request.tenant_id && !customer) throw new HttpError(400, "That customer's billing contact is not set up yet.");
        const code = await live.post('/v1/promotion_codes', {
          promotion: { type: 'coupon', coupon: request.coupon }, code: request.code,
          ...(request.max_redemptions ? { max_redemptions: request.max_redemptions } : {}),
          ...(request.expires_at ? { expires_at: unixEndOfDay(request.expires_at) } : {}),
          ...(customer ? { customer } : {}),
          restrictions: { first_time_transaction: request.first_time_transaction,
            ...(request.minimum_amount ? { minimum_amount: request.minimum_amount, minimum_amount_currency: 'usd' } : {}) },
          metadata: { hub_managed: 'true' },
        }, { idempotencyKey: idem(request) });
        await mirror(db, 'promotion_code', code, new Date(now()), { live });
        await audit(db, actor, 'billing.promotion_code.create', request.tenant_id, null, { promotion_code: code.id, coupon: request.coupon, max_redemptions: request.max_redemptions });
        return done({ id: code.id });
      }
      case 'promotion_code.update': {
        const code = await lookup(db, 'promotion_code', request.promotion_code);
        if (!code) throw new HttpError(404, 'That promotion code was not found. Refresh and try again.');
        await lock(db, 'promotion_code', request.promotion_code, request.expected_version);
        const updated = await live.post(`/v1/promotion_codes/${request.promotion_code}`, { active: request.active }, { idempotencyKey: idem(request) });
        await mirror(db, 'promotion_code', updated, new Date(now()), { live });
        await audit(db, actor, 'billing.promotion_code.update', null, null, { promotion_code: request.promotion_code, active: request.active });
        return done();
      }
      case 'invoice.send': {
        const invoice = await lookup(db, 'invoice', request.invoice);
        if (!invoice) throw new HttpError(404, 'That invoice was not found. Refresh and try again.');
        await lock(db, 'invoice', request.invoice, request.expected_version);
        if (invoice.status !== 'open') throw new HttpError(400, 'Only an open invoice has a payment link.');
        let sent = false;
        if (invoice.collection_method === 'send_invoice') {
          await live.post(`/v1/invoices/${request.invoice}/send`, {}, { idempotencyKey: idem(request) });
          sent = true;
        }
        const latest = await refresh(db, live, 'invoice', request.invoice);
        await audit(db, actor, 'billing.invoice.send', invoice.tenant_id, null, { invoice: request.invoice, emailed: sent, amount_remaining: latest.amount_remaining });
        return done({ url: latest.hosted_invoice_url ?? undefined, id: sent ? 'emailed' : 'link' });
      }
      case 'customer.portal': {
        const context = (await one(db, 'select private.billing_context($1) as c', [request.tenant_id])).c;
        if (!context.stripe_customer_id) throw new HttpError(400, "Save the customer's billing contact first.");
        const session = await live.post('/v1/billing_portal/sessions', {
          customer: context.stripe_customer_id, return_url: `${publicOrigin}/admin/billing/customers/${request.tenant_id}`,
          ...(portal() ? { configuration: portal() } : {}),
        });
        await audit(db, actor, 'billing.portal.admin', request.tenant_id, null, { customer: context.stripe_customer_id });
        return done({ url: session.url });
      }
      case 'customer.sync': {
        const context = (await one(db, 'select private.billing_context($1) as c', [request.tenant_id])).c;
        if (!context.stripe_customer_id) throw new HttpError(400, 'This tenant has no Stripe customer yet.');
        let synced = 0;
        await refresh(db, live, 'customer', context.stripe_customer_id); synced++;
        // Each record is seen as of when its list was asked for, so a webhook that read it since is not overwritten (H4).
        const listed = new Date(now());
        const subscriptions = await live.list('/v1/subscriptions', { customer: context.stripe_customer_id, status: 'all', expand: ['data.discounts'] }, 1000);
        const invoices = await live.list('/v1/invoices', { customer: context.stripe_customer_id }, 1000);
        if (subscriptions.truncated || invoices.truncated) {
          throw new HttpError(409, 'This customer has more billing records than one refresh can copy. Nothing was saved.');
        }
        for (const subscription of subscriptions) {
          await mirror(db, 'subscription', subscription, listed, { live }); synced++;
        }
        for (const invoice of invoices) {
          await mirror(db, 'invoice', invoice, listed, { live }); synced++;
        }
        await audit(db, actor, 'billing.customer.sync', request.tenant_id, null, { synced });
        return done({ synced });
      }
      case 'catalog.sync': {
        let synced = 0;
        // Each list is seen as of when it was asked for (H4).
        const listed = async (path, params, cap) => ({ at: new Date(now()), rows: await live.list(path, params, cap) });
        const products = await listed('/v1/products', {}, 1000);
        for (const product of products.rows) { await mirror(db, 'product', product, products.at, { live }); synced++; }
        const prices = await listed('/v1/prices', {}, 2000);
        for (const price of prices.rows) { await mirror(db, 'price', price, prices.at, { live }); synced++; }
        const coupons = await listed('/v1/coupons', { expand: ['data.applies_to'] }, 1000);
        for (const coupon of coupons.rows) { await mirror(db, 'coupon', coupon, coupons.at, { live }); synced++; }
        const codes = await listed('/v1/promotion_codes', {}, 1000);
        for (const code of codes.rows) { await mirror(db, 'promotion_code', code, codes.at, { live }); synced++; }
        await audit(db, actor, 'billing.catalog.sync', null, null, { synced });
        return done({ synced });
      }
      case 'account.link':
        await db.query('select private.billing_link_account($1,$2,$3,$4,$5)', [actor, request.tenant_id, await appId(db, request.app), request.account, request.expected_version]);
        return done();
      case 'account.unlink':
        await db.query('select private.billing_unlink_account($1,$2,$3,$4)', [actor, request.tenant_id, await appId(db, request.app), request.expected_version]);
        return done();
      case 'app_key.issue': {
        const key = `cmb_${randomBytes(32).toString('base64url')}`;
        const id = (await one(db, 'select private.billing_issue_app_key($1,$2,$3,$4) as id', [actor, await appId(db, request.app), sha256(key), key.slice(-4)])).id;
        return done({ key, id });
      }
      case 'app_key.revoke':
        await db.query('select private.billing_revoke_app_key($1,$2)', [actor, request.key_id]);
        return done();
    }
    throw new HttpError(400, 'Unsupported billing command.');
  }

  // Moves every live subscription item on price `from` to price `to`, each item its own Stripe request (keyed by
  // `keyFor`). A move Stripe accepted counts as moved even if mirroring it fails: the webhook brings the mirror in.
  async function moveItems(live, { from, to, prorate, keyFor }) {
    let migrated = 0, failed = 0;
    // Stripe's default list leaves canceled subscriptions out; with status 'all' they used up the pass's 1,000.
    const subscriptions = await live.list('/v1/subscriptions', { price: from }, 1000);
    for (const listed of subscriptions) {
      if (['canceled', 'incomplete_expired'].includes(listed.status)) continue;
      // Stripe lists a subscription with its first ten items only; the old price may be further down.
      let subscription;
      try { subscription = await withAllSubscriptionItems(live, listed); } catch { failed++; continue; }
      let protectedOffer;
      try { protectedOffer = fixedActive(subscription, Math.floor(now()/1000)); } catch { failed++; continue; }
      for (const item of subscription.items.data.filter(entry => (entry.price?.id ?? entry.price) === from)) {
        if (protectedOffer?.price === from) continue; // preserve the contracted rate and renewal identity
        try {
          await live.post(`/v1/subscription_items/${item.id}`, { price: to, quantity: item.quantity,
            proration_behavior: prorate ? 'create_prorations' : 'none' }, { idempotencyKey: keyFor(item) });
        } catch { failed++; continue; }
        migrated++;
        await transaction(pool, db => refresh(db, live, 'subscription', subscription.id))
          .catch(() => log.warn(`Subscription ${subscription.id} moved to a new price; its mirror waits for Stripe's webhook.`));
      }
    }
    return { migrated, failed, truncated: Boolean(subscriptions.truncated) };
  }

  // Moves every live subscription item on the old price to the new one, after the price change has committed.
  async function migrateSubscribers(live, actor, request, newPrice, oldPrice) {
    const { migrated, failed, truncated } = await moveItems(live, { from: request.price, to: newPrice, prorate: request.migrate === 'prorate',
      keyFor: item => idem(request, `-${item.id}`) });
    await transaction(pool, db => audit(db, actor, 'billing.price.migrate', oldPrice.tenant_id, null, { price_from: request.price, price_to: newPrice, migrated, failed }));
    // More subscriptions were on the old price than one pass reads (1000): the rest are still on it, and the administrator is told so.
    return { migrated, failed, ...(truncated ? { incomplete: true } : {}) };
  }

  /**
   * The people a lower price was meant to move and who are still on the old one: a move that failed, or a list longer
   * than one pass reads. Each catalog sync looks again at every active price that replaced a higher, archived one and
   * says its subscribers move (`hub_migrate`), until a pass finds nobody left (`hub_moved` on the new price). A higher
   * price, or one an administrator chose to grandfather, never moves anyone. Prices replaced before `hub_migrate`
   * existed are not reconciled (the Nov 28, 2026 moves all succeeded). A move whose first attempt Stripe refused is asked
   * again under a new request key rather than replayed. People still on an earlier price in the chain, whose move to the
   * price between never finished, move straight to the current one.
   */
  async function reconcilePriceMoves(live, app, prices) {
    const byId = new Map(prices.map(price => [price.id, price]));
    const moves = migrate => ['no_proration', 'prorate'].includes(migrate);
    const outcome = { checked: 0, migrated: 0, failed: 0, pending: 0 };
    for (const price of prices) {
      if (!price.active || !moves(price.metadata?.hub_migrate) || price.metadata?.hub_moved === 'done'
        || price.type !== 'recurring' || !Number.isInteger(price.unit_amount)) continue;
      // The prices this one stands in for: the one it replaced and, while each link moved its people and the move into it was not
      // finished (`hub_moved`), the ones before it. A move from A to a lower B that kept failing until B was itself replaced by C
      // left A's people on A for good (Codex review of #331): C now moves them. Each source's people move as the price that replaced
      // it said (with or without proration). A link that grandfathered a rise kept its people on the lower price before it: they
      // move too once the current price is below what they pay, as the current price says (Phase 1 review, November 28, 2026, H3:
      // people kept at $99 when the price rose to $129 paid $99 after it fell to $89). A link that grandfathered a drop, an
      // administrator's choice, ends the chain.
      const sources = [];
      const seen = new Set([price.id]);
      const own = price.metadata.hub_migrate === 'prorate';
      for (let link = price; sources.length < 10;) {
        const migrate = link.metadata?.hub_migrate;
        const from = byId.get(link.metadata?.hub_replaces);
        if (!from || from.active || seen.has(from.id)) break;
        const keptRise = migrate === 'grandfather' && Number(link.unit_amount) > Number(from.unit_amount);
        if (!moves(migrate) && !keptRise) break;
        seen.add(from.id);
        sources.push({ from, prorate: moves(migrate) ? migrate === 'prorate' : own });
        if (from.metadata?.hub_moved === 'done') break;
        link = from;
      }
      // Never onto a higher price: a source the current price is not below keeps its people.
      const lower = sources.filter(({ from }) => Number(from.unit_amount) > price.unit_amount);
      if (!lower.length) continue;
      let pending = false;
      for (const { from, prorate } of lower) {
        outcome.checked++;
        let moved;
        try {
          moved = await moveItems(live, { from: from.id, to: price.id, prorate,
            // Stripe answers a reused key with its first answer for 24 hours, a failure included: a key of the hour lets
            // syncs inside the hour share a request and a later hour ask again.
            keyFor: item => `hub-price-move-${deterministicKey(app, from.id, price.id, item.id, String(Math.floor(now() / 3_600_000)))}` });
        } catch (error) {
          pending = true;
          outcome.pending++;
          log.warn(`${app}: the subscribers still on price ${from.id} could not be read to move them to ${price.id} (${error?.message ?? 'error'}); the next sync tries again.`);
          continue;
        }
        outcome.migrated += moved.migrated;
        outcome.failed += moved.failed;
        if (moved.migrated || moved.failed) {
          await transaction(pool, async db => audit(db, null, 'billing.price.migrate', null, await appId(db, app),
            { source: 'reconcile', price_from: from.id, price_to: price.id, migrated: moved.migrated, failed: moved.failed }))
            .catch(() => log.warn('A price move retry could not be recorded in the audit trail.'));
        }
        if (moved.failed || moved.truncated) {
          pending = true;
          outcome.pending++;
          log.warn(`${app}: ${moved.failed} subscription items are still on price ${from.id} instead of the lower ${price.id}${moved.truncated ? ', and more remain' : ''}; the next sync tries again.`);
        }
      }
      if (pending) continue;
      try {
        const marked = await live.post(`/v1/prices/${price.id}`, { metadata: { hub_moved: 'done' } }, { idempotencyKey: `hub-price-moved-${deterministicKey(app, price.id)}` });
        await transaction(pool, db => mirror(db, 'price', marked, new Date(now()), { live }));
      } catch {
        log.warn(`${app}: price ${price.id} could not be marked as moved; the next sync checks it again.`);
      }
    }
    return outcome;
  }

  // ---------------------------------------------------------------------------
  // Tenant administrators: the Stripe customer portal for their own tenant.
  async function customerPortal(sessionToken, input) {
    if (!input || typeof input !== 'object' || Object.keys(input).join(',') !== 'tenant_id'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.tenant_id)) throw new HttpError(400, 'Choose an organization.');
    const live = await stripe();
    try {
      return await withSession(pool, sessionToken, async db => {
        const authority = (await one(db, 'select hub.authorize_tenant_billing($1) as a', [input.tenant_id])).a;
        await db.query('reset role');
        const session = await live.post('/v1/billing_portal/sessions', {
          customer: authority.stripe_customer_id, return_url: `${publicOrigin}/billing`, ...(portal() ? { configuration: portal() } : {}),
        });
        await audit(db, authority.user_id, 'billing.portal.open', input.tenant_id, null, { customer: authority.stripe_customer_id });
        return { url: session.url };
      });
    } catch (error) { throw asHttpError(error); }
  }

  // ---------------------------------------------------------------------------
  // Applications, authenticated by their application key.
  async function authenticateApp(db, authorization) {
    const key = typeof authorization === 'string' && authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!appKeyPattern.test(key)) throw new HttpError(401, 'Application key required.');
    const app = (await one(db, 'select private.billing_authenticate_app($1) as app', [sha256(key)])).app;
    if (!app) throw new HttpError(401, 'Application key required.');
    if (app.slug === 'pennsync') throw new HttpError(403, 'PennSync does not accept payments.');
    if (!selfServiceApps.includes(app.slug)) throw new HttpError(403, 'This application is independent of the centralized Hub.');
    return app;
  }
  const appResponse = entitlement => ({ ...entitlement, cache_ttl_seconds: entitlementCacheSeconds, checked_at: entitlement.checked_at ?? new Date(now()).toISOString() });

  /**
   * Whether a trialing Intel subscription has a card Stripe confirms (trial-card.mjs). Intel locks an organization to its Billing page
   * whenever the Hub cannot answer its entitlement, so a Stripe failure here must not fail the whole answer: before, one Stripe hiccup
   * locked out every trialing Intel customer. A failure never reports a card Stripe did not confirm: the answer falls back to Stripe's
   * last answer for this tenant's subscription, true only if Stripe confirmed its card, else false. An Intel trial starts with no card
   * (since 2026-11-23; Intel gives it smaller allowances until one is added), so "trialing" alone proves nothing.
   * A confirmation stands until a check finds no card: a card removed later does not matter, as Stripe cancels a trial that ends
   * without one. Stripe's last answer is kept in memory and, once the database declares billing.trial-cards.v1, in
   * private.billing_trial_cards, so a restart during an outage keeps it too (before that, a restart starts with none). The database is
   * written on every check, as another Hub instance (during a deploy, or with replicas) may have written since; one that cannot be
   * reached never fails the entitlement either.
   */
  const lastCardAnswers = new Map();
  const remember = (map, key, value) => {
    map.delete(key);
    map.set(key, value);
    if (map.size > 5000) map.delete(map.keys().next().value);
  };
  async function trialCardAnswer(entitlement) {
    const subscriptions = (entitlement.products ?? []).filter(product => product.kind === 'plan' && product.status === 'trialing').map(product => product.subscription).sort();
    const key = `${entitlement.tenant_id}:${subscriptions.join(',')}`;
    const stored = features.has(trialCardsFeature) && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entitlement.tenant_id ?? '')
      && subscriptions.length > 0 && subscriptions.length <= 20 && subscriptions.every(id => /^sub_[A-Za-z0-9]{1,250}$/.test(id ?? ''));
    let confirmed;
    try {
      confirmed = await trialCardOnFile(await stripe(), entitlement);
    } catch {
      let last = lastCardAnswers.get(key);
      if (last === undefined && stored) {
        try {
          last = (await transaction(pool, db => one(db, 'select private.billing_trial_card_confirmed($1,$2) as confirmed', [entitlement.tenant_id, subscriptions]))).confirmed === true;
          remember(lastCardAnswers, key, last);
        } catch { last = false; }
      }
      log.warn(`Stripe could not confirm an Intel trial's card; answering ${last === true ? 'the card it confirmed earlier' : 'not confirmed'} until it can.`);
      return last === true;
    }
    remember(lastCardAnswers, key, confirmed);
    if (stored) {
      try { await transaction(pool, db => db.query('select private.billing_trial_card_record($1,$2,$3)', [entitlement.tenant_id, subscriptions, confirmed])); }
      catch { log.warn('An Intel trial card answer could not be saved; it is kept in memory and saved on a later check.'); }
    }
    return confirmed;
  }

  async function entitlements(authorization, input) {
    const parsed = entitlementRequestSchema.safeParse(input);
    if (!parsed.success) throw new HttpError(400, 'Send the application account id.');
    const answer = await transaction(pool, async db => {
      const app = await authenticateApp(db, authorization);
      return appResponse((await one(db, 'select private.scoped_app_billing_entitlements($1,$2) as e', [app.product_id, parsed.data.account])).e);
    });
    if (answer.app === 'caremetric-intel' && answer.status === 'trialing' && answer.entitled) {
      answer.payment_method_on_file = await trialCardAnswer(answer);
      if (fixedIntro.enabled()) {
        try {
          const agreement = await confirmedTrialIntroAgreement(await stripe(),answer,Math.floor(now()/1000));
          if (agreement) answer.introductory_agreement = agreement;
        } catch { log.warn('Intel introductory agreement could not be confirmed; omitting pricing promise.'); }
      }
    }
    return answer;
  }

  // Customers manage billing inside their own application: it opens the Stripe customer portal for one of its own
  // linked accounts, and the customer returns to the application's page. The Hub itself stays private to its owner.
  async function appPortal(authorization, input) {
    const parsed = appPortalRequestSchema.safeParse(input);
    if (!parsed.success) throw new HttpError(400, 'Send the application account id and an https return address.');
    const live = await stripe();
    try {
      return await transaction(pool, async db => {
        const app = await authenticateApp(db, authorization);
        const { tenant, customer } = (await one(db, 'select private.app_billing_portal_customer($1,$2) as c', [app.product_id, parsed.data.account])).c;
        const session = await live.post('/v1/billing_portal/sessions', {
          customer, return_url: parsed.data.return_url, ...(portal() ? { configuration: portal() } : {}),
          ...(parsed.data.payment_method_only ? { flow_data: { type: 'payment_method_update',
            after_completion: { type: 'redirect', redirect: { return_url: parsed.data.return_url } } } } : {}),
        });
        await audit(db, null, 'billing.portal.app', tenant, app.product_id, { customer });
        return { url: session.url };
      });
    } catch (error) { throw asHttpError(error); }
  }

  // Customers change their plan and add-ons inside their own application. The application, with its key, asks for one
  // of its own linked accounts on behalf of that organization's administrator, whom it has just verified; the Hub runs
  // the customer center's own quote, confirmation and Checkout flow and records every request.
  async function appPlanChanges(authorization, input) {
    const parsed = appBillingRequestSchema.safeParse(input);
    if (!parsed.success) throw new HttpError(400, 'Send the application account, an https return address, the administrator, the facilities and one plan request.');
    const body = parsed.data, request = body.request;
    const { app, tenant } = await transaction(pool, async db => {
      const app = await authenticateApp(db, authorization);
      return { app, tenant: (await one(db, 'select private.app_customer_billing_tenant($1,$2) as t', [app.product_id, body.account])).t };
    }).catch(error => { throw asHttpError(error); });
    const record = { app: app.slug, account: body.account, actor: body.actor.id, action: request.action, ...(request.quote_id ? { quote: request.quote_id } : {}) };
    try {
      const result = await customerSelfService.handleApp(app, body);
      Object.assign(record, { outcome: result.state ?? request.action, ...(request.action === 'quote' ? { quote: result.id } : {}) });
      return result;
    } catch (error) {
      const failure = asHttpError(error);
      Object.assign(record, { outcome: 'refused', status: failure.status ?? 500 });
      throw failure;
    } finally {
      await transaction(pool, db => audit(db, null, 'billing.plan_change.app', tenant, app.product_id, record))
        .catch(() => log.warn('An application plan request could not be recorded in the audit trail.'));
    }
  }

  /**
   * An application sets the quantity of one of its own customers' per-unit add-ons (CareMetric Intel: the additional
   * marketers it counts when an organization administrator invites one past the plan's included seats, and the AI packs
   * the administrator adds on its Billing page). The application decides the quantity; the Hub finds the add-on's price
   * for the subscription's plan and billing cycle (a seat priced by plan has a product per plan, marked `hub_for_plan`)
   * and changes the subscription in Stripe, under the account's billing lock:
   * - a larger quantity is charged now for the rest of the period (`always_invoice`), and refused with nothing changed
   *   when that payment fails (`error_if_incomplete`); during a trial it costs nothing until the trial ends;
   * - a smaller one takes effect without a credit (`none`): the application lowers a quantity just before renewal, so
   *   nothing paid for is taken away early;
   * - an item already on the subscription keeps its own price, so a founding member's locked price is never moved.
   * A subscription with a scheduled change, a pending payment, a pause or a cancellation is left alone (409). Every
   * request, applied or refused, is audited as `billing.addon.app`.
   */
  async function appAddons(authorization, input) {
    const parsed = appAddonRequestSchema.safeParse(input);
    if (!parsed.success) throw new HttpError(400, 'Send the application account, the administrator, the add-on, its quantity and a request key.');
    const body = parsed.data;
    let app = null, tenant = null, changed = false;
    const record = { account: body.account, actor: body.actor.id, addon: body.addon, quantity: body.quantity };
    try {
      const live = await stripe();
      if (!live) throw new HttpError(503, 'Stripe is not configured.');
      const result = await transaction(pool, async db => {
        app = await authenticateApp(db, authorization);
        record.app = app.slug;
        if (!appAddonApps.includes(app.slug)) throw new HttpError(403, 'This application does not set add-on quantities through the Hub.');
        tenant = (await one(db, 'select private.app_customer_billing_tenant($1,$2) as t', [app.product_id, body.account])).t;
        // The lock quantity reports and facility activation take: one change to an account's billing at a time.
        await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [`facility-billing:${tenant}:${app.product_id}`]);
        const workspace = customerBillingWorkspace.parse((await one(db, 'select private.app_customer_billing_context($1,$2,$3::jsonb) as c',
          [app.product_id, body.account, '[]'])).c);
        if (!workspace.subscription) throw new HttpError(409, 'This account has no subscription to add to yet.');
        const current = await withAllSubscriptionItems(live, await live.get(`/v1/subscriptions/${workspace.subscription.id}`));
        const id = value => (typeof value === 'string' ? value : value?.id ?? null);
        if (id(current.customer) !== workspace.customer || (current.metadata?.app && current.metadata.app !== app.slug)) {
          throw new HttpError(409, 'The subscription account changed. Refresh billing and try again.');
        }
        if (!['active', 'trialing'].includes(current.status)) throw new HttpError(409, 'The subscription is not active, so nothing can be added to it.');
        if (current.schedule) throw new HttpError(409, 'This subscription has a scheduled change, so CareMetric changes its add-ons.');
        if (current.pause_collection || current.cancel_at_period_end || current.cancel_at || current.pending_update) {
          throw new HttpError(409, 'Resolve the pending payment, cancellation or pause before changing add-ons.');
        }
        const catalog = new Map(workspace.catalog.map(price => [price.id, price]));
        const items = current.items?.data ?? [];
        const plans = items.filter(item => catalog.get(id(item.price))?.kind === 'plan');
        if (plans.length !== 1) throw new HttpError(409, 'This subscription needs a single plan before its add-ons can change.');
        const plan = catalog.get(id(plans[0].price));
        const interval = plans[0].price?.recurring?.interval ?? plan.interval;
        const addonProducts = new Set(workspace.catalog.filter(price => price.kind === 'addon' && price.key === body.addon).map(price => price.product));
        if (!addonProducts.size) throw new HttpError(404, 'This application sells no such add-on.');
        const existing = items.filter(item => addonProducts.has(id(item.price?.product) ?? catalog.get(id(item.price))?.product));
        if (existing.length > 1) throw new HttpError(409, 'This add-on is on the subscription more than once; CareMetric needs to reconcile it first.');
        const item = existing[0] ?? null;
        const previous = item?.quantity ?? 0;
        Object.assign(record, { previous, subscription: current.id });
        // Already at the quantity: an earlier attempt may have changed Stripe and then lost its own mirror write (its
        // transaction rolled back after the Stripe call), so the subscription just read is mirrored before answering.
        // A dry run is a price quote, so it goes on to the quote below even at the quantity already held (Codex on #333).
        if (previous === body.quantity && !body.dry_run) {
          // Read again as the webhook reads it, discounts expanded: the subscription read above has them as bare ids, and
          // mirroring it emptied the copy's discounts, so an invitation or Founders coupon vanished from the Hub (review of
          // November 28, 2026).
          await refresh(db, live, 'subscription', current.id);
          return { outcome: 'unchanged', addon: body.addon, quantity: body.quantity, previous };
        }
        let price = null;
        if (!item) {
          // The add-on's price for this plan and cycle: a product made for the plan, else the one product sold to every plan.
          const candidates = workspace.catalog.filter(entry => entry.kind === 'addon' && entry.key === body.addon && entry.active
            && entry.model === 'per_unit' && entry.interval === interval && entry.interval_count === 1 && entry.currency === plan.currency);
          const forPlan = [], everyPlan = [];
          for (const productId of [...new Set(candidates.map(entry => entry.product))]) {
            const product = await live.get(`/v1/products/${productId}`);
            const named = product.metadata?.[FOR_PLAN_KEY] ?? '';
            if (named === plan.key) forPlan.push(productId);
            else if (!named) everyPlan.push(productId);
          }
          const productId = forPlan.length === 1 ? forPlan[0] : !forPlan.length && everyPlan.length === 1 ? everyPlan[0] : null;
          const prices = candidates.filter(entry => entry.product === productId);
          if (!productId || prices.length !== 1) throw new HttpError(409, 'This add-on is not sold for this plan and billing cycle.');
          price = prices[0].id;
          record.price = price;
        }
        // A dry run says what the change would charge, and changes nothing: the price of the item already on the subscription (a
        // founding member's locked seat price included), else the add-on's price for this plan and cycle (cross-app contracts
        // review of November 29, 2026, 2: Intel quoted its catalog's price while the Hub charged the item's).
        if (body.dry_run) {
          const unit = item ? item.price?.unit_amount : workspace.catalog.find(entry => entry.id === price)?.amount;
          return { outcome: 'quote', addon: body.addon, quantity: body.quantity, previous, unit_amount: Number.isInteger(unit) ? unit : null,
            currency: plan.currency, interval };
        }
        const increase = body.quantity > previous;
        const idempotencyKey = `hub-app-addon-${deterministicKey(app.slug, body.account, body.addon, body.request_key, String(body.quantity))}`;
        const charge = { proration_behavior: 'always_invoice', payment_behavior: 'error_if_incomplete' };
        try {
          if (!item) await live.post('/v1/subscription_items', { subscription: current.id, price, quantity: body.quantity, ...charge }, { idempotencyKey });
          // A seat item is kept at 0, not removed: it holds the seat price the subscription started with, which a founding member keeps
          // for good (cross-app contracts review of November 29, 2026, 2). Removed, the next seat took the price of the day.
          else if (body.quantity === 0 && body.addon === 'extra_seat') await live.post(`/v1/subscription_items/${item.id}`, { quantity: 0, proration_behavior: 'none' }, { idempotencyKey });
          else if (body.quantity === 0) await live.del(`/v1/subscription_items/${item.id}`, { proration_behavior: 'none' });
          else await live.post(`/v1/subscription_items/${item.id}`, { quantity: body.quantity, ...(increase ? charge : { proration_behavior: 'none' }) }, { idempotencyKey });
        } catch (error) {
          if (error instanceof StripeError && (error.status === 402 || error.type === 'card_error')) {
            throw new HttpError(402, 'The card on file was declined, so nothing was added. Update the payment method and try again.');
          }
          throw error;
        }
        // Stripe has changed the subscription (and charged the card for an increase): from here on a failure is not a refusal.
        changed = true;
        await refresh(db, live, 'subscription', current.id);
        Object.assign(record, { outcome: increase ? 'added' : 'lowered' });
        await audit(db, null, 'billing.addon.app', tenant, app.product_id, record);
        return { outcome: 'updated', addon: body.addon, quantity: body.quantity, previous };
      });
      if (result.outcome === 'unchanged') {
        await transaction(pool, db => audit(db, null, 'billing.addon.app', tenant, app.product_id, { ...record, outcome: 'unchanged' }))
          .catch(() => log.warn('An application add-on request could not be recorded in the audit trail.'));
      }
      return result;
    } catch (error) {
      // After Stripe accepted the change, a failure to mirror or audit it (a Stripe 429 on the read back, a database error, the
      // commit) used to answer 400 or 409, which the application reads as "nothing was added" while the card was charged (contracts
      // review of November 29, 2026). It answers 502 outcome_unknown instead: the change may stand, and sending the same quantity
      // again reads Stripe live and answers unchanged, never a second charge.
      const failure = changed
        ? Object.assign(new HttpError(502, unknownAddonOutcome, 'outcome_unknown'), { publicMessage: unknownAddonOutcome })
        : asHttpError(error);
      if (changed) log.warn(`An application add-on change reached Stripe but was not recorded: ${error?.message ?? error}`);
      if (app) {
        await transaction(pool, db => audit(db, null, 'billing.addon.app', tenant, app.product_id, { ...record, outcome: changed ? 'unknown' : 'refused', status: failure.status ?? 500 }))
          .catch(() => log.warn('An application add-on request could not be recorded in the audit trail.'));
      }
      throw failure;
    }
  }

  async function facilityEntitlements(authorization, input) {
    const parsed = facilityEntitlementRequest.safeParse(input);
    if (!parsed.success) throw new HttpError(400, 'Send the version, application account and unique facility ids.');
    return transaction(pool, async db => {
      const app = await authenticateApp(db, authorization);
      if (!selfServiceApps.includes(app.slug)) throw new HttpError(403, 'Facility billing is unavailable for this application.');
      const snapshot = (await one(db, 'select private.app_facility_entitlement_snapshot($1,$2,$3::jsonb) as e',
        [app.product_id, parsed.data.account, JSON.stringify(parsed.data.facility_ids)])).e;
      return facilityEntitlementSnapshot.parse(snapshot);
    });
  }

  async function usage(authorization, input) {
    const parsed = usageReportSchema.safeParse(input);
    if (!parsed.success) throw new HttpError(400, 'Send the account, metric, quantity and a request key.');
    const report = parsed.data;
    const prepared = await transaction(pool, async db => {
      const app = await authenticateApp(db, authorization);
      const plan = (await one(db, 'select private.prepare_scoped_billing_usage($1,$2,$3,$4,$5) as plan',
        [app.product_id, report.account, report.metric, report.quantity, report.request_key])).plan;
      return { app, plan };
    }).catch(error => { throw asHttpError(error); });
    if (prepared.plan.outcome) return prepared.plan;
    return applyUsageReservation(prepared.app, report, prepared.plan.tenant_id);
  }

  async function applyUsageReservation(app, report, tenant) {
    try {
      const live = await stripe();
      return await transaction(pool, async db => {
        // This lock also fences scope activation; the committed reservation above
        // survives a provider timeout and refuses conflicting customer purchases.
        const plan = (await one(db, 'select private.lock_scoped_billing_usage($1,$2) as plan', [app.product_id, report.request_key])).plan;
        if (plan.outcome) return plan;
        const subscriptions = [...new Set(plan.targets.items.map(item => item.subscription))];
        const closed = new Set();
        for (const id of subscriptions) {
          const expected = await lookup(db, 'subscription', id);
          const current = await withAllSubscriptionItems(live, await live.get(`/v1/subscriptions/${id}`, { expand: ['discounts'] }));
          const customer = typeof current.customer === 'string' ? current.customer : current.customer?.id;
          const terminal = ['canceled', 'incomplete_expired'].includes(current.status);
          if (terminal) closed.add(id);
          if (!expected || expected.tenant_id !== plan.tenant_id || expected.app !== app.slug || customer !== expected.customer
            || current.metadata?.app && current.metadata.app !== app.slug || !terminal && (current.items?.has_more
            || !plan.targets.items.filter(item => item.subscription === id).every(item => current.items?.data.some(actual => actual.id === item.item
              && (typeof actual.price === 'string' ? actual.price : actual.price?.id) === item.price
              && [item.quantity, report.quantity].includes(actual.quantity))))) {
            throw new HttpError(409, 'The subscription changed during quantity reconciliation. Refresh billing before continuing.');
          }
        }
        // Replay every reserved item with immutable parameters, including a line
        // already at its desired quantity after an uncertain earlier response.
        const activeItems = plan.targets.items.filter(item => !closed.has(item.subscription));
        for (const item of activeItems) await live.post(`/v1/subscription_items/${item.item}`, {
          quantity: report.quantity, proration_behavior: 'none',
        }, { idempotencyKey: `hub-usage-${report.request_key}-${item.item}` });
        for (const id of subscriptions) await refresh(db, live, 'subscription', id);
        const changed = activeItems.filter(item => item.quantity !== report.quantity).length;
        return (await one(db, 'select private.complete_scoped_billing_usage($1,$2,$3) as result', [app.product_id, report.request_key, changed])).result;
      });
    } catch (error) {
      await transaction(pool, db => audit(db, null, 'billing.usage.failed', tenant, app.product_id, { metric: report.metric, quantity: report.quantity }));
      throw asHttpError(error);
    }
  }

  async function reconcileUsage() {
    const work = await transaction(pool, async db => (await one(db, 'select private.claim_billing_usage_recovery() as value')).value);
    let completed = 0, failed = 0;
    for (const report of work) {
      try {
        await applyUsageReservation({ product_id: report.product_id, slug: report.slug }, report, report.tenant_id);
        completed++;
      } catch { failed++; }
    }
    if (failed) log.warn(`Billing quantity reconciliation: ${failed} operations need another attempt.`);
    return { attempted: work.length, completed, failed };
  }

  async function trial(authorization, input) {
    const parsed = trialRequestSchema.safeParse(input);
    if (!parsed.success) throw new HttpError(400, 'Send the account id, organization name, contact email and plan.');
    const request = parsed.data;
    await transaction(pool, db => authenticateApp(db, authorization));
    const live = await stripe();
    try {
      const prepared = await transaction(pool, async db => {
        const app = await authenticateApp(db, authorization);
        // An owner's invitation (customer-invitations.mjs): with its code the new account joins the invitation's plan instead of starting a
        // trial; without it, a sign-up whose email matches an invitation that is already paid for or complimentary waits for the owner to
        // link it, so the customer is never billed for a second, separate trial.
        if (features.has(invitationsFeature)) {
          const claim = (await one(db, 'select private.customer_invitation_claim($1,$2,$3,$4) as c',
            [app.product_id, request.account, request.email, request.invite ? sha256(request.invite) : null])).c;
          if (claim?.outcome === 'invalid') throw new HttpError(409, 'This invitation is not ready: it is unknown, revoked, expired or not paid for yet. No trial was started.');
          if (claim?.outcome === 'held') return { app, held: true, current: (await one(db, 'select private.billing_app_entitlements($1,$2) as e', [app.product_id, request.account])).e };
        }
        const tenant = (await one(db, 'select private.billing_app_tenant($1,$2,$3) as t', [app.product_id, request.account, request.name])).t;
        const current = (await one(db, 'select private.billing_app_entitlements($1,$2) as e', [app.product_id, request.account])).e;
        const context = (await one(db, 'select private.billing_context($1) as c', [tenant])).c;
        const price = current.status === 'none' ? await lookup(db, request.interval ? 'trial_price_interval' : 'trial_price', `${app.slug}:${request.plan ?? ''}${request.interval ? `:${request.interval}` : ''}`) : null;
        return { app, tenant, current, context, price };
      });
      if (prepared.held || prepared.current.status !== 'none') return appResponse(prepared.current);
      if (!prepared.price) throw new HttpError(409, 'No trial plan is configured for this application in the Hub.');
      const accountKey = sha256(`${prepared.app.slug}:${request.account}`).slice(0, 32);
      return await transaction(pool, async db => {
        await db.query('select private.lock_customer_subscription_start($1,$2)', [prepared.tenant, prepared.app.product_id]);
        const current = (await one(db, 'select private.billing_app_entitlements($1,$2) as e', [prepared.app.product_id, request.account])).e;
        if (current.status !== 'none') return appResponse(current);
        const context = (await one(db, 'select private.billing_context($1) as c', [prepared.tenant])).c;
        let customer = context.stripe_customer_id;
        // One free trial per application. Entitlements leave ended subscriptions out, so an account whose trial lapsed reads as
        // "none"; Stripe still lists that subscription. Asking again starts nothing (and never replays the original trial's stored
        // response into the mirror). It does bring the mirror up to date first from Stripe's current copy of any subscription that
        // has not ended, so a trial whose first mirror write was lost (a lost response or a failed commit) is answered as running.
        const earlier = customer ? (await live.list('/v1/subscriptions', { customer, status: 'all' }, 100)).filter(item => item.metadata?.app === prepared.app.slug) : [];
        if (earlier.length) {
          for (const item of earlier) if (!['canceled', 'incomplete_expired'].includes(item.status)) await refresh(db, live, 'subscription', item.id);
          return appResponse((await one(db, 'select private.billing_app_entitlements($1,$2) as e', [prepared.app.product_id, request.account])).e);
        }
        if (!customer) {
          const created = await live.post('/v1/customers', { name: request.name, ...(request.email ? { email: request.email } : {}),
            metadata: { hub_tenant_id: prepared.tenant, app: prepared.app.slug } }, { idempotencyKey: `hub-trial-customer-${accountKey}` });
          await mirror(db, 'customer', created, new Date(now()), { live });
          customer = created.id;
        }
        const fixed = await fixedIntro.select(live,{app:prepared.app.slug,tenant:prepared.tenant,customer,lines:[{price:prepared.price.price,quantity:1}]});
        const subscription = await live.post('/v1/subscriptions', {
          customer, items: [{ price: prepared.price.price, quantity: 1 }],
          collection_method: 'charge_automatically',
          trial_period_days: prepared.price.trial_days ?? catalogTrialDays.get(prepared.app.slug) ?? trialDays[prepared.app.slug] ?? 14,
          trial_settings: { end_behavior: { missing_payment_method: 'cancel' } },
          payment_settings: { save_default_payment_method: 'on_subscription', ...(request.require_payment_method ? { payment_method_types: ['card'] } : {}) },
          metadata: { app: prepared.app.slug, hub_tenant_id: prepared.tenant, hub_source: 'app_trial', ...(fixed ? fixedOfferMetadata(fixed,'trial') : {}) }, expand: ['discounts'],
        }, { idempotencyKey: `hub-trial-subscription-${accountKey}` });
        await mirror(db, 'subscription', subscription, new Date(now()), { live });
        await audit(db, null, 'billing.trial.start', prepared.tenant, prepared.app.product_id, { subscription: subscription.id, trial_end: subscription.trial_end });
        return appResponse((await one(db, 'select private.billing_app_entitlements($1,$2) as e', [prepared.app.product_id, request.account])).e);
      });
    } catch (error) { throw asHttpError(error); }
  }

  // ---------------------------------------------------------------------------
  // An offer the AI team makes from the owner's menu: a later trial end, or one of the owner's own coupons, on one subscription. There is
  // no owner session here: the database decided and recorded the offer first (private.agent_offer_begin, which checks the menu, the cap,
  // the once-per-account rule, the account and the agent's trust), and the Stripe request carries the action's idempotency key, so a
  // retry repeats the same request instead of making a second change. Stripe errors are thrown as they are, for the caller to tell a
  // refusal (4xx) from an unknown outcome; a mirror refresh that fails afterwards does not undo or hide an applied change.
  const offerSubscription = /^sub_[A-Za-z0-9]{1,250}$/;
  const offerCoupon = /^[A-Za-z0-9_-]{1,255}$/;
  const offerKey = /^hub-agent-offer-[0-9a-f-]{36}$/;
  // A coupon offer's request: the subscription's discounts by id, plus the offer's coupon once.
  const offerDiscounts = (value, coupon) => Array.isArray(value) && value.length >= 1 && value.length <= 20
    && value.every(entry => entry && typeof entry === 'object' && Object.keys(entry).length === 1
      && ((typeof entry.discount === 'string' && /^di_[A-Za-z0-9_]{1,250}$/.test(entry.discount)) || entry.coupon === coupon))
    && value.filter(entry => 'coupon' in entry).length === 1;
  /**
   * An offer from the AI team's menu, made without an owner session: a later trial end, or one of the owner's coupons added to the
   * subscription's discounts. A coupon offer's request is `discounts` when an earlier attempt recorded it (sent verbatim, so a retry under
   * the same idempotency key asks exactly the same), else built from the subscription's live discounts and handed to `recordDiscounts`
   * before it is sent; what that returns is what is sent.
   */
  async function agentOffer({ subscription, trialEnd = null, coupon = null, idempotencyKey, discounts = null, recordDiscounts = null } = {}) {
    const extend = trialEnd !== null;
    if (typeof subscription !== 'string' || !offerSubscription.test(subscription) || typeof idempotencyKey !== 'string' || !offerKey.test(idempotencyKey)
      || extend === (coupon !== null)
      || (extend && (!Number.isSafeInteger(trialEnd) || trialEnd <= Math.floor(now() / 1000)))
      || (!extend && (typeof coupon !== 'string' || !offerCoupon.test(coupon)))
      || (discounts !== null && (extend || !offerDiscounts(discounts, coupon)))
      || (recordDiscounts !== null && typeof recordDiscounts !== 'function')) {
      throw new HttpError(400, 'Invalid offer.');
    }
    const live = await stripe();
    // One transaction holding the subscription's row lock (private.billing_lock, the lock every owner subscription command takes) from
    // reading the subscription until Stripe has answered and the mirror is refreshed, so an owner's discount change and this offer never
    // read and overwrite each other's discounts. A row that changed between the read and the lock is read again; nothing was asked of
    // Stripe by then. Anything that stops the offer before Stripe is asked is an HttpError, so the caller knows nothing changed.
    for (let attempt = 1; ; attempt += 1) {
      let asked = false;
      try {
        return await transaction(pool, async db => {
          let current = await lookup(db, 'subscription', subscription);
          if (!current) throw new HttpError(404, 'That subscription was not found.');
          await lock(db, 'subscription', subscription, Number(current.version ?? 0));
          let already = false;
          if (extend) {
            // The trial Stripe holds now, not a mirror that may be behind: the owner may have moved the trial end in the Dashboard and its
            // webhook not arrived yet. An offer never shortens a trial, and is made only to a subscription that is still on one.
            await refresh(db, live, 'subscription', subscription);
            current = await lookup(db, 'subscription', subscription);
            const currentEnd = current?.trial_end ? Math.floor(Date.parse(current.trial_end) / 1000) : null;
            if (currentEnd === trialEnd) {
              // An earlier attempt of this offer applied it: nothing is asked again.
              already = true;
            } else {
              if (current?.status !== 'trialing' || currentEnd === null || currentEnd > trialEnd) {
                throw new HttpError(409, 'The trial changed since this offer was made. Nothing was changed.');
              }
              asked = true;
              await live.post(`/v1/subscriptions/${subscription}`, { trial_end: trialEnd, proration_behavior: 'none' }, { idempotencyKey });
            }
          } else {
            // The discounts Stripe holds now, not a mirror that may be behind (a refresh that failed, a webhook not yet arrived).
            await refresh(db, live, 'subscription', subscription);
            current = await lookup(db, 'subscription', subscription);
            if (current?.app === 'caremetric-intel') throw new HttpError(409,'Intel coupons cannot be applied by the AI offer workflow.');
            if ((current?.discounts ?? []).some(discount => discount.coupon === coupon)) {
              // An earlier attempt of this offer applied it: nothing is asked again.
              already = true;
            } else {
              let request = discounts ?? [...(current?.discounts ?? []).map(discount => ({ discount: discount.id })), { coupon }];
              if (discounts === null && recordDiscounts) request = await recordDiscounts(request);
              if (!offerDiscounts(request, coupon)) throw new HttpError(400, 'Invalid offer.');
              asked = true;
              await live.post(`/v1/subscriptions/${subscription}`, { discounts: request }, { idempotencyKey });
            }
          }
          let mirrored = true;
          await db.query('savepoint agent_offer_mirror');
          try {
            await refresh(db, live, 'subscription', subscription);
            if (!extend) await refresh(db, live, 'coupon', coupon);
            await audit(db, aiAssistant, 'billing.agent_offer', current.tenant_id ?? null, null,
              { subscription, kind: extend ? 'trial_extension' : 'coupon', trial_end: extend ? trialEnd : null, coupon: extend ? null : coupon, replay: already });
            await db.query('release savepoint agent_offer_mirror');
          } catch {
            // Applied in Stripe; its webhook brings the mirror up to date.
            await db.query('rollback to savepoint agent_offer_mirror');
            mirrored = false;
          }
          return { applied: true, already, mirrored };
        });
      } catch (error) {
        if (asked || error instanceof HttpError) throw error;
        if (error?.code === '40001' && attempt < 3) continue;
        throw new HttpError(503, 'The subscription could not be read for the offer. Nothing was changed.');
      }
    }
  }

  // After a verified start: bring the mirror up to date with Stripe, so a catalog
  // edited in the Dashboard or a subscription changed while the Hub was down, or
  // before its webhook existed, is never missing. Each object commits on its own.
  async function reconcile() {
    if (!(await verify())) return null;
    const live = client;
    let synced = 0, failed = 0;
    // Each record is seen as of when its list was asked for: a list read minutes before it is mirrored must not overwrite
    // what a webhook read since (Phase 1 review, November 28, 2026, H4).
    const each = async (kind, path, params, cap, keep = () => true) => {
      const at = new Date(now());
      const rows = (await live.list(path, params, cap)).filter(keep);
      for (const row of rows) {
        try { await transaction(pool, db => mirror(db, kind, row, at, { live })); if (kind === 'subscription') await customerSelfService.reconcileSubscription(row); synced++; }
        catch { failed++; }
      }
      return rows;
    };
    try {
      await each('product', '/v1/products', {}, 1000);
      await each('price', '/v1/prices', {}, 2000);
      await each('coupon', '/v1/coupons', { expand: ['data.applies_to'] }, 1000);
      await each('promotion_code', '/v1/promotion_codes', {}, 1000);
      // Only customers the Hub created or adopted carry a Hub tenant.
      const customers = await each('customer', '/v1/customers', {}, 5000, customer => Boolean(normalizers.customer(customer).tenant_id));
      for (const customer of customers) {
        await each('subscription', '/v1/subscriptions', { customer: customer.id, status: 'all', expand: ['data.discounts'] }, 200);
        await each('invoice', '/v1/invoices', { customer: customer.id }, 200);
      }
      const checkouts = await customerSelfService.reconcileCheckouts();
      failed += checkouts.failed;
      failed += (await reconcileUsage()).failed;
    } catch {
      // Not done: a refresh that stopped part way is asked again on the next sweep, not kept as the process's one refresh.
      log.warn('Platform billing could not finish refreshing from Stripe; it tries again on the next sweep, and the webhook keeps it current meanwhile.');
      return null;
    }
    if (failed) log.warn(`Platform billing skipped ${failed} Stripe records it could not mirror.`);
    return { synced, failed };
  }

  /**
   * The full refresh from Stripe, once per process, as soon as Stripe can be verified: at the start, or on a later sweep when Stripe could
   * not be reached then (before, a Stripe outage at the start meant no refresh until the next deploy). Webhooks keep the mirror current
   * after it. Resolves to null while Stripe cannot be verified, so the next call tries again.
   */
  let reconciled = null;
  function reconcileOnce() {
    reconciled ??= reconcile().then(result => { if (result === null) reconciled = null; return result; }, error => { reconciled = null; throw error; });
    return reconciled;
  }

  /**
   * Founders Sale prices that later changes replaced keep the offer for the
   * applications in FOUNDERS_FOLLOW_APPS (server/founders-sale.mjs). Reads every
   * price, archived ones included, of the Founders products of those
   * applications and refreshes what is followed; on the start, after each
   * catalog sync and after an administrator changes a price.
   */
  async function refreshFounders() {
    if (!(await verify())) return null;
    const prices = [];
    for (const product of foundersFollowProducts()) prices.push(...await client.list('/v1/prices', { product }, 1000));
    return followFoundersReplacements(prices);
  }

  /**
   * Keeps Stripe in step with the prices an application publishes
   * (server/app-catalog-sync.mjs), and the AI team's facts with them. A missing
   * add-on product is created; missing plan and add-on prices are created and
   * changed ones replaced through the administrator's own commands,
   * grandfathering every current subscriber; a product's description follows
   * the catalog's, its name and unit label do not; a change outside the automatic
   * range, or an ambiguous product, is held and logged for an administrator.
   * Replacements of Founders Sale prices keep the offer. Each change commits on
   * its own under a per-price lock, with request keys derived from the change,
   * so two Hub instances or a retried run never create a second product or price.
   */
  async function syncAppCatalog(app = 'caremetric-intel', { url = appCatalogSources[app], fetchCatalog = fetchImpl } = {}) {
    if (!url) throw new Error(`${app} publishes no catalog.`);
    if (!(await verify())) return null;
    const live = client;
    let catalog;
    try {
      const response = await fetchCatalog(url, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error(`the catalog answered ${response.status}`);
      catalog = parseAppCatalog(await response.json(), app);
    } catch (error) {
      log.warn(`The ${app} price catalog could not be read (${error?.message ?? 'unreadable'}); Stripe was left as it is.`);
      return { ok: false, app, reason: 'catalog_unreadable' };
    }
    // Fixed introductory rates require verified enrollment, payment and expiry support.
    // Never publish the new commercial facts or mutate Stripe regular prices in isolation.
    // Remove this release gate only with the complete fixed-rate billing implementation and tests.
    const fixedCatalog = catalog.founding_offer?.kind === 'fixed_introductory_rate';
    if (app === 'caremetric-intel' && fixedIntro.enabled() && !fixedCatalog) {
      fixedIntro.clear();
      return {ok:false,app,version:catalog.version,reason:'fixed_introductory_catalog_required'};
    }
    if (fixedCatalog && !fixedIntro.enabled()) {
      log.warn(`The ${app} fixed introductory pricing catalog is valid, but fixed-rate billing is not yet enabled; Stripe and marketing facts were left unchanged.`);
      return { ok: false, app, version: catalog.version, reason: 'fixed_introductory_billing_not_ready' };
    }
    if (catalog.trial_days) catalogTrialDays.set(app, catalog.trial_days);
    // The AI team quotes the application's published prices from here on; the reviewed copy is the fallback.
    // A fixed introductory catalog is not quotable until all provider prices and coupons have been verified.
    let stale = fixedCatalog ? [] : useAppCatalogFacts(app, catalog);
    const readStripe = async () => {
      const products = (await live.list('/v1/products', {}, 1000)).filter(product => normalizers.product(product).app === app);
      const prices = [];
      for (const product of products) prices.push(...await live.list('/v1/prices', { product: product.id }, 1000));
      return { products, prices };
    };
    let { products, prices } = await readStripe();
    let trialRollout = null;
    if (fixedCatalog) {
      fixedIntro.clear();
      try {
        // A lock covers the entire six-rate activation and free-trial migration.
        trialRollout = await transaction(pool, async db => {
          if (!(await one(db, "select pg_try_advisory_xact_lock(hashtextextended($1,0)) as ok", ['billing_catalog_sync:intel:fixed_introductory_release'])).ok)
            throw new Error('Intel release synchronization already in progress.');
          const current = await readStripe();
          const rollout = planFixedRollout(catalog,current.products,current.prices);
          await verifyFixedRollout(live,rollout);
          await reconcileFixedRolloutTrials(live,rollout,{dryRun:true,nowSeconds:Math.floor(now()/1000)});
          await activateFixedRollout(live,rollout,price=>mirror(db,'price',price,new Date(now()),{live}));
          const result=await reconcileFixedRolloutTrials(live,rollout,{nowSeconds:Math.floor(now()/1000)},
            sub=>mirror(db,'subscription',sub,new Date(now()),{live}));
          await audit(db,null,'billing.intel.fixed_intro_rollout',null,await appId(db,app),{version:catalog.version,...result});
          return result;
        });
        ({products,prices}=await readStripe());
      } catch (error) {
        log.warn('Intel introductory release held: '+error.message);
        return {ok:false,app,version:catalog.version,reason:'fixed_introductory_rollout_held'};
      }
    }
    let plan = planCatalogSync(catalog, products, prices);
    const applied = [];
    const failed = [];
    for (const create of plan.productCreates) {
      try {
        const id = await transaction(pool, async db => {
          const lockKey = `billing_catalog_sync:${app}:product:${create.entitlement_key}:${create.plan ?? ''}`;
          if (!(await one(db, 'select pg_try_advisory_xact_lock(hashtextextended($1,0)) as ok', [lockKey])).ok) return null;
          const product = await live.post('/v1/products', {
            name: create.name, ...(create.description ? { description: create.description } : {}), ...(create.unit_label ? { unit_label: create.unit_label } : {}),
            metadata: { app, kind: create.kind, entitlement: create.entitlement_key, hub_managed: 'true', hub_source: 'app_catalog', ...(create.plan ? { [FOR_PLAN_KEY]: create.plan } : {}) },
          }, { idempotencyKey: `hub-catalog-product-${deterministicKey(app, create.entitlement_key, create.plan ?? '')}` });
          await mirror(db, 'product', product, new Date(now()), { live });
          await audit(db, null, 'billing.catalog.product', null, await appId(db, app), {
            source: 'app_catalog', version: catalog.version, entitlement: create.entitlement_key, ...(create.plan ? { plan: create.plan } : {}), product: product.id,
          });
          return product.id;
        });
        if (id) applied.push({ ...create, action: 'product.create', id });
      } catch (error) {
        failed.push(create);
        log.warn(`${app} ${create.entitlement_key}${create.plan ? ` (${create.plan})` : ''} product could not be created (${error?.message ?? 'error'}).`);
      }
    }
    if (applied.length) {
      // The new products need their prices: plan again against what Stripe now holds.
      ({ products, prices } = await readStripe());
      plan = { ...planCatalogSync(catalog, products, prices), productCreates: plan.productCreates };
    }
    const byId = new Map(prices.map(price => [price.id, price]));
    for (const step of [...plan.changes.map(change => ({ ...change, action: 'price.change' })), ...plan.creates.map(create => ({ ...create, action: 'price.create' }))]) {
      try {
        // A lower price moves the people on the old one after the change has committed (migrateSubscribers), as it does
        // when an administrator changes a price with "no proration".
        let followUp = null;
        const id = await transaction(pool, async db => {
          const lockKey = `billing_catalog_sync:${app}:${step.product}:${step.interval}`;
          if (!(await one(db, 'select pg_try_advisory_xact_lock(hashtextextended($1,0)) as ok', [lockKey])).ok) return null;
          const request_key = deterministicKey(app, step.action, step.price ?? step.product, step.interval, String(step.unit_amount));
          let request;
          if (step.action === 'price.change') {
            // The mirror may trail Stripe; bring this price in before locking it.
            await mirror(db, 'price', byId.get(step.price), new Date(now()), { live });
            const mirrored = await lookup(db, 'price', step.price);
            request = billingCommandSchema.parse({ action: 'price.change', price: step.price, unit_amount: step.unit_amount, migrate: step.migrate ?? 'grandfather', expected_version: mirrored.version, request_key });
          } else {
            await mirror(db, 'product', products.find(product => product.id === step.product), new Date(now()), { live });
            request = billingCommandSchema.parse({ action: 'price.create', product: step.product, pricing_model: step.kind === 'addon' ? 'per_unit' : 'flat',
              type: 'recurring', interval: step.interval, unit_amount: step.unit_amount, nickname: '', tenant_id: null, request_key });
          }
          const outcome = await run(db, live, null, request);
          followUp = outcome.followUp ?? null;
          await audit(db, null, 'billing.catalog.sync', null, await appId(db, app), {
            source: 'app_catalog', version: catalog.version, entitlement: step.entitlement_key, interval: step.interval, ...(step.plan ? { plan: step.plan } : {}),
            ...(step.price ? { price_from: step.price } : {}), price_to: outcome.result.id, unit_amount_to: step.unit_amount,
            ...(step.migrate ? { migrate: step.migrate } : {}), ...(step.reviewed ? { reviewed: 'true' } : {}),
          });
          return outcome.result.id;
        });
        if (id) applied.push({ ...step, id });
        if (id && followUp) {
          const moved = await followUp().catch(error => {
            log.warn(`${app} ${step.entitlement_key}${step.plan ? ` (${step.plan})` : ''} ${step.interval} subscribers could not all be moved to the lower price (${error?.message ?? 'error'}).`);
            return null;
          });
          if (moved?.failed || moved?.incomplete) log.warn(`${app} ${step.entitlement_key} ${step.interval}: ${moved.failed ?? 0} subscription items were not moved to the lower price${moved.incomplete ? ', and more remain' : ''}.`);
        }
      } catch (error) {
        failed.push(step);
        log.warn(`${app} ${step.entitlement_key}${step.plan ? ` (${step.plan})` : ''} ${step.interval} price could not be brought to ${step.unit_amount} cents (${error?.message ?? 'error'}).`);
      }
    }
    // Descriptions follow the catalog; names and unit labels stay as an administrator set them. The request key names the
    // description being replaced, so a retried run reuses it and a later edit in Stripe is answered with a new one.
    for (const step of plan.descriptions) {
      try {
        const updated = await transaction(pool, async db => {
          const lockKey = `billing_catalog_sync:${app}:${step.product}:description`;
          if (!(await one(db, 'select pg_try_advisory_xact_lock(hashtextextended($1,0)) as ok', [lockKey])).ok) return false;
          const product = await live.post(`/v1/products/${step.product}`, { description: step.description },
            { idempotencyKey: `hub-catalog-description-${deterministicKey(app, step.product, step.from, step.description)}` });
          await mirror(db, 'product', product, new Date(now()), { live });
          await audit(db, null, 'billing.catalog.description', null, await appId(db, app), {
            source: 'app_catalog', version: catalog.version, entitlement: step.entitlement_key, ...(step.plan ? { plan: step.plan } : {}), product: step.product,
          });
          return true;
        });
        if (updated) applied.push({ ...step, action: 'product.describe' });
      } catch (error) {
        failed.push(step);
        log.warn(`${app} ${step.entitlement_key}${step.plan ? ` (${step.plan})` : ''} description could not be brought in step (${error?.message ?? 'error'}).`);
      }
    }
    // A rename the owner reviewed (REVIEWED_RENAMES), once, while the product still has the old name. The request key names
    // both names, so a retried run reuses it and a product renamed by hand meanwhile is left as it is.
    for (const step of plan.renames) {
      try {
        const renamed = await transaction(pool, async db => {
          const lockKey = `billing_catalog_sync:${app}:${step.product}:name`;
          if (!(await one(db, 'select pg_try_advisory_xact_lock(hashtextextended($1,0)) as ok', [lockKey])).ok) return false;
          const product = await live.post(`/v1/products/${step.product}`, { name: step.to },
            { idempotencyKey: `hub-catalog-rename-${deterministicKey(app, step.product, step.from, step.to)}` });
          await mirror(db, 'product', product, new Date(now()), { live });
          await audit(db, null, 'billing.catalog.rename', null, await appId(db, app), {
            source: 'app_catalog', version: catalog.version, entitlement: step.entitlement_key, ...(step.plan ? { plan: step.plan } : {}), product: step.product,
            from: auditName(step.from), to: auditName(step.to),
          });
          return true;
        });
        if (renamed) applied.push({ ...step, action: 'product.rename' });
      } catch (error) {
        failed.push(step);
        log.warn(`${app} ${step.entitlement_key}${step.plan ? ` (${step.plan})` : ''} could not be renamed to "${step.to}" (${error?.message ?? 'error'}).`);
      }
    }
    for (const named of plan.names) {
      log.warn(`${app}'s ${named.entitlement_key} plan product ${named.product} is named "${named.name}", but the catalog calls the plan "${named.catalog_name}"; rename it on the Billing page.`);
    }
    await refreshFounders().catch(() => log.warn('Founders Sale replacements could not be refreshed; they will be on the next run.'));
    const moves = await reconcilePriceMoves(live, app, prices);
    for (const held of plan.held) log.warn(`${app} ${held.entitlement_key}${held.plan ? ` (${held.plan})` : ''}${held.interval ? ` ${held.interval}` : ''} price held for an administrator: ${held.reason}.`);
    for (const missing of plan.missing) log.warn(`${app} sells ${missing.entitlement_key}, but ${missing.reason}.`);
    if (plan.held.length || plan.missing.length) {
      await transaction(pool, async db => audit(db, null, 'billing.catalog.held', null, await appId(db, app), {
        source: 'app_catalog', version: catalog.version, held: String(plan.held.length), missing: String(plan.missing.length),
      })).catch(() => {});
    }
    // Only publish fixed-rate facts after every current provider price and coupon has been verified.
    if (fixedCatalog) {
      try {
        if (failed.length || plan.held.length || plan.missing.length) throw new Error('Catalog changes remain incomplete.');
        const current = await readStripe();
        await fixedIntro.configure(live,catalog,current.products,current.prices);
        stale = useAppCatalogFacts(app,catalog);
      } catch (error) {
        fixedIntro.clear();
        log.warn(`Intel fixed introductory pricing remains unavailable: ${error.message}`);
        return { ok:false, app, version:catalog.version, reason:'fixed_introductory_provider_not_ready', held:plan.held, missing:plan.missing };
      }
    }
    // The AI team already quotes the catalog; docs/GTM_FACTS.md, its reviewed copy, is flagged for an update.
    if (stale.length) {
      log.warn(`docs/GTM_FACTS.md and the reviewed ${app} facts in server/agents/content/facts.mjs do not state ${stale.join(', ')}; the AI team quotes the catalog meanwhile.`);
      await transaction(pool, async db => audit(db, null, 'billing.catalog.facts_stale', null, await appId(db, app), {
        source: 'app_catalog', version: catalog.version, amounts: String(stale.length),
      })).catch(() => {});
    }
    return { ok: failed.length === 0, app, version: catalog.version, applied: applied.length, failed: failed.length,
      unchanged: plan.unchanged, held: plan.held, missing: plan.missing, skipped: plan.skipped, facts_stale: stale, moves, ...(trialRollout ? {trial_rollout:trialRollout} : {}) };
  }

  return {
    start: verify, reconcile, reconcileOnce, reconcileUsage, syncAppCatalog, refreshFounders,
    reconcileCustomerCheckouts: async () => {
      const result = await customerSelfService.reconcileCheckouts();
      if (result.failed || result.unbound) log.warn(`Customer Checkout reconciliation: ${result.failed} failed and ${result.unbound} unbound pending purchases.`);
      return result;
    },
    status: () => ({ configured: !!client, state, mode: client?.mode ?? null, account: state === 'ready' ? accountId : null,
      webhook: webhookSecrets.length > 0, portal_configuration: !!portal() }),
    webhook, command, customerPortal, appPortal, appPlanChanges, appAddons, entitlements, facilityEntitlements, usage, trial, agentOffer,
    // Stripe for customer invitations (customer-invitations.mjs): the verified client, and the mirror every billing change writes through.
    invitationStripe: { client: stripe, mirror: (db, live, kind, object) => mirror(db, kind, object, new Date(now()), { live }), refresh },
    customer: async (session, input) => { try { return await customerSelfService.handle(session, input); } catch (error) { throw asHttpError(error); } },
  };
}
