import { describe, expect, it, vi } from 'vitest';
import { allowedNumbers, candidates, textProblem, weekFigures } from './rules.mjs';
import { proposesPersonalSelling, rulesNote, strategistFeature, strategistHandlers, strategistInstantlyFeature, strategistSchema, strategistSchemaFor, strategistSystem,
  strategyProblem, watchableFor } from './index.mjs';
import { schemaDefects } from '../runtime/schema.mjs';

// A week shaped like the first one with the address check on (2026-11-16), counts only.
const week = (over = {}) => ({
  prospects: { strong: 94, strongReachable: 28, strongNoContact: 66, briefed: 22, ...over.prospects },
  roster: { unresolved: 535, resolvedInWeek: 9, ...over.roster },
  addresses: { checked: 47, unanswered: 25, ...over.addresses },
  email: { firstSent: 10, followups: 12, delivered: 28, bounced: 0, complaints: 0, replies: 0, reportViews: 0, capDays: 2, waiting: 10, ...over.email },
  conversion: { trialStarts: 2, activated: 1, paid: 0, ...over.conversion },
  spend: { marketingCents: 1036, budgetCents: 1500, budgetDays: 0, ...over.spend },
  approvals: over.approvals ?? 3,
  settings: { coldEmailCap: 10, presendCheck: 'check', productDailyLimit: 50, reportViews: true, ...over.settings },
});

