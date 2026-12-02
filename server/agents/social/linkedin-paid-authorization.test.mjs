import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { linkedinClient, linkedinFailureDetails } from './linkedin.mjs';

const identity = '561614589:147049306', account = 'urn:li:sponsoredAccount:561614589';
const member = 'urn:li:person:synthetic-paid-member', page = 'urn:li:organization:147049306';
const user = { account, user: member, role: 'ACCOUNT_BILLING_ADMIN' };
const approved = { status: { 'com.linkedin.sharingauth.Approved': {} } };
const adsToken = 'synthetic-advertising-token-0123456789';
const authorizationPath = '/rest/organizationalEntityCreateShareAuthorizations/(owner:urn%3Ali%3Acompany%3A147049306,loggedInMember:urn%3Ali%3Aperson%3Asynthetic-paid-member,agent:urn%3Ali%3AsponsoredAccount%3A561614589)';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function setup({ users = [user], proof = approved, failedResource = null, failedStatus = 403 } = {}) {
  const fetchImpl = vi.fn(async (url, init) => {
    const u = new URL(url), resource = u.pathname.split('/')[2];
    if (resource === failedResource) return json({ serviceErrorCode: 100, message: `Denied: ${adsToken}; ${member}; private-provider-detail` }, failedStatus);
    if (u.pathname === '/rest/adAccounts/561614589') return json({ id: 561614589, reference: page, currency: 'USD', status: 'ACTIVE', test: false, servingStatuses: ['RUNNABLE'] });
    if (u.pathname === '/rest/adAccountUsers') {
      expect(u.search).toBe('?q=authenticatedUser');
      return json({ elements: users });
    }
    if (resource === 'organizationalEntityCreateShareAuthorizations') {
      if (u.pathname !== authorizationPath || u.search || init.headers['X-Restli-Protocol-Version'] !== '2.0.0') return json({}, 400);
      return json(proof);
    }
    // An ads-only token is deliberately forbidden from the unrelated organization-admin API.
    if (resource === 'organizationAcls') return json({ serviceErrorCode: 100 }, 403);
    throw new Error(`Unexpected provider request: ${init.method} ${resource}`);
  });
  const client = linkedinClient({ token: 'synthetic-page-token-0123456789', organizationId: '111034576', adAccountId: '559389115', paidIdentity: identity,
    adsToken, fetchImpl });
  return { client, fetchImpl };
}

describe('rw_ads authorization for the exact paid video owner', () => {
  it('uses the ads token and exact Rest.li 2.0 owner/member/account association key, without organization-admin scopes', async () => {
    const h = setup();
    await expect(h.client.paidVideoPageRole({ expectedPaidIdentity: identity })).resolves.toEqual({ authorization: 'APPROVED', canUploadPaidVideo: true });
    expect(h.fetchImpl.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/rest/adAccountUsers',
      authorizationPath,
    ]);
    for (const [, init] of h.fetchImpl.mock.calls) {
      expect(init.method).toBe('GET');
      expect(init.headers.Authorization).toBe(`Bearer ${adsToken}`);
      expect(init.headers['X-Restli-Protocol-Version']).toBe('2.0.0');
    }
  });

  it('stops on an authorization HTTP 400 without trying another protocol or creating an upload intent', async () => {
    const h = setup({ failedResource: 'organizationalEntityCreateShareAuthorizations', failedStatus: 400 }), checkpoint = vi.fn(async () => true);
    const bytes = Buffer.alloc(80_000); bytes.write('ftyp', 4, 'ascii');
    await expect(h.client.preparePaidVideo({ bytes, sha256: createHash('sha256').update(bytes).digest('hex'), expectedPaidIdentity: identity, checkpoint }))
      .rejects.toMatchObject({ code: 'linkedin_invalid_request', linkedin: { status: 400, method: 'GET', resource: 'organizationalEntityCreateShareAuthorizations' } });
    expect(checkpoint).not.toHaveBeenCalled();
    const authorizationCalls = h.fetchImpl.mock.calls.filter(([url]) => new URL(url).pathname.startsWith('/rest/organizationalEntityCreateShareAuthorizations/'));
    expect(authorizationCalls).toHaveLength(1);
    expect(new URL(authorizationCalls[0][0]).pathname).toBe(authorizationPath);
    expect(h.fetchImpl.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true);
  });

  it.each([
    { status: { 'com.linkedin.sharingauth.Denied': {} } },
    { status: {} },
    {},
    { status: { 'com.linkedin.sharingauth.Approved': {}, 'com.linkedin.sharingauth.Denied': {} } },
    { status: { 'com.linkedin.sharingauth.Approved': null } },
    { status: { 'com.linkedin.sharingauth.Approved': true } },
    { status: { 'com.linkedin.sharingauth.Approved': [] } },
    { status: { 'com.linkedin.sharingauth.Approved': { unexpected: true } } },
  ])('does not upload or checkpoint after denied or malformed authorization: %j', async proof => {
    const h = setup({ proof }), checkpoint = vi.fn(async () => true);
    const bytes = Buffer.alloc(80_000); bytes.write('ftyp', 4, 'ascii');
    await expect(h.client.preparePaidVideo({ bytes, sha256: createHash('sha256').update(bytes).digest('hex'), expectedPaidIdentity: identity, checkpoint }))
      .rejects.toMatchObject({ code: 'linkedin_paid_video_page_role_required' });
    expect(checkpoint).not.toHaveBeenCalled();
    expect(h.fetchImpl.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true);
  });

  it.each([
    [],
    [{ ...user, account: 'urn:li:sponsoredAccount:559389115' }],
    [user, { ...user, user: 'urn:li:person:another-member' }],
    [{ ...user, user: undefined }],
    [{ ...user, user: 'urn:li:person:member&agent=other' }],
    [{ ...user, role: 'VIEWER' }],
  ].map(users => ({ users })))('refuses missing, ambiguous or untrusted authenticated-user evidence: %j', async ({ users }) => {
    const h = setup({ users });
    await expect(h.client.paidVideoPageRole({ expectedPaidIdentity: identity })).resolves.toMatchObject({ canUploadPaidVideo: false });
    expect(h.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each(['adAccountUsers', 'organizationalEntityCreateShareAuthorizations'])('identifies a denied %s without leaking a path, member or provider text', async failedResource => {
    const h = setup({ failedResource });
    const error = await h.client.paidVideoPageRole({ expectedPaidIdentity: identity }).catch(error => error);
    expect(error).toMatchObject({ code: 'linkedin_permission', linkedin: { status: 403, method: 'GET', resource: failedResource, serviceErrorCode: 100 } });
    const details = linkedinFailureDetails(error);
    expect(details.linkedin.resource).toBe(failedResource);
    for (const secret of [adsToken, member, 'private-provider-detail', 'owner=', 'loggedInMember=']) expect(JSON.stringify(details)).not.toContain(secret);
  });

  it('allows only fixed diagnostic resource names and refuses paths or response fields', () => {
    const error = resource => ({ code: 'linkedin_permission', linkedin: { status: 403, method: 'GET', resource, serviceErrorCode: 100, token: adsToken, message: 'private' } });
    expect(linkedinFailureDetails(error('audienceCounts'))).toEqual({ linkedin: { status: 403, method: 'GET', resource: 'audienceCounts', serviceErrorCode: 100 } });
    expect(linkedinFailureDetails(error('organizationAcls?access_token=private'))).toEqual({});
  });
});
