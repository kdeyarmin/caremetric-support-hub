import { describe, expect, it, vi } from 'vitest';
import { audienceDirectoryStates, audienceHandlers, audienceMarketList, audienceMarkets, audiencePilotSize, audienceRow, audienceSubject,
  audienceYieldFloors, growthAudienceFeature, marketStanding, pickMarket } from './audience.mjs';
import { cohortMarkets } from './linkedin-cohorts.mjs';
import { audienceMarketNames } from '../hub-settings.mjs';
import { chooseChainSite, confirmsChainSite, confirmsSite, distinctiveWords, pageNamesChain, resolutionQuery } from './roster.mjs';

const allowed = new Set(['audienceState', 'audienceSavePage', 'audienceNext', 'audienceResolved']);
/** A store that refuses everything but the audience's own four functions: no organization, opportunity, contact or message is touched. */
function guardedStore(impl) {
  return new Proxy(impl, { get(target, key) {
    if (typeof key !== 'string' || key === 'then') return undefined;
    if (!allowed.has(key)) throw new Error(`the audience path called store.${key}`);
    return target[key];
  } });
}

const item = (n, extra = {}) => ({ key: `ccn:67${String(n).padStart(4, '0')}`, market: 'home_health', source: 'cms_provider_of_services',
  name: `Synthetic Agency ${n}`, operator: null, chain_id: null, category: 'Home health agency', city: 'Austin', state: 'TX', zip: '78701',
  county_fips: '48453', phone: '5125550100', ccn: `67${String(n).padStart(4, '0')}`, license_number: null, source_issues: [], as_of: '2026-09-30',
  use: 'permitted', ...extra });
const target = { key: 'ccn:670001', market: 'home_health', name: 'Lone Star Home Health', operator: null, chainId: null, chainLookup: false,
  city: 'Austin', state: 'TX', zip: '78701', phone: '5125550100', ccn: '670001', attempts: 1 };
const chainTarget = { key: 'ccn:455001', market: 'skilled_nursing', name: 'Maple Manor Nursing and Rehabilitation Center', operator: 'Evergreen Healthcare Group',
  chainId: '412', chainLookup: true, city: 'Dallas', state: 'TX', zip: '75201', phone: '2145550100', ccn: '455001', attempts: 1, chainStates: ['OK', 'TX'] };

function setup({ enabled = true, autonomy = 'act', features = new Set([growthAudienceFeature]), state = {}, targets = [target], next = null,
  search = async () => [{ domain: 'lonestarhh.example', url: 'https://lonestarhh.example/', name: 'Lone Star Home Health | Austin, TX', claim: 'Home health in Austin, Texas.' }],
  read = async () => ({ phoneSeen: true, site: { url: 'https://lonestarhh.example/', claim: 'Lone Star Home Health serves Austin, Texas.' }, email: 'info@lonestarhh.example' }),
  resolved = async (_key, data) => (data.outcome === 'confirmed' ? { confirmed: true, chain: 0 } : { confirmed: false, reason: data.reason }),
  hunter = null, hunterMonthly = 0, markets = ['home_health'], pages = [{ items: [item(1), item(2)], next_cursor: null, summary: { listed: 2, withheld: [], sources: [] } }],
  daily = 100, monthly = 3000, notifier = null, research = true } = {}) {
  const queue = [...targets];
  const impl = {
    audienceState: vi.fn(async () => ({ sync: {}, markets: {}, usage: { today: 0, month: 0, hunterMonth: 0 }, ...state })),
    audienceSavePage: vi.fn(async (_market, rows) => rows.length),
    audienceNext: vi.fn(next ?? (async () => ({ targets: queue.length ? [queue.shift()] : [] }))),
    audienceResolved: vi.fn(resolved),
  };
  const pageQueue = [...pages];
  const feed = { configured: true, paceMs: 0, companyDirectory: vi.fn(async ({ market }) => {
    const page = pageQueue.length ? pageQueue.shift() : { items: [], next_cursor: null, summary: null };
    return { ...page, items: page.items.filter(entry => entry.market === market) };
  }) };
  const growth = {
    store: guardedStore(impl),
    research: research ? { configured: true, paceMs: 0, search: vi.fn(search) } : { configured: false },
    sites: hunter ? { configured: true, paceMs: 0, find: vi.fn(hunter) } : { configured: false },
    contacts: { configured: true, find: vi.fn(read) },
    audience: { feed, enabled: () => enabled, markets: () => markets, states: () => [], daily: () => daily, monthly: () => monthly,
      hunterMonthly: () => hunterMonthly, keepLowYield: () => [] },
  };
  const handlers = audienceHandlers({ growth, features, marketed: ['caremetric-intel'], notifier });
  const run = () => handlers['growth.audience']({ id: 'task', agentKey: 'marketing_manager', agent: { autonomy } });
  return { impl, growth, feed, handlers, run };
}

