/**
 * Websites for the LinkedIn company lists, without making anyone a prospect (owner decision 2026-12-05; supabase/migrations/
 * 20261205150000_growth_audience.sql, docs/CUSTOMER_GROWTH.md "Websites for the LinkedIn company lists").
 *
 * `growth.audience` runs every 30 minutes while Settings → Customer growth → "Confirm websites for the LinkedIn company lists" is on:
 *
 * 1. It reads Intel's company directory (company_directory in the signed feed), every state of every market, a complete read a week, at
 *    most eight pages a run. Intel sends only records whose source allows advertising use, never a family-home program or a withheld name.
 * 2. It looks up the next providers' own websites within the owner's daily and monthly numbers: each market's first 100 look-ups come
 *    first (the pilots), then the markets in the owner's order; a market whose look-ups confirm less than half the expected share after
 *    its pilot stops (`audienceYieldFloors`) unless the owner keeps it. A look-up is the roster's own: a Brave search by name and place,
 *    the contact finder on the chosen site (which checks for the provider's CMS telephone number), a search by that number, then Hunter's
 *    company search within its monthly number. A nursing home chain is looked up once, by its operator's name, and its site is confirmed
 *    by the operator's name and a state where the chain runs a facility; every facility of the chain then shares it.
 * 3. What it confirms is kept in private.growth_audience_targets only. It never creates a growth organization, opportunity, contact or
 *    message (the contract migration checks the functions it calls name none of them), so nobody it finds is emailed. The page addresses
 *    the contact finder reads are dropped. Nothing is uploaded to LinkedIn: the owner downloads the lists from Growth.
 */
import { live } from '../live.mjs';
import { marketedNow, markets } from '../agents/marketing.mjs';
import { chooseChainSite, chooseSite, confirmsChainSite, confirmsSite, domainChoice, pageNamesAgency, pageNamesChain, phoneCandidates,
  phoneQuery, resolutionQuery, rosterStates, searchName, stateNames } from './roster.mjs';
import { morePaths } from './site-search.mjs';

export const growthAudienceFeature = 'platform.agents.growth-audience.v1';
export const hasGrowthAudience = features => (features instanceof Set ? features.has(growthAudienceFeature)
  : Array.isArray(features) && features.includes(growthAudienceFeature));
export const audienceMarkets = Object.freeze(['home_health', 'hospice', 'skilled_nursing', 'personal_care', 'assisted_living']);
/** Look-ups per market before its yield decides whether it continues. */
export const audiencePilotSize = 100;
/**
 * Half the share of look-ups each market was expected to confirm (the $100 plan's gate, 2026-12-05): home health 15% list companies per
 * look-up at 0.80 of confirmed sites, hospice 7% at 0.54, nursing home chains 30%, assisted living 20%. Below it after the pilot, the
 * market stops unless the owner keeps it (Settings → Customer growth → Keep looking up a market with a low yield).
 */
export const audienceYieldFloors = Object.freeze({ home_health: 0.19, hospice: 0.13, skilled_nursing: 0.30, assisted_living: 0.20, personal_care: 0.20 });
/** Look-ups per run: 10 every 30 minutes is at most 480 a day, above the daily setting's 400. */
export const audienceLookupsPerRun = 10;
export const audiencePagesPerRun = 8;
export const audiencePageSize = 500;
export const audienceRefreshMs = 7 * 86_400_000;
/** Every state the directory is read for: the list builder needs every provider's name as evidence, wherever look-ups are spent. */
export const audienceDirectoryStates = Object.freeze(Object.keys(stateNames).sort());

const pause = (ms, signal) => (ms > 0 ? new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener?.('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
}) : Promise.resolve());

/** The owner's markets setting as distinct market names, in the owner's order. */
export function audienceMarketList(value) {
  const list = Array.isArray(value) ? value : [];
  return [...new Set(list.map(item => String(item ?? '').trim()).filter(item => audienceMarkets.includes(item)))];
}

/** How a market stands: its finished look-ups, the share confirmed, and whether its yield holds it back. */
export function marketStanding(stats, market, keep = []) {
  const looked = Number.isInteger(stats?.looked) ? stats.looked : 0;
  const confirmed = Number.isInteger(stats?.confirmed) ? stats.confirmed : 0;
  const rate = looked ? confirmed / looked : null;
  const floor = audienceYieldFloors[market] ?? 0;
  return { looked, confirmed, rate, floor, held: looked >= audiencePilotSize && rate < floor && !keep.includes(market) };
}

