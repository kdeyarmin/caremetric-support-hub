/**
 * The contracts between the Support Hub and CareMetric Intel, held to the vectors both repositories share
 * (contracts/cross-app-vectors.json; review of November 28, 2026, Phase 2 item 1). Intel's tests/crossAppVectors.test.ts
 * runs its own code against the same file and pins the same hash, so neither side can change how it signs or names a
 * contract without the other failing first.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_CATALOG_CONTRACT } from './app-catalog-sync.mjs';
import { intelFeedContract, routeSignature } from './growth/intel-feed.mjs';
import { reportToken } from './growth/report-link.mjs';
import { leadSignature } from './leads.mjs';
import { probeSignature } from './agents/tasks/growth.mjs';
import { visitorMetricsSignature } from './agents/scorecard/visitors.mjs';

const text = readFileSync(new URL('../contracts/cross-app-vectors.json', import.meta.url), 'utf8');
const vectors = JSON.parse(text);
/** The same hash is pinned in Intel's tests/crossAppVectors.test.ts: change both files and both pins together. */
export const crossAppVectorsSha256 = 'dca8b126f7ed5083bd5c6df7f53e0cd2983512f93e90fe46e44f125414cb052f';

describe('the vectors the Support Hub and Intel share', () => {
  it('is the same file Intel holds', () => {
    expect(createHash('sha256').update(text).digest('hex')).toBe(crossAppVectorsSha256);
  });

  it('names the contracts Intel publishes', () => {
    expect(APP_CATALOG_CONTRACT).toBe(vectors.contracts.appCatalog);
    expect(intelFeedContract).toBe(vectors.contracts.marketingFeed);
    // The state readiness and report views answers are checked by their schemas in server/growth/intel-feed.mjs.
    const feed = readFileSync(new URL('./growth/intel-feed.mjs', import.meta.url), 'utf8');
    expect(feed).toContain(`z.literal('${vectors.contracts.stateReadiness}')`);
    expect(feed).toContain(`z.literal('${vectors.contracts.reportViews}')`);
  });

  it('verifies a lead as Intel signs it, and signs its own requests to Intel the same way', () => {
    const v = vectors.leadSignature;
    expect(leadSignature(v.secret, v.timestamp, v.body)).toBe(v.signature);
  });

  it('binds each request to Intel to the route it is sent to, as Intel checks it', () => {
    const v = vectors.routeSignature;
    expect(routeSignature(v.secret, v.timestamp, v.route, v.body)).toBe(v.signature);
  });

  it('probes lead intake as Intel checks it', () => {
    const v = vectors.leadProbe;
    expect(probeSignature(v.secret, v.timestamp)).toBe(v.signature);
  });

  it('signs the read of website visitors as Intel checks it', () => {
    const v = vectors.visitorMetrics;
    expect(visitorMetricsSignature(v.secret, v.timestamp, v.body)).toBe(v.signature);
  });

  it('signs an agency report link Intel opens', () => {
    const v = vectors.agencyReportToken;
    expect(reportToken(v.claims, v.secret)).toBe(v.token);
  });
});
