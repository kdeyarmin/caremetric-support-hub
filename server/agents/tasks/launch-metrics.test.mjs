import { describe, expect, it } from 'vitest';
import { composeLaunchMetrics, instantlyDays, launchWindow } from './launch-metrics.mjs';

const window = launchWindow(new Date('2026-11-18T22:00:00Z'));
const product = (overrides = {}) => ({ product: 'caremetric-intel', trialStarts: 7, verifiedTrialStarts: 3, verifiedPaid: 1,
  activated: 2, countyReports: 5, delivered: 20, replies: 4, bounces: 1, complaints: 0, ...overrides });
const facts = (since, until, row = product(), overrides = {}) => ({
  since: since.toISOString(), until: until.toISOString(), lifecycleStartedAt: '2026-11-01T00:00:00Z',
  products: [row, { ...product({ trialStarts: 900, verifiedTrialStarts: 500 }), product: 'carebase' }], ...overrides,
});
const input = (overrides = {}) => ({ window, verifiedLifecycle: true,
  current: facts(window.since, window.until), previous: facts(window.before, window.since, product({ trialStarts: 4, verifiedTrialStarts: 2, verifiedPaid: 0 })),
  visitors: { state: 'read', metric: 'anonymous_sessions', products: { 'caremetric-intel': { state: 'read', visitors: 50, previous: 25 } } }, ...overrides });
const rows = overrides => Object.fromEntries(composeLaunchMetrics(input(overrides)).rows);

describe('daily launch reporting periods', () => {
  it('compares completed Eastern calendar days even across both daylight-saving changes', () => {
    expect(launchWindow(new Date('2026-11-02T22:00:00Z'))).toEqual({
      before: new Date('2026-10-31T04:00:00Z'), since: new Date('2026-11-01T04:00:00Z'), until: new Date('2026-11-02T05:00:00Z'),
    });
    expect(launchWindow(new Date('2026-03-09T21:00:00Z'))).toEqual({
      before: new Date('2026-03-07T05:00:00Z'), since: new Date('2026-03-08T05:00:00Z'), until: new Date('2026-03-09T04:00:00Z'),
    });
    expect(launchWindow(new Date('2026-11-19T02:00:00Z'))).toEqual(window); // Still November 18 Eastern.
  });
});

