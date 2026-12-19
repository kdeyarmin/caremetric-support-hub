/**
 * State launches (docs/STATE_LAUNCHES.md; 20261128100000_state_launches.sql): the owner picks the next state on State launches,
 * and the Marketing Manager builds that state's cold email in Instantly the way Pennsylvania was built by hand, then waits for the owner's
 * one click (owner, 2026-11-28: "I'd prefer this to be fully automated so that I can just choose the next state and all of this is
 * automatically done"; his choices: Instantly sends, the Hub builds, nothing goes out until he clicks Launch).
 *
 * The Marketing Manager's task `outreach.launch` (every five minutes, while Settings → Customer growth → "Build state launches in
 * Instantly" is on) takes the oldest open launch one stage further each run:
 * 1. gather: every nursing home in the state (CMS), every home health agency and hospice (Intel's feed), every assisted living home
 *    Intel's company directory may give for this use (not personal care homes for now), and the state's counties, sorted into campaigns and left-out facilities
 *    (segment.mjs). A state chosen again gathers only the kinds of organization no earlier launch of it built a campaign for;
 * 2. contacts: a person and a checked work address for each facility, chains and groups first, then the owner's local nursing homes, then
 *    the rest, taking each kind of organization in turn so every kind gets its share of the searches, smaller first (people.mjs), until every facility is looked up or the state's Hunter searches are spent ("Most Hunter searches
 *    for one state");
 * 3. campaigns: every person checked again against the do-not-contact list, one per address and per business domain, then one draft
 *    campaign per segment in Instantly with the owner's copy (copy.mjs) and the people as its leads; the launch is ready and the owner is
 *    told;
 * 4. after the owner clicks Launch: each campaign is started in Instantly.
 * One state at a time (owner, 2026-11-28: "Finish PA before going to the next state"): the next state can be chosen only once the open
 * one is launched or cancelled. Pennsylvania, built by hand, is the first launch, ready with its five campaigns.
 * The next state on its own (owner, 2026-12-06: "Send it to code to build"): while Settings → Customer growth → "Build the next state on
 * its own" is on and nothing is open, the first state of "States to build next" that never had a launch and that Intel has verified is
 * queued, as if the owner had chosen it (`autoQueue`). It is built like any other and waits for his Launch click: a new state is never started
 * on its own.
 * Later batches on their own (owner, 2026-12-09: "Auto for launched states"): a launch that becomes ready in a state the owner launched
 * before (the state chosen again for a kind of organization it did not reach, or a new campaign from "Find people with Instantly" or the
 * website pass) starts after the Launch button's own checks and one more, that none of the state's campaigns is paused in Instantly
 * (`autoStart`, 20261210110000_state_launch_auto_start.sql). One that waits says why once, and starts on a later run once that clears.
 * Instantly's replies and opt-outs come back through webhook.mjs, for every campaign of the workspace, and the Sales Executive answers the
 * replies (replies.mjs) while Settings → Customer growth → "Answer Instantly replies with the AI team" is on; with it off, every reply a
 * person must answer alerts the owner. Either way unanswered.mjs reminds the owner, every half hour, of each reply still without an
 * answer in Instantly's Unibox (owner, 2026-11-28: "make sure all emails and replies are answered"). Nothing of a new state is sent before
 * Launch.
 * An opt-out through any Hub email reaches Instantly's blocklist within five minutes (optouts.mjs), the hand-built campaigns included.
 */
import { live } from '../live.mjs';
import { nursingHomes } from './cms.mjs';
import { campaignName, launchSequences, segments, unpublishedOffers, utmCampaigns, withCountyFact } from './copy.mjs';
import { countyReportPath } from './county-link.mjs';
import { campaignBody, leadFor, leadsPerRequest } from './instantly.mjs';
import { countyAnswers, countyFactBackfill, countyFactSentence } from './county-fact.mjs';
import { findPerson } from './people.mjs';
import { directoryPerson, licenseKey, nursingHomeOwners } from './owners.mjs';
import { businessKey, hunterMisses } from './supersearch.mjs';
import { isState, placeFor, sendingZone, stateNames } from './places.mjs';
import { autoStartClears, autoStartClearsItself, campaignStatusWords, defaultWarmupDays, intelAllows, intelFor, mailboxesState, stateBoard } from './readiness.mjs';
import { defaultWaitHours, waitingReminder, waitingReplies, watchEveryMs } from './unanswered.mjs';
import { chainBuilding, defaultLocalCounties, defaultResidentialMinBeds, launchTargets, residentialMarkets } from './segment.mjs';
import { keyMatches, readEvent, replyKey, reportProblem, reportRetryMinutes, sendCountyReport, webhookHeader, webhookKeyFor } from './webhook.mjs';
import { outreachReplies } from './replies.mjs';
import { reportLinkBackfill } from './report-links.mjs';
import { trialLineBackfill } from './trial-lines.mjs';
import { agencyReportBackfill } from './agency-report.mjs';
import { linkRefSigner } from './link-refs.mjs';

export const stateLaunchesFeature = 'platform.agents.state-launches.v1';
// The outreach guards (20261129110000_outreach_guards.sql), read where the launch needs them.
const outreachGuardsFeature = 'platform.agents.outreach-guards.v1';
/** Pausing and resuming a launched state's campaigns from the Hub (20261128220000_state_launch_controls.sql). */
export const stateLaunchControlsFeature = 'platform.agents.state-launch-controls.v1';
/** Instantly's people search for the facilities Hunter could not place (20261208020000_state_launch_instantly.sql; supersearch.mjs). */
export const stateLaunchInstantlyFeature = 'platform.agents.state-launch-instantly.v1';
/** Later batches in a state the owner already launched start on their own (20261210110000_state_launch_auto_start.sql). */
export const stateLaunchAutoStartFeature = 'platform.agents.state-launch-auto-start.v1';
export const defaultHunterPerLaunch = 400;
/** Settings → Customer growth → Most Instantly email lookups a month: a lookup is an Instantly credit when it finds an address. */
export const defaultInstantlyLookups = 300;
export const defaultDailyLimit = 30;
/** Instantly events the Hub subscribes to (webhook.mjs reads each). */
export const webhookEvents = Object.freeze(['reply_received', 'lead_unsubscribed', 'lead_not_interested', 'email_bounced', 'lead_interested']);
const runBudgetMs = 3 * 60_000;
const pendingPerRound = 25;
/**
 * The web search refusing (people.mjs `webSite`): a run tries a facility again this many times, a few seconds apart, then ends and leaves
 * the facilities to look up. The owner is told once the search has refused this many runs in a row, about a quarter of an hour.
 */
const searchRefusalsPerRun = 3;
const searchRefusedRuns = 3;
const free = /(^|\.)(gmail|yahoo|aol|hotmail|outlook|live|msn|icloud|me|comcast|verizon|att|sbcglobal|bellsouth|charter|cox|earthlink|frontier|windstream|ymail|protonmail)\.(com|net)$/;

const number = (value, fallback, min, max) => { const n = Number(live(value)); return Number.isInteger(n) && n >= min && n <= max ? n : fallback; };
const list = value => (Array.isArray(live(value)) ? live(value).filter(item => typeof item === 'string' && item.trim()).map(item => item.trim()) : []);
const tally = (rows, key) => rows.reduce((counts, row) => { const k = key(row); if (k) counts[k] = (counts[k] ?? 0) + 1; return counts; }, {});
const fail = (message, code) => Object.assign(new Error(message), { code });
/**
 * The kinds of organization each campaign reaches: a later launch of a state leaves out the kinds an earlier one built a campaign for. The
 * assisted living campaign (residential) never held personal care homes, which have a campaign of their own since 2026-12-08, so a state
 * that already has its assisted living campaign is chosen again for them.
 */
export const segmentSettings = Object.freeze({ agency: ['home_health', 'hospice'], snf: ['nursing_home'], local: ['nursing_home'], chain: ['nursing_home'],
  regional: ['nursing_home'], residential: ['assisted_living'], personal_care: ['personal_care'] });

/**
 * A chain's person, for telling the same person apart at its buildings: the chain's name and the person's first and last names, letters
 * only ("Sarah Dison, MHA" is Sarah Dison), or null outside a chain or without a name.
 */
