import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { linkedinCheckDetails, linkedinClient } from './linkedin.mjs';
import { paidVideoTemplate } from '../ads/paid-video-release.mjs';

// The December 2, 2026 release: LinkedIn accepted draft group 1262996744, then refused the campaign request (HTTP 422).
const identity = paidVideoTemplate.identity, account = 'urn:li:sponsoredAccount:561614589', page = 'urn:li:organization:147049306';
const baselineId = '1262446994', groupId = '1262996744', videoId = 'urn:li:video:synthetic';
const originalStartAt = '2026-12-02T01:38:00.000Z', endAt = '2026-12-12T01:38:00.000Z';
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });

function harness() {
  const baseline = { id: baselineId, account, name: 'New Campaign', status: 'ACTIVE', test: false };
  const refused = { id: groupId, account, name: 'CareMetric Intel 2026-12 video', status: 'DRAFT', test: false,
    runSchedule: { start: Date.parse('2026-12-02T04:26:00.000Z'), end: Date.parse(endAt) }, totalBudget: { amount: '100.00', currencyCode: 'USD' } };
  const state = { baseline, refused, extraGroups: [], campaigns: [], deleteMakes: 'gone',
    account: { id: 561614589, reference: page, type: 'BUSINESS', currency: 'USD', status: 'ACTIVE', test: false, servingStatuses: ['RUNNABLE'] },
    scope: 'rw_ads,r_ads_reporting' };
  const requests = [];
  const fetchImpl = vi.fn(async (url, init = {}) => {
    const u = new URL(url), path = decodeURIComponent(u.pathname), method = init.method ?? 'GET';
    requests.push({ method, path, search: u.searchParams.get('search') });
    if (path.endsWith('/introspectToken')) return json({ active: true, client_id: 'ads-app', scope: state.scope });
    if (path.endsWith('/adAccounts/561614589')) return json(state.account);
    if (path.endsWith('/adAccountUsers')) return json({ elements: [{ account, user: 'urn:li:person:synthetic-member', role: 'ACCOUNT_BILLING_ADMIN' }] });
    if (path.endsWith('/videos/' + videoId)) return json({ id: videoId, owner: page, status: 'AVAILABLE' });
    if (path.endsWith(`/adCampaignGroups/${groupId}`) && method === 'DELETE') {
      if (state.deleteMakes === 'gone') state.refused = null;
      else if (state.deleteMakes !== 'unchanged') state.refused = { ...state.refused, status: state.deleteMakes };
      return new Response(null, { status: 204 });
    }
    if (path.endsWith('/adCampaignGroups/' + baselineId)) return json(state.baseline);
    if (path.endsWith('/adCampaignGroups')) {
      const listed = u.searchParams.get('search').match(/List\(([^)]*)\)/)[1].split(',');
      return json({ elements: [state.baseline, ...(state.refused ? [state.refused] : []), ...state.extraGroups].filter(row => listed.includes(row.status)), metadata: {} });
    }
    if (path.endsWith('/adCampaigns')) return json({ elements: state.campaigns, metadata: {} });
    throw new Error(`Unexpected synthetic request ${method} ${path}`);
  });
  const options = { token: 'synthetic-page-token-0123456789', organizationId: '111034576', adAccountId: '559389115', paidIdentity: identity,
    adsToken: 'synthetic-paid-token-0123456789', adsRefreshToken: 'synthetic-refresh-token-0123456789', adsClientId: 'ads-app', adsClientSecret: 'synthetic-secret', fetchImpl };
  const client = linkedinClient(options);
  return { client, options, state, requests, fetchImpl,
    retire: (extra = {}) => client.retireRefusedPaidGroup({ expectedPaidIdentity: identity, groupId, ...extra }),
    inspect: () => client.inspectPaidStartAmendment({ expectedPaidIdentity: identity, states: [{ code: 'PA', name: 'Pennsylvania' }], originalStartAt, endAt, videoId }),
    deletes: () => requests.filter(row => row.method === 'DELETE'),
    writes: () => requests.filter(row => !['GET'].includes(row.method) && !row.path.endsWith('/introspectToken')) };
}

beforeEach(() => { vi.setSystemTime(new Date('2026-12-05T03:40:00.000Z')); });
afterEach(() => { vi.useRealTimers(); });

