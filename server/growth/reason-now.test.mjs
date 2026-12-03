import { describe, expect, it, vi } from 'vitest';
import { crowdedFromClaim, monthDay, reasonNow, recentReleases, releaseCacheMs, releaseNews, releaseSource } from './reason-now.mjs';
import { draftMessage, criticMaxTokens, criticPromptVersion } from './draft.mjs';
import { readCampaign, campaignBlock } from './campaign.mjs';
import { liveEvaluationCases, gradeCase } from './live-evaluation.mjs';

const now = new Date('2026-11-25T15:00:00Z');
const daysAgo = days => new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
const long = iso => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const record = (extra = '') => ({ id: 'cms', source_url: 'https://data.cms.gov/provider-data/', observed_at: now.toISOString(),
  claim: `CMS Provider of Services file, 2026Q3: Valley Home Health (CCN 397001) is a Medicare-certified home health agency in Erie, PA; ownership type: Proprietary${extra}.` });
const site = { id: 'site', source_url: 'https://valleyhh.example/about', observed_at: now.toISOString(), claim: 'Valley Home Health serves Erie County.' };
const news = { id: 'news', source_url: 'https://valleyhh.example/news', observed_at: daysAgo(3), claim: 'Valley Home Health is hiring a community liaison.' };
const release = (title, published) => ({ dataset: 'x', title, data_year: '2025', period_start: null, period_end: null, published, loaded: daysAgo(1) });

