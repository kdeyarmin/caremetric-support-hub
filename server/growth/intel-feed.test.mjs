import { describe, expect, it, vi } from 'vitest';
import { directoryRecordOf, intelCountyReportUrl, intelFeedFeature, intelFeedReader, intelFeedUrl, routeSignature } from './intel-feed.mjs';
import { buildLinkedinCohorts } from './linkedin-cohorts.mjs';
import { leadSignature } from '../leads.mjs';

const key = 'feed-secret-0123456789abcdef0123456789';
const features = new Set([intelFeedFeature]);
const item = (ccn, extra = {}) => ({
  ccn, name: 'VALLEY HOSPICE', setting: 'hospice', city: 'Philadelphia', state: 'PA', zip: '19103', county_fips: '42101',
  control_type: 'Voluntary nonprofit, private', control_type_code: '2', certification_date: '2010-05-01', termination_date: null,
  change_of_ownership_date: null, signals: [], ...extra,
});
const page = (items, next = null, extra = {}) => ({ contract: 'caremetric.marketing-feed.v1', action: 'roster', period: '2026Q3',
  source_line: 'Source: CareMetric analytics derived from public CMS data.', items, next_cursor: next, ...extra });
const answer = (body, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const reader = (fetchImpl, options = {}) => intelFeedReader({ features, enabled: true, key, fetchImpl, now: () => 1794225600_000, ...options });

describe('Intel marketing feed reader', () => {
  it('signs exactly as Intel checks: the shared vector in Intel\'s tests/hubMarketingFeed.test.ts', () => {
    // The same secret, timestamp and body give the same header on both sides (Intel's marketingFeedSignature is leadSignature).
    expect(leadSignature(key, '1794225600', '{"action":"roster","states":["PA"]}'))
      .toBe('v1=a9c90fd353f87260d00dbd80105f867330a0f2eeebecb74ca620dd62ae645678');
  });

  it('posts a signed roster request to Intel\'s fixed address and reads the page, dropping fields it does not know', async () => {
    const fetchImpl = answer(page([item('391501', { contact: { address: '9 Elm Road', phone: '2155550199' }, quality: null, volume: null, future: 'kept out' })], '391501'));
    const result = await reader(fetchImpl).roster({ states: ['PA'] });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(intelFeedUrl);
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(JSON.parse(init.body)).toEqual({ action: 'roster', states: ['PA'], limit: 500, include: ['contact', 'quality', 'volume'] });
    expect(init.headers['X-CareMetric-Timestamp']).toBe('1794225600');
    expect(init.headers['X-CareMetric-Signature']).toBe(leadSignature(key, '1794225600', init.body));
    // Bound to the route it was sent to, so Intel refuses it on any other (owner decision, November 29, 2026).
    expect(init.headers['X-CareMetric-Route-Signature']).toBe(routeSignature(key, '1794225600', '/api/hub/marketing-feed', init.body));
    expect(routeSignature(key, '1794225600', '/api/hub/report-views', init.body)).not.toBe(init.headers['X-CareMetric-Route-Signature']);
    expect(result.items[0]).toMatchObject({ ccn: '391501', contact: { phone: '2155550199' } });
    expect(result.items[0]).not.toHaveProperty('future');
    expect(result.next_cursor).toBe('391501');
  });

  it('passes the cursor of the previous page', async () => {
    const fetchImpl = answer(page([]));
    await reader(fetchImpl).roster({ states: ['PA', 'OH'], cursor: '391501' });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toMatchObject({ states: ['PA', 'OH'], cursor: '391501' });
  });

  it('is not configured without the migration, the setting or a long enough secret, and then makes no request', async () => {
    const fetchImpl = answer(page([]));
    for (const options of [{ features: new Set() }, { enabled: false }, { enabled: () => false }, { key: 'short' }]) {
      const feed = reader(fetchImpl, options);
      expect(feed.configured).toBe(false);
      await expect(feed.roster({ states: ['PA'] })).rejects.toMatchObject({ code: 'feed_not_configured' });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(reader(fetchImpl).readiness()).toEqual({ declared: true, enabled: true, signing: true });
  });

  it('maps Intel\'s answers to codes, transient where a later run may succeed', async () => {
    const cases = [[401, 'feed_not_permitted', false], [400, 'feed_request_refused', false], [429, 'feed_rate_limited', true],
      [503, 'feed_not_ready', true], [500, 'feed_unavailable', true]];
    for (const [status, code, transient] of cases) {
      await expect(reader(answer({ error: 'x', message: 'secret detail' }, status)).roster({ states: ['PA'] })).rejects.toMatchObject({ code, transient });
    }
    await expect(reader(vi.fn(async () => { throw new Error('network'); })).roster({ states: ['PA'] })).rejects.toMatchObject({ code: 'feed_unavailable', transient: true });
  });

  it('refuses an answer that is not the feed\'s, or too large', async () => {
    await expect(reader(answer({ contract: 'other', items: [] })).roster({ states: ['PA'] })).rejects.toMatchObject({ code: 'feed_response_invalid' });
    await expect(reader(answer(page([item('not a ccn')]))).roster({ states: ['PA'] })).rejects.toMatchObject({ code: 'feed_response_invalid' });
    const huge = vi.fn(async () => new Response('x'.repeat(2_100_000)));
    await expect(reader(huge).roster({ states: ['PA'] })).rejects.toMatchObject({ code: 'feed_response_too_large' });
  });

  it('asks which CCN each web-found agency is, and reads the answer', async () => {
    const candidates = [{ key: 'org-1', name: 'Valley Hospice', domain: 'valleyhospice.org', state: 'PA', city: 'Philadelphia', phones: ['2155550199'] },
      { key: 'org-2', name: 'Somewhere Home Health', state: 'PA', phones: [] }];
    const fetchImpl = answer({ contract: 'caremetric.marketing-feed.v1', action: 'agency_match', period: '2026Q3', source_line: 's', matches: [
      { key: 'org-1', ccn: '391501', matched_by: 'phone', reason: null, agency: item('391501', { quality: null, volume: null }) },
      { key: 'org-2', ccn: null, matched_by: null, reason: 'not_found', agency: null }] });
    const result = await reader(fetchImpl).agencyMatch({ candidates });
    const [, init] = fetchImpl.mock.calls[0];
    expect(JSON.parse(init.body)).toEqual({ action: 'agency_match', candidates });
    expect(init.headers['X-CareMetric-Signature']).toBe(leadSignature(key, '1794225600', init.body));
    expect(result.matches[0]).toMatchObject({ key: 'org-1', ccn: '391501', matched_by: 'phone', agency: { ccn: '391501', setting: 'hospice' } });
    expect(result.matches[1]).toEqual({ key: 'org-2', ccn: null, matched_by: null, reason: 'not_found', agency: null });
    await expect(reader(answer({ contract: 'caremetric.marketing-feed.v1', action: 'agency_match', period: '2026Q3', source_line: 's',
      matches: [{ key: 'org-1', ccn: '391501', matched_by: 'guess', reason: null, agency: null }] })).agencyMatch({ candidates })).rejects.toMatchObject({ code: 'feed_response_invalid' });
  });

  it('reads county figures', async () => {
    const fetchImpl = answer({ contract: 'caremetric.marketing-feed.v1', action: 'county_figures', source_line: 's', not_found: [],
      counties: [{ county_fips: '42003', county_name: 'Allegheny', state: 'PA', figures: [{ key: 'medicare_beneficiaries', label: 'Medicare beneficiaries',
        value: 250000, unit: 'count', data_year: '2026', period: '2026-06', dataset: 'CMS Medicare Monthly Enrollment', source_line: 's' }] }] });
    const result = await reader(fetchImpl).countyFigures({ countyFips: ['42003'] });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ action: 'county_figures', county_fips: ['42003'] });
    expect(result.counties[0].figures[0]).toMatchObject({ key: 'medicare_beneficiaries', value: 250000 });
  });

  it('reads every county of the states asked for, and refuses an answer that does not fit', async () => {
    const fetchImpl = answer({ contract: 'caremetric.marketing-feed.v1', action: 'counties', counties: [{ county_fips: '42053', county_name: 'Forest', state: 'PA' }] });
    const result = await reader(fetchImpl).counties({ states: ['PA'] });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ action: 'counties', states: ['PA'] });
    expect(result.counties).toEqual([{ county_fips: '42053', county_name: 'Forest', state: 'PA' }]);
    await expect(reader(answer({ contract: 'caremetric.marketing-feed.v1', action: 'counties', counties: [{ county_fips: '4205', county_name: 'Forest', state: 'PA' }] }))
      .counties({ states: ['PA'] })).rejects.toMatchObject({ code: 'feed_response_invalid' });
  });
});