describe('the strategist\'s rules', () => {
  it('turns the week into whole numbers and percents', () => {
    expect(weekFigures(week())).toMatchObject({ strong: 94, strongNoContact: 66, sent: 28, bounceRate: 0, openRate: 0, cap: 10, spendDollars: 10, budgetDollars: 15 });
    expect(weekFigures(null)).toMatchObject({ strong: 0, sent: 0, bounceRate: 0 });
  });

  it('names only constraints the figures show, most binding first', () => {
    const list = candidates(week());
    expect(list.map(candidate => candidate.key)).toEqual(['reach']);
    expect(list[0]).toMatchObject({ evidence: { strong: 94, strongNoContact: 66, share: 70 }, watch: 'strongNoContact' });
    // Bounces over 2% of at least ten sends come before everything else; a complaint at once.
    expect(candidates(week({ email: { bounced: 3 } }))[0]).toMatchObject({ key: 'deliverability', evidence: { bounceRate: 10 } });
    expect(candidates(week({ email: { complaints: 1, bounced: 0 } }))[0]).toMatchObject({ key: 'deliverability', score: 100 });
    // Bounces from before the bounce guard's window, with ten clean sends since, weigh half.
    const since = candidates(week({ email: { bounced: 3 } }).guard ? null : { ...week({ email: { bounced: 3 } }), guard: { on: true, sent: 10, bounced: 0 } });
    expect(since.find(candidate => candidate.key === 'deliverability')).toMatchObject({ score: 45, evidence: { guardSent: 10, guardBounced: 0 } });
    expect(since[0].key).toBe('reach');
  });

  it('calls the cap binding only when it held most days, approved drafts waited and bounces were low, within the setting\'s 100', () => {
    const capped = candidates(week({ prospects: { strongNoContact: 10 }, email: { capDays: 6, waiting: 12, approvedWaiting: 12, delivered: 60, bounced: 0 } }));
    expect(capped[0]).toMatchObject({ key: 'volume', evidence: { capDays: 6, cap: 10, suggestedCap: 20 } });
    expect(capped[0].move).toBe('Raise "Most cold emails a day" (Settings → Customer growth) from 10 to 20.');
    expect(candidates(week({ prospects: { strongNoContact: 10 }, email: { capDays: 6, waiting: 12, approvedWaiting: 12, delivered: 60, bounced: 2 } })).map(c => c.key)).not.toContain('volume');
    // Drafts still waiting for your approval could not go out whatever the cap.
    expect(candidates(week({ prospects: { strongNoContact: 10 }, email: { capDays: 6, waiting: 12, approvedWaiting: 2, delivered: 60, bounced: 0 } })).map(c => c.key)).not.toContain('volume');
    const near = candidates(week({ prospects: { strongNoContact: 10 }, settings: { coldEmailCap: 98, productDailyLimit: 100 }, email: { capDays: 6, approvedWaiting: 12, delivered: 600, bounced: 0 } }));
    expect(near.find(c => c.key === 'volume').evidence.suggestedCap).toBe(100);
    expect(candidates(week({ prospects: { strongNoContact: 10 }, settings: { coldEmailCap: 100, productDailyLimit: 100 }, email: { capDays: 6, approvedWaiting: 12, delivered: 600, bounced: 0 } }))
      .map(c => c.key)).not.toContain('volume');
  });

  it('names the limit that was reached: Intel\'s own daily limit is checked before the shared cold-email cap', () => {
    // Both at 10 and both reached: raising only one would change nothing, so both are raised.
    const both = candidates(week({ prospects: { strongNoContact: 10 }, settings: { coldEmailCap: 10, productDailyLimit: 10 }, email: { capDays: 5, limitDays: 5, approvedWaiting: 12, delivered: 60, bounced: 0 } }));
    expect(both[0]).toMatchObject({ key: 'volume', evidence: { cap: 10, productLimit: 10, suggestedCap: 20 } });
    expect(both[0].move).toBe('Raise Intel\'s "Maximum messages per day" (Growth) from 10 to 20 and "Most cold emails a day" (Settings → Customer growth) from 10 to 20.');
    // Intel's limit lower and reached; the cap never was: only Intel's is raised.
    const product = candidates(week({ prospects: { strongNoContact: 10 }, settings: { coldEmailCap: 50, productDailyLimit: 8 }, email: { capDays: 0, limitDays: 6, approvedWaiting: 12, delivered: 60, bounced: 0 } }));
    expect(product[0]).toMatchObject({ key: 'volume', evidence: { limitDays: 6, suggestedCap: 16 } });
    expect(product[0].move).toBe('Raise Intel\'s "Maximum messages per day" (Growth) from 8 to 16.');
    expect(product[0].headline).toMatch(/^Intel's own limit of 8 emails a day was reached on 6 of 7 days/);
    // CareBase filled the shared cap while Intel stayed under its own lower limit: the cap is what was reached, and only it is raised.
    const shared = candidates(week({ prospects: { strongNoContact: 10 }, settings: { coldEmailCap: 50, productDailyLimit: 8 }, email: { capDays: 5, limitDays: 0, approvedWaiting: 12, delivered: 60, bounced: 0 } }));
    expect(shared[0].move).toBe('Raise "Most cold emails a day" (Settings → Customer growth) from 50 to 55.');
    expect(shared[0].headline).toMatch(/^The cold-email cap of 50 a day was reached on 5 of 7 days/);
  });

  it('raises the address checks only when the people finder ran out of them, and otherwise names where the strong fits stopped', () => {
    // The first note (2026-11-16): the limit was 100 and never reached; nobody was named at 68 (53 not matched to a Medicare record),
    // someone at 24.
    const stopped = { prospects: { strong: 110, strongNoContact: 92, noContactSteps: { noWebsite: 0, notSearched: 0, unnamed: 68, unnamedUnmatched: 53, namedNoAddress: 24 } },
      addresses: { finder: { searched: 110, found: 5, ranOutDays: 0 } }, settings: { addressChecks: 100, addressMode: 'verify' } };
    const unnamed = candidates(week(stopped)).find(c => c.key === 'reach');
    expect(unnamed.headline).toBe('92 of 110 strong-fit agencies (84%) have no address the team may write to; the people finder named nobody at 68 of them, 53 not matched to a Medicare record.');
    expect(unnamed.move).toMatch(/^Import the owner's or administrator's work address you know for the highest-fit of them on Growth/);
    expect(unnamed.move).not.toMatch(/Most address checks a day/);
    expect(unnamed.evidence).toMatchObject({ unnamed: 68, unmatched: 53, namedNoAddress: 24, checksRanOutDays: 0, addressChecks: 100 });
    // Ran out on two or more days: the limit is raised, doubled, within the setting's 500.
    const ranOut = candidates(week({ ...stopped, addresses: { finder: { ranOutDays: 3 } } })).find(c => c.key === 'reach');
    expect(ranOut.move).toBe('Raise "Most address checks a day" (Settings → Customer growth) from 100 to 200.');
    expect(ranOut.evidence).toMatchObject({ checksRanOutDays: 3, suggestedChecks: 200 });
    expect(candidates(week({ ...stopped, addresses: { finder: { ranOutDays: 1 } } })).find(c => c.key === 'reach').move).not.toMatch(/Most address checks/);
    expect(candidates(week({ ...stopped, addresses: { finder: { ranOutDays: 5 } }, settings: { addressChecks: 400 } })).find(c => c.key === 'reach').move).toMatch(/from 400 to 500\.$/);
    expect(candidates(week({ ...stopped, addresses: { finder: { ranOutDays: 5 } }, settings: { addressChecks: 500 } })).find(c => c.key === 'reach').move).not.toMatch(/Most address checks/);
    // Named but no address: guessing off, it is turned on; on, the mail servers are named and the addresses asked of the owner.
    const named = { ...stopped, prospects: { ...stopped.prospects, noContactSteps: { unnamed: 10, namedNoAddress: 70 } }, addresses: { finder: { acceptsAll: 12, noAnswer: 9 } } };
    expect(candidates(week({ ...named, settings: { addressMode: 'published' } })).find(c => c.key === 'reach').move)
      .toBe('Set "Finding people\'s addresses" (Settings → Customer growth) to also guess and check addresses with the business\'s mail server.');
    const servers = candidates(week(named)).find(c => c.key === 'reach');
    expect(servers.headline).toMatch(/at 70 the finder named someone but no mail server confirmed an address \(12 accept any, 9 no answer\)\.$/);
    expect(servers.move).toMatch(/^Import the named people's work addresses you know/);
    // No website, or not reached yet.
    expect(candidates(week({ ...stopped, prospects: { ...stopped.prospects, noContactSteps: { noWebsite: 80, unnamed: 12 } } })).find(c => c.key === 'reach').move)
      .toMatch(/^Raise "Most roster agencies to look up a day"/);
    expect(candidates(week({ ...stopped, prospects: { ...stopped.prospects, noContactSteps: { notSearched: 80 } } })).find(c => c.key === 'reach').move)
      .toMatch(/^Leave the people finder running/);
    // Facts from before the steps were counted never suggest a raise.
    const legacy = candidates(week()).find(c => c.key === 'reach');
    expect(legacy.headline).toBe('66 of 94 strong-fit agencies (70%) have no address the team may write to.');
    expect(legacy.move).not.toMatch(/Most address checks/);
    // Every number a reach headline or move writes is one the model may write too.
    for (const candidate of [unnamed, ranOut, servers, legacy]) {
      expect(textProblem(`${candidate.headline} ${candidate.move}`, allowedNumbers(week(stopped), null, [candidate]))).toBeNull();
    }
  });

  it('names the settings as Settings shows them', () => {
    expect(candidates(week({ prospects: { strongReachable: 2, strongNoContact: 10 }, email: { waiting: 0, approvedWaiting: 0 } })).find(c => c.key === 'supply').move)
      .toBe('Raise "Most roster agencies to look up a day" (Settings → Customer growth): 535 roster agencies still have no confirmed website.');
    expect(candidates(week({ spend: { budgetDays: 4 } })).find(c => c.key === 'budget').move).toMatch(/"Most account briefs a day" \(Settings → Customer growth\)/);
  });

  it('tells addresses waiting for your permission from missing ones, and never counts unrecorded report opens as zero', () => {
    const waiting = candidates(week({ prospects: { strongNoContact: 6, strongAwaitingPermission: 60 } }));
    expect(waiting[0]).toMatchObject({ key: 'permission', evidence: { awaitingPermission: 60, share: 64 }, watch: 'awaitingPermission' });
    expect(waiting.map(c => c.key)).not.toContain('reach');
    expect(waiting[0].move).toMatch(/^Decide the addresses waiting on Growth/);
    const quiet = { prospects: { strongNoContact: 10 }, email: { delivered: 20, bounced: 0, replies: 0, reportViews: 0, firstSent: 20 } };
    const unrecorded = candidates(week({ ...quiet, settings: { reportViews: false } }), week(quiet)).find(c => c.key === 'engagement');
    expect(unrecorded).toMatchObject({ evidence: { sentTwoWeeks: 40, replies: 0 }, watch: 'replies' });
    expect(unrecorded.evidence).not.toHaveProperty('openRateTwoWeeks');
    expect(unrecorded.headline).toMatch(/report opens are not being recorded/);
  });

  it('takes the bounce rate over every cold email attempted, not only those whose delivery has been reported', () => {
    expect(weekFigures(week({ email: { sent: 100, delivered: 9, bounced: 1 } }))).toMatchObject({ sent: 100, bounceRate: 1 });
    expect(candidates(week({ email: { sent: 100, delivered: 9, bounced: 1 } })).map(c => c.key)).not.toContain('deliverability');
  });

  it('judges the message over two weeks, and interest without trials, and trials without first value', () => {
    const quiet = { prospects: { strongNoContact: 10 }, email: { delivered: 20, bounced: 0, replies: 0, reportViews: 1, firstSent: 20 } };
    expect(candidates(week(quiet)).map(c => c.key)).not.toContain('engagement');
    expect(candidates(week(quiet), week(quiet)).find(c => c.key === 'engagement')).toMatchObject({ evidence: { sentTwoWeeks: 40, reportViewsTwoWeeks: 2, openRateTwoWeeks: 5 } });
    // Opens the week before count too: a busy week then a quiet one is not a pattern.
    expect(candidates(week(quiet), week({ email: { delivered: 20, bounced: 0, replies: 0, reportViews: 20, firstSent: 20 } })).map(c => c.key)).not.toContain('engagement');
    expect(candidates(week({ prospects: { strongNoContact: 10 }, email: { replies: 2 }, conversion: { trialStarts: 0 } }))[0].key).toBe('conversion');
    expect(candidates(week({ prospects: { strongNoContact: 10 }, conversion: { trialStarts: 1, activated: 0 } }), week({ conversion: { trialStarts: 1, activated: 0 } }))
      .map(c => c.key)).toContain('activation');
  });

  // Marketing review, December 6, 2026: the state launches send Intel's cold email from Instantly, and the strategist read only the Hub's.
  it('reads the Instantly campaigns\' week beside the Hub\'s own', () => {
    const quietHub = { prospects: { strongNoContact: 10 }, email: { firstSent: 0, followups: 0, delivered: 0, bounced: 0, replies: 0, reportViews: 0 } };
    expect(weekFigures({ ...week(quietHub), instantly: { sent: 210, replies: 3, bounced: 4, unsubscribed: 1 } }))
      .toMatchObject({ sent: 0, instantlySent: 210, instantlyReplies: 3, instantlyBounced: 4, instantlyBounceRate: 2, instantlyUnsubscribed: 1 });
    expect(weekFigures(week())).toMatchObject({ instantlySent: 0, instantlyReplies: 0, instantlyBounceRate: 0 });
    // Bouncing campaigns are a deliverability constraint with their own move and figure.
    const bouncing = candidates({ ...week(quietHub), instantly: { sent: 200, replies: 1, bounced: 12 } });
    expect(bouncing[0]).toMatchObject({ key: 'deliverability', score: 90, watch: 'instantlyBounceRate', evidence: { instantlyBounced: 12, instantlySent: 200, instantlyBounceRate: 6 } });
    expect(bouncing[0].headline).toBe('12 of 200 emails the Instantly campaigns sent bounced for good (6%), above the 2% rule for sending more.');
    expect(bouncing[0].move).toMatch(/^Keep the Instantly campaigns' daily limits where they are/);
    expect(candidates({ ...week(quietHub), instantly: { sent: 200, bounced: 2 } }).map(c => c.key)).not.toContain('deliverability');
    // One deliverability candidate only: the worse of the two senders.
    const both = candidates({ ...week({ email: { bounced: 3 } }), instantly: { sent: 200, bounced: 5 } }).filter(c => c.key === 'deliverability');
    expect(both).toHaveLength(1);
    expect(both[0].watch).toBe('bounceRate');
    // Equal scores go to the worse bounce rate: 5 of 100 from the Hub and 40 of 100 from Instantly both score 90.
    const tied = candidates({ ...week({ email: { firstSent: 0, followups: 0, delivered: 95, bounced: 5 } }), instantly: { sent: 100, bounced: 40 } }).filter(c => c.key === 'deliverability');
    expect(tied).toMatchObject([{ score: 90, watch: 'instantlyBounceRate', evidence: { instantlyBounceRate: 40 } }]);
    const hubWorse = candidates({ ...week({ email: { firstSent: 0, followups: 0, delivered: 60, bounced: 40 } }), instantly: { sent: 100, bounced: 5 } }).filter(c => c.key === 'deliverability');
    expect(hubWorse).toMatchObject([{ score: 90, watch: 'bounceRate' }]);
    // Two weeks of Instantly email with no reply is the message, judged on replies alone.
    const unanswered = candidates({ ...week(quietHub), instantly: { sent: 120, replies: 0 } }, { ...week(quietHub), instantly: { sent: 90, replies: 0 } });
    expect(unanswered.find(c => c.key === 'engagement')).toMatchObject({ watch: 'instantlyReplies', evidence: { instantlySentTwoWeeks: 210, instantlyReplies: 0 },
      headline: '210 emails from the Instantly campaigns in two weeks drew no reply.' });
    expect(candidates({ ...week(quietHub), instantly: { sent: 120, replies: 0 } }, { ...week(quietHub), instantly: { sent: 90, replies: 1 } }).map(c => c.key)).not.toContain('engagement');
    // A week that could not be read is not a week without replies: two weeks need both reads.
    expect(candidates({ ...week(quietHub), instantly: { sent: 120, replies: 0 } }, week(quietHub)).map(c => c.key)).not.toContain('engagement');
    expect(candidates(week(quietHub), { ...week(quietHub), instantly: { sent: 120, replies: 0 } }).map(c => c.key)).not.toContain('engagement');
    // Replies to Instantly count as interest: without trials they are the conversion constraint.
    const interest = candidates({ ...week({ ...quietHub, conversion: { trialStarts: 0 } }), instantly: { sent: 120, replies: 4 } });
    expect(interest[0]).toMatchObject({ key: 'conversion', evidence: { replies: 0, instantlyReplies: 4, allReplies: 4 } });
    expect(interest[0].headline).toBe('4 replies and 0 report opens last week, and no trial started.');
    // With no report opened, the move reaches the people who replied, not report openers.
    expect(interest[0].move).toBe('Answer each reply to the Instantly campaigns with a direct trial offer in one step.');
    expect(proposesPersonalSelling(interest[0].move)).toBe(false);
    expect(candidates({ ...week({ ...quietHub, email: { ...quietHub.email, reportViews: 3 }, conversion: { trialStarts: 0 } }), instantly: { sent: 120, replies: 4 } })
      .find(c => c.key === 'conversion').move).toMatch(/^Make the second email to agencies that opened their report/);
    // Every number the Instantly candidates write is one the model may write too, and no move sells in person.
    for (const [facts, previous, list] of [[{ ...week(quietHub), instantly: { sent: 200, replies: 1, bounced: 12 } }, null, bouncing],
      [{ ...week(quietHub), instantly: { sent: 120, replies: 0 } }, { ...week(quietHub), instantly: { sent: 90, replies: 0 } }, unanswered]]) {
      for (const candidate of list) {
        expect(textProblem(`${candidate.headline} ${candidate.move}`, allowedNumbers(facts, previous, [candidate])), candidate.key).toBeNull();
        expect(proposesPersonalSelling(candidate.move), candidate.key).toBe(false);
      }
    }
  });

  it('allows only the week\'s own numbers in the text, and no links, addresses or titles', () => {
    const list = candidates(week());
    const numbers = allowedNumbers(week(), null, list);
    expect(textProblem('66 of 94 strong fits (70%) have no address; 7 days.', numbers)).toBeNull();
    expect(textProblem('Send 40 emails a day.', numbers)).toBe('unlisted_number');
    expect(textProblem('1,500 is not a figure here.', numbers)).toBe('unlisted_number');
    expect(textProblem('Write to info@example.org.', numbers)).toBe('contact_detail');
    expect(textProblem('Call Dr. Smith.', numbers)).toBe('personal_information');
  });
});

describe('the weekly strategist', () => {
  const features = new Set([strategistFeature]);
  const task = (over = {}) => ({ id: 'task', agentKey: 'chief_of_staff', kind: 'strategy.weekly', sourceKind: 'schedule', runAfter: '2026-11-16T12:35:00Z', ...over });
  const answer = { constraint: 'reach', headline: '66 of 94 strong-fit agencies have no address the team may write to.',
    why: 'Most strong fits cannot be reached, so more sending or better emails cannot help yet.', move: 'Raise "Most address checks a day".', watch: 'strongNoContact' };
  const harness = ({ output = answer, outcome = 'completed', note = null, configured = true, throws = null, on = true } = {}) => {
    const store = { strategyFacts: vi.fn(async ({ since }) => (since.toISOString() < '2026-11-08T00:00:00Z' ? week({ email: { firstSent: 3 } }) : week())),
      strategyNote: vi.fn(async when => (when === '2026-11-09' ? note : when === '2026-11-02' ? { constraint: 'volume', move: 'Raise the cap.', watch: 'firstSent', figures: { firstSent: 3 } } : null)),
      strategySave: vi.fn(async () => true) };
    const model = { configured, run: vi.fn(async (_task, request) => {
      if (throws) throw throws;
      const verdict = request.validate(output);
      return verdict === undefined ? { outcome, output, model: 'top-model' } : { outcome: 'no_result', errorCode: 'output_invalid' };
    }) };
    const run = strategistHandlers({ store, model, features, enabled: () => on })['strategy.weekly'];
    return { store, model, run };
  };
  const now = () => new Date('2026-11-16T12:35:00Z');

  it('asks for its answer in a format the model runtime accepts', () => {
    expect(schemaDefects(strategistSchema)).toEqual([]);
  });

  it('is registered only with the feature declared', () => {
    expect(strategistHandlers({ store: { strategyFacts: vi.fn() } })).toEqual({});
    expect(Object.keys(strategistHandlers({ store: { strategyFacts: vi.fn() }, features }))).toEqual(['strategy.weekly']);
  });

  it('names last week\'s constraint with the model, from the candidates and last week\'s note, and saves it for the reported week', async () => {
    const { store, model, run } = harness();
    const outcome = await run(task(), { now });
    // Two quiet weeks of 56 cold emails make the message a candidate too; the model chose among both.
    expect(outcome.result).toEqual({ week: '2026-11-09', constraint: 'reach', chosenBy: 'model', candidates: ['reach', 'engagement'] });
    const request = model.run.mock.calls[0][1];
    expect(request).toMatchObject({ tier: 'quality', effort: 'high', promptVersion: 'strategist.6' });
    const user = JSON.parse(request.user);
    expect(user.week).toEqual({ from: '2026-11-09', to: '2026-11-15' });
    expect(user.candidates.map(c => c.key)).toEqual(['reach', 'engagement']);
    expect(user.lastWeek).toMatchObject({ constraint: 'volume', watch: 'firstSent', watchedThen: 3, watchedNow: 10 });
    expect(user.weekBefore).not.toHaveProperty('strong');
    expect(user.figures).toMatchObject({ strong: 94, ready: 28 });
    expect(JSON.stringify(user)).not.toMatch(/@/);
    expect(store.strategySave).toHaveBeenCalledWith('2026-11-09', expect.objectContaining({ ...answer, chosenBy: 'model', model: 'top-model',
      candidates: [expect.objectContaining({ key: 'reach' }), expect.objectContaining({ key: 'engagement' })] }));
  });

  it('lets the model quote last week\'s watched figure as last week\'s note recorded it', async () => {
    const harnessed = harness({ output: { ...answer, why: 'Strong fits with no address went from 81 to 66; the move did not work.' } });
    harnessed.store.strategyNote.mockImplementation(async when => (when === '2026-11-02' ? { constraint: 'reach', move: 'Raise checks.', watch: 'strongNoContact', figures: { strongNoContact: 81 } } : null));
    expect((await harnessed.run(task(), { now })).result).toMatchObject({ chosenBy: 'model' });
    expect(JSON.parse(harnessed.model.run.mock.calls[0][1].user).lastWeek).toMatchObject({ watchedThen: 81, watchedNow: 66 });
  });

  it('falls back to the rules when the model is not configured, fails, or writes what the checks refuse', async () => {
    for (const setup of [{ configured: false }, { throws: Object.assign(new Error('x'), { code: 'ai_not_configured' }) },
      { output: { ...answer, move: 'Send 40 a day.' } }, { output: { ...answer, constraint: 'volume' } }]) {
      const { store, run } = harness(setup);
      const outcome = await run(task(), { now });
      expect(outcome.result).toMatchObject({ constraint: 'reach', chosenBy: 'rules' });
      expect(store.strategySave.mock.calls[0][1]).toMatchObject({ constraint: 'reach', chosenBy: 'rules', model: null, headline: expect.stringMatching(/^66 of 94/) });
    }
  });

  it('writes a scheduled week once, only while the owner has it on; Run now always writes', async () => {
    expect((await harness({ on: false }).run(task(), { now })).result).toEqual({ skipped: 'off' });
    const done = harness({ note: { constraint: 'reach' } });
    expect((await done.run(task(), { now })).result).toEqual({ skipped: 'already_written', week: '2026-11-09' });
    expect(done.store.strategySave).not.toHaveBeenCalled();
    const asked = harness({ note: { constraint: 'reach' }, on: false });
    expect((await asked.run(task({ sourceKind: 'owner' }), { now })).result).toMatchObject({ week: '2026-11-09', chosenBy: 'model' });
  });

  it('checks an answer against the week and writes a plain note when nothing stood out', () => {
    const list = candidates(week());
    const numbers = allowedNumbers(week(), null, list);
    expect(strategyProblem(answer, list, numbers)).toBeNull();
    expect(strategyProblem({ ...answer, watch: 'mood' }, list, numbers)).toBe('unknown_watch');
    expect(strategyProblem({ ...answer, why: '' }, list, numbers)).toBe('bad_why');
    expect(rulesNote([])).toMatchObject({ constraint: 'none', watch: null });
    expect(rulesNote(list)).toMatchObject({ constraint: 'reach', watch: 'strongNoContact', why: 'The rules ranked this first, and nothing else crossed a rule.' });
  });

  // Workforce review, December 2, 2026. The note for the week of November 23 advised offering "to walk the agency through its own report":
  // CareMetric sells in writing and does no personal demos, and the strategist had never been told.
  it('refuses a move that sells in person, and tells the strategist how CareMetric sells', () => {
    const list = candidates(week());
    const numbers = allowedNumbers(week(), null, list);
    for (const move of ['Keep the report as the lead and offer to walk the agency through its own report.', 'Offer a short phone call to every agency that opened its report.',
      'Add a demo to the second email.', 'Schedule a meeting with each strong fit.']) {
      expect(proposesPersonalSelling(move), move).toBe(true);
      expect(strategyProblem({ ...answer, move }, list, numbers), move).toBe('personal_selling');
    }
    for (const move of ['Make the second email to agencies that opened their report a direct trial offer with one step.', 'Point the first email to the walkthrough page and invite a reply by email.',
      'Raise "Most cold emails a day" (Settings → Customer growth) from 10 to 20.']) expect(proposesPersonalSelling(move), move).toBe(false);
    // Every move the rules themselves write stays inside the rule.
    for (const candidate of list) expect(proposesPersonalSelling(candidate.move), candidate.key).toBe(false);
    expect(strategistSystem).toMatch(/Selling is self-serve and in writing: never propose a phone call, a meeting, a demo, a conversation or walking anyone through anything in person/);
  });

  it('reads the Instantly campaigns\' week only once the database accepts their figures, and goes on without them when Instantly cannot be read', async () => {
    const campaigns = { 'a1': { sent: 120, replies: 0, bounced: 1, unsubscribed: 0 }, 'b2': { sent: 80, replies: 0, bounced: 0, unsubscribed: 1 } };
    const instantly = { configured: true, analytics: vi.fn(async () => campaigns) };
    const store = { strategyFacts: vi.fn(async () => week()), strategyNote: vi.fn(async () => null), strategySave: vi.fn(async () => true) };
    const model = { configured: true, run: vi.fn(async () => ({ outcome: 'no_result' })) };
    const both = new Set([strategistFeature, strategistInstantlyFeature]);
    await strategistHandlers({ store, model, features: both, enabled: () => true, instantly })['strategy.weekly'](task(), { now });
    expect(instantly.analytics.mock.calls.map(([options]) => [options.since, options.until])).toEqual([['2026-11-09', '2026-11-15'], ['2026-11-02', '2026-11-08']]);
    const request = model.run.mock.calls[0][1];
    expect(JSON.parse(request.user).figures).toMatchObject({ instantlySent: 200, instantlyReplies: 0, instantlyBounced: 1 });
    expect(request.schema.properties.watch.enum).toContain('instantlyReplies');
    expect(JSON.parse(request.user).instantlyRead).toEqual({ week: true, weekBefore: true });
    expect(store.strategySave.mock.calls[0][1].figures).toMatchObject({ instantlySent: 200 });
    // Two weeks of 200 unanswered Instantly emails are offered beside the Hub's own candidates.
    expect(store.strategySave.mock.calls[0][1].candidates.map(c => c.key)).toContain('engagement');

    // Without the feature nothing is read from Instantly, and no Instantly figure can be named to watch.
    instantly.analytics.mockClear(); model.run.mockClear();
    await strategistHandlers({ store, model, features, enabled: () => true, instantly })['strategy.weekly'](task({ sourceKind: 'owner' }), { now });
    expect(instantly.analytics).not.toHaveBeenCalled();
    expect(model.run.mock.calls[0][1].schema.properties.watch.enum).not.toContain('instantlyReplies');
    expect(strategyProblem({ ...answer, watch: 'instantlyReplies' }, candidates(week()), allowedNumbers(week(), null, candidates(week())), watchableFor(false))).toBe('unknown_watch');
    expect(schemaDefects(strategistSchemaFor(watchableFor(false)))).toEqual([]);

    // Instantly failing is logged by its code, and the week is judged on the Hub's figures alone.
    const log = vi.fn();
    const failing = { configured: true, analytics: vi.fn(async () => { throw Object.assign(new Error('down'), { code: 'instantly_http_503' }); }) };
    store.strategySave.mockClear();
    const outcome = await strategistHandlers({ store, model, features: both, enabled: () => true, instantly: failing, log })['strategy.weekly'](task({ sourceKind: 'owner' }), { now });
    expect(outcome.result).toMatchObject({ week: '2026-11-09' });
    expect(log).toHaveBeenCalledWith(JSON.stringify({ event: 'hub_strategist_instantly_unread', code: 'instantly_http_503' }));
    expect(JSON.parse(model.run.mock.calls.at(-1)[1].user).instantlyRead).toEqual({ week: false, weekBefore: false });
    expect(store.strategySave.mock.calls[0][1].figures).toMatchObject({ instantlySent: 0 });
  });

  it('says there was nothing to measure only when neither sender sent anything', () => {
    const quiet = rulesNote([], { sent: 0, instantlySent: 0 }, { instantly: true });
    expect(quiet).toMatchObject({ constraint: 'none', watch: null, headline: 'No cold email went out last week, from the Hub or the Instantly campaigns, so there was nothing to measure.' });
    expect(quiet.move).toContain('the campaigns on State launches');
    expect(rulesNote([], { sent: 0, instantlySent: 150 }, { instantly: true }).headline).toBe('No single stage of the funnel held the week back.');
  });

  it('says there was nothing to measure, not that nothing held the week back, when the Hub sent no cold email', () => {
    const quiet = rulesNote([], { sent: 0 });
    expect(quiet).toMatchObject({ constraint: 'none', watch: null, headline: 'No cold email went out from the Hub last week, so there was nothing to measure.' });
    expect(quiet.move).toContain('"Send growth email" in Settings → Customer growth');
    expect(quiet.move).not.toMatch(/Keep the current settings/);
    expect(rulesNote([], { sent: 12 }).headline).toBe('No single stage of the funnel held the week back.');
    expect(rulesNote([]).headline).toBe('No single stage of the funnel held the week back.');
  });
});
