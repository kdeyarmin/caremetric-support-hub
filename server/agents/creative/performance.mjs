/**
 * How creative did, decided by the numbers only. Pure and deterministic, so the weekly refresh and report can be tested without a
 * platform.
 *
 * Results are joined to assets by utm_content: every asset's landing address carries utm_content=<its id>, so an ad whose link carries it
 * is that asset's ad, and a website lead whose utm_content is it came from that asset.
 *
 * Fatigue (`fatigue`): an asset is tired when at least two of three signals agree, week over week, once it has had 1,000 impressions in
 * each week: its click-through rate fell by 20% or more, people saw it more than 3 times on average, or its cost per thousand impressions
 * rose by 20% or more. A tired asset is proposed for retirement; a winner (the best click-through rate of its product and platform, not
 * tired, with 1,000 impressions) gets new variants.
 *
 * Learnings (`learningsFrom`): for each product and platform, each hook, layout, format and video length is compared with the
 * product-and-platform average click-through rate and lead rate. 15% better is a win, 15% worse a loss, anything else neutral; a pattern
 * needs 1,000 impressions before it is judged.
 *
 * Intel results by intended market and campaign (#368): an Intel asset's market is the one the owner recorded on it (`videoScope`, all
 * five markets or exactly one), never one read from an ad's name, copy or address; an Intel asset with none recorded is `unknown`. A
 * campaign whose assets name two or more markets is `overlap`, and one with any Intel ad that names no asset is `unknown`, with that ad's
 * results counted apart and the reason given. Nothing is shared out between markets: an ad's results stay with its own asset or with the
 * campaign's unattributed totals.
 */
export const performanceVersion = 'creative-performance.1';
export const thresholds = Object.freeze({ minImpressions: 1000, ctrDrop: 0.2, frequency: 3, cpmRise: 0.2, learning: 0.15 });

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The asset id an ad's link carries in utm_content, or null. */
export function assetIdFromLink(link) {
  try {
    const value = new URL(String(link ?? '')).searchParams.get('utm_content');
    return value && uuid.test(value) ? value.toLowerCase() : null;
  } catch { return null; }
}

const empty = () => ({ impressions: 0, clicks: 0, spendCents: 0, results: 0, frequencyWeight: 0 });
const merge = (a, b) => ({ impressions: a.impressions + b.impressions, clicks: a.clicks + b.clicks, spendCents: a.spendCents + b.spendCents,
  results: a.results + b.results, frequencyWeight: a.frequencyWeight + b.frequencyWeight });
const add = (sum, row) => ({
  impressions: sum.impressions + (Number(row.impressions) || 0), clicks: sum.clicks + (Number(row.clicks) || 0), spendCents: sum.spendCents + (Number(row.spendCents) || 0),
  results: sum.results + (Number(row.results) || 0), frequencyWeight: sum.frequencyWeight + (Number(row.frequency) || 0) * (Number(row.impressions) || 0),
});
/** A week's totals with the rates the rules read: click-through rate, cost per thousand impressions and average frequency. */
export function rates(sum) {
  return { impressions: sum.impressions, clicks: sum.clicks, spendCents: sum.spendCents, results: sum.results,
    ctr: sum.impressions ? sum.clicks / sum.impressions : 0, cpmCents: sum.impressions ? Math.round((sum.spendCents / sum.impressions) * 1000) : 0,
    frequency: sum.impressions ? sum.frequencyWeight / sum.impressions : 0 };
}

/**
 * Where an ad leads. By default its copy's link, the one the daily ad review acts on. With `landingPages` a video ad's landing page counts
 * too (the clients read it apart, as `landingPage`, so the review still leaves video ads alone): the weekly report measures video ads; the
 * weekly refresh, which proposes retirements and starts new briefs, does not act on them.
 */
const destinationOf = (ad, landingPages) => {
  const link = typeof ad?.copy?.link === 'string' ? ad.copy.link : null;
  return link ?? (landingPages && typeof ad?.landingPage === 'string' ? ad.landingPage : null);
};

/**
 * Joins the ad platforms' two seven-day windows (social clients' adsOverview: ads with their copy and insights) to assets by utm_content.
 * `overviews` is [{ platform, overview }]. Returns Map(assetId -> { current, previous, ads, campaigns }), where `campaigns` names each
 * platform campaign (`platform:id`) an asset ran in.
 */