describe('retiring the refused request\'s empty draft group', () => {
  it.each(['gone', 'REMOVED', 'PENDING_DELETION'])('deletes it once, only while it is the same empty draft, and confirms it reads back as %s', async after => {
    const h = harness(); h.state.deleteMakes = after;
    expect(await h.retire()).toEqual({ retired: true, deleted: true, groupId });
    expect(h.deletes()).toEqual([{ method: 'DELETE', path: `/rest/adAccounts/561614589/adCampaignGroups/${groupId}`, search: null }]);
    expect(h.writes()).toEqual(h.deletes());
    // Both reads cover every documented status, before and after the deletion.
    const groupReads = h.requests.filter(row => row.method === 'GET' && row.path.endsWith('/adCampaignGroups'));
    expect(groupReads).toHaveLength(2);
    expect(groupReads.every(row => row.search === '(status:(values:List(ACTIVE,ARCHIVED,CANCELED,DRAFT,PAUSED,PENDING_DELETION,REMOVED)))')).toBe(true);
  });
  it.each([null, 'REMOVED', 'CANCELED', 'ARCHIVED'])('leaves a group already retired (%s) as it is, without a deletion', async status => {
    const h = harness();
    h.state.refused = status === null ? null : { ...h.state.refused, status };
    expect(await h.retire()).toEqual({ retired: true, deleted: false, groupId });
    expect(h.deletes()).toEqual([]);
  });
  it.each([
    ['a campaign anywhere on the account', h => h.state.campaigns.push({ id: '702', account, name: 'Any', status: 'DRAFT', test: false, campaignGroup: `urn:li:sponsoredCampaignGroup:${groupId}` }),
      { check: 'campaigns', facts: { groups: 2, campaigns: 1, baseline: 'ACTIVE', target: 'DRAFT', groupStatuses: [], campaignStatuses: ['DRAFT'] } }],
    ['another group', h => h.state.extraGroups.push({ id: '999', account, name: 'Another object', status: 'DRAFT', test: false }),
      { check: 'other_groups', facts: { groups: 3, campaigns: 0, target: 'DRAFT', groupStatuses: ['DRAFT'], campaignStatuses: [] } }],
    ['an active group', h => { h.state.refused.status = 'ACTIVE'; }, { check: 'group_status', facts: { target: 'ACTIVE' } }],
    ['a paused group', h => { h.state.refused.status = 'PAUSED'; }, { check: 'group_status', facts: { target: 'PAUSED' } }],
    ['another name', h => { h.state.refused.name = 'CareMetric Intel 2026-12 video (copy)'; }, { check: 'group_fields', facts: { fields: ['name'] } }],
    ['another start', h => { h.state.refused.runSchedule.start += 60_000; }, { check: 'group_fields', facts: { fields: ['start'] } }],
    ['another end', h => { h.state.refused.runSchedule.end += 60_000; }, { check: 'group_fields', facts: { fields: ['end'] } }],
    ['another budget', h => { h.state.refused.totalBudget.amount = '1000.00'; }, { check: 'group_fields', facts: { fields: ['amount'] } }],
    ['another currency', h => { h.state.refused.totalBudget.currencyCode = 'EUR'; }, { check: 'group_fields', facts: { fields: ['currency'] } }],
    ['budget optimization', h => { h.state.refused.budgetOptimization = { budgetOptimizationStrategy: 'MAXIMUM_DELIVERY' }; }, { check: 'group_fields', facts: { fields: ['optimization'] } }],
    ['a changed baseline group', h => { h.state.baseline.status = 'PAUSED'; }, { check: 'baseline', facts: { baseline: 'PAUSED', baselineRenamed: false } }],
    ['a test row', h => { h.state.refused.test = true; }, { check: 'row', facts: { resource: 'adCampaignGroups', fields: ['test'] } }],
    ['a row without its test flag', h => { delete h.state.refused.test; }, { check: 'row', facts: { resource: 'adCampaignGroups', fields: ['test_missing'] } }],
  ])('refuses to delete anything when the account shows %s, and names the check that stopped it', async (_, change, expected) => {
    const h = harness(); change(h);
    const error = await h.retire().catch(caught => caught);
    expect(error.code).toMatch(/^linkedin_/);
    expect(linkedinCheckDetails(error)).toMatchObject(expected);
    expect(h.deletes()).toEqual([]);
  });
  it('fails closed when the group still serves after the deletion', async () => {
    const h = harness(); h.state.deleteMakes = 'unchanged';
    await expect(h.retire()).rejects.toMatchObject({ code: 'linkedin_unconfirmed' });
    expect(h.deletes()).toHaveLength(1);
  });
  it.each([
    ['any other group id', h => h.retire({ groupId: '999' })],
    ['the baseline group', h => h.retire({ groupId: baselineId })],
    ['another paid identity', h => h.retire({ expectedPaidIdentity: '559389115:111034576' })],
  ])('refuses %s before any provider request', async (_, run) => {
    const h = harness();
    await expect(run(h)).rejects.toHaveProperty('code');
    expect(h.fetchImpl).not.toHaveBeenCalled();
  });
  it('refuses without a write scope or on an account that is not ready', async () => {
    const h = harness(); h.state.scope = 'r_ads,r_ads_reporting';
    const scopes = await h.retire().catch(caught => caught);
    expect(scopes).toMatchObject({ code: 'linkedin_scopes_unverified' });
    expect(linkedinCheckDetails(scopes)).toEqual({ check: 'scopes', facts: { verified: true, active: true, canWrite: false, canReport: true } });
    h.state.scope = 'rw_ads,r_ads_reporting'; h.state.account.servingStatuses = ['BILLING_HOLD', 'SOMETHING_NEW'];
    const account = await h.retire().catch(caught => caught);
    expect(account).toMatchObject({ code: 'linkedin_account_not_ready' });
    expect(linkedinCheckDetails(account)).toEqual({ check: 'account_not_ready', facts: { accountStatus: 'ACTIVE', accountType: 'BUSINESS',
      holds: ['BILLING_HOLD', 'UNKNOWN'], currency: 'USD', test: false, accountMatches: true, organizationMatches: true } });
    expect(h.deletes()).toEqual([]);
  });
  it('keeps only fixed check tags, documented enums, counts and booleans at the boundary', () => {
    const base = Object.assign(new Error('raw provider text TOKEN=not-for-output'), { code: 'linkedin_video_inventory_conflict' });
    expect(linkedinCheckDetails(base)).toEqual({});
    expect(linkedinCheckDetails({ ...base, check: 'invented' })).toEqual({});
    expect(linkedinCheckDetails({ ...base, code: 'other', check: 'baseline' })).toEqual({});
    expect(linkedinCheckDetails({ ...base, check: 'other_groups', facts: { groups: 3, campaigns: -1, name: 'TOKEN', groupStatuses: ['DRAFT', 'TOKEN'],
      currency: 'usd', holds: ['RUNNABLE'], target: 'DRAFT', baselineRenamed: 'yes' } })).toEqual({ check: 'other_groups', facts: { groups: 3, holds: ['RUNNABLE'], target: 'DRAFT' } });
  });
  it('is not offered by a client without the dedicated paid identity', async () => {
    const { client } = (() => { const h = harness(); return { client: linkedinClient({ ...h.options, paidIdentity: undefined }) }; })();
    await expect(client.retireRefusedPaidGroup({ expectedPaidIdentity: identity, groupId })).rejects.toHaveProperty('code');
  });
});