describe('the one dated reason a first email goes now', () => {
  it('prefers the brief\'s newest dated trigger, then an undated one from a page read this month', () => {
    const triggers = [{ fact: 'It opened an office in Meadville.', date: daysAgo(40), sourceId: 'site' }, { fact: 'It is hiring a community liaison.', date: daysAgo(10), sourceId: 'news' }];
    expect(reasonNow({ sources: [site, news, record()], triggers, now })).toEqual({ kind: 'trigger', fact: 'It is hiring a community liaison.', date: daysAgo(10), sourceId: 'news' });
    // Too old, from evidence the draft was not given, or undated from a page read long ago: not a reason.
    expect(reasonNow({ sources: [site], triggers: [{ fact: 'It opened an office.', date: daysAgo(200), sourceId: 'site' }], now })).toBeNull();
    expect(reasonNow({ sources: [site], triggers: [{ fact: 'It is hiring.', date: daysAgo(5), sourceId: 'elsewhere' }], now })).toBeNull();
    expect(reasonNow({ sources: [{ ...news, observed_at: daysAgo(45) }], triggers: [{ fact: 'It is hiring.', date: null, sourceId: 'news' }], now })).toBeNull();
    expect(reasonNow({ sources: [news], triggers: [{ fact: 'It is hiring.', date: '', sourceId: 'news' }], now })).toEqual({ kind: 'trigger', fact: 'It is hiring.', date: null, sourceId: 'news' });
  });

  it('reads a recent certification or change of ownership from the Medicare record, and nothing older', () => {
    expect(reasonNow({ sources: [record(`; certified ${long(daysAgo(200))}`)], setting: 'home_health', now })).toEqual({ kind: 'record', fact: `Medicare certified it on ${long(daysAgo(200))}.`, date: daysAgo(200), sourceId: 'cms' });
    expect(reasonNow({ sources: [record(`; certified ${long(daysAgo(900))}; change of ownership recorded ${long(daysAgo(90))}`)], setting: 'home_health', now }))
      .toEqual({ kind: 'record', fact: `A change of ownership was recorded with Medicare on ${long(daysAgo(90))}.`, date: daysAgo(90), sourceId: 'cms' });
    expect(reasonNow({ sources: [record(`; certified ${long(daysAgo(900))}; change of ownership recorded ${long(daysAgo(500))}`)], setting: 'home_health', now })).toBeNull();
    // A date in a web page's words is not the Medicare record's.
    expect(reasonNow({ sources: [{ ...site, claim: `Valley Home Health was certified ${long(daysAgo(30))}.` }], now })).toBeNull();
  });

  it('names a crowded county as a count, and a Medicare payment change with no percent, after a certification', () => {
    const county = { id: 'county', source_url: 'https://data.cms.gov/', observed_at: now.toISOString(),
      claim: '48 home health agencies located in Allegheny County (CMS Post-Acute Care Utilization, 2023).' };
    expect(crowdedFromClaim(county.claim)).toMatchObject({ count: 48, place: 'Allegheny County' });
    expect(crowdedFromClaim('9 hospices located in Erie County (CMS).')).toBeNull();
    expect(crowdedFromClaim('48 home health agencies located in Erie County, rank 9 (CMS).')).toBeNull();
    expect(reasonNow({ sources: [site, county], setting: 'home_health', now })).toEqual({ kind: 'crowded', fact: 'Allegheny County has 48 home health agencies, by CMS\'s count.', date: null, sourceId: 'county' });
    expect(reasonNow({ sources: [site], paymentCut: true, setting: 'hospice', now })).toEqual({ kind: 'payment', fact: 'Medicare adjusted payments for hospice this year.', date: null, sourceId: 'payment' });
    expect(reasonNow({ sources: [site], paymentCut: false, now })).toBeNull();
    // A certification still comes first. The payment line and the county count wait.
    expect(reasonNow({ sources: [record(`; certified ${long(daysAgo(40))}`), county], setting: 'home_health', paymentCut: true, now }).kind).toBe('record');
    expect(releaseSource({ kind: 'payment', fact: 'Medicare adjusted payments for home health this year.' }).id).toBe('payment');
  });

  it('names a new CMS release for the reader\'s own kind of care, by its month and day, and never one it cannot date', () => {
    const releases = [release('Home Health Care - Provider Data', daysAgo(12)), release('Hospice - Provider Data', daysAgo(5)), release('Nursing Home Care Compare', daysAgo(2)),
      release('Home Health Care - Agencies', null), release('Home Health Care - State', daysAgo(80))];
    expect(monthDay('2026-11-12')).toBe('November 12');
    expect(releaseNews(releases, { setting: 'home_health', now })).toEqual([{ topic: 'home health', date: daysAgo(12), fact: `CMS released new home health data on ${monthDay(daysAgo(12))}.` }]);
    expect(releaseNews(releases, { setting: 'hospice', now }).map(item => item.topic)).toEqual(['hospice']);
    expect(releaseNews(releases, { setting: 'nursing_home', now }).map(item => item.topic)).toEqual(['nursing home']);
    expect(releaseNews(releases, { setting: 'both', now }).map(item => item.topic)).toEqual(['hospice', 'home health']);
    expect(releaseNews(releases, { setting: 'agency', now })).toEqual([]);
    expect(reasonNow({ sources: [site], releases, setting: 'home_health', now })).toEqual({ kind: 'release', fact: `CMS released new home health data on ${monthDay(daysAgo(12))}.`, date: daysAgo(12), sourceId: 'release' });
    // The release is a source for the checks only; no year, no file name.
    const source = releaseSource(reasonNow({ sources: [site], releases, setting: 'home_health', now }), now);
    expect(source).toMatchObject({ id: 'release', claim: `CMS released new home health data on ${monthDay(daysAgo(12))}.` });
    expect(source.claim).not.toMatch(/20\d\d|Provider Data/);
    expect(releaseSource(null)).toBeNull();
    // Nothing dated at all: no reason, and the email says only that the report is ready.
    expect(reasonNow({ sources: [site], releases: [], now })).toBeNull();
  });

  it('never substitutes Medicare agency or nursing-home facts for personal care, assisted living or unknown settings', () => {
    const recent = record(`; certified ${long(daysAgo(25))}`);
    const county = { id:'county', claim:'48 home health agencies located in Erie County (CMS Post-Acute Care Utilization, 2023).' };
    const releases = [release('Home Health Care - Provider Data',daysAgo(3)),release('Hospice - Provider Data',daysAgo(2)),release('Nursing Home Care Compare',daysAgo(1))];
    for (const setting of ['personal_care','assisted_living','residential','agency','general','unspecified','adult_family_home','unknown','toString']) {
      expect(releaseNews(releases,{setting,now}),setting).toEqual([]);
      expect(reasonNow({sources:[recent,county],releases,setting,now,paymentCut:true}),setting).toBeNull();
    }
    expect(reasonNow({sources:[recent,county],setting:'hospice',now})).toBeNull();
    expect(reasonNow({sources:[recent,county],setting:'nursing_home',now,paymentCut:true})).toBeNull();
    expect(reasonNow({setting:'both',now,paymentCut:true})).toBeNull();
    expect(crowdedFromClaim('48 home health agencies located in Erie County (State licensing agency).')).toBeNull();
    expect(crowdedFromClaim('48 personal care homes located in Erie County (State licensing agency).')).toBeNull();
    // A dated fact about the organization itself is still usable, independently of the care setting.
    expect(reasonNow({sources:[news],triggers:[{fact:'It is hiring a community liaison.',date:daysAgo(3),sourceId:'news'}],setting:'assisted_living',now})?.kind).toBe('trigger');
    const hospice = {...county,claim:'21 hospices located in Erie County (CMS Post-Acute Care Utilization, 2023).'};
    expect(reasonNow({sources:[county,hospice],setting:'hospice',now})).toMatchObject({kind:'crowded',fact:"Erie County has 21 hospices, by CMS's count."});
  });

  it('reads Intel\'s releases at most every six hours, and gives none when the feed is off or does not answer', async () => {
    let at = 0;
    const feed = { configured: true, releases: vi.fn(async () => ({ releases: [release('Hospice - Provider Data', '2026-11-20')] })) };
    expect(await recentReleases(feed, { now: () => at })).toHaveLength(1);
    expect(await recentReleases(feed, { now: () => at + 1000 })).toHaveLength(1);
    expect(feed.releases).toHaveBeenCalledTimes(1);
    expect(feed.releases.mock.calls[0][0]).toMatchObject({ sinceDays: 45 });
    at = releaseCacheMs + 1;
    await recentReleases(feed, { now: () => at });
    expect(feed.releases).toHaveBeenCalledTimes(2);
    expect(await recentReleases({ configured: false, releases: vi.fn() })).toEqual([]);
    expect(await recentReleases(null)).toEqual([]);
    expect(await recentReleases({ configured: true, releases: vi.fn(async () => { throw Object.assign(new Error('down'), { code: 'feed_unavailable' }); }) })).toEqual([]);
  });
});