export function joinResults(overviews = [], { landingPages = false } = {}) {
  const byAsset = new Map();
  for (const { platform, overview } of overviews) {
    if (!overview) continue;
    const current = new Map((overview.current ?? []).map(row => [row.adId, row]));
    const previous = new Map((overview.previous ?? []).map(row => [row.adId, row]));
    for (const ad of overview.ads ?? []) {
      const id = assetIdFromLink(destinationOf(ad, landingPages));
      if (!id) continue;
      const entry = byAsset.get(id) ?? { current: empty(), previous: empty(), ads: 0, campaigns: new Set() };
      if (current.has(ad.id)) entry.current = add(entry.current, current.get(ad.id));
      if (previous.has(ad.id)) entry.previous = add(entry.previous, previous.get(ad.id));
      entry.ads += 1;
      if (ad.adsetId) entry.campaigns.add(`${platform}:${ad.adsetId}`);
      byAsset.set(id, entry);
    }
  }
  return new Map([...byAsset].map(([id, entry]) => [id, { current: rates(entry.current), previous: rates(entry.previous), ads: entry.ads, campaigns: [...entry.campaigns].sort() }]));
}

/** The five Intel markets, and all five at once, as the owner records them on a video (Creative → Add a finished video). */
export const intelMarkets = Object.freeze(['all_markets', 'home_health', 'hospice', 'skilled_nursing', 'personal_care', 'assisted_living']);
export const marketNames = Object.freeze({ all_markets: 'All five markets', home_health: 'Home health', hospice: 'Hospice', skilled_nursing: 'Skilled nursing',
  personal_care: 'Personal care homes', assisted_living: 'Assisted living', unknown: 'Market not recorded', overlap: 'More than one market' });
/** The market an asset was made for: null outside Intel, its recorded market, or `unknown` when none is recorded. Never inferred. */
export function intendedMarket(asset) {
  if (asset?.product !== 'caremetric-intel') return null;
  return intelMarkets.includes(asset.videoScope) ? asset.videoScope : 'unknown';
}

const intelHost = link => {
  try {
    const { protocol, hostname } = new URL(link);
    return protocol === 'https:' && (hostname === 'caremetricintel.com' || hostname.endsWith('.caremetricintel.com'));
  } catch { return false; }
};
const totals = sum => ({ impressions: sum.impressions, clicks: sum.clicks, spendCents: sum.spendCents, results: sum.results });

/**
 * One row per platform campaign (a Meta ad set, a LinkedIn campaign) with an Intel ad that had impressions or spend this week: its
 * assets' markets, its totals, and what of it names no asset. An ad is Intel's when it leads to its asset (an Intel asset) or, naming no
 * live asset, to caremetricintel.com; an ad whose destination could not be read is counted only in a campaign that is already Intel's.
 * Unattributed reasons: `no_asset_id` (its link carries no asset id), `asset_not_live` (it names an asset that is no longer approved or
 * live) and `no_link_read` (no destination could be read).
 */
