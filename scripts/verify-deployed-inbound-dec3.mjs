import assert from 'node:assert/strict';
import { draftMessage } from '../server/growth/draft.mjs';

const hub = new URL('https://help.caremetric.ai');
const intel = new URL('https://www.caremetricintel.com');
async function checked(url, options = {}) {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(15000), ...options });
  assert.equal(response.status, 200, 'Expected a healthy public response at ' + new URL(url).pathname);
  return response;
}
const health = await (await checked(new URL('/api/health', hub))).json();
assert.equal(health.ok, true);

const html = await (await checked(new URL('/admin/analytics', hub))).text();
const paths = Array.from(html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi), match => match[1]);
const entry = paths.map(path => new URL(path, hub)).find(url => url.origin === hub.origin && url.pathname.startsWith('/assets/') && url.pathname.endsWith('.js'));
assert.ok(entry, 'Expected an entry script for the public Hub app shell');
const source = await (await checked(entry)).text();
const chunks = Array.from(source.matchAll(/["']([^"']*\bAnalytics-[a-zA-Z0-9_-]+\.js)["']/g), match => match[1]);
let matched = false;
for (const ref of new Set(chunks)) {
  const url = ref.startsWith('assets/') ? new URL('/' + ref, hub) : new URL(ref, entry);
  if (url.origin !== hub.origin || !url.pathname.startsWith('/assets/')) continue;
  const chunk = await (await checked(url)).text();
  if (chunk.includes('Confirmed outside trial starts')) { matched = true; break; }
}
assert.ok(matched, 'Expected the deployed owner analytics bundle to include confirmed outside trial starts.');
const now = new Date().toISOString();
const lead = { id: 'fixture', product: 'caremetric-intel', version: 1, contact_id: 'fixture',
  goal: 'Request a free county report', policy: {approved_claim: 'CareMetric Intel provides a free county report.'},
  evidence: [{id: 'source-1', source_url: 'https://example.org', observed_at: now, claim: 'A fixture organization', confidence: 'high'}],
  events: [], memory: {lead: {kind: 'county_report', at: now}} };
const message = await draftMessage({ opportunity: lead, work: {kind: 'outreach', action: 'Follow up on the county report', success: 'Trial signup'},
  task: {}, model: {configured: false} });
const link = message?.body.match(/https:\/\/www\.caremetricintel\.com\/start\?[^\s<>"]+/)?.[0];
assert.ok(link, 'Expected a direct signup link in the drafted follow-up.');
const destination = new URL(link);
assert.equal(destination.origin, intel.origin);
assert.equal(destination.pathname, '/start');
assert.equal(destination.searchParams.get('utm_source'), 'caremetric');
assert.equal(destination.searchParams.get('utm_medium'), 'email');
assert.equal(destination.searchParams.get('utm_campaign'), 'growth-intel-touch1');
await checked(destination, {method:'HEAD'});
console.log(JSON.stringify({hubHealth: health.ok, servedOwnerAnalyticsLabel: 'Confirmed outside trial starts',
  draftedTrialPath: destination.pathname, medium: destination.searchParams.get('utm_medium'),
  campaign: destination.searchParams.get('utm_campaign'), publicTrialResponse: 200, emailsSent: 0, accountsCreated: 0}));