describe('the drafter and the dated reason', () => {
  const report = { label: 'Free market report for Valley Home Health', url: 'https://www.caremetricintel.com/report/abc.def' };
  const intel = { id: 'oi', organization_id: 'gi', product: 'caremetric-intel', name: 'Valley Home Health', version: 1, contact_id: 'c', stage: 'qualified', touches: 0, memory: {},
    policy: { approved_claim: 'Intel shows every referral source in your county.', max_touches: 3 }, evidence: [site], events: [] };
  const work = { kind: 'outreach', action: 'First touch', success: 'Reply' };
  const body = `I put together a free market report for Valley Home Health from Medicare data.\n${report.url}\n\nCMS released new home health data on ${monthDay(daysAgo(12))}, and the report is a quick way to see the county now.`;
  const writer = (citations = ['site', 'release']) => ({ configured: true, run: vi.fn(async () => ({ outcome: 'completed', output: { subject: 'Your Valley Home Health market report', body, citations, needsHuman: false } })) });

  it('uses a matching county fact from the brief before falling back to release news', async () => {
    const countyFact = { key: 'home_health_agencies_in_county', claim: '31 home health agencies located in Erie County (CMS Post-Acute Care Utilization, 2024).', source: 'CMS' };
    const brief = { setting: 'home_health', briefVersion: 1, countyFact, triggers: [], pains: [] };
    const model = { configured: true, run: vi.fn(async () => ({ outcome: 'completed', output: {
      subject: 'Your Valley Home Health market report', body: `Erie County has 31 home health agencies, by CMS's count.\n\nI put together a market report for Valley Home Health to help plan local outreach.\n${report.url}`,
      citations: ['site', 'county'], needsHuman: false,
    } })) };
    const draft = await draftMessage({ opportunity: intel, work, task: {}, model, report, brief,
      releases: [release('Home Health Care - Provider Data', daysAgo(12))] });
    const input = JSON.parse(model.run.mock.calls[0][1].user);
    expect(input.reasonNow).toEqual({ kind: 'crowded', fact: "Erie County has 31 home health agencies, by CMS's count.", date: null, sourceId: 'county' });
    expect(input.sources.find(source => source.id === 'county')?.claim).toBe(countyFact.claim);
    expect(draft).toMatchObject({ modelGenerated: true, citations: ['site'], arms: { reason: 'crowded' } });

    // A brief for another setting must not supply a county reason or a citeable county source.
    const mismatched = writer(['site']);
    await draftMessage({ opportunity: intel, work, task: {}, model: mismatched, report, brief: { ...brief, setting: 'hospice' } });
    const withoutCounty = JSON.parse(mismatched.run.mock.calls[0][1].user);
    expect(withoutCounty.reasonNow).toBeUndefined();
    expect(withoutCounty.sources.some(source => source.id === 'county')).toBe(false);
  });

  it('tells the writer and its repair which organization evidence a county-led opening must cite', async () => {
    const brief = { setting: 'home_health', briefVersion: 1, triggers: [], pains: [], countyFact: {
      key: 'home_health_agencies_in_county', claim: '31 home health agencies located in Erie County (CMS Post-Acute Care Utilization, 2024).', source: 'CMS',
    } };
    const answer = { subject: 'A free report on Erie County', body: `Erie County has 31 home health agencies, by CMS's count. Valley Home Health serves that county. A free county report shows its hospitals and local providers.\nhttps://www.caremetricintel.com/county-report`,
      citations: ['county'], needsHuman: false };
    const model = { configured: true, run: vi.fn().mockResolvedValueOnce({ outcome: 'completed', output: answer })
      .mockResolvedValueOnce({ outcome: 'completed', output: { ...answer, citations: ['site', 'county'] } }) };
    const draft = await draftMessage({ opportunity: intel, work, task: {}, model, brief });
    for (const [, request] of model.run.mock.calls) {
      const input = JSON.parse(request.user);
      expect(input.sources.map(source => source.id)).toEqual(['site', 'county']);
      expect(input.citationRequirement).toEqual({ atLeastOneOf: ['site'] });
      expect(input.reasonNow).toMatchObject({ kind: 'crowded', date: null, sourceId: 'county' });
      expect(request.system[0].text).toMatch(/"county", "release" and "payment" cannot satisfy/);
    }
    expect(JSON.parse(model.run.mock.calls[1][1].user).fix).toContain('citationRequirement.atLeastOneOf');
    expect(draft).toMatchObject({ modelGenerated: true, citations: ['site'], arms: { reason: 'crowded' } });

    const refused = { configured: true, run: vi.fn(async () => ({ outcome: 'completed', output: answer })) };
    const problems = [];
    expect(await draftMessage({ opportunity: intel, work, task: {}, model: refused, brief, onReject: code => problems.push(code) })).toBeNull();
    expect(problems).toEqual(['citation_then_citation']);
    expect(refused.run).toHaveBeenCalledTimes(2);
  });

  it('gives the writer the reason, lets it state a release, never stores the release as a citation, and records the kind', async () => {
    const model = writer();
    const draft = await draftMessage({ opportunity: intel, work, task: {}, model, report, releases: [release('Home Health Care - Provider Data', daysAgo(12))] });
    expect(draft).toMatchObject({ modelGenerated: true, citations: ['site'] });
    expect(draft.arms.reason).toBe('release');
    const input = JSON.parse(model.run.mock.calls[0][1].user);
    expect(input.reasonNow).toEqual({ kind: 'release', fact: `CMS released new home health data on ${monthDay(daysAgo(12))}.`, date: daysAgo(12), sourceId: 'release' });
    expect(input.sources.map(source => source.id)).toEqual(['site', 'release']);
    // The release is never the one citation an outreach email needs.
    expect(await draftMessage({ opportunity: intel, work, task: {}, model: writer(['release']), report, releases: [release('Home Health Care - Provider Data', daysAgo(12))] })).toBeNull();
    // No release and nothing dated: the writer gets no reason, and the email records none.
    const plain = writer(['site']);
    const none = await draftMessage({ opportunity: intel, work, task: {}, model: { configured: true, run: vi.fn(async () => ({ outcome: 'completed', output: { subject: 'Your Valley Home Health market report',
      body: `I put together a free market report for Valley Home Health from Medicare data.\n${report.url}`, citations: ['site'], needsHuman: false } })) }, report });
    expect(none.arms.reason).toBe('none');
    expect(plain.run).not.toHaveBeenCalled();
    // A later touch and CareBase get none: only a first cold email is given a reason, and a release is Intel's to name.
    const later = writer(['site']);
    await draftMessage({ opportunity: { ...intel, touches: 1 }, work, task: {}, model: later, report, releases: [release('Home Health Care - Provider Data', daysAgo(12))] });
    expect(JSON.parse(later.run.mock.calls[0][1].user).reasonNow).toBeUndefined();
    const carebase = writer(['site']);
    await draftMessage({ opportunity: { ...intel, product: 'carebase', policy: { approved_claim: 'CareBase supports facility training.' } }, work, task: {}, model: carebase, releases: [release('Home Health Care - Provider Data', daysAgo(12))] });
    expect(JSON.parse(carebase.run.mock.calls[0][1].user).reasonNow).toBeUndefined();
  });

  it('asks the reader once more, with twice the room, when its answer was cut off', async () => {
    const reads = [];
    const run = vi.fn(async (_task, request) => {
      if (request.promptVersion !== criticPromptVersion) return { outcome: 'completed', output: { subject: 'Your Valley Home Health market report', body: `I put together a free market report for Valley Home Health from Medicare data.\n${report.url}`, citations: ['site'], needsHuman: false } };
      reads.push(request.maxTokens);
      if (reads.length === 1) throw Object.assign(new Error('cut off'), { code: 'output_truncated', transient: false });
      return { outcome: 'completed', output: { specific: 4, relevant: 4, clearAsk: 4, wouldReply: 4, weakness: 'none', weakestSentence: '' } };
    });
    const draft = await draftMessage({ opportunity: intel, work, task: {}, model: { configured: true, run }, report, critic: true });
    expect(reads).toEqual([criticMaxTokens, criticMaxTokens * 2]);
    expect(draft.arms.critic).toBe('4');
    // Any other failure leaves the email unread, as before.
    const refused = vi.fn(async (_task, request) => (request.promptVersion === criticPromptVersion ? (() => { throw Object.assign(new Error('x'), { code: 'output_invalid', transient: false }); })()
      : { outcome: 'completed', output: { subject: 'Your Valley Home Health market report', body: `I put together a free market report for Valley Home Health from Medicare data.\n${report.url}`, citations: ['site'], needsHuman: false } }));
    const unread = await draftMessage({ opportunity: intel, work, task: {}, model: { configured: true, run: refused }, report, critic: true });
    expect(unread.arms.critic).toBeUndefined();
    expect(refused.mock.calls.filter(([, request]) => request.promptVersion === criticPromptVersion)).toHaveLength(1);
  });
});