export function campaignResults(overviews = [], assets = []) {
  const byId = new Map(assets.map(asset => [String(asset.id).toLowerCase(), asset]));
  const out = [];
  for (const { platform, overview } of overviews) {
    if (!overview) continue;
    const current = new Map((overview.current ?? []).map(row => [row.adId, row]));
    const sets = new Map((overview.adsets ?? []).map(set => [String(set.id), set]));
    const groups = new Map();
    for (const ad of overview.ads ?? []) {
      const week = current.get(ad.id);
      if (!week || !((Number(week.impressions) || 0) > 0 || (Number(week.spendCents) || 0) > 0)) continue;
      const id = String(ad.adsetId ?? '');
      groups.set(id, [...(groups.get(id) ?? []), { ad, week }]);
    }
    for (const [id, ads] of groups) {
      let intel = false;
      let attributed = empty();
      let attributedAds = 0;
      let unattributed = empty();
      let unread = empty();
      let unreadAds = 0;
      const markets = new Set();
      const assetIds = new Set();
      const reasons = {};
      const hosts = new Set();
      for (const { ad, week } of ads) {
        const link = destinationOf(ad, true);
        const assetId = assetIdFromLink(link);
        const asset = assetId ? byId.get(assetId) : null;
        if (asset && asset.product !== 'caremetric-intel') continue;
        if (!link) { unread = add(unread, week); unreadAds += 1; continue; }
        if (!asset && !intelHost(link)) continue;
        intel = true;
        hosts.add(new URL(link).hostname);
        if (asset) { attributed = add(attributed, week); attributedAds += 1; markets.add(intendedMarket(asset)); assetIds.add(asset.id); continue; }
        const reason = assetId ? 'asset_not_live' : 'no_asset_id';
        reasons[reason] = (reasons[reason] ?? 0) + 1;
        unattributed = add(unattributed, week);
      }
      if (!intel) continue;
      if (unreadAds) { reasons.no_link_read = unreadAds; unattributed = merge(unattributed, unread); }
      const unattributedAds = Object.values(reasons).reduce((sum, count) => sum + count, 0);
      const known = [...markets].filter(market => market !== 'unknown').sort((a, b) => intelMarkets.indexOf(a) - intelMarkets.indexOf(b));
      const market = known.length > 1 ? 'overlap' : known.length === 1 && !unattributedAds && !markets.has('unknown') ? known[0] : 'unknown';
      const set = sets.get(id);
      const name = String(set?.name ?? '') || `Campaign ${id}`;
      out.push({ platform, campaignId: id, name: set?.campaign && set.campaign !== name ? `${set.campaign}: ${name}` : name, market, markets: known,
        marketNotRecorded: markets.has('unknown'), assetIds: [...assetIds].sort(), ads: attributedAds + unattributedAds, ...rates(merge(attributed, unattributed)),
        attributed: { ads: attributedAds, ...totals(attributed) }, unattributed: { ads: unattributedAds, reasons, ...totals(unattributed) }, hosts: [...hosts].sort() });
    }
  }
  return out.sort((a, b) => b.spendCents - a.spendCents || b.impressions - a.impressions || a.platform.localeCompare(b.platform) || a.campaignId.localeCompare(b.campaignId));
}

/** Which fatigue signals an asset shows, and whether it is tired (two or more). */
export function fatigue(result, rules = thresholds) {
  const { current, previous } = result ?? {};
  if (!current || current.impressions < rules.minImpressions) return { fatigued: false, signals: [] };
  const compared = previous && previous.impressions >= rules.minImpressions;
  const signals = [];
  if (compared && previous.ctr > 0 && current.ctr <= previous.ctr * (1 - rules.ctrDrop)) signals.push('ctr_falling');
  if (current.frequency > rules.frequency) signals.push('frequency_high');
  if (compared && previous.cpmCents > 0 && current.cpmCents >= previous.cpmCents * (1 + rules.cpmRise)) signals.push('cpm_rising');
  return { fatigued: signals.length >= 2, signals };
}

const signalWords = { ctr_falling: 'click-through rate fell 20% or more', frequency_high: 'seen more than 3 times per person', cpm_rising: 'cost per thousand impressions rose 20% or more' };
export const fatigueReason = signals => signals.map(signal => signalWords[signal] ?? signal).join(', ');

/** One scorecard row per asset: its week, its leads and trials (from utm_content), and whether it is tired. */
export function scorecard(assets = [], results = new Map(), leads = []) {
  const leadsBy = new Map(leads.map(row => [String(row.assetId).toLowerCase(), row]));
  return assets.map(asset => {
    const result = results.get(String(asset.id).toLowerCase()) ?? { current: rates(empty()), previous: rates(empty()), ads: 0, campaigns: [] };
    const lead = leadsBy.get(String(asset.id).toLowerCase());
    const tired = fatigue(result);
    return { id: asset.id, product: asset.product, platform: asset.platform, placement: asset.placement, kind: asset.kind, layout: asset.layout, hookType: asset.hookType,
      lengthKey: asset.lengthKey ?? null, headline: asset.headline ?? '', variantLabel: asset.variantLabel ?? '', market: intendedMarket(asset),
      campaigns: result.campaigns ?? [], ads: result.ads, ...result.current,
      previous: { ctr: result.previous.ctr, cpmCents: result.previous.cpmCents, impressions: result.previous.impressions },
      leads: Number(lead?.leads ?? 0), trials: Number(lead?.trials ?? 0), fatigued: tired.fatigued, signals: tired.signals };
  });
}

/**
 * Intel's week by intended market, from the scorecard's Intel rows (each asset under its own recorded market) and, under `unknown`, the
 * campaigns' Intel ads that name no asset. Only markets with an asset or such an ad are listed, in the order of `intelMarkets`, then
 * `unknown`. `overlapCampaigns` counts the campaigns whose assets name more than one market; their results stay with each asset's market.
 */