describe('agency facts', () => {
  it('asks for up to 25 agencies\' owners and scores', async () => {
    const fetchImpl = answer({ contract: 'caremetric.marketing-feed.v1', action: 'agency_facts', source_line: 's', agencies: [{ ccn: '391501',
      owners: [{ name: 'Jane Doe', kind: 'individual', role: 'Owner', percentage: 60, data_year: '2026' }], hhvbp: null, hospice_care_index: { score: 8 } }] });
    const result = await reader(fetchImpl).agencyFacts({ ccns: ['391501'] });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ action: 'agency_facts', ccns: ['391501'] });
    expect(result.agencies[0].owners[0]).toMatchObject({ name: 'Jane Doe', kind: 'individual' });
  });
});

describe('releases and observances', () => {
  it('reads the releases Intel loaded recently and the observances starting soon', async () => {
    const releases = answer({ contract: 'caremetric.marketing-feed.v1', action: 'releases', source_line: 's', releases: [{ dataset: 'home_health_compare',
      title: 'Home Health Care Agencies', data_year: '2026', period_start: '2026-01-01', period_end: '2026-09-30', published: '2026-10-28', loaded: '2026-11-02' }] });
    expect((await reader(releases).releases({ sinceDays: 14 })).releases[0]).toMatchObject({ dataset: 'home_health_compare', loaded: '2026-11-02' });
    expect(JSON.parse(releases.mock.calls[0][1].body)).toEqual({ action: 'releases', since_days: 14 });
    const observances = answer({ contract: 'caremetric.marketing-feed.v1', action: 'observances', today: '2026-11-09', observances: [{ id: 'np-week',
      name: 'National Nurse Practitioner Week', category: 'people', audience: 'Nurse practitioners', sponsor: 'AANP', start: '2026-11-08', end: '2026-11-14', idea: 'Thank the NPs.' }] });
    expect((await reader(observances).observances()).observances[0].id).toBe('np-week');
    expect(JSON.parse(observances.mock.calls[0][1].body)).toEqual({ action: 'observances', days: 45 });
    await expect(reader(answer({ contract: 'caremetric.marketing-feed.v1', action: 'observances', today: 'x', observances: [] })).observances())
      .rejects.toMatchObject({ code: 'feed_response_invalid' });
  });
});

