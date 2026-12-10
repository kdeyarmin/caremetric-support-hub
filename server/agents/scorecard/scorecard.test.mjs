import { describe, expect, it, vi } from 'vitest';
import { account, item, subscription } from '../accounts/fixtures.mjs';
import { billingFigures, composeScorecard, instantlyRows, payingAt, placementWords, rankNeeds, searchFigures, searchOpportunityBlocks, teamRows } from './compose.mjs';
import { scorecardFeature, scorecardHandlers } from './index.mjs';

const origin = 'https://hub.example.test';
// Monday 2 November 2026, 07:50 Eastern (EST, UTC-5): the scorecard is due. The week reported is 26 Oct to 1 Nov.
const monday = new Date('2026-11-02T12:50:00Z');
const at = (days, from = monday) => new Date(from.getTime() + days * 86_400_000).toISOString();
const facts = (carebase = {}, intel = {}, aiSpendCents = 1200) => ({
  aiSpendCents,
  products: [
    { product: 'carebase', countyReports: 0, trialStarts: 0, activated: 0, delivered: 0, replies: 0, bounces: 0, complaints: 0, ...carebase },
    { product: 'caremetric-intel', countyReports: 0, trialStarts: 0, activated: 0, delivered: 0, replies: 0, bounces: 0, complaints: 0, ...intel },
  ],
});
const thisWeek = facts({ countyReports: 1 }, { countyReports: 5, trialStarts: 3, activated: 1, delivered: 40, replies: 4, bounces: 1, complaints: 0 }, 2400);
const lastWeek = facts({ countyReports: 1 }, { countyReports: 2, trialStarts: 1, activated: 1, delivered: 30, replies: 1, bounces: 0, complaints: 0 }, 1200);

const book = () => ({
  generatedAt: monday.toISOString(), mode: 'live', total: 2, truncated: false, coupons: [],
  accounts: [
    // Paying for months: in last week's MRR and this week's.
    account({ slug: 'maple-grove', name: 'Maple Grove Senior Living', subscriptions: [subscription({ app: 'caremetric-intel', created: at(-120), items: [item({ unit_amount: 9900 })] })] }),
    // A trial that converted on Wednesday: new paying this week, not in last week's MRR.
    account({ slug: 'cedar-ridge', name: 'Cedar Ridge Care', subscriptions: [subscription({ app: 'caremetric-intel', created: at(-20), trial_end: at(-5), items: [item({ unit_amount: 4900 })] })] }),
  ],
});

const task = (over = {}) => ({ id: 't1', agentKey: 'chief_of_staff', kind: 'scorecard.weekly', sourceKind: 'schedule', attempts: 1, requestKey: 'schedule:00000000-0000-4000-8000-000000000001:20261102T125000Z', ...over });
const fakeReader = (properties = [
  { property: 'sc-domain:caremetricintel.com', ok: true, current: { clicks: 120 }, previous: { clicks: 100 } },
  { property: 'https://cmcarebase.com/', ok: true, current: { clicks: 7 }, previous: { clicks: 9 } },
  { property: 'sc-domain:caremetricadvisors.com', ok: true, current: { clicks: 50 }, previous: { clicks: 50 } },
]) => ({ state: 'ready', configured: true, totals: vi.fn(async () => ({ properties })) });

function fixture({
  features = new Set([scorecardFeature]), deliveries = [{ channel: 'email', delivery: 'sent' }], status = null, brief = { approvals: { count: 2, oldestAt: at(-1) }, incidents: [] },
  snapshot = book(), pipeline = null, ads = null, googleAds = null, searchConsole = null, audit = async site => ({ key: site.key, findings: [] }), store: extra = {}, strategist = false,
  instantly = null,
} = {}) {
  const logs = [];
  const store = {
    scorecardFacts: vi.fn(async ({ since }) => (since.toISOString() === '2026-10-26T04:00:00.000Z' ? thisWeek : lastWeek)),
    briefFacts: vi.fn(async () => { if (brief instanceof Error) throw brief; return brief; }),
    accountsPage: vi.fn(async () => { if (snapshot instanceof Error) throw snapshot; return snapshot; }),
    notificationStatus: vi.fn(async () => status),
    startRun: vi.fn(async () => 'run-1'),
    finishRun: vi.fn(async () => undefined),
    ...extra,
  };
  const notifier = { send: vi.fn(async () => deliveries) };
  const growth = pipeline ? { store: { snapshot: vi.fn(async offset => ({ total: pipeline.length, items: offset ? [] : pipeline })) } } : null;
  const handlers = scorecardHandlers({ store, notifier, publicOrigin: origin, features, growth, ads, googleAds, searchConsole, env: {}, sites: [{ key: 'intel', label: 'Intel', origin: 'https://caremetricintel.com', variants: ['https://www.caremetricintel.com'] }], audit, log: line => logs.push(line), strategist, instantly });
  return { store, notifier, logs, handlers, run: (over, now = monday, signal) => handlers['scorecard.weekly'](task(over), { now: () => now, signal }) };
}

