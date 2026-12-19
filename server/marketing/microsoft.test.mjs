import { describe, expect, it } from 'vitest';
import { microsoftDelivery, microsoftRefusal } from './microsoft.mjs';
import { reportFailure } from './report-failure.mjs';

// What a Microsoft refusal leaves in the reporting receipt: a fixed class, the HTTP status and Microsoft's numeric code, never its
// message. Before this, the first read after Connect (December 18, 2026) failed as a bare "Read failed".
const access = async () => ({ clientId: 'client', clientSecret: '', refreshToken: 'refresh-token-value', developerToken: 'dev', customerId: '255204751', rotate: null });
const read = fetchImpl => microsoftDelivery(access, '2026-12-01', '2026-12-07', AbortSignal.timeout(5000), fetchImpl);
const signedIn = handler => async (url, init) => String(url).includes('oauth2') ? Response.json({ access_token: 'access' }) : handler(String(url), init);
const fault = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('a Microsoft refusal', () => {
  it('names a refused report request by its HTTP status and Microsoft code, without the message', async () => {
    const error = await read(signedIn(() => fault(400, { Type: 'ApiFaultDetail', OperationErrors: [{ Code: 2100, ErrorCode: 'ReportingServiceInvalidReportColumns', Message: 'private text' }] }))).catch(e => e);
    expect(error).toMatchObject({ code: 'msads_request_rejected', status: 400, providerCode: 2100 });
    expect(reportFailure(error)).toEqual({ state: 'Read failed', detail: 'Request rejected · HTTP 400 · provider 2100' });
    expect(JSON.stringify(reportFailure(error))).not.toContain('private');
  });

  it('reads credential and permission codes from the Errors list', async () => {
    expect(reportFailure(await read(signedIn(() => fault(401, { Errors: [{ Code: 105, ErrorCode: 'InvalidCredentials' }] }))).catch(e => e)).detail)
      .toBe('Credential refused · HTTP 401 · provider 105');
    expect(reportFailure(await read(signedIn(() => fault(400, { Errors: [{ Code: 106, ErrorCode: 'UserIsNotAuthorized' }] }))).catch(e => e)).detail)
      .toBe('Access denied · HTTP 400 · provider 106');
  });

  it('classifies a refused sign-in and a body that is not Microsoft JSON by status alone', async () => {
    const signIn = await read(async () => fault(400, { error: 'invalid_grant', error_description: 'AADSTS70000 private' })).catch(e => e);
    expect(reportFailure(signIn)).toEqual({ state: 'Read failed', detail: 'Credential refused · HTTP 400' });
    const html = await microsoftRefusal(new Response('<html>busy</html>', { status: 503 }));
    expect(reportFailure(html).detail).toBe('Provider unavailable · HTTP 503');
  });

  it('tells a report Microsoft failed to build from one it returned in a shape the Hub does not read', async () => {
    const submitted = handler => signedIn(url => url.endsWith('/Submit') ? Response.json({ ReportRequestId: 'r1' }) : handler(url));
    expect(reportFailure(await read(submitted(() => Response.json({ ReportRequestStatus: { Status: 'Error' } }))).catch(e => e)).detail).toBe('Request rejected');
    expect(reportFailure(await read(signedIn(() => Response.json({}))).catch(e => e)).detail).toBe('Invalid report');
  });
});
