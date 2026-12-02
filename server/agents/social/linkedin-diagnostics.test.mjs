import { describe, expect, it, vi } from 'vitest';
import { linkedinClient, linkedinFailureDetails } from './linkedin.mjs';

const account = '561614589', page = 'urn:li:organization:147049306';
const adsToken = 'synthetic-ad-token-for-diagnostics';
const json = (value, status = 200) => Response.json(value, { status });
const accountRow = type => ({ id: Number(account), reference: page, type, status: 'ACTIVE', currency: 'USD', test: false, servingStatuses: ['RUNNABLE'] });
const client = fetchImpl => linkedinClient({ token: 'synthetic-page-token-for-diagnostics', organizationId: '111034576',
  adAccountId: '559389115', paidIdentity: `${account}:147049306`, adsToken, adsClientId: 'ads-app', adsClientSecret: 'synthetic-secret', fetchImpl });

describe('safe LinkedIn advertising diagnostics', () => {
  it.each(['BUSINESS', 'ENTERPRISE', undefined, 'business', 'private-provider-value', {}, ['ENTERPRISE']])
  ('reads only the exact paid account and preserves a strict type without changing readiness: %j', async type => {
    const fetchImpl = vi.fn(async () => json({ ...accountRow(type), name: 'private-provider-name' }));
    const status = await client(fetchImpl).adAccountStatus();
    expect(status).toMatchObject({ type: ['BUSINESS', 'ENTERPRISE'].includes(type) ? type : null,
      accountMatches: true, organizationMatches: true, ready: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe(`https://api.linkedin.com/rest/adAccounts/${account}`);
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ method: 'GET', headers: { Authorization: `Bearer ${adsToken}` } });
    expect(JSON.stringify(status)).not.toContain('private-provider');
  });

  it('includes the account type in existing read-only readiness without claiming a campaign write', async () => {
    const fetchImpl = vi.fn(async (url, init) => {
      const path = new URL(url).pathname;
      if (path === `/rest/adAccounts/${account}`) return json(accountRow('ENTERPRISE'));
      if (path === '/rest/adAccountUsers') return json({ elements: [{ account: `urn:li:sponsoredAccount:${account}`, role: 'ACCOUNT_BILLING_ADMIN' }] });
      if (path === '/oauth/v2/introspectToken') return json({ active: true, client_id: 'ads-app', scope: 'rw_ads,r_ads_reporting' });
      if (init.method !== 'GET') throw new Error('Unexpected provider write');
      return json({ elements: [] });
    });
    const readiness = await client(fetchImpl).advertisingReadiness();
    expect(readiness).toMatchObject({ ready: true, account: { type: 'ENTERPRISE' }, inventory: { clear: true } });
    expect(fetchImpl.mock.calls.every(([url, init]) => init.method === 'GET' || new URL(url).pathname === '/oauth/v2/introspectToken')).toBe(true);
  });

  it('retains documented structured validation details but no provider values, text, IDs or credentials', async () => {
    const secret = 'private-response-token-member-and-value';
    const fetchImpl = vi.fn(async () => json({ status: 400, code: 'MULTIPLE_VALIDATIONS_FAILED', serviceErrorCode: 10007,
      message: secret, requestId: secret, errorDetailType: 'com.linkedin.common.error.BadRequest', errorDetails: {
        inputErrors: [
          { code: 'MISSING_FIELD', input: { inputPath: { fieldPath: '/AdAccount/name' }, value: { stringValue: secret } }, description: secret },
          { code: secret, input: { inputPath: { fieldPath: '/AdAccount/name' } } },
          { code: 'MISSING_FIELD', input: { inputPath: { fieldPath: `/AdAccount/${secret}` } } },
          { code: 'MISSING_FIELD', input: { inputPath: { parameterPath: secret } } },
        ], conditionalInputErrors: [
          { code: 'CONDITIONAL_INVALID_VALUE', input: { inputPath: { fieldPath: '/AdAccount/type' }, value: { stringValue: secret } },
            minValue: secret, relatedInputs: [{ value: { stringValue: secret } }], description: secret },
        ],
      } }, 400));
    const error = await client(fetchImpl).adAccountStatus().catch(error => error);
    const details = linkedinFailureDetails(error);
    expect(details).toEqual({ linkedin: { status: 400, method: 'GET', resource: 'adAccounts', serviceErrorCode: 10007,
      errorCode: 'MULTIPLE_VALIDATIONS_FAILED', fieldErrors: [
        { code: 'MISSING_FIELD', fieldPath: '/AdAccount/name' },
        { code: 'CONDITIONAL_INVALID_VALUE', fieldPath: '/AdAccount/type' },
      ] } });
    expect(linkedinFailureDetails({ code: error.code, ...details })).toEqual(details);
    expect(JSON.stringify(details)).not.toContain(secret);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('bounds field diagnostics, rejects unknown detail schemas, and never exports a raw message', async () => {
    const input = { code: 'DATE_TOO_EARLY', input: { inputPath: { fieldPath: '/CampaignGroup/runSchedule/start' } } };
    const payload = { code: 'DATE_TOO_EARLY', message: 'private-message', errorDetailType: 'com.linkedin.common.error.BadRequest',
      errorDetails: { inputErrors: Array(20).fill(input) } };
    const fetchImpl = vi.fn(async () => json(payload, 400));
    const error = await client(fetchImpl).adAccountStatus().catch(error => error);
    expect(error.linkedin.fieldErrors).toHaveLength(8);
    payload.errorDetailType = 'private-unrecognized-schema';
    const unknown = await client(fetchImpl).adAccountStatus().catch(error => error);
    expect(unknown.linkedin).toEqual({ status: 400, method: 'GET', resource: 'adAccounts', errorCode: 'DATE_TOO_EARLY' });
    expect(JSON.stringify(unknown.linkedin)).not.toContain('private');
  });

  it('does not reinterpret unknown codes or attach advertising validation to unrelated provider resources', () => {
    const detail = { status: 400, method: 'POST', resource: 'adCampaignGroups', errorCode: 'PRIVATE_PROVIDER_TEXT',
      fieldErrors: [{ code: 'MISSING_FIELD', fieldPath: '/CampaignGroup/account/561614589' }], message: 'private' };
    expect(linkedinFailureDetails({ code: 'linkedin_invalid_request', linkedin: detail })).toEqual({ linkedin: { status: 400, method: 'POST', resource: 'adCampaignGroups' } });
    detail.errorCode = 'CAMPAIGN_GROUP_CREATION_NOT_ALLOWED';
    expect(linkedinFailureDetails({ code: 'linkedin_invalid_request', linkedin: detail })).toEqual({ linkedin: { status: 400, method: 'POST', resource: 'adCampaignGroups', errorCode: 'CAMPAIGN_GROUP_CREATION_NOT_ALLOWED' } });
    expect(linkedinFailureDetails({ code: 'linkedin_invalid_request', linkedin: { ...detail, resource: 'posts' } })).toEqual({ linkedin: { status: 400, method: 'POST', resource: 'posts' } });
  });
});