export function chainPerson(person) {
  const letters = value => String(value ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const chain = letters(person?.chainName);
  const full = letters(person?.firstName && person?.lastName ? `${person.firstName} ${person.lastName}` : String(person?.personName ?? '').split(',')[0]);
  return chain && full.includes(' ') ? `${chain}|${full}` : null;
}

/** Whether the person's facility has a county the emails can name (a word, not blank). */
export function countyNamed(person) {
  return /\p{L}/u.test(String(person?.county ?? ''));
}

/** A notice's sentence on the people left out of the campaigns for want of a county, or '' when there are none. */
export function noCountyWords(count) {
  if (!Number.isInteger(count) || count < 1) return '';
  return ` ${count === 1 ? '1 person was' : `${count} people were`} left out because the launch has no county for ${count === 1 ? 'that facility' : 'their facilities'}, and every email names the reader's county. State launches lists ${count === 1 ? 'it' : 'them'} as left out: No county on file.`;
}

export function stateLaunches({ store, feed = null, hunter = null, npi = null, site = null, research = null, instantly = null, peopleSearch = null, features = null, senders = [],
  dailyLimit = defaultDailyLimit, localCounties = defaultLocalCounties, hunterPerLaunch = defaultHunterPerLaunch, instantlyLookups = defaultInstantlyLookups, residentialMinBeds = defaultResidentialMinBeds, signingKey = '', publicOrigin = '', fetchImpl = globalThis.fetch,
  aiReplies = true, now = () => Date.now(), sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), paceMs = 1100, waitHours = defaultWaitHours,
  warmupDays = defaultWarmupDays, intelWaitMs = 8_000, optOuts = null, foundersOffered = () => true, nextStates = [], autoNext = true, websitePass = true,
  reportSecret = '', linkRefs = false, openTracking = false, microsoftHold = null, log = line => console.info(line) }) {
  const has = feature => (features instanceof Set ? features.has(feature) : Array.isArray(features) && features.includes(feature));
  const declared = () => has(stateLaunchesFeature) && typeof store?.next === 'function';
  const controls = () => declared() && has(stateLaunchControlsFeature) && typeof store?.campaign === 'function';
  const autoStarting = () => declared() && has(stateLaunchAutoStartFeature) && typeof store?.autoCandidate === 'function' && typeof store?.autoStart === 'function';
  const webhookKey = webhookKeyFor(signingKey);
  const hookUrl = () => (/^https:\/\//.test(publicOrigin ?? '') ? `${String(publicOrigin).replace(/\/+$/, '')}/api/growth/instantly` : null);
  let notifier = null;
  let subscribed = false;
  let repliesReadAt = -Infinity;
  // The Unibox replies found answered (waitingReplies), so each run reads the ones still open; at most a few thousand are kept.
  const answeredReplies = new Set();
  // And the ones read and found still waiting, with when they were read, so each run reads the threads read longest ago.
  const waitingSeen = new Map();
  // Webhook subscriptions that failed in a row: replies and opt-outs arrive only by webhook, so the owner is told at the third.
  let subscribeFailures = 0;
  // The Sales Executive answers the replies while "Answer Instantly replies with the AI team" is on (replies.mjs).
  const replies = outreachReplies({ instantly, store, feed, features, enabled: aiReplies, fetchImpl });
  // The county report link for the campaigns built before it (report-links.mjs; owner, 2026-12-08: "yes"), a little each run.
  const reportLinks = reportLinkBackfill({ instantly, store, secret: reportSecret, now });
  const countyFacts = countyFactBackfill({ instantly, feed, store, now });
  // Each home health agency and hospice moved to its own report (agency-report.mjs; owner, 2026-12-13, "Do 1"), a little each run.
  const agencyReports = agencyReportBackfill({ instantly, store, secret: reportSecret, now, fetchImpl });
  // The free trial in the first and second emails of the campaigns built before it (trial-lines.mjs; owner, 2026-12-18, "FIX"), a few each run.
  const trialLines = trialLineBackfill({ instantly, store, now });
  // Each county's answer from Intel's feed, kept between launches (county-fact.mjs countyAnswers).
  const factCache = new Map();
  // Each lead's report link signed with its own reference, so Intel credits its opens (link-refs.mjs; owner, 2026-12-10), a little each run.
  // Only while County report attribution is on (growth.county_report_views): off, no lead's link is given a reference.
  const refLinks = linkRefSigner({ instantly, store, secret: reportSecret, enabled: linkRefs, now });

  const tell = (message, task = null) => (notifier ? notifier.send({ agentKey: task?.agentKey ?? 'marketing_manager', taskId: task?.id ?? null, ...message })
    .catch(() => {}) : Promise.resolve());

  function readiness() {
    return { declared: declared(), instantly: instantly?.configured === true, hunter: hunter?.configured === true, feed: feed?.configured === true,
      senders: list(senders).length, webhook: Boolean(webhookKey && hookUrl()), subscribed,
      people: people() };
  }
  function people() {
    return declared() && has(stateLaunchInstantlyFeature) && peopleSearch?.configured === true && typeof store?.instantlyUsed === 'function'
      && number(instantlyLookups, defaultInstantlyLookups, 0, 5000) > 0;
  }

  // Instantly's webhooks for every campaign of the workspace (Pennsylvania's built by hand included): one per event the Hub reads.
  async function subscribe(signal) {
    if (subscribed || !instantly?.configured || !webhookKey || !hookUrl()) return;
    const existing = await instantly.webhooks({ signal });
    const active = new Set(existing.filter(hook => hook?.target_hook_url === hookUrl() && hook?.status !== -1 && !hook?.campaign).map(hook => hook.event_type));
    for (const event of webhookEvents) {
      if (active.has(event)) continue;
      await instantly.createWebhook({ target_hook_url: hookUrl(), event_type: event, name: `CareMetric Hub: ${event}`, headers: { [webhookHeader]: webhookKey } }, { signal });
    }
    subscribed = true;
  }

  // The listed states that had no launch when last asked, so a list whose states have all had one reads Intel no more (until it changes).
  let nothingLeftFor = null;

  /**
   * The next state on its own (Settings → Customer growth → Build the next state on its own, and States to build next; owner, 2026-12-06):
   * with nothing open, the first listed state that never had a launch, launched, cancelled or failed, and that Intel has verified
   * (`unknown` or `unreachable`, which let the owner build by hand, are not enough unattended) is queued; the owner is told, and the next
   * run builds it. Nothing is sent: Launch stays his click. Any missing piece (the database function, a service, Intel's answer) leaves it
   * for a later run. The switch is its own setting because an emptied list is stored as "not set", which is the default order again.
   */
  async function autoQueue(signal, task) {
    if (live(autoNext) !== true) return null;
    const wanted = [...new Set(list(nextStates).map(code => code.toUpperCase()).filter(isState))];
    if (!wanted.length || typeof store?.autoRequest !== 'function') return null;
    const key = wanted.join(',');
    if (nothingLeftFor === key) return null;
    // What a build needs from the start (readiness.mjs 'can_build'): Instantly, Hunter, Intel's feed and the sending mailboxes. The webhook
    // is subscribed each run; its absence stops Launch, not a build.
    const services = readiness();
    if (!services.instantly || !services.hunter || !services.feed || !services.senders || typeof feed?.stateReadiness !== 'function') return null;
    let intel;
    try { intel = await cachedRead('intel', intelKeptMs, () => feed.stateReadiness(), { waitMs: intelWaitMs }); }
    catch (error) { if (signal?.aborted) throw error; return null; }
    // The page is shown Intel's last answer when a new one fails or is late (cachedRead); a state is queued only on one read within the
    // last ten minutes, so a verdict from before Intel became unreachable never starts a build (Codex on #435, December 7, 2026).
    const read = kept.get('intel');
    if (!read || read.value !== intel || now() - read.at >= intelKeptMs) return null;
    const verified = wanted.filter(code => intelFor(code, intel).status === 'verified');
    let answer;
    try { answer = await store.autoRequest(wanted, verified); }
    catch (error) {
      if (signal?.aborted) throw error;
      // Before its migration (42883: no such function), or a launch the owner opened in the same moment (23505: one open at a time).
      if (['42883', '23505'].includes(error?.code)) return null;
      throw error;
    }
    if (!answer?.state) {
      if (answer?.left === 0) nothingLeftFor = key;
      return null;
    }
    const name = stateNames[answer.state];
    await tell({ severity: 'info', attention: 'update', subject: `Building ${name} on its own`,
      body: `Nothing was open on State launches, so the Marketing Manager started ${name}: the next state in Settings → Customer growth → States to build next that Intel has verified. It finds ${name}'s nursing homes, home health agencies, hospices and assisted living homes, a decision-maker and a checked address at each, and builds draft Instantly campaigns with your copy, as Pennsylvania was built. Nothing is sent until you open State launches and click Launch. To skip ${name}, cancel it there; to change the order, edit the list; to stop this, turn off Settings → Customer growth → Build the next state on its own.`,
      dedupeKey: `state-launch:auto:${answer.id}` }, task);
    return answer.state;
  }

  // Replies in Instantly's Unibox still waiting for the owner's answer, every half hour (unanswered.mjs), whether or not a launch is open:
  // Pennsylvania's campaigns, built by hand, are read like the rest.
  async function watchReplies(signal, task) {
    if (!instantly?.configured || typeof instantly.unibox !== 'function' || now() - repliesReadAt < watchEveryMs) return null;
    if (answeredReplies.size > 5000) answeredReplies.clear();
    const found = await waitingReplies({ instantly, now, sleep, signal, answered: answeredReplies, seen: waitingSeen });
    // Marked read only once it was: a read that failed is tried again on the next run, not half an hour later.
    repliesReadAt = now();
    const reminder = waitingReminder(found.waiting, { now: now(), waitHours: number(waitHours, defaultWaitHours, 1, 72), more: found.more, aiAnswering: replies.on() });
    if (reminder) await tell(reminder, task);
    return { checked: found.checked, waiting: found.waiting.length, reminded: Boolean(reminder) };
  }

  async function gather(launch, { signal, task }) {
    const state = launch.state;
    const warnings = [];
    // A state chosen again builds only the kinds of organization no earlier launch of it reached (Pennsylvania, built by hand before
    // assisted living was in, gets just that).
    const covered = new Set();
    if (typeof store.covered === 'function') {
      for (const segment of await store.covered(launch.id) ?? []) for (const setting of segmentSettings[segment] ?? []) covered.add(setting);
    }
    const wants = setting => !covered.has(setting);
    const homes = wants('nursing_home') ? await nursingHomes({ state, fetchImpl, signal }) : [];
    let agencies = []; let counties = []; const residentialHomes = []; const residential = {};
    if (feed?.configured) {
      counties = (await feed.counties({ states: [state], signal })).counties ?? [];
      let cursor = null;
      for (let page = 0; (wants('home_health') || wants('hospice')) && page < 40; page += 1) {
        signal?.throwIfAborted();
        if (page) await sleep(feed.paceMs ?? 1000);
        const answer = await feed.roster({ states: [state], cursor, limit: 500, signal });
        agencies.push(...(answer.items ?? []).filter(item => item.state === state || item.state == null));
        cursor = answer.next_cursor;
        if (!cursor) break;
      }
      // Assisted living and personal care homes from Intel's company directory: only the homes whose state's list may be used this way.
      for (const market of Object.keys(residentialMarkets)) {
        if (!wants(market) || typeof feed.companyDirectory !== 'function') continue;
        let next = null;
        for (let page = 0; page < 40; page += 1) {
          signal?.throwIfAborted();
          await sleep(feed.paceMs ?? 1000);
          const answer = await feed.companyDirectory({ market, states: [state], cursor: next, limit: 500, signal });
          residentialHomes.push(...(answer.items ?? []).filter(item => item.market === market && item.state === state && item.use === 'permitted'));
          if (!page && answer.summary) {
            residential[market] = { listed: answer.summary.listed ?? 0,
              withheld: (answer.summary.withheld ?? []).reduce((sum, item) => sum + (Number(item.count) || 0), 0) };
          }
          next = answer.next_cursor;
          if (!next) break;
        }
      }
    } else warnings.push('feed');
    const rows = launchTargets({ nursingHomes: homes, agencies: agencies.filter(item => wants(item.setting === 'hospice' ? 'hospice' : 'home_health')),
      residentialHomes, counties, localCounties: list(localCounties).length ? list(localCounties) : defaultLocalCounties,
      residentialMinBeds: number(residentialMinBeds, defaultResidentialMinBeds, 0, 500) });
    for (let at = 0; at < rows.length; at += 1000) await store.addTargets(launch.id, rows.slice(at, at + 1000));
    const progress = { ...launch.progress, warnings, gathered: tally(rows, row => row.setting), held: tally(rows.filter(row => row.hold), row => row.hold),
      segments: tally(rows.filter(row => !row.hold), row => row.segment), covered: [...covered], residential,
      hunterSearches: 0, passSearches: 0, looked: 0, found: 0, notFound: 0 };
    await store.save(launch.id, { stage: 'contacts', progress });
    const withheld = Object.values(residential).reduce((sum, item) => sum + item.withheld, 0);
    if (!residentialHomes.length && withheld) {
      await tell({ severity: 'info', attention: 'update', subject: `${stateNames[state]}: assisted living and personal care homes left out`,
        body: `Intel holds ${withheld} assisted living and personal care homes for ${stateNames[state]}, but none can be emailed from this launch: Intel lets a state's licensing list be used this way only where the state's terms allow it, and ${stateNames[state]}'s terms do not say so yet. The other kinds go ahead.`,
        dedupeKey: `state-launch:residential-withheld:${launch.id}` }, task);
    }
    if (warnings.includes('feed')) {
      await tell({ severity: 'warning', attention: 'now', subject: `${stateNames[state]}: home health and hospice left out`,
        body: `The ${stateNames[state]} launch has the state's nursing homes but no home health agencies or hospices: Intel's marketing feed is not set up (HUB_INTEL_FEED_SECRET in Railway). The nursing homes go ahead; their county reports need the feed too.`,
        dedupeKey: `state-launch:feed:${launch.id}` }, task);
    }
    return { gathered: rows.length };
  }

  /** The Instantly lookups still allowed this month (Settings → Customer growth → Most Instantly email lookups a month), or 0 when it is off. */
  async function lookupsLeft() {
    if (!people()) return 0;
    const used = await store.instantlyUsed();
    return Number.isInteger(used) ? Math.max(0, number(instantlyLookups, defaultInstantlyLookups, 0, 5000) - used) : 0;
  }

  async function contacts(launch, { signal, task }) {
    const progress = { hunterSearches: 0, passSearches: 0, looked: 0, found: 0, notFound: 0, warnings: [], ...launch.progress };
    const cap = number(hunterPerLaunch, defaultHunterPerLaunch, 0, 5000);
    // Hunter's own searches ran out (its plan's usage limit). Set by the first such answer of a run: the rest of the run goes on with what
    // costs no search (the web search, the facilities' own pages, Instantly), and the next run asks Hunter again, so the launch picks up by
    // itself once Hunter is topped up.
    let hunterOut = false;
    const budget = () => (hunterOut ? 0 : cap - (progress.passSearches ?? 0));
    const capStop = () => (hunterOut ? 'hunter_out' : 'search_limit');
    const done = async extra => {
      // A facility Hunter had already missed and that Instantly could not be asked about this time goes back as it was ("Find people with
      // Instantly" asks again next month).
      if (typeof store.returnMisses === 'function' && has(stateLaunchInstantlyFeature)) await store.returnMisses(launch.id);
      await store.save(launch.id, { stage: 'campaigns', progress: { ...progress, ...extra } });
      return { looked: progress.looked };
    };
    if (!hunter?.configured) return done({ warnings: [...new Set([...(progress.warnings ?? []), 'hunter'])] });
    let lookups = await lookupsLeft();
    // Instantly hides the people it finds in this state (instantly_redacted): the facilities keep Hunter's notes for a later pass.
    let hidden = false;
    const lookupStop = () => (hidden ? 'people_hidden' : 'lookup_limit');
    // The LinkedIn companies Instantly already found someone at in this launch, kept across runs and passes: another home of one is not
    // looked up, since the campaign keeps one person per business.
    const businesses = new Set((Array.isArray(progress.instantlyBusinesses) ? progress.instantlyBusinesses : []).filter(key => typeof key === 'string'));
    const nursing = nursingHomeOwners({ fetchImpl });
    const nursingCache = new Map();
    let licensed = null;
    const started = now();
    let refusals = 0;
    while (now() - started < runBudgetMs) {
      signal?.throwIfAborted();
      const pending = await store.pending(launch.id, pendingPerRound);
      if (!Array.isArray(pending) || !pending.length) return done({});
      // "Find people with Instantly" (hub.state_launch_instantly) puts back the facilities Hunter missed, with Hunter's note: those go to
      // Instantly alone, or back as they were once no lookup is left.
      const missed = target => hunterMisses.includes(target.note);
      // The website pass still reads pages after the Hunter cap is spent. A saved website (site_found) is put back to wait, so it
      // does not sit at the front of the queue and stop the facilities that still need a web search.
      const webOnly = target => target.note === 'website_pass';
      if (lookups < 1 && pending.every(missed)) return done({ stoppedAt: lookupStop() });
      if (budget() < 1 && !pending.some(target => webOnly(target) || missed(target) || target.note === 'site_found')) return done({ stoppedAt: capStop() });
      // The agencies' CMS owners (Intel's agency_facts), only to name a person when Hunter finds nobody who decides.
      const owners = new Map();
      const ccns = pending.filter(target => !missed(target) && (target.setting === 'home_health' || target.setting === 'hospice')).map(target => target.ccn);
      if (ccns.length && feed?.configured && typeof feed.agencyFacts === 'function') {
        try { for (const agency of (await feed.agencyFacts({ ccns: ccns.slice(0, 25), signal })).agencies ?? []) owners.set(agency.ccn, agency.owners ?? []); }
        catch (error) { if (signal?.aborted) throw error; }
      }
      // Nursing-home owners CMS publishes (Ownership file), and the license administrator or person licensee for a home.
      const nursingCcns = pending.filter(target => target.setting === 'nursing_home' && /^[0-9A-Z]{6}$/.test(target.ccn ?? '') && !nursingCache.has(target.ccn)).map(target => target.ccn);
      await Promise.all(nursingCcns.map(async ccn => {
        try { nursingCache.set(ccn, await nursing.forCcn(ccn, { signal })); }
        catch (error) { if (signal?.aborted) throw error; nursingCache.set(ccn, []); }
      }));
      const licensedPerson = async target => {
        if (target.setting !== 'assisted_living' && target.setting !== 'personal_care') return null;
        if (!licensed && feed?.configured && typeof feed.companyDirectory === 'function') {
          licensed = new Map();
          try {
            for (const market of ['assisted_living', 'personal_care']) {
              let cursor = null;
              for (let page = 0; page < 40; page += 1) {
                const answer = await feed.companyDirectory({ market, states: [launch.state], cursor, limit: 500, signal });
                for (const item of answer?.items ?? []) {
                  const person = directoryPerson(item);
                  const key = licenseKey(item);
                  if (person && key && !licensed.has(key)) licensed.set(key, person);
                }
                cursor = answer?.next_cursor;
                if (!cursor) break;
              }
            }
          } catch (error) { if (signal?.aborted) throw error; }
        }
        return licensed?.get(licenseKey(target)) ?? null;
      };
      let handled = 0;
      let refused = false;
      for (const target of pending) {
        if (now() - started >= runBudgetMs) break;
        const again = missed(target);
        const webPass = target.note === 'website_pass' || target.note === 'site_found';
        let found;
        if (again) {
          if (lookups < 1) continue;
          found = { status: 'not_found', note: target.note, searches: 0 };
        } else {
          if (target.note === 'site_found' && budget() < 1) {
            await store.targetSave(target.id, { status: 'not_found', note: 'site_found', domain: target.domain ?? null, searches: 0 });
            handled += 1;
            continue;
          }
          if (!webPass && budget() < 1) continue;
          try {
            const named = [...(owners.get(target.ccn) ?? []), ...(nursingCache.get(target.ccn) ?? [])];
            const licensee = await licensedPerson(target);
            if (licensee) named.push(licensee);
            const look = () => findPerson(target, { hunter, npi, site, research, owners: named, state: launch.state, budget, signal, webFirst: webPass });
            try { found = await look(); }
            catch (error) {
              if (error?.code !== 'hunter_exhausted') throw error;
              // Out of Hunter searches: this facility is looked up again at once without Hunter, and so is the rest of the run.
              hunterOut = true;
              await tell({ severity: 'warning', attention: 'now', subject: 'Hunter is out of searches',
                body: `Hunter answered that your plan's searches are used up, so the ${stateNames[launch.state]} launch is going on without it: the web search finds each facility's website, and a person is kept only where the facility's own pages publish their address. A website that needs Hunter to name its person is saved, and that facility waits. People found join the campaigns as usual. To find the rest, add searches in Hunter (hunter.io → Usage), then open State launches and choose "Find more people".`,
                dedupeKey: `state-launch:hunter-out:${launch.id}` }, task);
              found = await look();
            }
          } catch (error) {
            if (error?.code === 'hunter_limited') { await store.save(launch.id, { progress }); return { looked: progress.looked, waiting: 'hunter_rate' }; }
            if (error?.code === 'hunter_refused') {
              await tell({ severity: 'warning', attention: 'now', subject: `Hunter refused the ${stateNames[launch.state]} launch`,
                body: 'Hunter refused the API key (HUNTER_API_KEY in Railway), or its searches ran out. The launch goes on with the people found so far; once Hunter is topped up, open State launches and choose "Find more people".',
                dedupeKey: `state-launch:hunter-refused:${launch.id}` }, task);
              return done({ stoppedAt: 'hunter_refused' });
            }
            // The web search turned the search away (no credits, a refused key, its limit, an outage). This facility has not been looked
            // up, so nothing is saved for it: it is asked again below, and by the next run.
            if (error?.code === 'search_unavailable') { refused = true; break; }
            throw error;
          }
          if (progress.searchRefused || progress.waiting === 'web_search') { progress.searchRefused = 0; progress.waiting = null; }
          if (found.status === 'not_found' && found.note === 'search_limit' && !found.searches) return done({ stoppedAt: capStop() });
        }
        // A facility Instantly already answered for (put back to be looked up again with the web search): Instantly is not asked again,
        // and its answer stays the facility's note when nothing more is found.
        const instantlyAnswered = typeof target.note === 'string' && target.note.startsWith('instantly_');
        const viaWeb = found.web === true;
        if (instantlyAnswered && found.status === 'not_found' && hunterMisses.includes(found.note)) found = { ...found, note: target.note };
        // Where Hunter could not place the facility, Instantly's people search may know its operator's people (supersearch.mjs).
        let paused = null;
        if (!webPass && found.status === 'not_found' && hunterMisses.includes(found.note) && lookups > 0) {
          try {
            // A chain's or group's building is looked up whoever else was found at its chain: it is written to its own administrator.
            const building = chainBuilding(target);
            const { business, ...more } = await peopleSearch.find(target, { state: launch.state, signal, taken: name => !building && businesses.has(businessKey(name)) });
            lookups -= more.lookups ?? 0;
            progress.instantlyLookups = (progress.instantlyLookups ?? 0) + (more.lookups ?? 0);
            if (more.status === 'found') {
              progress.instantlyFound = (progress.instantlyFound ?? 0) + 1;
              progress.passInstantlyFound = (progress.passInstantlyFound ?? 0) + 1;
              if (!building && businessKey(business)) { businesses.add(businessKey(business)); progress.instantlyBusinesses = [...businesses]; }
            }
            if (more.note === 'instantly_same_business') progress.instantlySameBusiness = (progress.instantlySameBusiness ?? 0) + 1;
            found = { ...more, searches: found.searches };
          } catch (error) {
            if (signal?.aborted) throw error;
            const code = String(error?.code ?? 'failed').slice(0, 60);
            if (code === 'instantly_plan' || code === 'instantly_refused' || code === 'instantly_redacted') {
              // Out of credits, refused, or hiding this state's people: the rest go on with Hunter alone, and the owner is told once. A facility
              // Hunter missed keeps Hunter's note, so a later "Find people with Instantly" can ask about it.
              await tell({ severity: 'warning', attention: 'now', subject: `Instantly's people search stopped for ${stateNames[launch.state]}`,
                body: code === 'instantly_plan'
                  ? 'Instantly has no credits left for its people search. The launch goes on with the people Hunter found. Add credits in Instantly, then choose "Find people with Instantly" on State launches.'
                  : code === 'instantly_redacted'
                    ? `Instantly's people search finds people in ${stateNames[launch.state]} but hides them all, so it cannot be used there. It shows people in some states, such as Pennsylvania, and hid everyone in Florida, Texas, Ohio and California on December 8. The launch goes on with the people Hunter found, and no facility was marked as missed by Instantly. Once Instantly shows them, choose "Find people with Instantly" on State launches.`
                    : 'Instantly refused the people search (INSTANTLY_API_KEY in Railway needs all scopes). The launch goes on with the people Hunter found.',
                dedupeKey: `state-launch:people-stopped:${launch.id}:${code}` }, task);
              lookups = 0;
              if (code === 'instantly_redacted') hidden = true;
              if (again) continue;
            } else if (code === 'instantly_limited' || code === 'instantly_unavailable') {
              // Slowed down or unreachable: the next run goes on, and a facility Hunter missed before stays to look up.
              paused = code;
              if (again) { await store.save(launch.id, { progress: { ...progress, lastError: code } }); return { looked: progress.looked, waiting: code }; }
            } else {
              // Instantly refused this one facility's search or answered something else: it is not asked about again.
              found = { status: 'not_found', note: 'instantly_none', searches: found.searches };
              progress.lastError = code;
            }
          }
        }
        progress.hunterSearches = (progress.hunterSearches ?? 0) + found.searches;
        progress.passSearches = (progress.passSearches ?? 0) + found.searches;
        // Where the address came from, and a credit not spent: a published address on the facility's own site (source site_published, no Hunter credit).
        if (found.status === 'found') {
          const counted = { site_published: 'publishedFound', hunter_finder: 'finderFound', hunter_domain: 'domainFound' }[found.source];
          if (counted) progress[counted] = (progress[counted] ?? 0) + 1;
          if (found.source === 'site_published' && !found.searches) progress.creditsSaved = (progress.creditsSaved ?? 0) + 1;
        }
        // The facilities whose website the web search found, and the people found there (by Hunter, or by Instantly after it).
        const { web, ...result } = found;
        if (viaWeb) {
          progress.webSites = (progress.webSites ?? 0) + 1;
          if (result.status === 'found') progress.webFound = (progress.webFound ?? 0) + 1;
        }
        // A facility looked up again counts once: its earlier "not found" gives way to this answer.
        if (again) progress.notFound = Math.max(0, (progress.notFound ?? 0) - 1);
        else progress.looked = (progress.looked ?? 0) + 1;
        progress[found.status === 'found' ? 'found' : 'notFound'] = (progress[found.status === 'found' ? 'found' : 'notFound'] ?? 0) + 1;
        await store.targetSave(target.id, result);
        handled += 1;
        if (paused) { await store.save(launch.id, { progress: { ...progress, lastError: paused } }); return { looked: progress.looked, waiting: paused }; }
        await sleep(paceMs);
      }
      if (refused) {
        refusals += 1;
        if (refusals < searchRefusalsPerRun) { await store.save(launch.id, { progress }); await sleep(Math.max(paceMs * 3, 0)); continue; }
        const runs = (Number.isInteger(progress.searchRefused) ? progress.searchRefused : 0) + 1;
        Object.assign(progress, { searchRefused: runs, waiting: 'web_search' });
        await store.save(launch.id, { progress });
        if (runs === searchRefusedRuns) {
          await tell({ severity: 'warning', attention: 'now', subject: `${stateNames[launch.state]} is waiting for the web search`,
            body: 'The web search that finds each facility\'s website (Brave Search) has turned every search away for about a quarter of an hour: it is out of credits, or its key (HUB_GROWTH_SEARCH_API_KEY in Railway) is refused. The facilities stay to look up, and none is marked as having no website. Add credits in your Brave Search account; the lookup goes on by itself once the search answers again.',
            dedupeKey: `state-launch:web-search:${launch.id}` }, task);
        }
        return { looked: progress.looked, waiting: 'web_search' };
      }
      await store.save(launch.id, { progress });
      // Nothing in this round could be looked up (no Hunter search and no Instantly lookup left for any of them).
      if (!handled && now() - started < runBudgetMs) return done({ stoppedAt: lookups < 1 ? lookupStop() : capStop() });
    }
    return { looked: progress.looked };
  }

  async function campaigns(launch, { signal, task }) {
    const state = launch.state;
    const progress = { ...launch.progress };
    if (!instantly?.configured || !list(senders).length) {
      const missing = !instantly?.configured ? 'instantly' : 'senders';
      if (progress.waiting !== missing) {
        await store.save(launch.id, { progress: { ...progress, waiting: missing } });
        await tell({ severity: 'warning', attention: 'now', subject: `${stateNames[state]} is waiting for Instantly`,
          body: missing === 'instantly' ? `The ${stateNames[state]} people are found, but the Hub cannot reach Instantly: paste an Instantly API key (all scopes, from Instantly's Settings → Integrations) into Railway as INSTANTLY_API_KEY. The launch continues by itself once it is there.`
            : `The ${stateNames[state]} people are found, but no Instantly mailbox is chosen: add them in Settings → Customer growth → Instantly mailboxes for state launches.`,
          dedupeKey: `state-launch:waiting:${missing}:${launch.id}` }, task);
      }
      return { waiting: missing };
    }
    const people = await store.leads(launch.id);
    // The people already in the campaigns, before this pass adds any (the campaigns' entries are changed in place below).
    const leadsBefore = Object.values(launch.campaigns ?? {}).reduce((sum, c) => sum + (Number(c?.leads) || 0), 0);
    const skips = new Map();
    const skip = (person, reason) => { if (!skips.has(reason)) skips.set(reason, []); skips.get(reason).push(person.id); };
    const emails = new Set(); const domains = new Set(); const chainPeople = new Set(); const bySegment = new Map();
    // "Find more people" keeps one person per business: the domains already in a campaign count (Phase 1 review, November 28, 2026).
    if (has(outreachGuardsFeature) && typeof store.usedDomains === 'function') {
      for (const domain of await store.usedDomains(launch.id) ?? []) if (typeof domain === 'string' && !free.test(domain)) domains.add(domain);
    }
    for (const person of Array.isArray(people) ? people : []) {
      if (person.blocked) { skip(person, person.blocked); continue; }
      // Every email names the reader's county ("referral sources in {{place}}"): a person with none on the launch would get
      // "referral sources in  County", as nine leads of Florida's, Texas's and New York's launches were about to on December 12, 2026.
      if (!countyNamed(person)) { skip(person, 'no_county'); continue; }
      if (emails.has(person.email)) { skip(person, 'same_person'); continue; }
      // The same person at a chain's other buildings under another address (the Email Finder at each building's own domain gave one NPI
      // official six addresses on December 8, 2026's North Carolina launch): written to once.
      const sameChain = chainPerson(person);
      if (sameChain && chainPeople.has(sameChain)) { skip(person, 'same_person'); continue; }
      const domain = person.email.split('@')[1];
      // One person per business, except a chain's or group's buildings: each building's administrator is written to, on the chain's
      // domain too (owner, 2026-12-08: "yes chain and group"); the same person twice is still left out above.
      if (!free.test(domain) && domains.has(domain) && !chainBuilding(person)) { skip(person, 'same_business'); continue; }
      emails.add(person.email); domains.add(domain); if (sameChain) chainPeople.add(sameChain);
      if (!bySegment.has(person.segment)) bySegment.set(person.segment, []);
      bySegment.get(person.segment).push(person);
    }
    for (const [reason, ids] of skips) for (let at = 0; at < ids.length; at += 1000) await store.mark(ids.slice(at, at + 1000), 'skipped', reason, null);
    // The emails name the Founders discounts only while Intel's catalog publishes them, and a launch never goes out promising an offer
    // the catalog does not publish (owner, 2026-12-05).
    const founders = Boolean(foundersOffered?.());
    // The first email in two versions: the owner's, and one that opens with the reader's county fact (copy.mjs withCountyFact).
    const sequences = Object.fromEntries(Object.entries(launchSequences(state, { founders })).map(([segment, value]) => [segment, withCountyFact(value)]));
    const unpublished = [...new Set(segments.flatMap(segment => unpublishedOffers(JSON.stringify(sequences[segment]), { founders })))];
    if (unpublished.length) throw fail(`The ${stateNames[state]} emails promise an offer Intel does not publish: ${unpublished.join(', ')}.`, 'unpublished_offer');
    const made = { ...launch.campaigns };
    // Each county named whole ("Orleans Parish", "Richmond City": places.mjs placeFor), from the state's Census names in Intel's feed.
    // Without them a county's stored word and code still name it, except in Alaska (a borough, a census area or a city): its people wait
    // for a run when Intel answers rather than be written to as "Bethel County".
    const names = new Map();
    if (feed?.configured && typeof feed.counties === 'function' && bySegment.size) {
      try { for (const county of (await feed.counties({ states: [state], signal })).counties ?? []) names.set(county.county_fips, county.county_name); }
      catch (error) { if (signal?.aborted) throw error; }
    }
    const placeOf = person => placeFor({ county: person.county, countyFips: person.countyFips, state, names });
    if ([...bySegment.values()].flat().some(person => !placeOf(person))) {
      throw Object.assign(new Error(`Intel's county names for ${stateNames[state]} could not be read`), { code: 'intel_counties', retryable: true });
    }
    // One real fact from each lead's county, read from Intel for every county the launch's leads are in.
    const factAnswers = await countyAnswers({ feed, fipsList: [...bySegment.values()].flat().map(person => person.countyFips), cache: factCache, now, sleep, signal });
    const factFor = person => countyFactSentence({ county: person.county, place: placeOf(person), answer: factAnswers.get(person.countyFips) ?? null });
    const limit = number(dailyLimit, defaultDailyLimit, 1, 100);
    let remaining = null; let planFull = false;
    for (const segment of segments) {
      const leads = bySegment.get(segment) ?? [];
      if (!leads.length) continue;
      signal?.throwIfAborted();
      if (!made[segment]?.id) {
        const name = campaignName(state, segment, stateNames[state]);
        const created = await instantly.createCampaign(campaignBody({ name, sequences: sequences[segment], senders: list(senders), dailyLimit: limit,
          timezone: sendingZone(state), openTracking: live(openTracking) === true }), { signal });
        made[segment] = { id: created.id, name, leads: 0 };
        // Saved at once, so a run that stops here never makes a second campaign for the segment.
        await store.save(launch.id, { campaigns: made });
      }
      for (let at = 0; at < leads.length; at += leadsPerRequest) {
        const chunk = leads.slice(at, at + leadsPerRequest);
        let answer;
        // Each lead's link to its county's report (county-link.mjs), signed when the lead is added: the emails link it beside "reply yes".
        const reportPath = person => countyReportPath({ countyFips: person.countyFips, state, secret: String(live(reportSecret) ?? ''), now: now() });
        try { answer = await instantly.addLeads(made[segment].id, chunk.map(person => leadFor(person, { state, reportPath: reportPath(person), countyFact: factFor(person), place: placeOf(person) })), { signal }); }
        catch (error) { if (error?.code === 'instantly_plan') { planFull = true; break; } throw error; }
        remaining = answer.remaining ?? remaining;
        const created = answer.created ? new Set(answer.created) : null;
        const added = created ? chunk.filter(person => created.has(person.email)) : chunk;
        const already = created ? chunk.filter(person => !created.has(person.email)) : [];
        if (added.length) await store.mark(added.map(person => person.id), 'added', null, made[segment].id);
        if (already.length) await store.mark(already.map(person => person.id), 'skipped', 'already_in_instantly', null);
        made[segment].leads = (made[segment].leads ?? 0) + added.length;
        // The campaign's new leads are looked at on the hold's next run (microsoft-hold.mjs, its own five-minute timer), for any on
        // Microsoft to move out.
        if (added.length && typeof microsoftHold?.touched === 'function') microsoftHold.touched(made[segment].id);
        await store.save(launch.id, { campaigns: made });
      }
      if (planFull) break;
    }
    const left = await store.pending(launch.id, 1);
    const summary = {
      campaigns: segments.filter(segment => made[segment]).map(segment => ({ segment, ...made[segment] })),
      leads: segments.reduce((sum, segment) => sum + (made[segment]?.leads ?? 0), 0),
      skipped: Object.fromEntries([...skips].map(([reason, ids]) => [reason, ids.length])),
      notFound: progress.notFound ?? 0, found: progress.found ?? 0, hunterSearches: progress.hunterSearches ?? 0,
      hunterCredits: progress.hunterSearches ?? 0, creditsSaved: progress.creditsSaved ?? 0,
      sources: { site_published: progress.publishedFound ?? 0, hunter_finder: progress.finderFound ?? 0, hunter_domain: progress.domainFound ?? 0, instantly_search: progress.instantlyFound ?? 0 },
      pendingLeft: Array.isArray(left) && left.length > 0, remainingInPlan: remaining, planFull,
    };
    // A launched state looked up again ("Find people with Instantly"): the people found join its campaigns, which are already sending, and it
    // stays launched; a campaign made now for a kind it did not have waits for the owner's Launch click.
    const sending = summary.campaigns.length > 0 && summary.campaigns.every(c => c.started === true);
    const countyLine = noCountyWords(summary.skipped.no_county);
    await store.save(launch.id, { status: sending ? 'launched' : 'ready', stage: 'done', summary, campaigns: made, progress: { ...progress, waiting: null } });
    if (sending) {
      const added = Math.max(0, summary.leads - leadsBefore);
      const websites = progress.websitePass === 'done';
      await tell({ severity: 'info', attention: 'update', subject: websites ? `${stateNames[state]}: ${added} more people from their websites` : `${stateNames[state]}: ${added} more people from Instantly`,
        body: (websites
          ? `The website pass looked up ${stateNames[state]} facilities that had no accepted website, and chain buildings that had been left out. ${added} people were added to the campaigns already sending (${summary.campaigns.map(c => c.name).join('; ')}). Hunter was asked only after a website was confirmed, and only within Most Hunter searches for one state. A website found after that number was used waits. Raise that setting one step, and only while bounces stay under Pause cold email at this bounce rate, then choose Look up websites again.`
          : `Instantly's people search looked up the ${stateNames[state]} facilities Hunter could not place: ${progress.passInstantlyFound ?? 0} found. ${added} of them were added to the campaigns already sending (${summary.campaigns.map(c => c.name).join('; ')}).`)
          + countyLine,
        dedupeKey: `state-launch:more:${launch.id}:${summary.leads}` }, task);
      return { ready: summary.leads, added };
    }
    // A later batch in a state the owner already launched starts on its own after the Launch button's checks; the owner hears of it when
    // its campaigns start (activate). One that waits says why, once, and starts on a later run once that clears (run).
    let auto = null;
    if (summary.leads) {
      try { auto = await autoStart({ signal }); } catch (error) { if (signal?.aborted) throw error; log(`[state launch] ${state} auto start: ${String(error?.code ?? 'failed').slice(0, 60)}`); }
    }
    if (auto?.id === launch.id && auto.started) return { ready: summary.leads, autoStarted: true };
    if (auto?.id === launch.id && auto.waiting) {
      const fresh = summary.campaigns.filter(c => c.started !== true);
      const people = fresh.reduce((sum, c) => sum + (Number(c.leads) || 0), 0);
      // Asked only when the owner is the one who can clear it (a paused campaign, a broken connection); otherwise told. When every campaign
      // of the state is paused, the batch waits with them: he is told, and not asked to resume what he stopped.
      const itself = autoStartClearsItself.has(auto.waiting);
      const held = auto.held === true;
      const until = held
        ? `every one of its campaigns is paused in Instantly, so this batch waits with them and starts sending on its own once they are resumed`
        : `it starts sending on its own once ${autoStartClears[auto.waiting] ?? 'its checks pass'}`;
      await tell({ severity: 'info', attention: itself || held ? 'update' : 'decision', subject: `${stateNames[state]}: ${people} more people are ready`,
        body: `The next ${stateNames[state]} batch is built: ${people} ${people === 1 ? 'person' : 'people'} in ${fresh.map(c => c.name).join('; ')}. You launched ${stateNames[state]} before${held ? ', and' : ', so'} ${until}. ${itself || held ? 'Nothing is needed from you.' : 'To start it now, open State launches and click Launch.'}${countyLine}`,
        dedupeKey: `state-launch:ready:${launch.id}:${summary.leads}` }, task);
      return { ready: summary.leads, waiting: auto.waiting };
    }
    const lines = summary.campaigns.map(c => `- ${c.name}: ${c.leads} people`);
    await tell({ severity: 'info', attention: summary.leads ? 'decision' : 'update',
      subject: summary.leads ? `${stateNames[state]} is ready to launch (${summary.leads} people)` : `${stateNames[state]}: nobody to email yet`,
      body: summary.leads
        ? `The AI team built ${stateNames[state]}'s cold email in Instantly, as Pennsylvania's: ${summary.leads} people in ${summary.campaigns.length} draft campaigns, your copy word for word.\n\n${lines.join('\n')}\n\nHunter credits spent: ${summary.hunterCredits}.${summary.creditsSaved ? ` ${summary.creditsSaved} ${summary.creditsSaved === 1 ? 'address was on the facility\'s own site, so that credit was not spent.' : 'addresses were on the facilities\' own sites, so those credits were not spent.'}` : ''} ${summary.sources.site_published} from the site, ${summary.sources.hunter_finder} from Hunter's Email Finder, ${summary.sources.hunter_domain} from Hunter's Domain Search, ${summary.sources.instantly_search} from Instantly.\n\nNothing is sent until you open State launches and click Launch.${summary.pendingLeft ? ' Some facilities were not looked up: the Hunter searches for this state ran out. Choose "Find more people" when Hunter is topped up.' : ''}${planFull ? ' Instantly\'s plan is full: some people could not be added.' : ''}${countyLine}`
        : `The ${stateNames[state]} launch found nobody it may email (${summary.found} found, ${summary.notFound} not found). See State launches.${countyLine}`,
      dedupeKey: `state-launch:ready:${launch.id}:${summary.leads}` }, task);
    return { ready: summary.leads };
  }

  // The Launch button's checks (readiness.mjs stateBoard: Instantly and its webhook set up, the sending mailboxes warmed up, Intel not
  // blocking the state), and one the owner makes by eye: none of the state's campaigns paused in Instantly, by him, by the bounce guard
  // (guard.mjs) or by Instantly itself. Null when the batch may start, else the reason it waits (readiness.mjs autoStartClears).
  const sendingOf = candidate => (Array.isArray(candidate?.sending) ? candidate.sending : []);
  const stoppedIn = figures => id => { const status = figures?.[id]?.status; return status === 2 || (Number.isFinite(status) && status < 0); };
  // The mailboxes the state's sending campaigns actually send from: Settings → Customer growth's list and any mailbox added to one of those
  // campaigns in Instantly itself (review 2026-12-19: eight mailboxes whose warm-up began on 2026-12-08 were in every campaign by
  // 2026-12-11, and the warm-up check, which read only the setting's list, never saw them). A batch joins those campaigns, so it waits for
  // their mailboxes too. Before Instantly's campaign list is readable here, the setting's list alone, as before.
  async function sendingMailboxes(campaignIds) {
    const configured = list(senders).map(email => email.toLowerCase());
    const ids = new Set(campaignIds);
    if (!ids.size || typeof instantly?.campaigns !== 'function') return configured;
    const campaigns = await cachedRead('campaigns', 300_000, () => instantly.campaigns());
    const added = (Array.isArray(campaigns) ? campaigns : []).filter(campaign => ids.has(campaign?.id))
      .flatMap(campaign => (Array.isArray(campaign.senders) ? campaign.senders : []));
    return [...new Set([...configured, ...added])];
  }
  async function startBlocked(candidate) {
    if (!instantly?.configured) return 'instantly';
    if (!webhookKey || !hookUrl()) return 'webhook';
    if (!list(senders).length) return 'senders';
    if (typeof instantly.mailboxes !== 'function' || typeof instantly.analytics !== 'function') return 'unreadable';
    let rows; let figures;
    try {
      const boxes = await sendingMailboxes(sendingOf(candidate));
      [rows, figures] = await Promise.all([cachedRead(`mailboxes:${boxes.join(',')}`, 60_000, () => instantly.mailboxes(boxes)),
        cachedRead('analytics', 60_000, () => instantly.analytics())]);
    } catch { return 'unreadable'; }
    // A paused campaign is named before the mailboxes: a state whose campaigns the owner stopped waits on that, whatever else is not
    // ready yet, so nothing says it starts once the warm-up ends (review 2026-12-10).
    if (sendingOf(candidate).some(stoppedIn(figures))) return 'paused';
    if (!mailboxesState(rows ?? [], { now: now(), warmupDays: number(warmupDays, defaultWarmupDays, 0, 60) }).ready) return 'mailboxes';
    let intel = null;
    if (feed?.configured && typeof feed.stateReadiness === 'function') {
      try { intel = await cachedRead('intel', intelKeptMs, () => feed.stateReadiness(), { waitMs: intelWaitMs }); } catch { intel = null; }
    }
    return intelAllows(intelFor(candidate.state, intel).status) ? null : 'intel';
  }

  // Later batches on their own (owner, 2026-12-09: "Auto for launched states"): the open ready launch of a state the owner launched before
  // moves to launching, as his Launch click would, once startBlocked finds nothing; otherwise it stays ready and the database keeps why.
  // { id, state, started } or { id, state, waiting, held }, or null when there is nothing to start (or before its migration). `held`: every
  // campaign the state has sending is paused in Instantly, so the batch waits with them and the owner is not asked to resume what he stopped.
  async function autoStart({ signal } = {}) {
    if (!autoStarting()) return null;
    const candidate = await store.autoCandidate();
    if (!candidate?.id) return null;
    signal?.throwIfAborted();
    const waiting = await startBlocked(candidate);
    const held = async reason => {
      if (reason !== 'paused' || !sendingOf(candidate).length) return false;
      try { return sendingOf(candidate).every(stoppedIn(await cachedRead('analytics', 60_000, () => instantly.analytics()))); } catch { return false; }
    };
    if (waiting && waiting === candidate.waiting) return { id: candidate.id, state: candidate.state, waiting, held: await held(waiting) };
    const answer = await store.autoStart(candidate.id, waiting);
    if (answer?.started === true) return { id: candidate.id, state: candidate.state, started: true };
    const reason = answer?.reason ?? waiting ?? 'not_ready';
    return { id: candidate.id, state: candidate.state, waiting: reason, held: await held(reason) };
  }

  async function activate(launch, { signal, task }) {
    // Started on its own (autoStart) rather than by the owner's Launch click.
    const auto = launch.progress?.autoStarted === true;
    const started = [];
    for (const segment of segments) {
      const campaign = launch.campaigns?.[segment];
      if (!campaign?.id || campaign.started) continue;
      // A campaign the owner already started in Instantly himself (or that finished) is left as it is.
      const status = typeof instantly.campaignStatus === 'function' ? await instantly.campaignStatus(campaign.id, { signal }) : NaN;
      if (![1, 3].includes(status)) await instantly.activate(campaign.id, { signal });
      launch.campaigns[segment] = { ...campaign, started: true };
      started.push(campaign.name);
      await store.save(launch.id, { campaigns: launch.campaigns });
    }
    const progress = { ...(launch.progress ?? {}) };
    const cleared = 'autoStarted' in progress || 'autoWaiting' in progress;
    delete progress.autoStarted; delete progress.autoWaiting;
    await store.save(launch.id, { status: 'launched', stage: 'done', ...(cleared ? { progress } : {}) });
    if (auto) {
      await tell({ severity: 'info', attention: 'update', subject: `${stateNames[launch.state]}: the next batch is sending`,
        body: `You launched ${stateNames[launch.state]} before, so its new ${started.length === 1 ? 'campaign' : 'campaigns'} started on ${started.length === 1 ? 'its' : 'their'} own after the same checks as the Launch button: ${started.join('; ') || 'already sending in Instantly'}. They send within each mailbox's daily limit, and the bounce guard watches them like the rest. To stop one, pause it on State launches.`,
        dedupeKey: `state-launch:auto:${launch.id}:${started.join(',')}` }, task);
      return { launched: started.length, autoStarted: true };
    }
    await tell({ severity: 'info', attention: 'update', subject: `${stateNames[launch.state]} is sending`,
      body: `Started in Instantly: ${Object.values(launch.campaigns).map(c => c.name).join('; ')}. Replies arrive in Instantly's Unibox; a "yes" gets its county report from Intel, and a "no thanks" goes on the do-not-contact list.`,
      dedupeKey: `state-launch:launched:${launch.id}` }, task);
    return { launched: started.length };
  }

  // Campaigns the Hub already built, Pennsylvania's drafts included: open tracking matches the setting (off unless the owner turns it
  // on), and nothing else is sent.
  // Remembered for this process, so a tick patches a campaign only when the setting changed or the campaign is new.
  let opensApplied = null;
  const opensConfirmed = new Set();
  async function syncOpenTracking(signal) {
    if (!instantly?.configured || typeof instantly.campaign !== 'function' || typeof instantly.setOpenTracking !== 'function') return { skipped: 'not_configured' };
    if (typeof store.campaignIds !== 'function') return { skipped: 'not_declared' };
    const wanted = live(openTracking) === true;
    if (opensApplied !== null && opensApplied !== wanted) opensConfirmed.clear();
    let rows;
    try { rows = await store.campaignIds(); }
    catch (error) {
      if (signal?.aborted) throw error;
      if (error?.code === '42883') return { skipped: 'not_declared' };
      throw error;
    }
    const list = (Array.isArray(rows) ? rows : []).filter(row => /^[0-9a-f-]{36}$/.test(String(row?.id ?? '')));
    if (opensApplied === wanted && list.every(row => opensConfirmed.has(row.id))) return { unchanged: list.length };
    const updated = [];
    for (const row of list) {
      if (opensApplied === wanted && opensConfirmed.has(row.id)) continue;
      signal?.throwIfAborted();
      try {
        const current = await instantly.campaign(row.id, { signal });
        if (current?.open_tracking === wanted) { opensConfirmed.add(row.id); continue; }
        await instantly.setOpenTracking(row.id, wanted, { signal });
        opensConfirmed.add(row.id);
        updated.push(row.name || row.id);
        log(JSON.stringify({ event: 'instantly_open_tracking', campaign: row.id, name: String(row.name ?? '').slice(0, 200), open_tracking: wanted }));
      } catch (error) {
        if (signal?.aborted) throw error;
        log(JSON.stringify({ event: 'instantly_open_tracking', campaign: row.id, error: String(error?.code ?? 'failed').slice(0, 60) }));
      }
    }
    if (list.every(row => opensConfirmed.has(row.id))) opensApplied = wanted;
    return { updated };
  }

  async function run(task, { signal } = {}) {
    if (!declared()) return { result: { skipped: 'not_declared' } };
    if (task?.agent?.autonomy === 'observe') return { result: { skipped: 'observe_only' } };
    let subscribeError = null;
    try { await subscribe(signal); subscribeFailures = 0; } catch (error) {
      if (signal?.aborted) throw error;
      subscribeFailures += 1;
      subscribeError = String(error?.code ?? 'failed').slice(0, 60);
      if (subscribeFailures === 3) {
        await tell({ severity: 'warning', attention: 'update', subject: 'Instantly is not sending the Hub its replies',
          body: `The Hub could not subscribe to Instantly's reply and opt-out events three times in a row (${subscribeError}). Until it can, a "yes" gets no county report and a "no thanks" is not recorded. Check INSTANTLY_API_KEY on the Hub service in Railway, and that Instantly is up.`,
          dedupeKey: `state-launch:subscribe:${new Date(now()).toISOString().slice(0, 10)}` }, task).catch(() => {});
      }
    }
    let replies = null;
    try { replies = await watchReplies(signal, task); } catch (error) { if (signal?.aborted) throw error; replies = { error: String(error?.code ?? 'failed').slice(0, 60) }; }
    let opens = null;
    try { opens = await syncOpenTracking(signal); } catch (error) { if (signal?.aborted) throw error; opens = { error: String(error?.code ?? 'failed').slice(0, 60) }; }
    // A step of the report link for the campaigns built before it; one that fails is tried again on the next run.
    let links = null;
    try { links = await reportLinks.run({ signal }); } catch (error) { if (signal?.aborted) throw error; links = { error: String(error?.code ?? 'failed').slice(0, 60) }; }
    // And each lead's link signed with its reference; one that fails is tried again on the next run.
    let refs = null;
    try { refs = await refLinks.run({ signal }); } catch (error) { if (signal?.aborted) throw error; refs = { error: String(error?.code ?? 'failed').slice(0, 60) }; }
    // And the first email's county-fact version for the campaigns built before it; one that fails is tried again on the next run.
    let facts = null;
    try { facts = await countyFacts.run({ signal }); } catch (error) { if (signal?.aborted) throw error; facts = { error: String(error?.code ?? 'failed').slice(0, 60) }; }
    // And each agency's own report in the home health and hospice owners' first email; one that fails is tried again on the next run.
    let agencies = null;
    try { agencies = await agencyReports.run({ signal }); } catch (error) { if (signal?.aborted) throw error; agencies = { error: String(error?.code ?? 'failed').slice(0, 60) }; }
    // And the trial line in the first and second emails; one that fails is tried again on the next run.
    let trials = null;
    try { trials = await trialLines.run({ signal }); } catch (error) { if (signal?.aborted) throw error; trials = { error: String(error?.code ?? 'failed').slice(0, 60) }; }
    const seen = { ...(replies ? { replies } : {}), ...(opens?.updated?.length || opens?.error ? { openTracking: opens } : {}), ...(links ? { reportLinks: links } : {}),
      ...(refs ? { linkRefs: refs } : {}), ...(facts ? { countyFacts: facts } : {}), ...(agencies ? { agencyReports: agencies } : {}),
      ...(trials ? { trialLines: trials } : {}),
      ...(subscribeError ? { subscribeError } : {}) };
    const launch = await store.next();
    if (!launch) {
      // A later batch that waited (a campaign paused, a mailbox still warming) starts once its checks pass; its campaigns start next run.
      try {
        const auto = await autoStart({ signal });
        if (auto?.started) return { result: { autoStarted: auto.state, ...seen } };
        if (auto?.waiting) return { result: { idle: true, autoWaiting: auto.waiting, ...seen } };
      } catch (error) {
        if (signal?.aborted) throw error;
        return { result: { idle: true, autoStartError: String(error?.code ?? 'failed').slice(0, 60), ...seen } };
      }
      // Facilities already gathered, one launched state at a time, before a new state is queued.
      if (live(websitePass) !== false && typeof store.websiteOpen === 'function') {
        try {
          const opened = await store.websiteOpen();
          if (opened?.state) {
            await tell({ severity: 'info', attention: 'update', subject: `Looking up websites in ${stateNames[opened.state]}`,
              body: `Nothing else is open, so the Marketing Manager is looking up websites for ${stateNames[opened.state]} facilities that had none accepted, and for chain buildings that were left out. Hunter is asked only after a website is confirmed, within Most Hunter searches for one state. People it finds join the campaigns already sending. To stop, turn off Settings → Customer growth → Look up websites for facilities already gathered.`,
              dedupeKey: `state-launch:websites:${opened.id}` }, task);
            return { result: { websites: opened.state, facilities: opened.facilities, ...seen } };
          }
        } catch (error) {
          if (signal?.aborted) throw error;
          if (error?.code !== '42883') return { result: { idle: true, websiteError: String(error?.code ?? 'failed').slice(0, 60), ...seen } };
        }
      }
      let queued = null;
      try { queued = await autoQueue(signal, task); } catch (error) { if (signal?.aborted) throw error; return { result: { idle: true, autoError: String(error?.code ?? 'failed').slice(0, 60), ...seen } }; }
      return { result: { idle: true, ...(queued ? { queued } : {}), ...seen } };
    }
    const step = launch.status === 'launching' ? activate : launch.stage === 'gather' ? gather : launch.stage === 'contacts' ? contacts : campaigns;
    if (launch.status === 'launching' && !instantly?.configured) return { result: { waiting: 'instantly', ...seen } };
    try {
      return { result: { state: launch.state, stage: launch.status === 'launching' ? 'launch' : launch.stage, ...await step(launch, { signal, task }), ...seen } };
    } catch (error) {
      if (signal?.aborted) throw error;
      const code = String(error?.code ?? 'failed').slice(0, 60);
      if (error?.retryable) { await store.save(launch.id, { progress: { ...launch.progress, lastError: code } }); return { result: { state: launch.state, retry: code } }; }
      if (launch.status === 'launching') {
        await store.save(launch.id, { progress: { ...launch.progress, lastError: code } });
        await tell({ severity: 'warning', attention: 'now', subject: `${stateNames[launch.state]} could not be started in Instantly`,
          body: `Instantly refused to start a campaign (${String(error?.message ?? code).slice(0, 200)}). The Hub tries again every five minutes; you can also start the campaigns in Instantly yourself.`,
          dedupeKey: `state-launch:activate:${launch.id}:${code}` }, task);
        return { result: { state: launch.state, retry: code } };
      }
      await store.save(launch.id, { status: 'failed', error: String(error?.message ?? code).slice(0, 300) });
      await tell({ severity: 'warning', attention: 'now', subject: `The ${stateNames[launch.state]} launch stopped`,
        body: `The ${stateNames[launch.state]} launch stopped at "${launch.stage}" (${String(error?.message ?? code).slice(0, 200)}). Nothing was sent. Choose the state again on State launches to start over; facilities and campaigns already made are kept in Instantly as drafts.`,
        dedupeKey: `state-launch:failed:${launch.id}` }, task);
      return { result: { state: launch.state, failed: code } };
    }
  }

  // ---- State launches (/admin/launches): what is ready, and the campaigns' own figures (readiness.mjs). ----
  // Instantly's figures are read at most once a minute and Intel's state readiness once every ten, whoever opens the page; a read that
  // fails is said on the page and never kept.
  // Intel's 50-state audit can take a minute when its own ten-minute copy is cold, longer than the page waits: the page gets the last
  // answer (or "checking") at once and the next refresh the new one.
  const kept = new Map();
  const reading = new Map();
  /** How long Intel's state readiness is kept before it is asked again. */
  const intelKeptMs = 600_000;
  async function cachedRead(key, ttlMs, read, { waitMs = Infinity } = {}) {
    const hit = kept.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.value;
    if (!reading.has(key)) {
      reading.set(key, read().then(value => { kept.set(key, { at: now(), value }); return value; }).finally(() => reading.delete(key)));
    }
    const pending = reading.get(key);
    if (!Number.isFinite(waitMs)) return pending;
    pending.catch(() => {});
    const late = Symbol('late');
    let first;
    try { first = await Promise.race([pending, new Promise(resolve => { setTimeout(() => resolve(late), waitMs).unref?.(); })]); }
    catch (error) { if (hit) return hit.value; throw error; }
    if (first !== late) return first;
    if (hit) return hit.value;
    throw Object.assign(new Error('Intel is still checking every state'), { code: 'checking' });
  }
  const failed = error => String(error?.code ?? 'failed').slice(0, 60);
  async function board(base) {
    const services = readiness();
    const boxes = list(senders);
    const [mailboxRead, campaignRead, intelRead, optOutRead] = await Promise.all([
      instantly?.configured && typeof instantly.mailboxes === 'function' && boxes.length
        ? cachedRead(`mailboxes:${boxes.join(',')}`, 60_000, () => instantly.mailboxes(boxes)).then(value => ({ value }), error => ({ error: failed(error) }))
        : { value: [], skipped: true },
      instantly?.configured && typeof instantly.analytics === 'function'
        ? cachedRead('analytics', 60_000, () => instantly.analytics()).then(value => ({ value }), error => ({ error: failed(error) })) : { value: {}, skipped: true },
      feed?.configured && typeof feed.stateReadiness === 'function'
        ? cachedRead('intel', intelKeptMs, () => feed.stateReadiness(), { waitMs: intelWaitMs }).then(value => ({ value }), error => ({ error: failed(error) })) : { value: null, skipped: true },
      // Opt-outs told to Instantly's blocklist (optouts.mjs): null before its migration or when it cannot be read.
      typeof optOuts?.summary === 'function' ? optOuts.summary().catch(() => null) : null,
    ]);
    const mailboxes = mailboxesState(mailboxRead.value ?? [], { now: now(), warmupDays: number(warmupDays, defaultWarmupDays, 0, 60) });
    const figures = campaignRead.value ?? {};
    const launches = (base.launches ?? []).map(launch => ({ ...launch, campaigns: Object.fromEntries(Object.entries(launch.campaigns ?? {}).map(([segment, campaign]) => {
      const live = figures[campaign.id];
      return [segment, { ...campaign, ...(live ? { live: { ...live, words: campaignStatusWords[live.status] ?? 'Unknown' } } : {}) }];
    })) }));
    const states = Object.entries(stateNames).filter(([code]) => isState(code)).map(([code, name]) => ({ code, name }));
    return { ...base, launches, services: { ...services, controls: controls(), warmupDays: number(warmupDays, defaultWarmupDays, 0, 60), optOuts: optOutRead ?? null }, states,
      mailboxes: { ...mailboxes, ...(mailboxRead.error ? { error: mailboxRead.error } : {}) },
      reads: { instantly: campaignRead.error ?? (campaignRead.skipped ? 'not_configured' : 'ok'), mailboxes: mailboxRead.error ?? (mailboxRead.skipped ? 'not_configured' : 'ok'),
        intel: intelRead.error ?? (intelRead.skipped ? 'not_configured' : 'ok'), intelCheckedAt: intelRead.value?.checkedAt ?? null },
      board: stateBoard({ states, launches, intel: intelRead.value ?? null, services: { ...services, enabled: base.enabled !== false }, mailboxes }) };
  }

  // The owner pauses or resumes one campaign of a launched state: the database checks the owner, the launch and the campaign and records
  // it, then Instantly is asked. A draft campaign is never started here.
  async function campaignAction(token, id, campaign, action) {
    if (!controls()) throw fail('Apply the state launch controls migration first.', 'not_declared');
    if (!instantly?.configured) throw fail('The Hub cannot reach Instantly: set INSTANTLY_API_KEY in Railway.', 'instantly_not_configured');
    const checked = await store.campaign(token, id, campaign, action);
    if (action === 'pause') await instantly.pause(checked.campaign);
    else await instantly.activate(checked.campaign);
    kept.delete('analytics');
    return checked;
  }

  // ---- The county report for a "yes" while the Hub answers replies itself (the AI team not answering). ----
  // Whether a report Intel could not send can be asked for again: its claim given back, and the Marketing Manager's task queue.
  const canRetryReports = () => has(outreachGuardsFeature) && typeof store.reportRelease === 'function' && typeof store.enqueueReport === 'function';
  // The county as the emails name it (places.mjs placeFor); an Alaska county-equivalent, which needs Intel's name, by its own word.
  const placeWords = target => placeFor({ county: target.county, countyFips: target.countyFips, state: target.state }) ?? String(target.county ?? '').trim();
  const whoFor = (target, email) => `${target.personName ?? email} (${target.name}${placeWords(target) ? `, ${placeWords(target)}` : ''})`;

  /**
   * Asks Intel for the report of a target whose claim the caller holds, and tells the owner. A report Intel could not send for a
   * reason that can pass (unreachable, failing, at a limit) is asked for again by the Marketing Manager's `outreach.report` task, 15
   * minutes, an hour and two hours later, before the owner is told; one that can't go (an address that opted out, a county Intel has
   * no data for) is said as such, never "send it from Intel" (review of the free reports, December 15, 2026). `tries` is this try's
   * number, the webhook's own the first. Answers { recorded } and, for a try to come, `retryAt`.
   */
  async function targetReport({ target, email, campaignWords, where, key, tries = 1, task = null, signal }) {
    const who = whoFor(target, email);
    const place = placeWords(target) || 'county';
    const segmentUtm = utmCampaigns(target.state)[target.segment] ?? `${target.state.toLowerCase()}-starter`;
    const report = await sendCountyReport({ state: target.state, countyFips: target.countyFips, email, utmCampaign: segmentUtm, fetchImpl, signal, feed });
    // A report that was not sent gives its claim back, so a later try or "yes" asks Intel again (it was dropped without a word). One
    // Intel may have sent (it didn't answer in time) keeps it: a later "yes" would send a second report.
    if (!report.sent && !report.uncertain && has(outreachGuardsFeature) && typeof store.reportRelease === 'function') await store.reportRelease(target.id).catch(() => {});
    if (report.sent) {
      await tell({ severity: 'info', attention: 'update', subject: `${who} asked for the county report: sent`,
        body: tries > 1 ? `Intel emailed ${who} the free ${place} report they asked for, on a later try. A short thank-you in ${where} is welcome.`
          : `${who} replied yes in ${campaignWords}. Intel emailed the free ${place} report. A short thank-you in ${where} is welcome.`,
        dedupeKey: tries > 1 ? `state-launch:report:${target.id}:sent` : `state-launch:report:${target.id}` }, task);
      return { recorded: 'report_sent' };
    }
    if (report.uncertain) {
      await tell({ severity: 'warning', attention: 'now', subject: `${who} asked for the county report`,
        body: `${who} replied yes. Intel didn't answer in time, so the ${place} report may already be on its way. Check in Intel before sending it again, and answer in ${where}.`,
        dedupeKey: tries > 1 ? `state-launch:report:${target.id}:unconfirmed` : `state-launch:report:${target.id}` }, task);
      return { recorded: 'report_unconfirmed' };
    }
    const problem = reportProblem(report.why);
    if (problem.retry && tries <= reportRetryMinutes.length && canRetryReports()) {
      const retryAt = new Date(now() + reportRetryMinutes[tries - 1] * 60_000);
      if (task) return { recorded: 'report_retrying', retryAt };
      const payload = { targetId: target.id, email, state: target.state, countyFips: target.countyFips, county: target.county ?? null, segment: target.segment ?? null,
        name: target.name ?? null, personName: target.personName ?? null, campaignWords, where };
      // Null is the same reply's try already queued (Instantly delivered it twice); a failure to queue is undefined.
      const queued = await store.enqueueReport(`outreach:report:${target.id}:${key}`.slice(0, 200), payload, retryAt).catch(() => undefined);
      if (queued !== undefined) {
        await tell({ severity: 'info', attention: 'update', subject: `${who} asked for the county report`,
          body: `${who} replied yes in ${campaignWords}. Intel couldn't send the ${place} report just now, so the Hub asks again over the next few hours and tells you only if it still can't. A short thank-you in ${where} is welcome.`,
          dedupeKey: `state-launch:report:${target.id}` }, task);
        return { recorded: 'report_retrying' };
      }
    }
    await tell({ severity: 'warning', attention: 'now', subject: `${who} asked for the county report`,
      body: problem.retry
        ? `${who} replied yes, but ${problem.words}${tries > 1 ? ', also when asked again over a few hours' : ''}. Send it from Intel and answer in ${where}.`
        : `${who} replied yes, but ${problem.words}, so no report was sent. Answer in ${where}.`,
      dedupeKey: tries > 1 ? `state-launch:report:${target.id}:failed` : `state-launch:report:${target.id}` }, task);
    return { recorded: problem.retry ? 'report_failed' : problem.reason };
  }

  /**
   * The Marketing Manager's `outreach.report` task: one more try at a report Intel could not send. An address put on the
   * do-not-contact list since, or a report that went another way, is left alone.
   */
  async function reportRetry(task, { signal } = {}) {
    const p = task?.payload ?? {};
    const email = String(p.email ?? '').toLowerCase();
    if (!/^[0-9a-f-]{36}$/.test(String(p.targetId ?? '')) || !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email) || !/^[A-Z]{2}$/.test(String(p.state ?? ''))
      || !/^\d{5}$/.test(String(p.countyFips ?? ''))) return { result: { outcome: 'skipped', reason: 'invalid_payload' } };
    if (has(outreachGuardsFeature) && typeof store.emailStopped === 'function') {
      const stopped = await store.emailStopped(email);
      if (stopped) return { result: { outcome: 'skipped', reason: String(stopped).slice(0, 60) } };
    }
    if (!(await store.reportClaim(p.targetId))) return { result: { outcome: 'skipped', reason: 'already_sent' } };
    const target = { id: p.targetId, state: p.state, countyFips: p.countyFips, county: p.county ?? null, segment: p.segment ?? null, name: String(p.name ?? 'their facility'),
      personName: p.personName ?? null };
    const done = await targetReport({ target, email, campaignWords: String(p.campaignWords ?? 'an Instantly campaign'), where: String(p.where ?? "Instantly's Unibox"),
      tries: (task.attempts ?? 1) + 1, task, signal });
    return done.retryAt ? { status: 'queued', retryAt: done.retryAt, result: { outcome: done.recorded } } : { result: { outcome: done.recorded } };
  }

  // ---- Instantly's webhook (POST /api/growth/instantly). ----
  async function event(raw, headers, { signal } = {}) {
    if (!declared()) throw fail('State launches are not available yet.', 'not_declared');
    if (!webhookKey) throw fail('The Instantly webhook is not configured.', 'not_configured');
    if (!keyMatches(headers?.[webhookHeader], webhookKey)) throw fail('Invalid webhook key.', 'unauthorized');
    let body;
    try { body = JSON.parse(raw); } catch { throw fail('Invalid event.', 'invalid'); }
    const item = readEvent(body);
    if (!item) return { accepted: 0 };
    if (item.kind === 'opted_out' || (item.kind === 'reply' && item.answer === 'no')) { await store.event(item.campaign, item.email, 'opted_out'); return { accepted: 1, recorded: 'opted_out' }; }
    if (item.kind === 'bounced') { await store.event(item.campaign, item.email, 'bounced'); return { accepted: 1, recorded: 'bounced' }; }
    // An automatic reply (out of office, has left) changes nothing: Instantly keeps or stops the lead itself.
    if (item.kind === 'reply' && item.answer === 'auto') return { accepted: 1, recorded: 'auto_reply' };
    const answer = await store.event(item.campaign, item.email, 'replied');
    // With the AI team answering, a reply becomes the Sales Executive's task (the report for a "yes" included), and the owner hears
    // from it only when the answer is his; a lead marked interested is the same reply again.
    if (replies.on()) {
      if (item.kind !== 'reply') return { accepted: 1, recorded: 'interested' };
      return { accepted: 1, recorded: (await replies.received(item, body)) ? 'answering' : 'reply' };
    }
    const target = answer?.target ?? null;
    // A lead marked interested: recorded. The reply that made the lead interested has already told the owner (and the owner marking a
    // lead himself needs no email about it).
    if (item.kind === 'interested') return { accepted: 1, recorded: 'interested' };
    const campaignWords = item.campaignName ? `the ${item.campaignName} campaign` : 'an Instantly campaign';
    const where = item.unibox ? `Instantly's Unibox: ${item.unibox}` : "Instantly's Unibox (https://app.instantly.ai/app/unibox)";
    const key = replyKey(item);
    // A campaign built by hand (Pennsylvania's) or a lead added in Instantly by hand: the Hub has no facility for it, but every reply a
    // person must answer still reaches the owner, and a "yes" gets its report from that campaign's own Instantly workflow.
    if (!target) {
      const yes = item.kind === 'reply' && item.answer === 'yes';
      await tell({ severity: 'info', attention: yes ? 'update' : 'now',
        subject: yes ? `${item.email} replied yes to the county report` : `Reply from ${item.email}`,
        body: yes ? `${item.email} replied yes in ${campaignWords}. That campaign's own Instantly workflow ("County report on \"yes\" reply") asks Intel to email the free county report; check the workflow's run in Instantly if the report should be confirmed. A short thank-you in ${where} is welcome.`
          : `${item.email} replied in ${campaignWords}. Answer in ${where}. The Hub reminds you every half hour while it waits for an answer.`,
        dedupeKey: `instantly:reply:${key}` });
      return { accepted: 1, recorded: yes ? 'reply_yes' : 'reply' };
    }
    const who = whoFor(target, item.email);
    // Only a bare yes sends the report on file: "yes, but for Franklin County" goes to the owner like any reply (Codex on #333).
    if (item.kind === 'reply' && item.answer === 'yes' && item.plainYes && !target.reportSent) {
      if (!(await store.reportClaim(target.id))) return { accepted: 1, recorded: 'reply' };
      const done = await targetReport({ target, email: item.email, campaignWords, where, key, signal });
      return { accepted: 1, recorded: done.recorded };
    }
    // A second "yes" after the report went is already answered; anything else waits for the owner. Each reply is its own alert, so a
    // question asked after the owner's first answer is not lost. The reply's words stay in Instantly (agents/notify.mjs).
    if (item.kind === 'reply' && item.answer === 'yes' && item.plainYes) return { accepted: 1, recorded: 'reply' };
    await tell({ severity: 'info', attention: 'now', subject: `Reply from ${who}`,
      body: `${who} replied in ${campaignWords}. Answer in ${where}. The Hub reminds you every half hour while it waits for an answer.`,
      dedupeKey: `state-launch:reply:${key}` });
    return { accepted: 1, recorded: 'reply' };
  }

  return {
    declared, readiness, webhookKey, replies, reportRetry,
    useNotifier(value) { notifier = value ?? null; },
    run, event,
    controls,
    list: async token => board(await store.list(token)),
    // The end-of-day summary's picture (store.picture). Null before its migration.
    picture: async () => (typeof store.picture === 'function' ? store.picture() : null),
    campaign: (token, id, campaign, action) => campaignAction(token, id, campaign, action),
    detail: (token, id) => store.detail(token, id),
    request: (token, state) => { if (!isState(state)) throw fail('Choose a state by its two-letter code', 'state'); return store.request(token, state); },
    approve: (token, id) => store.approve(token, id),
    more: (token, id) => store.more(token, id),
    // "Find people with Instantly": the facilities Hunter could not place, looked up again in Instantly's people search.
    lookUp: (token, id) => { if (!people()) throw fail('Instantly\'s people search is off: apply its migration, set INSTANTLY_API_KEY and a monthly limit above 0.', 'not_declared'); return store.lookUp(token, id); },
    websites: (token, id) => { if (typeof store.websites !== 'function') throw fail('Apply the website-pass database migration first.', 'not_declared'); return store.websites(token, id); },
    cancel: (token, id) => store.cancel(token, id),
  };
}

