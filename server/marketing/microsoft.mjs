import { unzipSync, strFromU8 } from 'fflate';
import { setTimeout as delay } from 'node:timers/promises';

const account = '189422935';
// Microsoft requires DestinationUrl (with TimePeriod) in a destination URL report, or refuses it with 2015
// (ReportingServiceRequiredColumnsNotSelected): the Hub's first read after Connect, December 18, 2026. Conversions has been
// deprecated since 2022 in favor of ConversionsQualified, in both reports.
const columns = ['TimePeriod','AccountId','CurrencyCode','FinalUrl','DestinationUrl','Spend','Impressions','Clicks','ConversionsQualified'];
const campaignColumns = ['TimePeriod','AccountId','CurrencyCode','CampaignId','CampaignName','Spend','Impressions','Clicks','ConversionsQualified'];
const invalid = (code = 'msads_response_invalid') => Object.assign(new Error('Microsoft report unavailable'), { code });
// Microsoft's refusal, as only fixed classifications and numbers (report-failure.mjs keeps message text out of receipts): the HTTP
// status, the first numeric Code in the Reporting API's Errors / OperationErrors / BatchErrors, and a class read from both. Before
// this, every refusal read "Read failed" with nothing to go on (December 18, 2026: the first read after Connect failed that way).
const refusalCodes = new Map([[105,'token_refused'],[106,'permission'],[109,'token_refused'],[117,'rate_limited'],[118,'rate_limited']]);
export async function microsoftRefusal(res, signIn = false) {
  let body = null;
  try { const text = await res.text(); body = text.length <= 20_000 ? JSON.parse(text) : null; } catch { body = null; }
  const errors = [body?.Errors, body?.OperationErrors, body?.BatchErrors, body?.Error ? [body.Error] : null]
    .flatMap(list => Array.isArray(list) ? list : []);
  const providerCode = errors.map(e => e?.Code).find(n => Number.isSafeInteger(n) && n >= 0);
  const status = res.status;
  const byStatus = signIn ? (status === 400 || status === 401 ? 'token_refused' : status >= 500 ? 'token_unavailable' : 'request_rejected')
    : status === 401 ? 'token_refused' : status === 403 ? 'permission' : status === 429 ? 'rate_limited' : status >= 500 ? 'unavailable' : 'request_rejected';
  return Object.assign(new Error('Microsoft report unavailable'), { code: 'msads_' + (refusalCodes.get(providerCode) ?? byStatus), status,
    ...(providerCode === undefined ? {} : { providerCode }) });
}
function reportDate(value) {
  const [Year, Month, Day] = value.split('-').map(Number);
  return { Year, Month, Day };
}
export function parseMicrosoftReport(tsv, byCampaign = false) {
  const lines = tsv.replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/);
  const split = line => line.split('\t').map(cell => cell.replace(/^"(.*)"$/, '$1').replaceAll('""','"'));
  const expected = byCampaign ? campaignColumns : columns;
  if (split(lines.shift()).join('|') !== expected.join('|')) throw invalid();
  return lines.filter(Boolean).map(line => {
    const cells = split(line);
    const [date, id, currency, destination, second] = cells;
    const values = cells.slice(5);
    if (cells.length !== expected.length || id !== account || !/^\d{4}-\d\d-\d\d$/.test(date) ||
        !/^[A-Z]{3}$/.test(currency) || values.some(v => !/^\d+(\.\d+)?$/.test(v))) throw invalid();
    const [spend, impressions, clicks, conversions] = values.map(Number);
    if (byCampaign) {
      if (!/^\d+$/.test(destination)) throw invalid();
      return [date,destination,cells[4],currency,spend,impressions,clicks,conversions];
    }
    const url = destination || second;
    return { date, account: id, currency, urls: url ? [url] : [], spend, impressions, clicks, conversions };
  });
}
/**
 * How the reader signs in: the Hub's Microsoft Advertising connection (microsoft-connection.mjs `access`), or, given the environment,
 * the Railway variables the reports read before it. Null when neither is complete.
 */