describe('which market is looked up next', () => {
  it('names the same five markets as the lists and the settings, and reads the directory for every state', () => {
    expect([...audienceMarkets].sort()).toEqual([...cohortMarkets].sort());
    expect([...audienceMarketNames].sort()).toEqual([...cohortMarkets].sort());
    expect(Object.keys(audienceYieldFloors).sort()).toEqual([...cohortMarkets].sort());
    expect(audienceDirectoryStates).toContain('PA');
    expect(audienceDirectoryStates).toContain('DC');
    expect(audienceDirectoryStates).toHaveLength(52);
    expect(audienceMarketList(['hospice', 'nope', 'hospice', 'skilled_nursing', null])).toEqual(['hospice', 'skilled_nursing']);
  });

  it('gives every market its pilot first, then follows the owner\'s order, and stops a market under half its expected yield', () => {
    const order = ['skilled_nursing', 'home_health', 'hospice'];
    expect(pickMarket({ order, stats: {} })).toBe('skilled_nursing');
    expect(pickMarket({ order, stats: { skilled_nursing: { looked: 30, confirmed: 10 }, home_health: { looked: 4, confirmed: 1 } } })).toBe('hospice');
    const piloted = { skilled_nursing: { looked: 100, confirmed: 40 }, home_health: { looked: 100, confirmed: 30 }, hospice: { looked: 100, confirmed: 20 } };
    expect(pickMarket({ order, stats: piloted })).toBe('skilled_nursing');
    // Skilled nursing under 30% after its pilot: the money goes to home health.
    const low = { ...piloted, skilled_nursing: { looked: 120, confirmed: 30 } };
    expect(marketStanding(low.skilled_nursing, 'skilled_nursing')).toMatchObject({ held: true, rate: 0.25, floor: 0.30 });
    expect(pickMarket({ order, stats: low })).toBe('home_health');
    expect(pickMarket({ order, stats: low, keep: ['skilled_nursing'] })).toBe('skilled_nursing');
    expect(pickMarket({ order, stats: low, exhausted: new Set(['home_health', 'hospice']) })).toBeNull();
    expect(marketStanding({ looked: audiencePilotSize - 1, confirmed: 0 }, 'hospice').held).toBe(false);
  });
});

describe('the roster\'s confirmation for the lists\' own markets', () => {
  it('leaves home health and hospice exactly as the roster reads them', () => {
    expect(distinctiveWords('Valley Rehabilitation Home Health')).toEqual(['valley', 'rehabilitation']);
    expect(distinctiveWords('Valley Rehabilitation Home Health', 'home_health')).toEqual(['valley', 'rehabilitation']);
    expect(distinctiveWords('Maple Manor Nursing and Rehabilitation Center', 'skilled_nursing')).toEqual(['maple', 'manor']);
    expect(resolutionQuery({ name: 'Maple Manor', city: 'Dallas', state: 'TX', setting: 'skilled_nursing' })).toBe('maple manor Dallas TX nursing home');
    expect(resolutionQuery({ name: 'Sunrise Gardens', city: 'Denver', state: 'CO', setting: 'assisted_living' })).toBe('sunrise gardens Denver CO assisted living');
  });

  it('confirms an assisted living home by its name and place, never a namesake elsewhere', () => {
    const home = { name: 'Sunrise Gardens Assisted Living', city: 'Denver', state: 'CO', setting: 'assisted_living', facts: {} };
    expect(confirmsSite(home, { site: { claim: 'Sunrise Gardens is an assisted living community in Denver, Colorado.' } })).toBe('name');
    expect(confirmsSite(home, { site: { claim: 'Sunrise Gardens offers assisted living in Denver and Boulder, Colorado and Wyoming.' } })).toBe('name');
    expect(confirmsSite(home, { site: { claim: 'Sunrise Gardens assisted living, Austin, Texas.' } })).toBeNull();
  });

  it('confirms a chain by its operator\'s name and a state where it runs a facility, and never by a state it does not', () => {
    const chain = audienceSubject(chainTarget);
    expect(chain).toMatchObject({ chain: true, name: 'Evergreen Healthcare Group', city: null, setting: 'skilled_nursing' });
    const rows = [
      { domain: 'evergreenhealthcare.example', url: 'https://evergreenhealthcare.example/', name: 'Evergreen Healthcare Group | Skilled nursing in Texas', claim: 'Our nursing centers across Texas and Oklahoma.' },
      { domain: 'evergreen-ohio.example', url: 'https://evergreen-ohio.example/', name: 'Evergreen Healthcare Group, Columbus, Ohio', claim: 'Senior living in Ohio.' },
      { domain: 'www.yelp.com', url: 'https://www.yelp.com/biz/evergreen', name: 'Evergreen Healthcare Group', claim: '' },
    ];
    expect(chooseChainSite(chain, rows)).toMatchObject({ domain: 'evergreenhealthcare.example' });
    expect(confirmsChainSite(chain, { site: { claim: 'Evergreen Healthcare Group runs skilled nursing and rehabilitation centers in Texas.' } })).toBe('name');
    expect(confirmsChainSite(chain, { site: { claim: 'Evergreen Healthcare Group: skilled nursing in Ohio.' } })).toBeNull();
    expect(confirmsChainSite(chain, { site: { claim: 'Evergreen Healthcare Group offers skilled nursing and rehabilitation.' } }, { inDomain: 1 })).toBe('name');
    expect(confirmsChainSite(chain, { site: { claim: 'Evergreen offers skilled nursing.' } }, { inDomain: 0 })).toBeNull();
    expect(confirmsChainSite(chain, { phoneSeen: true })).toBe('phone');
    expect(pageNamesChain(chain, '<footer>Evergreen Healthcare Group · nursing centers in Tulsa, Oklahoma</footer>')).toBe('name');
    expect(pageNamesChain(chain, '<footer>Evergreen Healthcare Group · nursing centers in Ohio</footer>')).toBeNull();
  });
});