describe('the Monday scorecard task', () => {
  it('is registered only when the database declares the scorecard and the store can read its figures', () => {
    for (const features of [undefined, null, new Set(), new Set(['platform.agents.v1']), 'platform.agents.scorecard.v1']) {
      expect(Object.keys(scorecardHandlers({ store: { scorecardFacts: vi.fn() }, notifier: {}, features, searchConsole: null })), String(features)).toEqual([]);
    }
    expect(Object.keys(scorecardHandlers({ store: {}, notifier: {}, features: new Set([scorecardFeature]), searchConsole: null }))).toEqual([]);
    expect(Object.keys(fixture().handlers)).toEqual(['scorecard.weekly']);
    expect(Object.keys(fixture({ features: [scorecardFeature] }).handlers)).toEqual(['scorecard.weekly']);
  });

  it('reports last week against the week before, under the week\'s key, and records a run', async () => {
    const { run, store, notifier } = fixture();
    const outcome = await run();
    expect(store.scorecardFacts.mock.calls.map(([window]) => [window.since.toISOString(), window.until.toISOString()])).toEqual([
      ['2026-10-26T04:00:00.000Z', '2026-11-02T05:00:00.000Z'], ['2026-10-19T04:00:00.000Z', '2026-10-26T04:00:00.000Z'],
    ]);
    const sent = notifier.send.mock.calls[0][0];
    expect(sent).toMatchObject({ severity: 'warning', dedupeKey: 'scorecard:2026-11-02', agentKey: 'chief_of_staff', taskId: 't1', subject: 'Monday scorecard: 1 decision needs you' });
    expect(outcome.result).toMatchObject({ week: '2026-11-02', reported: '2026-10-26', delivery: ['email:sent'], needsYou: 1, needs: ['approvals'] });
    expect(outcome.result.products['caremetric-intel']).toEqual({
      countyReports: [5, 2], trialStarts: [3, 1], activated: [1, 1], delivered: [40, 30], replies: [4, 1], bounces: [1, 0], complaints: [0, 0],
    });
    expect(store.startRun).toHaveBeenCalledWith('t1', 'none', 'scorecard.1');
    expect(store.finishRun).toHaveBeenCalledWith('run-1', 'completed', {}, 'Sent the Monday scorecard: One decision needs you this week.', null);
  });

  it('shows each agent\'s week when the database has it, and says so when it cannot be read', async () => {
    const team = [
      { agent: 'seo_analyst', name: 'SEO Analyst', status: 'active', tasksDone: 0, tasksFailed: 0, actionsExecuted: 0, actionsFailed: 0, runs: 0, spentCents: 0 },
      { agent: 'social_manager', name: 'Social Media Manager', status: 'paused', tasksDone: 9, tasksFailed: 0, actionsExecuted: 5, actionsFailed: 1, runs: 6, spentCents: 120 },
      { agent: 'marketing_manager', name: 'Marketing Manager', status: 'active', tasksDone: 640, tasksFailed: 2, actionsExecuted: 0, actionsFailed: 0, runs: 300, spentCents: 2950 },
    ];
    const read = fixture({ store: { scorecardTeam: vi.fn(async () => team) } });
    const outcome = await read.run();
    expect(read.store.scorecardTeam.mock.calls[0][0].since.toISOString()).toBe('2026-10-26T04:00:00.000Z');
    const words = JSON.stringify(read.notifier.send.mock.calls[0][0].blocks);
    expect(words).toContain('"The AI team"');
    expect(words).toContain('Marketing Manager","640 jobs done, 2 failed; 0 actions carried out; AI $29.50 over 300 runs"');
    expect(words).toContain('Social Media Manager (paused)","9 jobs done; 5 actions carried out, 1 failed; AI $1.20 over 6 runs"');
    // An agent with nothing in the week is left out; the busiest spender comes first.
    expect(words).not.toContain('SEO Analyst');
    expect(words.indexOf('Marketing Manager')).toBeLessThan(words.indexOf('Social Media Manager'));
    expect(outcome.result.sources.team).toBe('read');
    // Its figures stay in the blocks: never in the stored body.
    expect(read.notifier.send.mock.calls[0][0].body).not.toContain('29.50');

    const unread = fixture({ store: { scorecardTeam: vi.fn(async () => { throw Object.assign(new Error('down'), { code: 'db_down' }); }) } });
    const missing = await unread.run();
    expect(JSON.stringify(unread.notifier.send.mock.calls[0][0].blocks)).toContain('each agent\'s week could not be read');
    expect(missing.result.sources.team).toBe('unavailable');
    expect(unread.logs.some(line => line.includes('"source":"team"'))).toBe(true);

    const without = await fixture().run();
    expect(without.result.sources.team).toBe('not_configured');
    expect(teamRows(null)).toEqual([]);
    expect(teamRows([{ name: 'Idle', tasksDone: -3, runs: 'x' }])).toEqual([]);
  });

  it('shows Instantly\'s replies by state and kind of organization, and the newest placement test, only when Instantly is connected', async () => {
    const id = n => `00000000-0000-4000-8000-00000000000${n}`;
    const campaigns = [
      { id: id(1), state: 'TX', segment: 'agency', reportOpeners: 2 }, { id: id(2), state: 'TX', segment: 'agency', reportOpeners: 1 },
      { id: id(3), state: 'FL', segment: 'snf', reportOpeners: 0 }, { id: id(4), state: 'PA', segment: 'chain', reportOpeners: 0 },
      { id: id(5), state: 'NC', segment: 'snf' },
    ];
    const analytics = { [id(1)]: { contacted: 200, replies: 1, bounced: 1 }, [id(2)]: { contacted: 57, replies: 1, bounced: 0 },
      [id(3)]: { contacted: 40, replies: 2, bounced: 0 }, [id(4)]: { contacted: 9, replies: 0 } };
    const instantly = { configured: true, analytics: vi.fn(async () => analytics),
      placement: vi.fn(async () => ({ id: id(9), name: 'Plain text', createdAt: '2026-12-08T02:01:06.000Z', emails: 168, inbox: 109, spam: 59, other: 0, inboxPercent: 65, spamPercent: 35 })) };
    const { run, notifier } = fixture({ instantly, store: { scorecardCampaigns: vi.fn(async () => campaigns) } });
    const outcome = await run();
    const words = JSON.stringify(notifier.send.mock.calls[0][0].blocks);
    expect(words).toContain('Cold email in Instantly, by state and kind of organization');
    // Best reply rate first; one campaign's two rows (a state built again) are one group; groups under 20 people are only counted.
    expect(words).toContain('"FL, Skilled nursing administrators","40 emailed, 2 replied (5%), 0 bounces, 0 opened their county report"');
    expect(words).toContain('"TX, Home health & hospice owners","257 emailed, 2 replied (0.8%), 1 bounce, 3 opened their county report"');
    expect(words.indexOf('FL, Skilled')).toBeLessThan(words.indexOf('TX, Home'));
    expect(words).toContain('1 smaller group under 20 people emailed is not shown.');
    expect(words).toContain('65% of 168 test emails reached the inbox and 35% went to spam. One in five or more in spam costs replies.');
    expect(outcome.result.sources).toMatchObject({ instantly: 'read', placement: 'read' });
    // Never in the stored body.
    expect(notifier.send.mock.calls[0][0].body).not.toContain('Instantly');

    const failing = { configured: true, analytics: vi.fn(async () => { throw Object.assign(new Error('no'), { code: 'instantly_refused' }); }), placement: vi.fn(async () => null) };
    const unread = fixture({ instantly: failing, store: { scorecardCampaigns: vi.fn(async () => campaigns) } });
    const partial = await unread.run();
    const unreadWords = JSON.stringify(unread.notifier.send.mock.calls[0][0].blocks);
    expect(unreadWords).toContain('Instantly\'s campaigns could not be read this morning.');
    expect(unreadWords).toContain('no placement test in Instantly has results yet');
    expect(partial.result.sources).toMatchObject({ instantly: 'unavailable', placement: 'none' });

    const off = fixture({ instantly: { configured: false, analytics: vi.fn(), placement: vi.fn() }, store: { scorecardCampaigns: vi.fn() } });
    const quiet = await off.run();
    expect(JSON.stringify(off.notifier.send.mock.calls[0][0].blocks)).not.toContain('Instantly');
    expect(quiet.result.sources).toMatchObject({ instantly: 'not_configured', placement: 'not_configured' });
    expect(off.store.scorecardCampaigns).not.toHaveBeenCalled();
  });

  it('words Instantly\'s figures safely', () => {
    expect(instantlyRows(null, null)).toEqual({ rows: [], fewer: 0 });
    expect(instantlyRows([{ id: 'x', state: 'Texas', segment: 'agency' }, { id: 'y', state: 'TX', segment: 'Bad Segment' }], { x: { contacted: 50 }, y: { contacted: 50 } })).toEqual({ rows: [], fewer: 0 });
    expect(placementWords(undefined)).toBeNull();
    expect(placementWords(null)).toContain('could not be read');
    expect(placementWords({ test: { name: '', createdAt: 'never', emails: 10, inboxPercent: 90, spamPercent: 10 } })).toBe(
      'Inbox placement, the newest test with results (unnamed, an unknown day): 90% of 10 test emails reached the inbox and 10% went to spam.');
  });

  it('opens with the weekly strategist\'s note for the reported week, its words only in the blocks', async () => {
    const note = { constraint: 'reach', headline: '66 of 94 strong-fit agencies have no address the team may write to.', why: 'Most strong fits cannot be reached.',
      move: 'Raise "Most address checks a day".', watch: 'strongNoContact' };
    const { run, store, notifier } = fixture({ store: { strategyNote: vi.fn(async week => (week === '2026-10-26' ? note : null)) } });
    const outcome = await run();
    expect(store.strategyNote).toHaveBeenCalledWith('2026-10-26');
    const { body, blocks } = notifier.send.mock.calls[0][0];
    expect(blocks.slice(0, 4)).toEqual([
      { type: 'callout', tone: 'info', title: 'This week\'s constraint: Strong fits with no address.', text: note.headline },
      { type: 'paragraph', text: note.why }, { type: 'paragraph', text: 'This week: Raise "Most address checks a day".' },
      { type: 'paragraph', text: 'Next Monday, watch strong fits with no usable address.' }]);
    expect(blocks[4]).toMatchObject({ type: 'callout', title: 'Needs you.' });
    expect(body.split('\n')[0]).toBe('Constraint: reach.');
    expect(body).not.toContain('66 of 94');
    expect(outcome.result.constraint).toBe('reach');
    // Without a note, or when it cannot be read, the scorecard is as before.
    const unread = fixture({ store: { strategyNote: vi.fn(async () => { throw Object.assign(new Error('x'), { code: '57014' }); }) } });
    const plain = await unread.run();
    expect(unread.notifier.send.mock.calls[0][0].blocks[0]).toMatchObject({ title: 'Needs you.' });
    expect(plain.result).not.toHaveProperty('constraint');
  });

  it('waits a few minutes for a strategist that is still writing the week\'s note, never for one that is off, done or failed', async () => {
    const waiting = fixture({ strategist: () => true, store: { strategyNote: vi.fn(async () => null), strategyPending: vi.fn(async () => true) } });
    const deferred = await waiting.run();
    expect(deferred).toEqual({ status: 'queued', retryAt: new Date(monday.getTime() + 3 * 60_000), result: { deferred: 'strategy_pending', week: '2026-11-02' } });
    expect(waiting.notifier.send).not.toHaveBeenCalled();
    expect(waiting.store.scorecardFacts).not.toHaveBeenCalled();
    // After five waits it goes without the note; nothing pending, the strategist off, or Run now, it goes at once.
    expect((await waiting.run({ attempts: 6 })).result).toMatchObject({ week: '2026-11-02' });
    const idle = fixture({ strategist: () => true, store: { strategyNote: vi.fn(async () => null), strategyPending: vi.fn(async () => false) } });
    expect((await idle.run()).result).toMatchObject({ week: '2026-11-02' });
    const off = fixture({ strategist: () => false, store: { strategyNote: vi.fn(async () => null), strategyPending: vi.fn(async () => true) } });
    expect((await off.run()).result).toMatchObject({ week: '2026-11-02' });
    expect(off.store.strategyPending).not.toHaveBeenCalled();
    const asked = fixture({ strategist: () => true, store: { strategyNote: vi.fn(async () => null), strategyPending: vi.fn(async () => true) } });
    expect((await asked.run({ sourceKind: 'owner' })).result).toMatchObject({ reported: '2026-10-26' });
  });

  it('puts money only in the email\'s blocks: never in the subject, the stored body, the run, the result or the log', async () => {
    const { run, store, notifier, logs } = fixture();
    const outcome = await run();
    const { subject, body, blocks } = notifier.send.mock.calls[0][0];
    const words = JSON.stringify(blocks);
    // MRR is the Billing screen's maths: $99 + $49 now, $99 a week earlier. Cost per trial is the AI spend over the trial starts.
    expect(words).toContain('$148.00 (a week earlier $99.00)');
    expect(words).toContain('$8.00 ($24.00 over 3 trials); last week $12.00 ($12.00 over 1 trial)');
    expect(words).toContain('Website visitors","Not connected');
    const kept = JSON.stringify([subject, body, store.startRun.mock.calls, store.finishRun.mock.calls, outcome, logs]);
    for (const secret of ['$', 'Maple Grove', 'Cedar Ridge', 'maple-grove', '148', '9900']) expect(kept, secret).not.toContain(secret);
  });

  it('says what changed and keeps at most three decisions, most urgent first, each with a link', async () => {
    const adsOverview = vi.fn(async () => ({
      adsets: [{ id: 's1', name: 'Set', active: true, dailyBudget: 2000 }],
      ads: [{ id: 'a1', adsetId: 's1', active: true, name: 'Loser', createdAt: at(-30) }, { id: 'a2', adsetId: 's1', active: true, name: 'Winner', createdAt: at(-30) }],
      current: [{ adId: 'a1', impressions: 5000, clicks: 10, spendCents: 9000, results: 0, frequency: 1 }, { adId: 'a2', impressions: 5000, clicks: 200, spendCents: 1000, results: 4, frequency: 1 }],
      previous: [{ adId: 'a1', impressions: 100, clicks: 1, spendCents: 500, results: 0, frequency: 1 }],
    }));
    const { run, notifier } = fixture({
      brief: { approvals: { count: 4 }, incidents: [{ target: 'intel' }] },
      pipeline: [{ product: 'caremetric-intel', stage: 'trial', name: 'Oak Hospice', trial_end: at(-2), events: [] }],
      ads: { settings: {}, sources: () => [{ name: 'Meta', client: { adsOverview } }] },
      audit: async site => ({ key: site.key, findings: [{ code: 'page_error', severity: 'high', title: 'A page returns an error', page: 'https://x.test/' }] }),
    });
    const outcome = await run();
    expect(outcome.result).toMatchObject({ needsYou: 3, needs: ['site_down', 'approvals', 'stuck_deals'], moreNeeds: 2, sources: { ads: 'read' } });
    const { body, blocks } = notifier.send.mock.calls[0][0];
    expect(body).toContain('- 1 product down right now\n- 4 proposals waiting for your approval\n- 1 deal waiting on you in the pipeline');
    expect(body).toContain('Trial sign-ups: 3, up from 1.');
    expect(body).toContain('Replies: 4, up from 1.');
    expect(body).toContain('40 emails delivered, 4 replies, 1 bounce, 0 complaints.');
    // Activated trials did not move, so they are not in "What changed".
    expect(body).not.toContain('Activated trials:');
    const buttons = blocks.filter(block => block.type === 'button').map(block => block.url);
    expect(buttons).toEqual([`${origin}/admin/team`, `${origin}/admin/growth`]);
    // The ad spend is counted in cost per trial: $24 of AI and $100 of ads over 3 trials.
    expect(JSON.stringify(blocks)).toContain('$41.33 ($124.00 over 3 trials)');
    // On Monday one read serves both: the spend of the reported week (as of its end) and the ads losing money now.
    expect(adsOverview.mock.calls).toEqual([[{ signal: undefined, now: new Date('2026-11-02T05:00:00Z') }]]);
  });

  it('reads ad spend for the reported week even when it runs later in the week, and judges the ads on the last seven days', async () => {
    const adsOverview = vi.fn(async () => ({ adsets: [], ads: [], current: [{ adId: 'a', spendCents: 500 }], previous: [] }));
    const { run } = fixture({ ads: { settings: {}, sources: () => [{ name: 'Meta', client: { adsOverview } }] } });
    const thursday = new Date('2026-11-05T15:00:00Z');
    await run({ sourceKind: 'owner', id: 'owner-task', requestKey: 'owner:x' }, thursday);
    expect(adsOverview.mock.calls.map(([input]) => input.now)).toEqual([new Date('2026-11-02T05:00:00Z'), thursday]);
  });

  it.each([false, true])('includes Google spend with exact calendar weeks, with social accounts %s', async social => {
    const spendReport = vi.fn(async ({ since }) => ({ spendCents: since === '2026-10-26' ? 3000 : 1000 }));
    const adsOverview = vi.fn(async () => ({ adsets: [], ads: [], current: [{ spendCents: 500 }], previous: [] }));
    const { run, notifier } = fixture({ googleAds: () => ({ configured: true, spendReport }),
      ...(social ? { ads: { sources: () => [{ name: 'Meta', client: { adsOverview } }] } } : {}) });
    const outcome = await run({}, new Date('2026-11-05T15:00:00Z'));
    expect(spendReport.mock.calls).toEqual([
      [{ since: '2026-10-26', until: '2026-11-01' }, { signal: undefined }],
      [{ since: '2026-10-19', until: '2026-10-25' }, { signal: undefined }],
    ]);
    expect(outcome.result.sources.ads).toBe('read');
    const words = JSON.stringify(notifier.send.mock.calls[0][0].blocks);
    expect(words).toContain(social ? '$19.67 ($59.00 over 3 trials)' : '$18.00 ($54.00 over 3 trials)');
    expect(words).toContain('last week $22.00 ($22.00 over 1 trial)');
    expect(JSON.stringify(outcome)).not.toContain('spendCents');
  });

  it('does not report incomplete ad spend as a complete cost per trial when Google cannot be read', async () => {
    const spendReport = vi.fn(async () => { throw Object.assign(new Error('private provider error'), { code: 'google_permission' }); });
    const { run, notifier, logs } = fixture({ googleAds: () => ({ configured: true, spendReport }) });
    expect((await run()).result.sources.ads).toBe('unavailable');
    const rows = notifier.send.mock.calls[0][0].blocks.flatMap(block => block.rows ?? []);
    expect(rows.find(([name]) => name === 'Cost per trial sign-up')[1]).toBe('Not available; last week Not available');
    expect(rows.find(([name]) => name === 'Spend counted')[1]).toContain('AI $24.00; ad spend unavailable');
    expect(JSON.stringify(logs)).not.toContain('private provider error');
    expect(JSON.stringify(notifier.send.mock.calls[0][0].blocks)).toContain('cost per trial is unavailable');
  });

  it('does not call Google when its account is unconfigured', async () => {
    const spendReport = vi.fn();
    const { run } = fixture({ googleAds: () => ({ configured: false, spendReport }) });
    expect((await run()).result.sources.ads).toBe('not_connected');
    expect(spendReport).not.toHaveBeenCalled();
  });

  it('adds organic search clicks per product when Search Console is connected, and says so when it is not', async () => {
    const reader = fakeReader();
    const connected = fixture({ searchConsole: reader });
    const outcome = await connected.run();
    expect(reader.totals).toHaveBeenCalledWith({ signal: undefined, now: monday, days: 7 });
    expect(outcome.result.products.carebase.clicks).toEqual([7, 9]);
    expect(outcome.result.products['caremetric-intel'].clicks).toEqual([120, 100]);
    expect(outcome.result.sources.search).toBe('connected');
    expect(connected.notifier.send.mock.calls[0][0].body).toContain('Organic search clicks: 127, up from 109.');

    const missing = fixture({ searchConsole: { state: 'not_configured', configured: false } });
    const without = await missing.run();
    expect(without.result.products.carebase.clicks).toBeUndefined();
    expect(without.result.sources.search).toBe('not_configured');
    expect(JSON.stringify(missing.notifier.send.mock.calls[0][0].blocks)).toContain('Search Console is not connected');
  });

  it('preserves bounded actionable search insights in the single scorecard, without storing queries', async () => {
    const metrics = { clicks: 1, impressions: 200, ctr: 0.005, position: 9 };
    const query = 'targeted agency territory planning';
    const page = 'https://caremetricintel.com/territories';
    const duplicate = 'https://www.caremetricintel.com/territories';
    const reader = fakeReader();
    reader.read = vi.fn(async () => ({
      window: { current: { startDate: '2026-10-02', endDate: '2026-10-29' } },
      properties: [{
        property: 'sc-domain:caremetricintel.com', ok: true, totals: { current: metrics, previous: metrics },
        queries: [{ keys: ['someone@example.com'], ...metrics }, { keys: [query], ...metrics }, ...Array.from({ length: 8 }, (_, i) => ({ keys: [`agency strategy ${i}`], ...metrics }))],
        pages: Array.from({ length: 8 }, (_, i) => ({ keys: [`${page}/${i}`], ...metrics })),
        pairs: [{ keys: [query, page], ...metrics }, { keys: [query, duplicate], ...metrics }],
      }, { property: 'https://cmcarebase.com/', ok: false, code: 'not_permitted', status: 403 }],
    }));
    const { run, notifier, store, logs } = fixture({ searchConsole: reader, store: { individualReports: vi.fn(async () => false) } });
    const outcome = await run();
    expect(reader.read).toHaveBeenCalledWith({ now: monday, signal: undefined });
    expect(reader.totals).toHaveBeenCalledWith({ now: monday, signal: undefined, days: 7 });
    expect(notifier.send).toHaveBeenCalledTimes(1);
    const { blocks, body, subject } = notifier.send.mock.calls[0][0];
    const details = blocks.find(block => block.type === 'details' && block.rows[0]?.[0] === 'Improve a search snippet');
    expect(details.rows).toHaveLength(3);
    expect(JSON.stringify(blocks)).toContain(query);
    expect(JSON.stringify(blocks)).toContain('2026-10-02 to 2026-10-29');
    expect(JSON.stringify(blocks)).toContain('1 Search Console property could not be read for opportunities');
    expect(JSON.stringify(blocks)).toContain('Run now on Weekly SEO check');
    expect(JSON.stringify(blocks)).not.toContain('someone@example.com');
    const stored = JSON.stringify([body, subject, outcome, store.finishRun.mock.calls, logs]);
    expect(stored).not.toContain(query);
    expect(stored).not.toContain(page);
    expect(outcome.result.products['caremetric-intel'].clicks).toEqual([120, 100]);
  });

  it('keeps click totals when detailed search fails, and opportunities when totals fail', async () => {
    const reader = fakeReader();
    reader.read = vi.fn(async () => { throw Object.assign(new Error('private provider response'), { code: 'rate_limited' }); });
    const withoutDetails = fixture({ searchConsole: reader });
    expect((await withoutDetails.run()).result.products['caremetric-intel'].clicks).toEqual([120, 100]);
    expect(JSON.stringify(withoutDetails.notifier.send.mock.calls[0][0].blocks)).toContain('Search opportunities could not be read');
    expect(JSON.stringify(withoutDetails.logs)).not.toContain('private provider response');

    reader.totals.mockRejectedValue(new Error('totals failed'));
    const metrics = { clicks: 1, impressions: 200, ctr: 0.005, position: 9 };
    reader.read.mockResolvedValue({ properties: [{ property: 'sc-domain:caremetricintel.com', ok: true,
      totals: { current: metrics, previous: metrics }, queries: [{ keys: ['agency territories'], ...metrics }], pages: [], pairs: [] }] });
    const withoutTotals = fixture({ searchConsole: reader });
    expect((await withoutTotals.run()).result.products['caremetric-intel'].clicks).toBeUndefined();
    expect(JSON.stringify(withoutTotals.notifier.send.mock.calls[0][0].blocks)).toContain('agency territories');
    expect(JSON.stringify(withoutTotals.notifier.send.mock.calls[0][0].blocks)).toContain('Search Console could not be read this week. Organic search clicks are unavailable, not zero.');
    expect(JSON.stringify(withoutTotals.notifier.send.mock.calls[0][0].blocks)).not.toContain('Search Console is not connected');
  });

  it('does not describe unread search properties as having no opportunities', () => {
    expect(JSON.stringify(searchOpportunityBlocks({ sites: [], failures: [{ code: 'not_permitted' }] }))).toContain('could not be read');
    expect(JSON.stringify(searchOpportunityBlocks({ sites: [{}], striking: [], lowCtr: [], competing: [], failures: [] }))).toContain('No search opportunities met the evidence thresholds');
  });

  it('carries every account the account report would flag, not only those at risk', async () => {
    const owing = book();
    owing.accounts.push(account({ slug: 'birch', name: 'Birch House', subscriptions: [subscription({ app: 'carebase', status: 'past_due', created: at(-90) })], invoices: { open: 1, overdue: 1, remainingCents: 4900 } }));
    const { run, notifier } = fixture({ snapshot: owing, brief: { approvals: { count: 0 }, incidents: [] } });
    const outcome = await run();
    expect(outcome.result.needs).toEqual(['accounts']);
    expect(notifier.send.mock.calls[0][0].body).toContain('- 1 customer account needs attention');
  });

  it('never shows a Search Console property it could not read as zero clicks', async () => {
    const reader = fakeReader([
      { property: 'sc-domain:caremetricintel.com', ok: false, code: 'not_permitted', status: 403 },
      { property: 'https://cmcarebase.com/', ok: true, current: { clicks: 7 }, previous: { clicks: 9 } },
      { property: 'https://home.cmcarebase.com/', ok: false, code: 'rate_limited', status: 429 },
    ]);
    const { run, notifier } = fixture({ searchConsole: reader });
    const outcome = await run();
    expect(outcome.result.products['caremetric-intel'].clicks).toBeUndefined();
    expect(outcome.result.products.carebase.clicks).toEqual([7, 9]);
    const words = JSON.stringify(notifier.send.mock.calls[0][0].blocks);
    expect(words).toContain('Organic search clicks","Search Console could not be read this week');
    expect(words).toContain('Organic search clicks","7 (the 7 days before 9); 1 property could not be read');
    // A product with no property configured has no clicks row at all.
    const none = fixture({ searchConsole: fakeReader([{ property: 'https://cmcarebase.com/', ok: true, current: { clicks: 1 }, previous: { clicks: 1 } }]) });
    expect((await none.run()).result.products['caremetric-intel'].clicks).toBeUndefined();
  });

  it('still sends when an optional source fails, and names what is missing', async () => {
    const { run, notifier, logs } = fixture({ snapshot: Object.assign(new Error('boom'), { code: 'db_down' }), brief: new Error('nope') });
    const outcome = await run();
    expect(outcome.result.sources.billing).toBe('unavailable');
    expect(outcome.result.products.carebase.newPaying).toBeUndefined();
    const words = JSON.stringify(notifier.send.mock.calls[0][0].blocks);
    expect(words).toContain('Billing could not be read this morning');
    expect(words).toContain('The approvals waiting and products down could not be read this morning.');
    expect(logs.map(line => JSON.parse(line))).toEqual([
      { event: 'hub_scorecard_source_unread', source: 'brief', code: 'error' }, { event: 'hub_scorecard_source_unread', source: 'billing', code: 'db_down' },
    ]);
  });

  it('fails when its own figures cannot be read, so the scheduler tries again', async () => {
    const { run, notifier } = fixture({ store: { scorecardFacts: vi.fn(async () => { throw Object.assign(new Error('x'), { code: '57014' }); }) } });
    await expect(run()).rejects.toMatchObject({ code: '57014' });
    expect(notifier.send).not.toHaveBeenCalled();
  });

  it('sends once a week: a later run finds the week attempted and does no work; a failed send is tried again', async () => {
    for (const status of ['sent', 'unknown', 'pending', 'suppressed']) {
      const { run, store, notifier } = fixture({ status });
      expect(await run({}, new Date('2026-11-04T12:50:00Z'))).toEqual({ result: { skipped: 'already_attempted', week: '2026-11-02' } });
      expect(store.notificationStatus).toHaveBeenCalledWith('scorecard:2026-11-02');
      expect(store.scorecardFacts).not.toHaveBeenCalled();
      expect(notifier.send).not.toHaveBeenCalled();
    }
    const again = fixture({ status: 'failed' });
    await again.run();
    expect(again.notifier.send).toHaveBeenCalledTimes(1);
  });

  it('keeps the week it was due for when a retry runs on Tuesday, and asks for a retry when the provider refused it', async () => {
    const refused = fixture({ deliveries: [{ channel: 'email', delivery: 'failed' }] });
    await expect(refused.run({}, new Date('2026-11-03T13:00:00Z'))).rejects.toMatchObject({ code: 'notification_failed', transient: true });
    expect(refused.notifier.send.mock.calls[0][0].dedupeKey).toBe('scorecard:2026-11-02');
    expect(refused.store.finishRun).toHaveBeenCalledWith('run-1', 'failed', {}, 'The Monday scorecard was written but not delivered (email:failed).', 'not_delivered');
  });

  it('reports the last full week on Run now, under a key of its own, whatever the setting says', async () => {
    const { run, store, notifier } = fixture({ status: 'sent' });
    const outcome = await run({ sourceKind: 'owner', id: 'owner-task', requestKey: 'owner:x' }, new Date('2026-11-05T15:00:00Z'));
    expect(store.notificationStatus).not.toHaveBeenCalled();
    expect(notifier.send.mock.calls[0][0].dedupeKey).toBe('scorecard:run:owner-task');
    expect(outcome.result).toMatchObject({ week: '2026-11-02', reported: '2026-10-26' });
  });

  it('sends nothing once the scheduler has stopped waiting', async () => {
    const controller = new AbortController();
    controller.abort();
    const { run, notifier } = fixture();
    await expect(run({}, monday, controller.signal)).rejects.toMatchObject({ code: 'task_timeout', transient: true });
    expect(notifier.send).not.toHaveBeenCalled();
  });
});