export function microsoftAccessFromEnv(env) {
  const { HUB_MSADS_CLIENT_ID: clientId, HUB_MSADS_CLIENT_SECRET: clientSecret, HUB_MSADS_REFRESH_TOKEN: refreshToken,
    HUB_MSADS_DEVELOPER_TOKEN: developerToken, HUB_MSADS_CUSTOMER_ID: customerId } = env ?? {};
  return clientId && refreshToken && developerToken && customerId ? { clientId, clientSecret: clientSecret || '', refreshToken, developerToken, customerId, rotate: null } : null;
}
export async function microsoftDelivery(access, since, until, signal, fetchImpl = fetch, byCampaign = false) {
  const signIn = typeof access === 'function' ? await access() : access;
  if (!signIn?.clientId || !signIn.refreshToken || !signIn.developerToken || !signIn.customerId) throw Object.assign(invalid(), { code:'not_configured' });
  const { clientId: client, clientSecret: secret, refreshToken: refresh, developerToken: developer, customerId: customer } = signIn;
  async function send(url, init) {
    const res = await fetchImpl(url, { ...init, signal, redirect:'error' });
    if (!res.ok) throw await microsoftRefusal(res, String(url).startsWith('https://login.microsoftonline.com/'));
    return res;
  }
  const grant = await (await send('https://login.microsoftonline.com/common/oauth2/v2.0/token', { method:'POST',
    body:new URLSearchParams({ client_id:client, ...(secret ? {client_secret:secret} : {}), refresh_token:refresh,
      grant_type:'refresh_token', scope:'https://ads.microsoft.com/msads.manage offline_access' }) })).json();
  if (!grant.access_token) throw invalid();
  // Microsoft hands back a new refresh token with each use; keeping it keeps the connection alive (a failure to store it is not a
  // failed read: the one used still works until it lapses).
  if (typeof grant.refresh_token === 'string' && typeof signIn.rotate === 'function') await signIn.rotate(grant.refresh_token).catch(() => false);
  const request = async (method, body) => (await send('https://reporting.api.bingads.microsoft.com/Reporting/v13/GenerateReport/' + method,
    { method:'POST', headers:{ Authorization:'Bearer ' + grant.access_token, DeveloperToken:developer, CustomerId:customer,
      CustomerAccountId:account, 'Content-Type':'application/json' }, body:JSON.stringify(body) })).json();
  const { ReportRequestId } = await request('Submit', { ReportRequest:{ Type:byCampaign ? 'CampaignPerformanceReportRequest' : 'DestinationUrlPerformanceReportRequest',
    Format:'Tsv', FormatVersion:'2.0', ExcludeReportHeader:true, ExcludeReportFooter:true, ExcludeColumnHeaders:false,
    Aggregation:'Daily', Columns:byCampaign ? campaignColumns : columns, Scope:{AccountIds:[Number(account)]}, Time:{ CustomDateRangeStart:reportDate(since),
      CustomDateRangeEnd:reportDate(until),ReportTimeZone:'EasternTimeUSCanada' }, ReportName:'Intel delivery' } });
  if (!ReportRequestId) throw invalid();
  for (;;) {
    const { ReportRequestStatus: status } = await request('Poll', { ReportRequestId });
    if (status?.Status === 'Success') {
      if (!status.ReportDownloadUrl) return [];
      const url = new URL(status.ReportDownloadUrl);
      if (url.protocol !== 'https:' || url.username || url.password || url.port ||
          !/\.(?:bingads\.microsoft\.com|blob\.core\.windows\.net|ads\.microsoft\.com)$/.test(url.hostname)) throw invalid();
      const response = await send(url, {});
      const chunks = [];
      let bytes = 0;
      for await (const chunk of response.body) {
        bytes += chunk.length;
        if (bytes > 2_000_000) throw invalid();
        chunks.push(chunk);
      }
      let entries = 0;
      const files = Object.values(unzipSync(Buffer.concat(chunks), { filter:file => {
        if (++entries > 1 || file.originalSize > 4_000_000 || !/\.(csv|tsv|txt)$/i.test(file.name)) throw invalid();
        return true;
      } }));
      if (files.length !== 1) throw invalid();
      return parseMicrosoftReport(strFromU8(files[0]),byCampaign);
    }
    if (status?.Status !== 'Pending') throw invalid(status?.Status === 'Error' ? 'msads_request_rejected' : 'msads_response_invalid');
    await delay(2500, undefined, { signal });
  }
}
