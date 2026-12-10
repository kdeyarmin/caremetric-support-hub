import { watchdogFindings } from '../tasks/watchdog.mjs';
/**
 * `scorecard.weekly`: the Chief of Staff's Monday scorecard (supabase/migrations/20261109120000_monday_scorecard.sql). One email at
 * 07:50 Eastern in place of the five weekly reports: six numbers per product beside last week's, what changed, and at most three
 * things that need the owner. It uses no model and sends nothing to a customer.
 *
 * It reads what the five reports already read, side by side, and none of them holds up the others:
 * - its own counts (private.agent_scorecard_facts) for the week and the week before: county reports, trial sign-ups, first activations,
 *   outbound email outcomes, replies and the AI spend on agent runs;
 * - the morning brief's facts: proposals waiting for approval and products that are down;
 * - the Account Manager's billing snapshot: MRR with the Billing screen's maths and the accounts that need attention;
 * - verified trial starts and positive paid billing events, when the app-growth capability and prospective coverage are available;
 * - the Sales Executive's pipeline (the growth snapshot): deals that need the owner;
 * - connected Meta, LinkedIn and Google Ads accounts: ad spend, plus social ads losing money;
 * - the SEO Analyst's crawl of the websites (urgent problems) and Search Console, when it is connected (organic clicks);
 * - the weekly strategist's note for the week (platform.agents.strategist.v1), when it was written: the scorecard opens with it.
 * A source that cannot be read is named in the email; only the scorecard's own counts are required.
 *
 * The schedule fires every morning, and every scheduled run in an Eastern week uses `scorecard:<Monday>`, so the first run of the week
 * sends (normally Monday's) and later ones find it attempted and do nothing. A send the provider refused is tried again under the same
 * key a few minutes later. "Run now" always reports, under a key of its own. The week reported is the Monday-to-Sunday before the week
 * the run is due in, so a run caught up on Tuesday reports the same week.
 *
 * What is kept: the task result, the run summary and the alert's subject and stored body carry counts only. Money travels in the
 * email's blocks, which the notifier never stores.
 */
import { delivered } from '../notify.mjs';
import { easternDate, easternMidnight, weekStart } from '../accounts/week.mjs';
import { composeAccountsReport } from '../accounts/report.mjs';
import { composeReview, readPipeline } from '../sales/review.mjs';
import { evaluateAds } from '../social/rules.mjs';
import { auditSite, summarizeFindings } from '../seo/audit.mjs';
import { searchConsoleReader } from '../seo/search-console.mjs';
import { searchInsights } from '../seo/insights.mjs';
import { sites as defaultSites } from '../seo/sites.mjs';
import { readAccountsSnapshot } from '../tasks/accounts.mjs';
import { dueMoment, mustHaveReached, recordRun } from '../tasks/shared.mjs';
import { billingFigures, composeScorecard, composeVersion, searchFigures, searchOpportunityBlocks } from './compose.mjs';
import { live, rebuilt } from '../../live.mjs';
import { liveEvaluationNote } from '../../growth/live-evaluation.mjs';
import { hasGrowthReach } from '../../growth/reach.mjs';
// The Settings page keeps the properties as a list; the reader takes them as one comma-separated text, as the old variable held them.
const consoleSites = value => (Array.isArray(value) ? value.join(',') : value);

export const scorecardFeature = 'platform.agents.scorecard.v1';
export const scorecardDeclared = features => (features instanceof Set ? features.has(scorecardFeature) : Array.isArray(features) && features.includes(scorecardFeature));

const stopped = () => Object.assign(new Error('The task was stopped.'), { code: 'task_timeout', transient: true });
// A catch-up scorecard waits for a pending strategist note this long at a time, at most this many times (about 15 minutes in all).
export const strategyWaitMs = 3 * 60_000;
export const strategyWaits = 5;
const shift = (date, days) => { const [year, month, day] = date.split('-').map(Number); return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10); };

/**
 * Registered only when the database declares platform.agents.scorecard.v1 (and the store has its read), so a Hub whose database lacks the
 * migration still starts and the schedule stays due. `growth` is the customer growth service (its pipeline snapshot), `ads` the Social
 * Media Manager's ad accounts (`{ sources: () => [{ name, client }], settings }`, or null), `searchConsole` replaces the reader in tests,
 * `googleAds` returns the current Google Ads client for account-wide spend, and `visitors` is an analytics reader
 * (`async ({ before, since, until, signal }) => { state, products }`). It receives the same
 * Eastern boundaries as the Hub's own figures, including the prior week's boundary across daylight-saving changes. Missing
 * configuration and failed reads remain distinct; an unread source never becomes a zero visitor count.
 */