describe('verified billing lifecycle in the scorecard', () => {
  const lifecycleFeature = 'platform.agents.app-growth.v1';
  const completeFacts = ({ since, until }) => ({
    ...facts({ verifiedPaid: 0, verifiedTrialStarts: 0 }, { verifiedPaid: 2, verifiedTrialStarts: 4, trialStarts: 99 }),
    since: since.toISOString(), until: until.toISOString(), lifecycleStartedAt: '2026-10-01T00:00:00Z',
  });

  it('reads verified billing event counts independently of a failed MRR snapshot', async () => {
    const { run, notifier } = fixture({ features: new Set([scorecardFeature, lifecycleFeature]), snapshot: new Error('offline'),
      store: { scorecardFacts: vi.fn(async bounds => completeFacts(bounds)) } });
    const result = (await run()).result;
    expect(result.sources).toMatchObject({ billing: 'unavailable', lifecycle: 'read' });
    expect(result.products['caremetric-intel']).toMatchObject({ newPaying: [2, 2], trialStarts: [4, 4] });
    expect(result.products.carebase.newPaying).toEqual([0, 0]);
    const { blocks, body } = notifier.send.mock.calls[0][0];
    expect(body).toContain('2 verified new paying');
    expect(JSON.stringify(blocks)).toContain('Trial starts (verified)');
    expect(JSON.stringify(blocks)).not.toContain('99 (last week 99)');
  });

  it('keeps incomplete rollout weeks unknown, suppressing false changes and cost per trial', async () => {
    const { run, notifier } = fixture({ features: new Set([scorecardFeature, lifecycleFeature]), store: { scorecardFacts: async bounds => ({
      ...completeFacts(bounds), lifecycleStartedAt: '2026-10-28T12:00:00Z',
    }) } });
    const result = (await run()).result;
    expect(result.sources.lifecycle).toBe('partial');
    expect(result.products['caremetric-intel']).toMatchObject({ newPaying: [null, null], trialStarts: [null, null] });
    const { body, blocks } = notifier.send.mock.calls[0][0];
    expect(body).toContain('trial starts unavailable');
    expect(body).not.toContain('New paying customers:');
    expect(JSON.stringify(blocks)).toContain('Not available (trial count unavailable)');
    expect(JSON.stringify(blocks)).not.toContain('No trials (');
  });

  it('needs the feature and valid coverage; missing or malformed verified counts never become zero', async () => {
    const noFeature = fixture({ store: { scorecardFacts: async bounds => completeFacts(bounds) } });
    expect((await noFeature.run()).result.products['caremetric-intel']).not.toHaveProperty('newPaying');
    const { run } = fixture({ features: [scorecardFeature, lifecycleFeature], store: { scorecardFacts: async bounds => ({
      ...completeFacts(bounds), lifecycleStartedAt: '2026-10-22T00:00:00Z',
      products: [{ product: 'caremetric-intel', verifiedPaid: '2', verifiedTrialStarts: 0 }],
    }) } });
    const result = (await run()).result;
    expect(result.products['caremetric-intel']).toMatchObject({ newPaying: [null, null], trialStarts: [0, null] });
    expect(result.products.carebase.newPaying).toEqual([null, null]);
  });
});