describe('Intel Help', () => {
  it('reads Intel\'s Help as a customer reads it, and refuses an answer that is not it', async () => {
    const help = { contract: 'caremetric.marketing-feed.v1', action: 'help_topics', product: 'caremetric-intel', canonical_sha256: 'a'.repeat(64), section_count: 1, topic_count: 1,
      sections: [{ id: 'accounts', title: 'Accounts', topics: [{ heading: 'Merge two accounts', summary: 'Keep one.', text: 'Open the account and choose Merge.', sha256: 'x' }] }] };
    const fetchImpl = answer(help);
    expect((await reader(fetchImpl).helpTopics()).sections[0].topics[0].heading).toBe('Merge two accounts');
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ action: 'help_topics' });
    await expect(reader(answer({ ...help, product: 'carebase' })).helpTopics()).rejects.toMatchObject({ code: 'feed_response_invalid' });
  });
});

describe('state readiness', () => {
  it('asks Intel which states are verified, signed like the feed, and keys the answer by state', async () => {
    const fetchImpl = answer({ contract: 'caremetric.state-readiness.v1', at: '2026-11-28T18:00:00.000Z', verified: 1, total: 2, unreadable: false, states: [
      { state: 'PA', status: 'verified', licensing_reviewed: true, coverage_reviewed: true, workflows_reviewed: true, partial: null, review_due: '2027-02-26T00:00:00.000Z', counties: 67, homes: 1180, gaps: [] },
      { state: 'CT', status: 'needs_review', licensing_reviewed: false, coverage_reviewed: true, workflows_reviewed: false, partial: 'residential care homes only', review_due: null, counties: 9, homes: 96,
        gaps: ['Record passing application workflow checks on this data release.'] }] });
    const result = await reader(fetchImpl).stateReadiness();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://www.caremetricintel.com/api/hub/state-readiness');
    expect(init.body).toBe('{}');
    expect(init.headers['X-CareMetric-Signature']).toBe(leadSignature(key, init.headers['X-CareMetric-Timestamp'], '{}'));
    expect(init.headers['X-CareMetric-Route-Signature']).toBe(routeSignature(key, init.headers['X-CareMetric-Timestamp'], '/api/hub/state-readiness', '{}'));
    expect(result).toMatchObject({ checkedAt: '2026-11-28T18:00:00.000Z', verified: 1, total: 2, unreadable: false });
    expect(result.states.CT).toEqual({ status: 'needs_review', gaps: ['Record passing application workflow checks on this data release.'], partial: 'residential care homes only',
      reviewDue: null, counties: 9, homes: 96, reviews: { licensing: false, coverage: true, workflows: false } });
    await expect(reader(answer({ contract: 'caremetric.state-readiness.v1', at: 'x', verified: 0, total: 1, unreadable: false, states: [{ state: 'PA', status: 'great' }] }))
      .stateReadiness()).rejects.toMatchObject({ code: 'feed_response_invalid' });
  });
});