export function marketResults(rows = [], campaigns = []) {
  const byMarket = new Map();
  const entry = market => byMarket.get(market) ?? { market, assets: 0, ads: 0, unattributedAds: 0, impressions: 0, clicks: 0, spendCents: 0, results: 0, leads: 0, trials: 0 };
  for (const row of rows) {
    if (!row.market) continue;
    const sum = entry(row.market);
    sum.assets += 1; sum.ads += Number(row.ads) || 0; sum.impressions += row.impressions; sum.clicks += row.clicks; sum.spendCents += row.spendCents;
    sum.results += row.results; sum.leads += row.leads; sum.trials += row.trials;
    byMarket.set(row.market, sum);
  }
  for (const campaign of campaigns) {
    if (!campaign.unattributed?.ads) continue;
    const sum = entry('unknown');
    sum.unattributedAds += campaign.unattributed.ads; sum.impressions += campaign.unattributed.impressions; sum.clicks += campaign.unattributed.clicks;
    sum.spendCents += campaign.unattributed.spendCents; sum.results += campaign.unattributed.results;
    byMarket.set('unknown', sum);
  }
  const order = [...intelMarkets, 'unknown'];
  return { markets: [...byMarket.values()].sort((a, b) => order.indexOf(a.market) - order.indexOf(b.market)),
    overlapCampaigns: campaigns.filter(campaign => campaign.market === 'overlap').length };
}

/** What to do this week: retire the tired assets, and make new variants of up to two winners per product. */
export function refreshPlan(rows, rules = thresholds) {
  const retire = rows.filter(row => row.fatigued);
  const winners = [];
  for (const product of [...new Set(rows.map(row => row.product))]) {
    const ranked = rows.filter(row => row.product === product && !row.fatigued && row.impressions >= rules.minImpressions).sort((a, b) => b.ctr - a.ctr || b.leads - a.leads);
    winners.push(...ranked.slice(0, 2));
  }
  return { retire, winners };
}

const patterns = row => [['hook', row.hookType], ['layout', row.layout], ['format', row.placement], ...(row.kind === 'video' && row.lengthKey ? [['length', row.lengthKey]] : [])];

/** The learnings this week's rows support, one per product, platform and pattern. */
export function learningsFrom(rows, rules = thresholds) {
  const out = [];
  const groups = new Map();
  for (const row of rows) {
    const key = `${row.product}|${row.platform}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const [key, members] of groups) {
    const [product, platform] = key.split('|');
    const base = members.reduce((sum, row) => ({ impressions: sum.impressions + row.impressions, clicks: sum.clicks + row.clicks, leads: sum.leads + row.leads }), { impressions: 0, clicks: 0, leads: 0 });
    if (base.impressions < rules.minImpressions) continue;
    const baseCtr = base.clicks / base.impressions;
    const baseLeads = base.leads / base.impressions;
    const byPattern = new Map();
    for (const row of members) for (const [kind, value] of patterns(row)) {
      if (!value) continue;
      const id = `${kind}|${value}`;
      const sum = byPattern.get(id) ?? { kind, value, impressions: 0, clicks: 0, leads: 0, samples: 0 };
      sum.impressions += row.impressions; sum.clicks += row.clicks; sum.leads += row.leads; sum.samples += 1;
      byPattern.set(id, sum);
    }
    for (const sum of byPattern.values()) {
      if (sum.impressions < rules.minImpressions || sum.samples === members.length) continue;
      const ctr = sum.clicks / sum.impressions;
      const leadRate = sum.leads / sum.impressions;
      // Leads count when there are any; otherwise clicks decide.
      const score = base.leads > 0 ? ((leadRate / (baseLeads || Infinity)) - 1) * 0.6 + ((ctr / (baseCtr || Infinity)) - 1) * 0.4 : (ctr / (baseCtr || Infinity)) - 1;
      const verdict = score >= rules.learning ? 'win' : score <= -rules.learning ? 'lose' : 'neutral';
      out.push({ product, platform, kind: sum.kind, value: String(sum.value).slice(0, 120), verdict, samples: sum.samples, score: Number(score.toFixed(3)),
        evidence: { impressions: sum.impressions, clicks: sum.clicks, ctr: Number(ctr.toFixed(4)), leads: sum.leads, baselineCtr: Number(baseCtr.toFixed(4)) } });
    }
  }
  return out;
}
