/**
 * The email that tells an Intel customer its introductory rate ends (owner request, 2026-11-30;
 * 20261130120000_intel_intro_renewal_notices.sql).
 *
 * A new Intel subscription pays a fixed introductory rate for its first 12 paid months, then the regular rate
 * (server/intel-fixed-intro.mjs). Intel's Terms promise: "We will tell you about a price increase at least 30 days before it
 * applies", by email. Once an hour, from 9:00 to 17:00 Eastern, the Hub lists the live Intel subscriptions that still carry an
 * introductory coupon and began about a year ago, reads each one's recorded agreement from Stripe and, from 40 days before the
 * regular rate applies, emails the billing contact (the Stripe customer's email) once: the plan, today's rate, the regular rate and
 * the day it starts, and that add-ons keep their prices. The ten days between 40 and 30 leave room for a provider that refuses a
 * send (tried again on later rounds, at most 5 times to one address, then reported for review every round until the billing
 * contact's address is corrected in Stripe) or a Hub that is down for a while.
 *
 * Anything that does not match the agreement exactly (a plan or price changed, a schedule, the coupon gone or still on after the
 * anniversary) is not emailed: it counts as `review`, which keeps the round failing, so the owner is told through the background
 * failure notices rather than a customer getting a wrong amount. A notice sent with less than 30 days left is counted `late` and
 * logged, since the Terms' promise was then missed.
 */
import { transaction } from './sms-auth.mjs';
import { fixedSubscriptionOffer } from './intel-fixed-intro.mjs';
import { withAllSubscriptionItems } from './stripe.mjs';
import { INTEL_SITE, SUPPORT_PHONE_DISPLAY, renderEmail } from './email-layout.mjs';

export const renewalNoticeFeature = 'billing.intel-intro-renewal-notices.v1';
/** The notice goes out from 40 days before the regular rate applies; the Terms promise at least 30. */
export const noticeOpensDays = 40;
export const noticePromisedDays = 30;
export const renewalNoticeEveryMs = 60 * 60_000;
/** Customers are emailed from 9:00 to 17:00 Eastern. */
export const sendingHours = Object.freeze({ from: 9, until: 17 });
export const billingUrl = `${INTEL_SITE}/Billing`;

const DAY = 86_400;
const planNames = Object.freeze({ starter: 'Local', growth: 'Team', pro: 'Multi-state' });
const ref = value => typeof value === 'string' ? value : value?.id;
const discountsOf = sub => sub.discounts ?? (sub.discount ? [sub.discount] : []);
const couponOf = discount => ref(discount?.source?.coupon ?? discount?.coupon);
const easternHour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' });
const easternDate = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric' });