export function scorecardHandlers({
  store, notifier, publicOrigin = null, features = null, growth = null, ads = null, googleAds = null, searchConsole = undefined, searchConsoleSites = undefined, env = process.env, fetchImpl = fetch,
  sites = defaultSites, audit = auditSite, visitors = null, log = line => console.warn(line), strategist = false, toolkit = null, watchdogIdleDays = 3,
  instantly = null,
}) {
  // Team review 2026-11-17, stage 5 (platform.agents.support-truth.v1): the watchdog read with the brief's options, cost per trial from
  // the Marketing Manager's spend and the ads, and CareBase (not marketed) as one pilot line.
  const truth = features instanceof Set ? features.has('platform.agents.support-truth.v1') : Array.isArray(features) && features.includes('platform.agents.support-truth.v1');
  const watchOptions = moment => {
    const days = Number(live(watchdogIdleDays));
    return { now: moment, ...(truth ? { idleDays: Number.isInteger(days) && days >= 1 ? days : 3, toolkit: typeof toolkit === 'function' ? toolkit() : [] } : {}) };
  };
  if (!scorecardDeclared(features) || typeof store?.scorecardFacts !== 'function') return {};
  const reader = searchConsole === undefined
    // The properties are a Hub setting (`searchConsoleSites`, Settings → Search) read on each run; the key stays in Railway.
    ? rebuilt(() => ({ credentials: env.HUB_SEARCH_CONSOLE_CREDENTIALS, sites: consoleSites(searchConsoleSites === undefined ? env.HUB_SEARCH_CONSOLE_SITES : live(searchConsoleSites)) }),
      input => searchConsoleReader({ ...input, fetchImpl, log }))
    : searchConsole;

  // One optional source: its value, or null after a logged, named failure. The task's own stop is never swallowed.
  const optional = async (name, work, signal) => {
    try { return await work(); } catch (error) {
      if (signal?.aborted) throw stopped();
      log(JSON.stringify({ event: 'hub_scorecard_source_unread', source: name, code: /^[a-z][a-z_]{0,59}$/.test(error?.code ?? '') ? error.code : 'error' }));
      return null;
    }
  };

  /**
   * Ad spend for the reported week and the week before: the ad accounts' two seven-day windows end the day before `now`, so they are
   * read as of the week's end (Monday's midnight). The ads losing money are judged on the last seven days, so a run later in the week
   * (a catch-up, or Run now) reads the accounts a second time as of now.
   */
  const adsConfigured = () => Boolean(ads?.sources?.().length || googleAds?.()?.configured);
  async function readAds({ moment, before, since, until }, signal) {
    const sources = ads?.sources?.() ?? [];
    const google = googleAds?.();
    if (!sources.length && !google?.configured) return null;
    const sameDay = moment.getTime() - until.getTime() < 86_400_000;
    let spendCents = 0;
    let previousSpendCents = 0;
    let failing = 0;
    for (const source of sources) {
      const week = await source.client.adsOverview({ signal, now: until });
      spendCents += (week.current ?? []).reduce((sum, row) => sum + (Number(row.spendCents) || 0), 0);
      previousSpendCents += (week.previous ?? []).reduce((sum, row) => sum + (Number(row.spendCents) || 0), 0);
      const recent = sameDay ? week : await source.client.adsOverview({ signal, now: moment });
      failing += evaluateAds({ ...recent, now: moment, settings: ads.settings ?? {} }).recommendations.filter(item => item.kind === 'pause').length;
    }
    // Google search spend includes campaigns paused or ended since the reported week. Delivery diagnostics are handled by ads.plan;
    // they cannot supply account spend because they only inspect currently enabled campaigns. Use the same calendar-week dates.
    if (google?.configured) {
      const [current, previous] = await Promise.all([
        google.spendReport({ since: easternDate(since), until: shift(easternDate(until), -1) }, { signal }),
        google.spendReport({ since: easternDate(before), until: shift(easternDate(since), -1) }, { signal }),
      ]);
      if (![current?.spendCents, previous?.spendCents].every(value => Number.isSafeInteger(value) && value >= 0)) {
        throw Object.assign(new Error('Google ad spend could not be read.'), { code: 'google_response_invalid' });
      }
      spendCents += current.spendCents;
      previousSpendCents += previous.spendCents;
    }
    return { spendCents, previousSpendCents, failing };
  }

  async function readSearch(moment, signal) {
    if (!reader) return null;
    if (!reader.configured || typeof reader.totals !== 'function') return { state: reader.state ?? 'not_configured' };
    // Keep the scorecard's seven-day click comparison. The richer 28-day read preserves the SEO Analyst's opportunities even when
    // individual reports are held. Either read may fail without hiding the other; older totals-only readers remain supported.
    const [totals, detail] = await Promise.all([
      optional('search_console_totals', () => reader.totals({ signal, now: moment, days: 7 }), signal),
      typeof reader.read === 'function' ? optional('search_console_opportunities', () => reader.read({ signal, now: moment }), signal) : null,
    ]);
    const owners = sites.flatMap(site => [site.origin, ...(site.variants ?? [])]).flatMap(address => {
      try { return [new URL(address).host.toLowerCase()]; } catch { return []; }
    });
    return {
      ...(searchFigures(totals) ?? { state: 'unavailable' }),
      ...(typeof reader.read === 'function' ? { opportunities: detail ? searchInsights(detail, { owners }) : { unavailable: true } } : {}),
    };
  }

  // The SEO Analyst's crawl, for the urgent problems only: the same findings its report counts as urgent.
  async function siteProblems(signal) {
    const audits = await Promise.all(sites.map(site => audit(site, { fetchImpl, signal }).catch(() => ({ findings: [], failed: true }))));
    if (audits.every(entry => entry.failed)) throw Object.assign(new Error('No site could be checked.'), { code: 'sites_unreachable' });
    return audits.flatMap(entry => summarizeFindings(entry.findings ?? [])).filter(group => group.severity === 'high').length;
  }

  async function weekly(task, { now = () => new Date(), signal } = {}) {
    const moment = now();
    const asked = task.sourceKind === 'owner';
    const due = asked ? moment : dueMoment(task) ?? moment;
    const thisWeek = weekStart(due);
    const week = shift(thisWeek, -7);
    const since = easternMidnight(week);
    const until = easternMidnight(thisWeek);
    const before = easternMidnight(shift(thisWeek, -14));
    const dedupeKey = asked ? `scorecard:run:${task.id}` : `scorecard:${thisWeek}`;
    // A scheduled run whose week was already sent, is on its way, or was switched off does no work. A failed send is tried again.
    if (!asked && typeof store.notificationStatus === 'function'
      && ['sent', 'held', 'unknown', 'pending', 'suppressed'].includes(await store.notificationStatus(dedupeKey))) {
      return { result: { skipped: 'already_attempted', week: thisWeek } };
    }
    // The week's constraint (strategist/index.mjs) is written at 07:35. When the Hub catches up after both morning times have passed,
    // the two are claimed together: a scheduled scorecard then waits a few minutes, at most `strategyWaits` times, while the strategist's
    // task is running or due, and opens with its note. A strategist that is off, failed or done never holds the scorecard.
    if (!asked && live(strategist) === true && typeof store.strategyNote === 'function' && typeof store.strategyPending === 'function'
      && (Number(task.attempts) || 1) <= strategyWaits && !(await optional('strategy', () => store.strategyNote(week), signal))
      && await optional('strategy_pending', () => store.strategyPending(), signal) === true) {
      return { status: 'queued', retryAt: new Date(moment.getTime() + strategyWaitMs), result: { deferred: 'strategy_pending', week: thisWeek } };
    }

    // Instantly (AI workforce review, 2026-12-09): its state launch campaigns by state and kind of organization
    // (platform.agents.instantly-learning.v1), and its newest inbox placement test with results. Not connected: nothing is shown.
    const connected = instantly?.configured === true;
    const [current, previous, brief, snapshot, pipeline, adFigures, search, urgent, seen, team, coldEmail, placement] = await Promise.all([
      store.scorecardFacts({ since, until }),
      store.scorecardFacts({ since: before, until: since }),
      optional('brief', () => store.briefFacts(), signal),
      optional('billing', () => readAccountsSnapshot(store), signal),
      growth?.store?.snapshot ? optional('pipeline', () => readPipeline(growth, signal), signal) : null,
      adsConfigured() ? optional('ads', () => readAds({ moment, before, since, until }, signal), signal).then(value => value ?? { unavailable: true }) : null,
      optional('search_console', () => readSearch(moment, signal), signal),
      optional('websites', () => siteProblems(signal), signal),
      visitors ? optional('visitors', () => visitors({ before, since, until, signal }), signal).then(value => value ?? { state: 'unavailable' }) : null,
      // Each agent's week (platform.agents.honest-scoreboard.v1): undefined while the database has none, null when it can't be read.
      typeof store.scorecardTeam === 'function' ? optional('team', () => store.scorecardTeam({ since, until }), signal) : undefined,
      connected && typeof store.scorecardCampaigns === 'function' && typeof instantly.analytics === 'function'
        ? optional('instantly_campaigns', async () => {
          const [campaigns, analytics] = await Promise.all([store.scorecardCampaigns(), instantly.analytics({ signal })]);
          return { campaigns, analytics };
        }, signal) : undefined,
      connected && typeof instantly.placement === 'function' ? optional('instantly_placement', async () => ({ test: await instantly.placement({ signal }) }), signal) : undefined,
    ]);
    // The weekly strategist's note for the reported week (strategist/index.mjs), written at 07:35; none when it is missing or unread.
    const strategy = typeof store.strategyNote === 'function' ? await optional('strategy', () => store.strategyNote(week), signal) : null;
    // The Monday live writing evaluation (growth/live-evaluation.mjs, 06:50) of the last eight days, as one note; none when it did not
    // run or cannot be read (platform.agents.growth-reach.v1).
    const evaluated = hasGrowthReach(features) && typeof growth?.store?.liveEvaluationLatest === 'function'
      ? await optional('live_evaluation', () => growth.store.liveEvaluationLatest(new Date(moment.getTime() - 8 * 86_400_000)), signal) : null;
    // The watchdog's findings for the week (watchdog.mjs), as notes; none when they cannot be read.
    const watched = typeof store.watchdogFacts === 'function' ? watchdogFindings(await optional('watchdog', () => store.watchdogFacts(), signal), watchOptions(moment)) : [];
    // The scheduler may have stopped waiting while the figures were read: the scorecard is not sent after that.
    if (signal?.aborted) throw stopped();

    const accounts = snapshot ? composeAccountsReport({ snapshot, now: moment, publicOrigin }).result : null;
    const review = pipeline ? composeReview({ items: pipeline, now: moment, publicOrigin }).result : null;
    const notes = [
      brief ? null : 'The approvals waiting and products down could not be read this morning.',
      snapshot ? null : 'Billing could not be read this morning, so MRR and accounts needing attention are missing.',
      growth?.store?.snapshot && !pipeline ? 'The pipeline could not be read this morning, so deals waiting on you are missing.' : null,
      urgent === null ? 'The websites could not be checked this morning.' : null,
      ...watched.map(finding => `Watchdog: ${finding.text}`),
      liveEvaluationNote(evaluated),
    ].filter(Boolean);
    const card = composeScorecard({
      week, facts: { current, previous }, billing: billingFigures(snapshot, { now: moment }), search, ads: adFigures, visitors: seen, publicOrigin, notes, strategy, team, instantly: coldEmail, placement,
      ...(truth ? { marketingCost: true, pilots: ['carebase'] } : {}),
      verifiedLifecycle: features instanceof Set ? features.has('platform.agents.app-growth.v1') : Array.isArray(features) && features.includes('platform.agents.app-growth.v1'),
      needs: {
        incidents: Array.isArray(brief?.incidents) ? brief.incidents.length : 0, approvals: brief?.approvals ?? null,
        accounts: accounts?.needsYou ?? null, stuckDeals: review?.needsYou ?? null, failingAds: adFigures?.failing ?? null, siteProblems: urgent,
      },
    });
    // Search queries and page addresses travel only in email blocks, never the stored body, result, run or logs.
    card.blocks.push(...searchOpportunityBlocks(search?.opportunities));

    const results = await notifier.send({
      severity: card.needsYou ? 'warning' : 'info', subject: card.subject, body: card.body, blocks: card.blocks,
      // Its figures (revenue, cost per trial, search queries) travel only in this email, so it is never held for the summary.
      dedupeKey, agentKey: task.agentKey, taskId: task.id, attention: 'now',
    });
    if (!asked && results.every(item => item.delivery === 'duplicate')) return { result: { skipped: results.some(delivered) ? 'already_sent' : 'earlier_attempt_unconfirmed', week: thisWeek } };
    const delivery = results.map(item => `${item.channel}:${item.delivery}`);
    const reached = results.some(delivered);
    await recordRun({ store, log }, task, {
      promptVersion: composeVersion,
      summary: reached ? `Sent the Monday scorecard: ${card.headline}` : `The Monday scorecard was written but not delivered (${delivery.join(', ')}).`,
      outcome: reached ? 'completed' : 'failed', errorCode: reached ? null : 'not_delivered',
    });
    // A scorecard the provider refused is tried again under the same key; the run above stays as the record of this attempt.
    mustHaveReached(results);
    return { result: { week: thisWeek, reported: week, since: since.toISOString(), until: until.toISOString(), delivery, ...card.result } };
  }

  return { 'scorecard.weekly': weekly };
}