describe('county report', () => {
  const ask = { state: 'OH', countyFips: '39061', email: 'jane@valley.org', attribution: { utmSource: 'cold-email', utmCampaign: 'oh-snf' } };

  it('asks Intel to email the report through the signed route and says whether it went', async () => {
    const fetchImpl = answer({ ok: true, sent: true, message: 'Your report for Hamilton County, OH is on its way.' });
    expect(await reader(fetchImpl).countyReport(ask)).toEqual({ sent: true });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(intelCountyReportUrl);
    expect(JSON.parse(init.body)).toEqual({ state: 'OH', county_fips: '39061', email: 'jane@valley.org', attribution: ask.attribution });
    expect(init.headers['X-CareMetric-Signature']).toBe(leadSignature(key, init.headers['X-CareMetric-Timestamp'], init.body));
    expect(init.headers['X-CareMetric-Route-Signature']).toBe(routeSignature(key, init.headers['X-CareMetric-Timestamp'], '/api/hub/county-report', init.body));
    expect(await reader(answer({ message: 'That address has been sent several reports this hour.', sent: false }, 429)).countyReport(ask))
      .toEqual({ sent: false, why: 'status_429' });
    expect(await reader(answer({ message: "We don't have data for that county yet.", sent: false }, 404)).countyReport(ask))
      .toEqual({ sent: false, why: 'status_404' });
  });

  // Cross-app contracts review of November 29, 2026, 5: an uncertain send read as "not sent", so the claim was given back and a
  // later "yes" sent a second report, and a suppressed address read as a limit.
  it('keeps a report that may be on its way, and names a suppressed address', async () => {
    expect(await reader(answer({ ok: true, pending: true, sent: false, message: 'Your report may already be on its way.' }, 202)).countyReport(ask))
      .toEqual({ sent: true, pending: true });
    expect(await reader(vi.fn(async () => { throw new DOMException('The operation timed out.', 'TimeoutError'); })).countyReport(ask))
      .toEqual({ sent: false, why: 'unconfirmed', uncertain: true });
    expect(await reader(answer({ code: 'suppressed', message: "We can't email that address.", sent: false }, 409)).countyReport(ask))
      .toEqual({ sent: false, why: 'suppressed' });
  });

  it('says the route is missing for an Intel release without it, or a feed not set up, so the caller uses the public form', async () => {
    const html = vi.fn(async () => new Response('<!doctype html><title>Not found</title>', { status: 404, headers: { 'Content-Type': 'text/html' } }));
    expect(await reader(html).countyReport(ask)).toEqual({ missing: true });
    const none = vi.fn();
    expect(await reader(none, { key: '' }).countyReport(ask)).toEqual({ missing: true });
    expect(none).not.toHaveBeenCalled();
    expect(await reader(vi.fn(async () => { throw new TypeError('fetch failed'); })).countyReport(ask)).toEqual({ sent: false, why: 'unreachable' });
  });
});