describe('the audience run', () => {
  it('does nothing before the migration, while off, while observing, or without the feed', async () => {
    expect(audienceHandlers({ growth: setup().growth, features: new Set() })).toEqual({});
    expect((await setup({ enabled: false }).run()).result).toEqual({ skipped: 'off' });
    expect((await setup({ autonomy: 'observe' }).run()).result).toEqual({ skipped: 'observe_only' });
    const unconfigured = setup();
    unconfigured.growth.audience.feed.configured = false;
    expect((await unconfigured.run()).result).toEqual({ skipped: 'feed_not_configured' });
    expect(unconfigured.impl.audienceSavePage).not.toHaveBeenCalled();
  });

  it('reads every state\'s directory, saves it, and records a confirmed website in the audience\'s own table only', async () => {
    const { run, impl, feed, growth } = setup();
    const { result } = await run();
    expect(feed.companyDirectory.mock.calls[0][0]).toMatchObject({ market: 'home_health', states: audienceDirectoryStates, cursor: null, limit: 500 });
    expect(impl.audienceSavePage).toHaveBeenCalledWith('home_health', [audienceRow(item(1)), audienceRow(item(2))],
      { cursor: '', complete: true, restart: true, summary: { listed: 2, withheld: [], sources: [] } });
    // The other four markets are read too: every provider's name is evidence for the lists.
    expect(feed.companyDirectory.mock.calls.map(([call]) => call.market)).toEqual(['home_health', 'hospice', 'skilled_nursing', 'personal_care', 'assisted_living']);
    expect(impl.audienceNext).toHaveBeenCalledWith('home_health', [], 1, 100, 3000);
    expect(growth.contacts.find).toHaveBeenCalledWith('lonestarhh.example', expect.objectContaining({ phone: '5125550100' }));
    expect(impl.audienceResolved).toHaveBeenCalledWith('ccn:670001', { outcome: 'confirmed', domain: 'lonestarhh.example', confirmation: 'phone',
      foundBy: 'search', searched: true, hunter: false });
    expect(result).toMatchObject({ looked: 1, confirmed: 1, unresolved: 0 });
  });

  it('continues a read where it stopped and reads it again a week after it completed', async () => {
    const recent = new Date(Date.now() - 86_400_000).toISOString();
    const state = { sync: { home_health: { cursor: 'Q0NONjcwMDA1', complete: false }, hospice: { complete: true, syncedAt: recent },
      skilled_nursing: { complete: true, syncedAt: recent }, personal_care: { complete: true, syncedAt: recent }, assisted_living: { complete: true, syncedAt: recent } } };
    const { run, feed, impl } = setup({ state, targets: [] });
    await run();
    expect(feed.companyDirectory).toHaveBeenCalledTimes(1);
    expect(feed.companyDirectory.mock.calls[0][0].cursor).toBe('Q0NONjcwMDA1');
    expect(impl.audienceSavePage.mock.calls[0][2]).toMatchObject({ restart: false, summary: null });
  });

  it('stops at the owner\'s numbers and never asks Hunter beyond its monthly number', async () => {
    const capped = setup({ next: async () => ({ targets: [], capped: 'monthly' }) });
    expect((await capped.run()).result).toMatchObject({ looked: 0, capped: 'monthly' });
    const hunter = vi.fn(async () => ({ result: 'found', domain: 'lonestarhh.example' }));
    const noHunter = setup({ search: async () => [], hunter, hunterMonthly: 0 });
    await noHunter.run();
    expect(hunter).not.toHaveBeenCalled();
    expect(noHunter.impl.audienceResolved).toHaveBeenCalledWith('ccn:670001', { outcome: 'unresolved', reason: 'no_site', searched: true, hunter: false });
    const withHunter = setup({ search: async () => [], hunter, hunterMonthly: 5, state: { usage: { today: 0, month: 0, hunterMonth: 4 } } });
    await withHunter.run();
    expect(hunter).toHaveBeenCalledTimes(1);
    expect(withHunter.impl.audienceResolved).toHaveBeenCalledWith('ccn:670001', { outcome: 'confirmed', domain: 'lonestarhh.example', confirmation: 'phone',
      foundBy: 'hunter', searched: true, hunter: true });
  });

  it('tries a provider again in an hour and stops the run when no search could answer, spending nothing', async () => {
    const { run, impl } = setup({ search: async () => { throw Object.assign(new Error('refused'), { code: 'research_unavailable' }); }, targets: [target, { ...target, key: 'ccn:670002' }] });
    const { result } = await run();
    expect(impl.audienceResolved).toHaveBeenCalledTimes(1);
    expect(impl.audienceResolved).toHaveBeenCalledWith('ccn:670001', { outcome: 'unresolved', reason: 'retry', searched: false, hunter: false });
    expect(result).toMatchObject({ looked: 1, unresolved: 1, stopped: 'search_unavailable' });
  });

  it('looks a chain up once by its operator\'s name and lets every facility share its site', async () => {
    const search = vi.fn(async () => [{ domain: 'evergreenhealthcare.example', url: 'https://evergreenhealthcare.example/',
      name: 'Evergreen Healthcare Group | Skilled nursing in Texas', claim: 'Our nursing centers across Texas and Oklahoma.' }]);
    const read = async () => ({ phoneSeen: false, site: { url: 'https://evergreenhealthcare.example/', claim: 'Evergreen Healthcare Group runs skilled nursing centers in Texas and Oklahoma.' } });
    const { run, impl, growth } = setup({ markets: ['skilled_nursing'], targets: [chainTarget], search, read,
      resolved: async () => ({ confirmed: true, chain: 11 }) });
    const { result } = await run();
    expect(search.mock.calls[0][1].query).toBe('evergreen healthcare group TX nursing home');
    // No telephone search for a chain: the number is one facility's.
    expect(search).toHaveBeenCalledTimes(1);
    expect(growth.contacts.find).toHaveBeenCalledTimes(1);
    expect(impl.audienceResolved).toHaveBeenCalledWith('ccn:455001', { outcome: 'confirmed', domain: 'evergreenhealthcare.example', confirmation: 'name',
      foundBy: 'search', searched: true, hunter: false });
    expect(result).toMatchObject({ looked: 1, confirmed: 1, chainFacilities: 11 });
  });

  it('says once that a market\'s yield stopped it, and keeps the money for the others', async () => {
    const notifier = { send: vi.fn(async () => ({})) };
    const { run, impl } = setup({ markets: ['hospice', 'home_health'], notifier, targets: [],
      state: { markets: { hospice: { looked: 100, confirmed: 9 }, home_health: { looked: 100, confirmed: 40 } } } });
    const { result } = await run();
    expect(impl.audienceNext.mock.calls.map(([market]) => market)).toEqual(['home_health']);
    expect(result.held).toEqual(['hospice']);
    expect(notifier.send).toHaveBeenCalledWith(expect.objectContaining({ dedupeKey: 'growth:audience:held:hospice', severity: 'info' }));
  });

  it('records a site the database refuses as not found, still counting the search', async () => {
    let first = true;
    const resolved = vi.fn(async (_key, data) => {
      if (first) { first = false; throw Object.assign(new Error('Invalid audience result'), { code: '22023' }); }
      return { confirmed: false, reason: data.reason };
    });
    const { run } = setup({ resolved });
    await run();
    expect(resolved).toHaveBeenLastCalledWith('ccn:670001', { outcome: 'unresolved', reason: 'invalid_site', searched: true, hunter: false });
  });
});