/** "$249", "$1,290", "$249.50". */
export function dollars(cents) {
  const whole = cents % 100 === 0;
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/**
 * What a round does with one subscription read from Stripe: `send` (with the agreement and the days left), `wait` (not yet 40 days
 * before), `skip` (nothing to tell: not active, set to end before the regular rate, or no introductory agreement and no coupon), or
 * `review` (something does not match the agreement, so no amount is promised).
 */
export function renewalDecision(sub, nowSeconds) {
  const coupons = discountsOf(sub).map(couponOf);
  const introCoupon = coupons.filter(id => typeof id === 'string' && id.startsWith('cm_intel_intro_'));
  let offer;
  try { offer = fixedSubscriptionOffer(sub); }
  catch { return { result: 'review', reason: 'agreement_unreadable' }; }
  if (!offer) return introCoupon.length ? { result: 'review', reason: 'agreement_missing' } : { result: 'skip', reason: 'not_introductory' };
  if (sub.livemode !== true) return { result: 'skip', reason: 'test_mode' };
  if (!['active', 'past_due'].includes(sub.status)) return { result: 'skip', reason: 'not_active' };
  if (sub.cancel_at_period_end) return { result: 'skip', reason: 'ending' };
  if (Number.isSafeInteger(sub.cancel_at) && sub.cancel_at <= offer.end) return { result: 'skip', reason: 'ending' };
  const left = offer.end - nowSeconds;
  if (left <= 0) return { result: 'review', reason: 'anniversary_passed' };
  if (left > noticeOpensDays * DAY) return { result: 'wait', reason: 'not_yet' };
  if (!planNames[offer.plan]) return { result: 'review', reason: 'plan_unknown' };
  // Only the agreed coupon: another discount beside it changes what the customer pays, and the anniversary reconciliation holds such
  // an invoice for review too (Codex review of #358).
  if (coupons.length !== 1 || coupons[0] !== offer.coupon) return { result: 'review', reason: 'discount_changed' };
  if (sub.schedule) return { result: 'review', reason: 'schedule' };
  const base = (sub.items?.data ?? []).filter(item => ref(item.price) === offer.price);
  if (base.length !== 1 || (base[0].quantity ?? 1) !== 1) return { result: 'review', reason: 'plan_changed' };
  const price = typeof base[0].price === 'object' ? base[0].price : null;
  if (price && (price.unit_amount !== offer.regular_cents || price.recurring?.interval !== offer.interval)) return { result: 'review', reason: 'price_changed' };
  return { result: 'send', offer, daysBefore: Math.floor(left / DAY) };
}

/** The email: what the plan costs now, what it costs from the day the regular rate applies, and where to change it. */
export function renewalNoticeEmail(offer) {
  const plan = planNames[offer.plan];
  const day = easternDate.format(new Date(offer.end * 1000));
  const intro = dollars(offer.introductory_cents), regular = dollars(offer.regular_cents);
  const monthly = offer.interval === 'month';
  const subject = `Your CareMetric Intel rate changes on ${day}`;
  const preheader = monthly
    ? `On ${day}, your ${plan} plan moves from ${intro} a month to the regular rate of ${regular} a month.`
    : `On ${day}, your ${plan} plan renews at the regular rate of ${regular} a year.`;
  const blocks = monthly ? [
    { type: 'paragraph', text: `Thank you for using CareMetric Intel. Your ${plan} plan has been at the introductory rate of ${intro} a month for its first 12 paid months.` },
    { type: 'paragraph', text: `Starting ${day}, ${plan} renews at the regular rate of ${regular} a month.` },
    { type: 'details', rows: [['Plan', plan], ['Introductory rate', `${intro} a month`], ['Regular rate', `${regular} a month, from ${day}`]] },
  ] : [
    { type: 'paragraph', text: `Thank you for using CareMetric Intel. Your ${plan} plan's first year was at the introductory rate of ${intro}.` },
    { type: 'paragraph', text: `On ${day}, ${plan} renews for another year at the regular rate of ${regular}, paid upfront.` },
    { type: 'details', rows: [['Plan', plan], ['Introductory rate', `${intro} for the first year`], ['Regular rate', `${regular} a year, from ${day}`]] },
  ];
  blocks.push(
    { type: 'paragraph', text: 'Additional marketers and add-ons keep the prices you pay now.' },
    { type: 'paragraph', text: `You don't need to do anything to keep your plan. To change it or cancel before ${day}, open Billing in Intel.` },
    { type: 'button', label: 'Open Billing', url: billingUrl },
    { type: 'paragraph', text: `Questions? Reply to this email or call ${SUPPORT_PHONE_DISPLAY}.` },
  );
  return { subject, ...renderEmail({ theme: 'intel', brand: 'CareMetric Intel', title: subject, preheader, eyebrow: 'Your plan',
    heading: 'Your introductory rate is ending', recipientName: null, blocks, signature: ['The CareMetric Intel team'],
    footer: ['You received this email because your organization subscribes to CareMetric Intel. We tell you about a price change at least 30 days before it applies.'] }) };
}

/** The Hub server's reads and writes of the send ledger (hub_app_server only). */
export function renewalNoticeStore(pool) {
  const call = (sql, values) => transaction(pool, db => db.query(sql, values).then(result => result.rows[0].result));
  return {
    due: (windowDays, limit, after = null) => call('select private.intel_intro_renewal_due($1, $2, $3, $4) as result',
      [windowDays, limit, after?.began ?? null, after?.subscription ?? null]),
    begin: (subscription, introEnd) => call('select private.intel_intro_renewal_begin($1, $2) as result', [subscription, new Date(introEnd * 1000).toISOString()]),
    finish: (subscription, delivery, providerId, daysBefore) =>
      call('select private.intel_intro_renewal_finish($1, $2, $3, $4) as result', [subscription, delivery, providerId ?? null, daysBefore]),
  };
}

/**
 * One round. `stripe` answers the verified Stripe client (it is asked only when a subscription is due), `mail.send` is the Hub's
 * customer email sender. Until the database declares the feature, or outside 9:00 to 17:00 Eastern, it does nothing. A round reads
 * the whole shortlist, a page of `limit` at a time (at most `maxPages`), so subscriptions held for review never hide later ones.
 *
 * `ready()` says whether a round would look at anything now. The Hub runs its background failure guard only then: a round skipped for
 * the night is not a success, so it must not clear a failure streak or tell the owner the job works again (Codex review of #358).
 */
export function intelRenewalNotices({ store, stripe, mail, features = null, now = () => Date.now(), log = console, limit = 100, maxPages = 20 }) {
  let running = false;
  const skipped = () => {
    if (features && !features.has(renewalNoticeFeature)) return 'not_declared';
    const hour = Number(easternHour.format(new Date(now())));
    if (hour < sendingHours.from || hour >= sendingHours.until) return 'quiet_hours';
    return running ? 'running' : null;
  };
  return {
    ready: () => skipped() === null,
    async tick() {
      const skip = skipped();
      if (skip) return { skipped: skip };
      const at = now();
      running = true;
      const counts = { due: 0, sent: 0, failed: 0, unknown: 0, late: 0, review: 0, wait: 0, skip: 0, recorded: 0, errors: 0, unconfigured: 0 };
      const reviews = [];
      try {
        const due = [];
        let after = null;
        for (let page = 0; page < maxPages; page++) {
          const rows = await store.due(noticeOpensDays, limit, after);
          due.push(...rows);
          if (rows.length < limit) break;
          after = { began: rows.at(-1).began, subscription: rows.at(-1).subscription };
        }
        counts.due = due.length;
        if (!due.length) return counts;
        const live = await stripe();
        for (const { subscription } of due) {
          try {
            // A subscription item's price is a full object in Stripe's answer, so its amount and interval can be checked.
            const sub = await withAllSubscriptionItems(live, await live.get('/v1/subscriptions/' + subscription, { expand: ['discounts'] }));
            if (sub.id !== subscription) { counts.review++; reviews.push(`${subscription}: id_mismatch`); continue; }
            const decision = renewalDecision(sub, Math.floor(at / 1000));
            if (decision.result !== 'send') {
              counts[decision.result]++;
              if (decision.result === 'review') reviews.push(`${subscription}: ${decision.reason}`);
              continue;
            }
            // With no email service configured the sender answers `failed` without asking any: recording that would spend the
            // customer's attempts on the Hub's own setup (Codex review of #358). Nothing is recorded; the round fails instead.
            if (mail.configured === false) { counts.unconfigured++; reviews.push(`${subscription}: email_not_configured`); continue; }
            const begun = await store.begin(subscription, decision.offer.end);
            if (begun?.state === 'recorded') { counts.recorded++; continue; }
            if (begun?.state !== 'ready') { counts.review++; reviews.push(`${subscription}: ${begun?.state ?? 'not_recorded'}`); continue; }
            const email = renewalNoticeEmail(decision.offer);
            let delivery = 'unknown', id = null;
            try {
              const result = await mail.send({ to: begun.to, subject: email.subject, text: email.text, html: email.html, fromName: 'CareMetric Intel' });
              delivery = ['sent', 'failed', 'unknown'].includes(result?.delivery) ? result.delivery : 'unknown';
              id = typeof result?.id === 'string' ? result.id.slice(0, 200) : null;
            } catch {
              // A send that threw may still have reached the provider: never sent again.
              delivery = 'unknown';
            }
            await store.finish(subscription, delivery, id, decision.daysBefore);
            counts[delivery]++;
            if (delivery !== 'failed' && decision.daysBefore < noticePromisedDays) {
              counts.late++;
              log.warn?.(`Intel renewal notice for ${subscription} went out ${decision.daysBefore} days before the regular rate, under the ${noticePromisedDays} the Terms promise.`);
            }
            if (delivery === 'unknown') log.warn?.(`Intel renewal notice for ${subscription}: the email provider could not confirm delivery; it is not sent again.`);
          } catch (error) {
            counts.errors++;
            reviews.push(`${subscription}: ${error?.message ?? 'error'}`.slice(0, 200));
          }
        }
        if (reviews.length) log.warn?.(`Intel renewal notices need review: ${reviews.slice(0, 10).join('; ')}`);
        return counts;
      } finally {
        running = false;
      }
    },
  };
}
