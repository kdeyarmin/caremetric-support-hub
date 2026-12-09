import { describe, expect, it } from 'vitest';
import { countyLinkDays, countyReportBase, countyReportPath, countyReportToken } from './county-link.mjs';
import { leadFor } from './instantly.mjs';

const secret = 'x'.repeat(32);

describe('a state launch lead\'s county report link', () => {
  it('matches Intel\'s signer for the same claims and secret', () => {
    // Intel's tests/countyReportLink.test.ts pins the same vector (Intel docs/HUB_MARKETING_FEED.md, "County report links").
    expect(countyReportToken({ countyFips: '42003', expires: 1_800_000_000 }, secret))
      .toBe('eyJ2IjoxLCJmIjoiNDIwMDMiLCJlIjoxODAwMDAwMDAwfQ.brcvHQB3TXO5C0n81D4R_g');
  });

  it('names the county and an expiry 150 days out, and nothing about the reader', () => {
    const now = Date.UTC(2026, 11, 8);
    const path = countyReportPath({ countyFips: '28025', state: 'MS', secret, now });
    expect(path).toMatch(/^\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);
    const claims = JSON.parse(Buffer.from(path.slice(1).split('.')[0], 'base64url').toString());
    expect(claims).toEqual({ v: 1, f: '28025', e: Math.floor(now / 1000) + countyLinkDays * 86_400 });
    expect(`${countyReportBase}${path}`).toMatch(/^https:\/\/www\.caremetricintel\.com\/county-report\//);
    // A secret saved with a trailing newline signs as Intel reads its own (trimmed).
    expect(countyReportPath({ countyFips: '28025', state: 'MS', secret: `${secret}\n`, now })).toBe(path);
  });

  it('opens the free report form on what is known when it can\'t sign', () => {
    expect(countyReportPath({ countyFips: '28025', state: 'MS', secret: '' })).toBe('?state=MS&county=28025');
    expect(countyReportPath({ countyFips: '28025', state: 'MS', secret: 'short' })).toBe('?state=MS&county=28025');
    expect(countyReportPath({ countyFips: null, state: 'MS', secret })).toBe('?state=MS');
    expect(countyReportPath({ countyFips: 'Clay', state: 'Mississippi', secret })).toBe('');
    expect(() => countyReportToken({ countyFips: '2802', expires: 1_800_000_000 }, secret)).toThrow(/five-digit/);
    expect(() => countyReportToken({ countyFips: '28025', expires: 1_800_000_000 }, 'short')).toThrow(/secret/);
  });

  it('adds the lead reference only when one is passed, and leaves the pinned token unchanged', () => {
    const ref = 'Ab3_-refValue0123456';
    const claims = JSON.parse(Buffer.from(countyReportToken({ countyFips: '42003', expires: 1_800_000_000, ref }, secret).split('.')[0], 'base64url').toString());
    expect(claims).toEqual({ v: 1, f: '42003', e: 1_800_000_000, r: ref });
    expect(countyReportToken({ countyFips: '42003', expires: 1_800_000_000 }, secret))
      .toBe('eyJ2IjoxLCJmIjoiNDIwMDMiLCJlIjoxODAwMDAwMDAwfQ.brcvHQB3TXO5C0n81D4R_g');
    expect(() => countyReportToken({ countyFips: '42003', expires: 1_800_000_000, ref: 'short' }, secret)).toThrow(/reference/);
  });

  it('is each Instantly lead\'s report_path, empty when none is given', () => {
    const person = { email: 'ann@clayliving.com', firstName: 'Ann', name: 'Clay Living', segment: 'residential', county: 'Clay', setting: 'assisted_living' };
    expect(leadFor(person, { state: 'MS', reportPath: '/abc.def' }).custom_variables.report_path).toBe('/abc.def');
    expect(leadFor(person, { state: 'MS' }).custom_variables.report_path).toBe('');
  });
});