/**
 * The market to look up next: any market still in its pilot first (the one with the fewest look-ups, ties in the owner's order), then the
 * first market in the owner's order its yield does not hold back. `exhausted` are the markets with nothing left to hand out this run.
 */
export function pickMarket({ order, stats = {}, keep = [], exhausted = new Set() }) {
  const open = order.filter(market => !exhausted.has(market));
  const standing = new Map(open.map(market => [market, marketStanding(stats[market], market, keep)]));
  const piloting = open.filter(market => standing.get(market).looked < audiencePilotSize);
  if (piloting.length) return piloting.reduce((best, market) => (standing.get(market).looked < standing.get(best).looked ? market : best));
  return open.find(market => !standing.get(market).held) ?? null;
}

/** A directory item as private.growth_audience_save_page saves it. */
export const audienceRow = item => ({ key: item.key, market: item.market, source: item.source, name: item.name, operator: item.operator ?? null,
  chain_id: item.chain_id ?? null, category: item.category ?? '', city: item.city ?? null, state: item.state, zip: item.zip ?? null,
  phone: item.phone ?? null, ccn: item.ccn ?? null, license_number: item.license_number ?? null, source_issues: item.source_issues ?? [],
  as_of: item.as_of ?? null, use: item.use });

/** The provider (or, for a chain's look-up, the chain) as the roster's search and confirmation read it. */
export function audienceSubject(target) {
  const chain = target?.chainLookup === true && Boolean(target?.operator);
  return { chain, name: chain ? target.operator : target?.name, city: chain ? null : target?.city ?? null, state: target?.state,
    setting: target?.market, facts: { phone: target?.phone ?? null }, chainStates: Array.isArray(target?.chainStates) ? target.chainStates : [] };
}