describe('company directory', () => {
  const entry = (extra = {}) => ({ key: 'license:CT|personal_care_home|1934', market: 'personal_care', source: 'state_licensing',
    name: 'Maple Residential Care Home', operator: 'Maple Care LLC', chain_id: null, category: 'Residential Care Home', city: 'Hartford', state: 'CT',
    zip: '06103', county_fips: '09110', phone: null, ccn: null, license_number: '1934', source_issues: [], as_of: '2026-11-25', use: 'permitted', ...extra });
  const directory = (items, extra = {}) => ({ contract: 'caremetric.marketing-feed.v1', action: 'company_directory', market: 'personal_care',
    source_line: 'Source: CMS and state licensing agencies.', items, summary: null, next_cursor: null, ...extra });

  it('asks for one market\'s page and reads it, with what Intel withheld on the first page', async () => {
    const summary = { listed: 1, withheld: [{ reason: 'source_terms', count: 3 }, { reason: 'family_home', count: 2 }],
      sources: [{ state: 'CT', source: 'state_licensing', use: 'permitted', basis: 'Public Domain', checked: '2026-12-04', rows: 4 },
        { state: 'NC', source: 'state_licensing', use: 'restricted', basis: 'Non-commercial use only', checked: '2026-11-19', rows: 2 }] };
    const fetchImpl = answer(directory([entry()], { summary, next_cursor: 'WyJDVCJd' }));
    const result = await reader(fetchImpl).companyDirectory({ market: 'personal_care', states: ['CT', 'NC'] });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ action: 'company_directory', market: 'personal_care', states: ['CT', 'NC'], limit: 500 });
    expect(result.summary.withheld).toEqual(summary.withheld);
    expect(result.next_cursor).toBe('WyJDVCJd');
    // An item becomes a directory record the cohort builder reads.
    const record = directoryRecordOf(result.items[0]);
    expect(record).toMatchObject({ key: 'license:CT|personal_care_home|1934', market: 'personal_care', operator: 'Maple Care LLC', use: 'permitted', sourceIssues: [], administrator: null });
    const named = directoryRecordOf(entry({ administrator: { name: 'Pat Kim', title: 'Administrator' } }));
    expect(named.administrator).toEqual({ name: 'Pat Kim', title: 'Administrator' });
    expect(buildLinkedinCohorts([], { directory: [record] }).omitted).toEqual([{ reason: 'unverified', count: 1 }]);
  });

  it('refuses a page with a record whose terms are not permitted, of an unknown market, or with a malformed key', async () => {
    for (const bad of [entry({ use: 'unreviewed' }), entry({ market: 'adult_family_home' }), entry({ key: 'license:ct|x|1' })]) {
      await expect(reader(answer(directory([bad]))).companyDirectory({ market: 'personal_care', states: ['CT'] }))
        .rejects.toMatchObject({ code: 'feed_response_invalid' });
    }
  });
});
