import { describe, expect, it } from 'vitest';
import { countyReportPath } from '../server/outreach/county-link.mjs';
import { mintReportPaths, parseCsv, readLeadRows, reportPathCsv } from './mint-county-report-paths.mjs';

const secret = 'x'.repeat(32);
const now = Date.UTC(2026, 11, 8);
const csv = `email,campaign,county,pa_fips
ada@example.com,"PA home health & hospice – owners, wave 1",Allegheny,42003
,HOLD,Lehigh,
nobody@example.com,wave,Warren,not-a-fips
second@example.com,(list),,
second@example.com,wave,Erie,42049
`;

describe('minting county report paths', () => {
  it('parses quoted campaign names and keeps the FIPS as text', () => {
    const rows = readLeadRows(csv);
    expect(rows[0]).toEqual({ email: 'ada@example.com', campaign: 'PA home health & hospice – owners, wave 1', county: 'Allegheny', fips: '42003', ref: '' });
    expect(parseCsv('"a""b",c\n').flat()).toEqual(['a"b', 'c']);
  });

  it('signs with the same path a state launch would, and skips rows that cannot be signed', () => {
    const { signed, skipped } = mintReportPaths(readLeadRows(csv), { secret, now });
    expect(signed.map(row => row.email)).toEqual(['ada@example.com', 'second@example.com']);
    expect(signed[0].report_path).toBe(countyReportPath({ countyFips: '42003', secret, now }));
    expect(signed[0].report_path).toMatch(/^\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);
    expect(skipped.map(row => row.reason)).toEqual(['no_email', 'no_fips', 'no_fips']);
    const text = reportPathCsv(signed);
    expect(text.split('\n')[0]).toBe('email,campaign,county,fips,report_path');
    expect(text).toContain('"PA home health & hospice – owners, wave 1"');
    expect(text).toContain(signed[0].report_path);
  });

  it('prints fips and path when the table has no email column', () => {
    const { signed, skipped } = mintReportPaths(readLeadRows('fips\n42003\n'), { secret, now });
    expect(skipped).toEqual([]);
    expect(reportPathCsv(signed).split('\n')[0]).toBe('fips,report_path');
    expect(signed[0].report_path).toBe(countyReportPath({ countyFips: '42003', secret, now }));
  });

  it('signs a stored reference into the token and keeps it on the CSV', () => {
    const ref = 'Ab3_-refValue0123456';
    const { signed } = mintReportPaths(readLeadRows(`email,fips,ref\nada@example.com,42003,${ref}\n`), { secret, now });
    const claims = JSON.parse(Buffer.from(signed[0].report_path.slice(1).split('.')[0], 'base64url').toString());
    expect(claims.r).toBe(ref);
    expect(reportPathCsv(signed).split('\n')[0]).toBe('email,campaign,county,fips,report_path,ref');
  });

  it('does not invent an unsigned form link when the secret is missing', () => {
    const { signed, skipped } = mintReportPaths([{ email: 'ada@example.com', fips: '42003' }], { secret: '', now });
    expect(signed).toEqual([]);
    expect(skipped[0].reason).toBe('unsigned');
  });
});