export function audienceHandlers({ growth, features = null, marketed = null, notifier = null }) {
  if (!growth || !hasGrowthAudience(features) || typeof growth.store?.audienceNext !== 'function') return {};
  const settings = () => growth.audience ?? {};

  async function audience(task, { signal, now = () => new Date(), clock = Date.now } = {}) {
    const config = settings();
    if (live(config.enabled) !== true) return { result: { skipped: 'off' } };
    if (task.agent?.autonomy === 'observe') return { result: { skipped: 'observe_only' } };
    if (!markets(await marketedNow(marketed), 'caremetric-intel')) return { result: { skipped: 'not_marketed' } };
    const feed = config.feed;
    if (!feed?.configured) return { result: { skipped: 'feed_not_configured' } };
    const order = audienceMarketList(live(config.markets));
    const states = rosterStates(live(config.states));
    const keep = audienceMarketList(live(config.keepLowYield));
    const daily = Number.isInteger(live(config.daily)) ? live(config.daily) : 100;
    const monthly = Number.isInteger(live(config.monthly)) ? live(config.monthly) : 3000;
    const hunterMonthly = Number.isInteger(live(config.hunterMonthly)) ? live(config.hunterMonthly) : 0;
    const started = clock(), budgetMs = Number(config.budgetMs) || 300_000, spent = () => clock() - started >= budgetMs;

    // 1. The directory: the owner's markets first, then the rest, each read again a week after its last complete read.
    const state = await growth.store.audienceState();
    const read = {};
    let pages = 0, stopped = null;
    for (const market of [...order, ...audienceMarkets.filter(item => !order.includes(item))]) {
      const sync = state?.sync?.[market] ?? {};
      const fresh = sync.complete && sync.syncedAt && Date.parse(sync.syncedAt) > now().getTime() - audienceRefreshMs;
      if (fresh) continue;
      let restart = Boolean(sync.complete) || !sync.cursor, cursor = restart ? null : sync.cursor;
      while (pages < audiencePagesPerRun) {
        signal?.throwIfAborted(); if (spent()) { stopped = 'time'; break; }
        if (pages) await pause(Number(feed.paceMs) || 0, signal);
        let answer;
        try { answer = await feed.companyDirectory({ market, states: audienceDirectoryStates, cursor, limit: audiencePageSize, signal }); }
        catch (error) {
          if (signal?.aborted) throw error;
          // A cursor Intel no longer accepts is read again from the first page next time; anything else is tried again next run.
          if (!error?.transient && cursor) await growth.store.audienceSavePage(market, [], { cursor: '', complete: false, restart: true });
          stopped = error?.code ?? 'feed_unavailable';
          break;
        }
        const rows = answer.items.filter(item => item.market === market && item.use === 'permitted').map(audienceRow);
        await growth.store.audienceSavePage(market, rows, { cursor: answer.next_cursor ?? '', complete: !answer.next_cursor, restart,
          summary: restart ? answer.summary ?? null : null });
        pages++; read[market] = (read[market] ?? 0) + 1;
        restart = false; cursor = answer.next_cursor;
        if (!cursor) break;
      }
      if (stopped || pages >= audiencePagesPerRun) break;
    }

    // 2. The look-ups. Without a way to search nothing is claimed, so nothing waits an hour for nothing.
    const counts = { looked: 0, confirmed: 0, unresolved: 0, chainFacilities: 0, byPhone: 0, byHunter: 0 };
    let capped = null;
    const fresh = await growth.store.audienceState();
    const stats = structuredClone(fresh?.markets ?? {});
    let hunterLeft = Math.max(hunterMonthly - (Number(fresh?.usage?.hunterMonth) || 0), 0);
    const searching = growth.research?.configured || (growth.sites?.configured && hunterLeft > 0);
    if (order.length && searching && growth.contacts?.configured && daily > 0 && monthly > 0) {
      const exhausted = new Set();
      for (let n = 0; n < audienceLookupsPerRun; n++) {
        signal?.throwIfAborted(); if (spent()) { stopped = stopped ?? 'time'; break; }
        const market = pickMarket({ order, stats, keep, exhausted });
        if (!market) break;
        const answer = await growth.store.audienceNext(market, states, 1, daily, monthly);
        if (answer?.capped) { capped = answer.capped; break; }
        const [target] = answer?.targets ?? [];
        if (!target) { exhausted.add(market); n--; continue; }
        counts.looked++;
        const outcome = await lookUp(target, { signal, hunterLeft });
        if (outcome.hunter) hunterLeft = Math.max(hunterLeft - 1, 0);
        const entry = stats[market] ?? (stats[market] = { looked: 0, confirmed: 0 });
        if (outcome.confirmed) {
          counts.confirmed++; counts.chainFacilities += outcome.chain ?? 0;
          if (outcome.foundBy === 'phone_search') counts.byPhone++;
          if (outcome.foundBy === 'hunter') counts.byHunter++;
          entry.looked = (entry.looked ?? 0) + 1; entry.confirmed = (entry.confirmed ?? 0) + 1;
        } else {
          counts.unresolved++;
          if (outcome.reason !== 'retry') entry.looked = (entry.looked ?? 0) + 1;
        }
        if (outcome.retry) { stopped = stopped ?? 'search_unavailable'; break; }
        await pause(Number(growth.research?.configured ? growth.research.paceMs : growth.sites?.paceMs) || 0, signal);
      }
    }

    // A market its yield now holds back is said once, so the owner can keep it or let the money go elsewhere.
    const held = order.filter(market => marketStanding(stats[market], market, keep).held);
    for (const market of held) {
      const standing = marketStanding(stats[market], market, keep);
      await notifier?.send?.({ severity: 'info', attention: 'update', subject: `LinkedIn list look-ups stopped for ${market.replace('_', ' ')}`,
        body: `${standing.confirmed} of ${standing.looked} look-ups confirmed a website (${Math.round(standing.rate * 100)}%), under the ${Math.round(standing.floor * 100)}% this market needs to reach 300 companies within the budget. Look-ups go to the other markets. To keep going anyway, add ${market} to Settings → Customer growth → Keep looking up a market with a low yield.`,
        dedupeKey: `growth:audience:held:${market}`, agentKey: task.agentKey, taskId: task.id }).catch(() => {});
    }
    const { chainFacilities, byPhone, byHunter, ...rest } = counts;
    return { result: { ...(pages ? { read } : {}), ...rest, ...(chainFacilities ? { chainFacilities } : {}), ...(byPhone ? { byPhone } : {}),
      ...(byHunter ? { byHunter } : {}), ...(held.length ? { held } : {}), ...(capped ? { capped } : {}), ...(stopped ? { stopped } : {}),
      ...(!searching ? { search: 'not_configured' } : {}) } };
  }

  /**
   * One provider (or one chain): the roster's look-up, recorded in the audience's own table only. `searched` tells the database a paid
   * search was made (Brave or Hunter), so the owner's numbers count it.
   */
  async function lookUp(target, { signal, hunterLeft }) {
    const subject = audienceSubject(target);
    const judge = html => (subject.chain ? pageNamesChain(subject, html) : pageNamesAgency(subject, html));
    const confirm = (read, choice) => (subject.chain ? confirmsChainSite(subject, read, choice) : confirmsSite(subject, read, choice))
      ?? (read?.judged === 'name' ? 'name' : null);
    const read = domain => growth.contacts.find(domain, { signal, phone: subject.facts.phone, judge, morePaths });
    let rows = null, braveSearched = false;
    if (growth.research?.configured) {
      try { rows = await growth.research.search('caremetric-intel', { query: resolutionQuery(subject), count: 10, signal }); braveSearched = true; }
      catch (error) { if (signal?.aborted) throw error; }
    }
    let choice = rows ? (subject.chain ? chooseChainSite(subject, rows) : chooseSite(subject, rows)) : null;
    let confirmation = null, foundBy = null, reason = choice ? 'not_confirmed' : 'no_site';
    const tried = new Set();
    if (choice) {
      tried.add(choice.domain);
      let found;
      try { found = await read(choice.domain); }
      catch (error) { if (signal?.aborted) throw error; return record(target, { outcome: 'unresolved', reason: 'retry', searched: braveSearched }); }
      confirmation = confirm(found, choice);
      if (confirmation) foundBy = 'search';
    }
    // A search by the facility's CMS telephone number, accepted only when the site shows that number. A chain's look-up skips it: the
    // number is one facility's, and the chain's own site rarely lists it.
    const phone = subject.chain ? null : phoneQuery(subject);
    if (!confirmation && phone && rows) {
      let phoneRows = [];
      try { await pause(Number(growth.research.paceMs) || 0, signal); phoneRows = await growth.research.search('caremetric-intel', { query: phone, count: 10, signal }); }
      catch (error) { if (signal?.aborted) throw error; }
      for (const candidate of phoneCandidates(subject, phoneRows, tried)) {
        tried.add(candidate.domain);
        let found;
        try { found = await read(candidate.domain); } catch (error) { if (signal?.aborted) throw error; continue; }
        if (found?.phoneSeen === true) { choice = candidate; confirmation = 'phone'; foundBy = 'phone_search'; break; }
      }
    }
    let hunter = null;
    if (!confirmation && hunterLeft > 0 && growth.sites?.configured) {
      try { if (rows) await pause(Number(growth.sites.paceMs) || 0, signal); hunter = await growth.sites.find({ name: searchName(subject.name) || subject.name, signal }); }
      catch (error) { if (signal?.aborted) throw error; hunter = { result: 'error' }; }
      const hunted = hunter?.result === 'found' ? domainChoice(subject, hunter.domain) : null;
      if (hunted && !tried.has(hunted.domain)) {
        tried.add(hunted.domain);
        let found = null;
        try { found = await read(hunted.domain); } catch (error) { if (signal?.aborted) throw error; }
        const confirmed = found ? confirm(found, hunted) : null;
        if (confirmed) { choice = hunted; confirmation = confirmed; foundBy = 'hunter'; } else reason = 'not_confirmed';
      }
    }
    const hunterAsked = hunter?.result === 'found' || hunter?.result === 'not_found';
    const searched = braveSearched || hunterAsked;
    // Neither search could answer: the provider is tried again in an hour and the run stops, so a broken key spends nothing.
    if (!confirmation && rows === null && !hunterAsked) return { ...(await record(target, { outcome: 'unresolved', reason: 'retry', searched, hunter: hunterAsked })), retry: true };
    if (!confirmation) return record(target, { outcome: 'unresolved', reason, searched, hunter: hunterAsked });
    return record(target, { outcome: 'confirmed', domain: choice.domain, confirmation, foundBy, searched, hunter: hunterAsked });
  }

  async function record(target, data) {
    let answer;
    try { answer = await growth.store.audienceResolved(target.key, data); }
    catch (error) {
      if (error?.code !== '22023' || data.outcome !== 'confirmed') throw error;
      answer = await growth.store.audienceResolved(target.key, { outcome: 'unresolved', reason: 'invalid_site', searched: data.searched, hunter: data.hunter });
    }
    return { confirmed: answer?.confirmed === true, chain: answer?.chain ?? 0, reason: answer?.reason ?? data.reason ?? null,
      foundBy: answer?.confirmed === true ? data.foundBy : null, hunter: data.hunter === true };
  }

  return { 'growth.audience': audience };
}