describe('daily launch metric evidence', () => {
  it('keeps form submissions, verified trials and first positive payments separate, and labels the comparison dates', () => {
    const report = composeLaunchMetrics(input());
    const byLabel = Object.fromEntries(report.rows);
    expect(byLabel['Trial signup forms']).toBe('7 (previous day 4)');
    expect(byLabel['Verified trial starts']).toBe('3 (previous day 2)');
    expect(byLabel['New paying customers (verified)']).toBe('1 (previous day 0)');
    expect(byLabel['Recorded first-value activations']).toBe('2 (previous day 2)');
    expect(report.body).toContain('2026-11-17 (Eastern), compared with 2026-11-16');
    expect(report.body).toContain('first confirmed positive invoice payment');
    expect(report.body).toContain('renewals are excluded');
    expect(report.body).not.toMatch(/900|500|conversion rate/);
    expect(report.blocks).toContainEqual({ type: 'details', rows: report.rows });
    expect(report.result).toEqual({ since: '2026-11-17T05:00:00.000Z', until: '2026-11-18T05:00:00.000Z', previousSince: '2026-11-16T05:00:00.000Z',
      website: { metric: 'anonymous_sessions', state: 'read' }, current: { facts: 'read', lifecycle: 'read' }, previous: { facts: 'read', lifecycle: 'read' },
      instantly: 'not_configured' });
    expect(byLabel['Hub email delivered / replies']).toBe('20 (previous day 20) delivered; 4 (previous day 4) replies');
    expect(Object.keys(byLabel).some(label => label.startsWith('Instantly'))).toBe(false);
  });

  it('calls native measurements anonymous tab sessions and GA4 measurements active users', () => {
    expect(rows()['Website visits (anonymous tab sessions)']).toBe('50 (previous day 25)');
    const google = composeLaunchMetrics(input({ visitors: { state: 'read', sources: { 'caremetric-intel': 'google_analytics' },
      products: { 'caremetric-intel': { state: 'read', visitors: 42, previous: 21 } } } }));
    expect(Object.fromEntries(google.rows)['Website audience (GA4 active users)']).toBe('42 (previous day 21)');
    expect(google.body).toContain('active users, not sessions');
    const unknown = rows({ visitors: { state: 'read', products: { 'caremetric-intel': { state: 'read', visitors: 42, previous: 21 } } } });
    expect(unknown['Website visits']).toBe('Unavailable (previous day unavailable)');
  });

  it('preserves observed zero and partial comparisons while failed or disconnected sources never become zero', () => {
    const partial = rows({ visitors: { state: 'partial', metric: 'anonymous_sessions',
      products: { 'caremetric-intel': { state: 'partial', visitors: 0, previous: null } } } });
    expect(partial['Website visits (anonymous tab sessions)']).toBe('0 (previous day unavailable)');
    const failed = rows({ visitors: { state: 'unavailable', metric: 'anonymous_sessions',
      products: { 'caremetric-intel': { state: 'read', visitors: 0, previous: 0 } } } });
    expect(failed['Website visits (anonymous tab sessions)']).toBe('Unavailable (previous day unavailable)');
    const disconnected = rows({ visitors: { state: 'not_configured' } });
    expect(disconnected['Website visits']).toBe('Not connected');
    expect(composeLaunchMetrics(input({ visitors: { state: 'partial', metric: 'anonymous_sessions',
      products: { 'caremetric-intel': { state: 'partial', visitors: 0, previous: null } } } })).result.website)
      .toEqual({ metric: 'anonymous_sessions', state: 'partial' });
  });

  it('requires a declared lifecycle and coverage from each reporting period\'s start', () => {
    const current = facts(window.since, window.until, product(), { lifecycleStartedAt: '2026-11-17T05:00:00Z' });
    const previous = facts(window.before, window.since, product(), { lifecycleStartedAt: '2026-11-17T05:00:00Z' });
    expect(rows({ current, previous })['Verified trial starts']).toBe('3 (previous day unavailable)');
    expect(rows({ current, previous })['New paying customers (verified)']).toBe('1 (previous day unavailable)');
    expect(rows({ verifiedLifecycle: false })['Verified trial starts']).toBe('Unavailable (previous day unavailable)');
    const uncovered = facts(window.since, window.until, product(), { lifecycleStartedAt: '2026-11-17T06:00:00Z' });
    expect(rows({ current: uncovered })['New paying customers (verified)']).toBe('Unavailable (previous day 0)');
  });

  it('rejects counts from a wrong period, malformed values or absent products without coercing them to zero', () => {
    const wrong = facts(window.before, window.until);
    expect(rows({ current: wrong })['Trial signup forms']).toBe('Unavailable (previous day 4)');
    for (const invalid of [null, undefined, '3', -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      const current = facts(window.since, window.until, product({ trialStarts: invalid, verifiedPaid: invalid }));
      expect(rows({ current })['Trial signup forms'], String(invalid)).toBe('Unavailable (previous day 4)');
      expect(rows({ current })['New paying customers (verified)'], String(invalid)).toBe('Unavailable (previous day 0)');
    }
    expect(rows({ current: facts(window.since, window.until, { product: 'carebase', trialStarts: 99 }) })['Trial signup forms'])
      .toBe('Unavailable (previous day 4)');
  });
});

describe('Instantly, the channel that sends cold email', () => {
  it('reports the day\'s sends, replies and bounces beside the day before, named apart from the Hub\'s own email', () => {
    const report = composeLaunchMetrics(input({ instantly: { current: { sent: 37, replies: 1, bounced: 2 }, previous: { sent: 0, replies: 0, bounced: 0 } } }));
    const byLabel = Object.fromEntries(report.rows);
    expect(byLabel['Instantly emails sent']).toBe('37 (previous day 0)');
    expect(byLabel['Instantly replies (people)']).toBe('1 (previous day 0)');
    expect(byLabel['Instantly bounces']).toBe('2 (previous day 0)');
    expect(report.body).toContain('Cold email goes out through Instantly');
    expect(report.result.instantly).toBe('read');
  });

  it('says a day it could not read is unavailable, never zero', () => {
    const report = composeLaunchMetrics(input({ instantly: { current: null, previous: { sent: 12, replies: 0, bounced: 0 } } }));
    expect(Object.fromEntries(report.rows)['Instantly emails sent']).toBe('Unavailable (previous day 12)');
    expect(report.result.instantly).toBe('partial');
    const none = composeLaunchMetrics(input({ instantly: { current: null, previous: null } }));
    expect(Object.fromEntries(none.rows)['Instantly replies (people)']).toBe('Unavailable (previous day unavailable)');
    expect(none.result.instantly).toBe('unavailable');
  });

  it('asks Instantly for the reported Eastern day and the day before', () => {
    expect(instantlyDays(window)).toEqual({ current: '2026-11-17', previous: '2026-11-16' });
  });
});