describe('the scorecard\'s figures', () => {
  it('counts a subscription as paying only from its trial\'s end until it ended', () => {
    const time = Date.parse('2026-11-01T00:00:00Z');
    expect(payingAt(subscription({ created: '2026-10-01T00:00:00Z' }), time)).toBe(true);
    expect(payingAt(subscription({ created: '2026-11-02T00:00:00Z' }), time)).toBe(false);
    expect(payingAt(subscription({ created: '2026-10-01T00:00:00Z', trial_end: '2026-11-03T00:00:00Z' }), time)).toBe(false);
    expect(payingAt(subscription({ status: 'trialing', created: '2026-10-01T00:00:00Z' }), time)).toBe(false);
    expect(payingAt(subscription({ status: 'active', pause_behavior: 'void', created: '2026-10-01T00:00:00Z' }), time)).toBe(false);
    expect(payingAt(subscription({ status: 'canceled', created: '2026-10-01T00:00:00Z', ended_at: '2026-11-04T00:00:00Z' }), time)).toBe(true);
    expect(payingAt(subscription({ status: 'canceled', created: '2026-10-01T00:00:00Z', ended_at: '2026-10-20T00:00:00Z' }), time)).toBe(false);
  });

  it('never infers confirmed new customers from subscription status or trial dates', () => {
    const billing = billingFigures(book(), { now: monday });
    expect(billing.products['caremetric-intel']).not.toHaveProperty('newPaying');
    const card = composeScorecard({ week: '2026-10-26', facts: { current: thisWeek, previous: lastWeek }, billing });
    expect(card.result.products['caremetric-intel']).not.toHaveProperty('newPaying');
    expect(card.body).toContain('verified new paying unavailable');
    expect(JSON.stringify(card.blocks)).toContain('subscription status is not used as evidence of a purchase');
  });

  it('gives MRR exactly as the Billing screen does, and last week\'s from the subscriptions paying then', () => {
    const figures = billingFigures(book(), { now: monday, until: new Date('2026-11-02T05:00:00Z') });
    expect(figures.products['caremetric-intel']).toEqual({ mrrCents: 14800, previousMrrCents: 9900 });
    expect(figures.products.carebase).toEqual({ mrrCents: 0, previousMrrCents: 0 });
    expect(billingFigures(null, { now: monday, until: monday })).toBeNull();
  });

  it('maps Search Console properties to products by their host and leaves other sites out', () => {
    const figures = searchFigures({ properties: [
      { property: 'sc-domain:caremetricintel.com', ok: true, current: { clicks: 10.4 }, previous: { clicks: 3 } },
      { property: 'https://www.caremetricintel.com/', ok: false, code: 'not_permitted' },
      { property: 'https://home.cmcarebase.com/', ok: true, current: { clicks: 2 }, previous: { clicks: 1 } },
      { property: 'sc-domain:help.caremetric.ai', ok: true, current: { clicks: 99 }, previous: { clicks: 99 } },
    ] });
    expect(figures.products).toEqual({
      carebase: { clicks: 2, previous: 1, properties: 1, failed: 0 }, 'caremetric-intel': { clicks: 10, previous: 3, properties: 1, failed: 1 },
    });
  });

  it('ranks what needs the owner and keeps three', () => {
    const ranked = rankNeeds({ incidents: 0, approvals: { count: 1 }, accounts: 2, stuckDeals: 3, failingAds: 1, siteProblems: 4 });
    expect(ranked.kept.map(item => [item.key, item.path])).toEqual([['approvals', '/admin/team'], ['accounts', '/admin/billing?tab=customers'], ['stuck_deals', '/admin/growth']]);
    expect(ranked.more).toBe(2);
    expect(rankNeeds({}).kept).toEqual([]);
  });

  it('shows a connected visitor source and never invents one', () => {
    const shown = composeScorecard({ week: '2026-10-26', facts: { current: thisWeek, previous: lastWeek }, visitors: { products: { carebase: { visitors: 300, previous: 250 } } } });
    expect(JSON.stringify(shown.blocks)).toContain('Website visitors","300 (last week 250)');
    expect(JSON.stringify(shown.blocks)).toContain('Website visitors","Not connected');
    expect(shown.result.sources.visitors).toBe('connected');
    const none = composeScorecard({ week: '2026-10-26', facts: { current: thisWeek, previous: thisWeek } });
    expect(none.body).toContain('Nothing needs you this week.');
    expect(none.subject).toBe('Monday scorecard: nothing needs you');
  });

  describe('visitor analytics availability', () => {
    const compose = visitors => composeScorecard({ week: '2026-10-26', facts: { current: thisWeek, previous: lastWeek }, visitors });
    const source = (carebase, intel = { state: 'not_configured' }, state = 'partial') => ({ state, products: { carebase, 'caremetric-intel': intel } });
    const visitorRows = card => card.blocks.flatMap(block => block.rows ?? []).filter(([label]) => label === 'Website visitors').map(([, text]) => text);

    it('reports observed zero visitors as zero, with read status for each product', () => {
      const card = compose(source({ state: 'read', visitors: 0, previous: 0 }, { state: 'read', visitors: 30, previous: 20 }, 'read'));
      expect(visitorRows(card)).toEqual(['0 (last week 0)', '30 (last week 20)']);
      expect(card.result.products.carebase.visitors).toEqual([0, 0]);
      expect(card.result.sources).toMatchObject({ visitors: 'read', visitorProducts: { carebase: 'read', 'caremetric-intel': 'read' } });
    });

    it('shows the sessions outreach email links brought to Intel, by campaign tag, only beside a read count', () => {
      const rows = card => card.blocks.flatMap(block => block.rows ?? []).filter(([label]) => label === 'Sessions from outreach email links').map(([, text]) => text);
      const tags = [{ campaign: 'new-agency-territory-plain', sessions: 4 }, { campaign: 'web', sessions: 2 }, { campaign: 'Bad Tag', sessions: 9 }];
      expect(rows(compose(source({ state: 'not_configured' }, { state: 'read', visitors: 30, previous: 20, campaigns: tags }, 'read'))))
        .toEqual(['6 (new-agency-territory-plain 4, web 2)']);
      expect(rows(compose(source({ state: 'not_configured' }, { state: 'read', visitors: 30, previous: 20, campaigns: [] }, 'read')))).toEqual(['None this week']);
      expect(rows(compose(source({ state: 'not_configured' }, { state: 'read', visitors: 30, previous: 20 }, 'read')))).toEqual([]);
      expect(rows(compose(source({ state: 'not_configured' }, { state: 'unavailable', campaigns: tags }, 'unavailable')))).toEqual([]);
    });

    it.each([
      [{ state: 'partial', visitors: 300, previous: null }, '300 (last week unavailable)', [300, null]],
      [{ state: 'partial', visitors: null, previous: 250 }, 'Unavailable (last week 250)', [null, 250]],
      [{ state: 'partial', visitors: 300, previous: 250 }, '300 (last week 250); partial data', [300, 250]],
    ])('preserves known periods while identifying incomplete analytics: %j', (entry, text, values) => {
      const card = compose(source(entry));
      expect(visitorRows(card)).toEqual([text, 'Not connected']);
      expect(card.result.products.carebase.visitors).toEqual(values);
      expect(card.result.sources).toMatchObject({ visitors: 'partial', visitorProducts: { carebase: 'partial', 'caremetric-intel': 'not_configured' } });
      expect(JSON.stringify(card.blocks)).toContain('Website visitor analytics are incomplete');
    });

    it.each([undefined, null, '', '0', '300', -1, 2.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('does not turn an invalid current count into zero: %j', visitors => {
      const card = compose(source({ state: 'read', visitors, previous: 20 }));
      expect(visitorRows(card)[0]).toBe('Unavailable (last week 20)');
      expect(card.result.products.carebase.visitors).toEqual([null, 20]);
      expect(card.result.sources.visitorProducts.carebase).toBe('partial');
    });

    it('distinguishes an unread integration, missing product configuration and an omitted response', () => {
      const card = compose(source({ state: 'unavailable', visitors: 0, previous: 0 }));
      expect(visitorRows(card)).toEqual(['Could not be read', 'Not connected']);
      expect(card.result.products.carebase).not.toHaveProperty('visitors');
      expect(card.result.sources).toMatchObject({ visitors: 'unavailable', visitorProducts: { carebase: 'unavailable', 'caremetric-intel': 'not_configured' } });
      const omitted = compose({ state: 'read', products: { carebase: { state: 'read', visitors: 300, previous: 250 } } });
      expect(visitorRows(omitted)).toEqual(['300 (last week 250)', 'Could not be read']);
      expect(omitted.result.sources.visitors).toBe('partial');
    });

    it.each([{ state: 'unavailable' }, { unavailable: true }, {}, { state: 'surprise', products: { carebase: { visitors: 0, previous: 0 } } }])('keeps reader failures or malformed responses unavailable: %j', visitors => {
      const card = compose(visitors);
      expect(visitorRows(card)).toEqual(['Could not be read', 'Could not be read']);
      expect(card.result.sources.visitors).toBe('unavailable');
      expect(card.result.products.carebase).not.toHaveProperty('visitors');
      expect(JSON.stringify(card.blocks)).toContain('Website visitor analytics could not be read');
      expect(JSON.stringify(card.blocks)).not.toContain('No visitor analytics source is configured');
    });

    it('preserves explicit not-configured status and does not accept counts from failed or unconfigured reads', () => {
      const stale = { carebase: { state: 'read', visitors: 300, previous: 250 } };
      const missing = compose({ state: 'not_configured', products: stale });
      expect(visitorRows(missing)).toEqual(['Not connected', 'Not connected']);
      expect(missing.result.sources.visitors).toBe('not_configured');
      const failed = compose({ state: 'unavailable', products: stale });
      expect(visitorRows(failed)).toEqual(['Could not be read', 'Could not be read']);
      expect(failed.result.sources.visitors).toBe('unavailable');
    });

    it('rejects malformed per-product states and invalid pairs without adding visitor totals', () => {
      const card = compose(source({ state: 'surprise', visitors: 300, previous: 250 }, { state: 'read', visitors: null, previous: null }, 'read'));
      expect(visitorRows(card)).toEqual(['Could not be read', 'Could not be read']);
      expect(card.result.sources.visitors).toBe('unavailable');
      for (const key of ['carebase', 'caremetric-intel']) expect(card.result.products[key]).not.toHaveProperty('visitors');
    });
  });
});