describe('the first email without the trial (campaign version 3)', () => {
  const trialUrl = 'https://www.caremetricintel.com/login?signup=true&utm_source=caremetric&utm_medium=email&utm_campaign=growth-intel-touch1';
  const reportUrl = 'https://www.caremetricintel.com/report/abc.def';
  const reports = { accepts: url => url === reportUrl };
  const opening = `I put together a free market report for Valley Home Health from Medicare data.\n${reportUrl}`;
  it('writes the first email\'s sections without the trial, and still reads an email drafted before the change as it was approved', () => {
    const v3 = campaignBlock(1, { trialUrl, reportUrl, ownReport: true, setting: 'home_health', version: 3 });
    const v2 = campaignBlock(1, { trialUrl, reportUrl, ownReport: true, setting: 'home_health', version: 2 });
    expect(v3).not.toMatch(/free trial|signup=true/);
    expect(v2).toContain('Start your 30-day free trial');
    expect(campaignBlock(1, { trialUrl: null, reportUrl, ownReport: true, setting: 'home_health', version: 3 })).toBe(v3);
    expect(campaignBlock(1, { trialUrl: null, reportUrl, ownReport: true, setting: 'home_health', version: 2 })).toBeNull();
    expect(readCampaign(`${opening}\n\n${v3}`, { reports })).toMatchObject({ version: 3, touch: 1, trialUrl: null, reportUrl, ownReport: true });
    expect(readCampaign(`${opening}\n\n${v2}`, { reports })).toMatchObject({ version: 2, touch: 1, trialUrl, reportUrl });
    // The second email keeps the trial in either version.
    expect(campaignBlock(2, { trialUrl, reportUrl, ownReport: true, setting: 'home_health', version: 3 })).toBe(campaignBlock(2, { trialUrl, reportUrl, ownReport: true, setting: 'home_health', version: 2 }));
  });
});

describe('the live evaluation and the dated reason', () => {
  it('gives each invented agency only the triggers its evidence states, and records the reason kind it was given', () => {
    const cases = liveEvaluationCases(now, { approvedClaim: 'x' });
    const briefed = cases.filter(item => item.briefPart);
    expect(briefed.filter(item => item.trigger === 'cms_record').every(item => item.briefPart.triggers.length === 0)).toBe(true);
    const owner = briefed.find(item => item.trigger === 'new_owner');
    expect(owner.briefPart.triggers[0].date).toBe(daysAgo(90));
    const web = briefed.find(item => item.trigger === 'web');
    expect(web.briefPart.triggers[0]).toMatchObject({ date: null, sourceUrl: 'https://summithomehealthpartners.example/news' });
    expect(gradeCase(cases[0], { modelGenerated: true, arms: { critic: '4', form: 'short', reason: 'record' } })).toMatchObject({ ok: true, wouldReply: 4, reason: 'record' });
  });
});