describe('the inventories after the retired group', () => {
  it.each(['gone', 'REMOVED', 'PENDING_DELETION'])('accept an account whose only other group is the retired one (%s)', async after => {
    const h = harness(); h.state.deleteMakes = after;
    await h.retire();
    await expect(h.inspect()).resolves.toMatchObject({ verified: true, groupCount: 1, campaignCount: 0 });
    expect(await h.client.decemberFlightInventory()).toMatchObject({ clear: true });
  });
  it('still refuse the refused request\'s group while it is a draft that could serve', async () => {
    const h = harness();
    const error = await h.inspect().catch(caught => caught);
    expect(error).toMatchObject({ code: 'linkedin_video_inventory_conflict' });
    expect(linkedinCheckDetails(error)).toEqual({ check: 'inventory', facts: { groups: 2, campaigns: 0, baseline: 'ACTIVE', baselineRenamed: false,
      groupStatuses: ['DRAFT'], campaignStatuses: [] } });
    expect(await h.client.decemberFlightInventory()).toMatchObject({ clear: false });
  });
  it('never leave out any other removed group', async () => {
    const h = harness(); h.state.refused = null;
    h.state.extraGroups.push({ id: '999', account, name: 'CareMetric Intel 2026-12 video', status: 'REMOVED', test: false });
    await expect(h.inspect()).rejects.toMatchObject({ code: 'linkedin_video_inventory_conflict' });
  });
});