/** The Marketing Manager's `outreach.launch` task, registered once the database declares the feature. */
export function launchHandlers({ launches, notifier = null, store = null, model = null, guides = null, customerTextToAi = false }) {
  if (!launches?.declared?.()) return {};
  launches.useNotifier(notifier);
  return {
    'outreach.launch': (task, { signal } = {}) => launches.run(task, { signal }),
    // One more try at a county report Intel could not send for a "yes" (targetReport).
    'outreach.report': (task, { signal } = {}) => launches.reportRetry(task, { signal }),
    // The Sales Executive's answers to Instantly replies, once the database declares them (20261128200000_instantly_replies.sql).
    ...(launches.replies?.declared?.() && typeof store?.proposeAction === 'function'
      ? { 'outreach.reply': launches.replies.handler({ agents: store, notifier, model, guides, customerTextToAi }) } : {}),
  };
}

/**
 * Carries out an approved answer to an Instantly reply (replies.mjs). One approved automatically is sent only while the Sales Executive
 * still has replies handed over, read just before it goes (review of November 29, 2026, AI team runtime 1): pausing it, moving it off
 * Act or taking the kind back used to leave answers already queued to go out. `store` is the agents store (agent_action_trusted).
 */
export function launchExecutors({ launches, store = null }) {
  if (!launches?.declared?.() || !launches.replies?.declared?.()) return {};
  return {
    'outreach.reply': async execution => {
      if (execution?.autoApproved === true
        && !(typeof store?.actionTrusted === 'function' && await store.actionTrusted(execution.id, execution.execution ?? null) === true)) {
        throw Object.assign(new Error('The answer now waits for the owner\'s approval.'), { code: 'approval_required' });
      }
      return launches.replies.replyExecutor(execution);
    },
  };
}
