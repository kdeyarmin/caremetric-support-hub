import { unzipSync, strFromU8 } from 'fflate';
import { setTimeout as delay } from 'node:timers/promises';

const account = '189422935';
const columns = ['TimePeriod','AccountId','CurrencyCode','FinalUrl','Spend','Impressions','Clicks','Conversions'];
const campaignColumns = ['TimePeriod','AccountId','CurrencyCode','CampaignId','CampaignName','Spend','Impressions','Clicks','Conversions'];
const invalid = () => new Error('Microsoft report unavailable');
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
    const [date, id, currency, destination] = cells;
    const values = cells.slice(byCampaign ? 5 : 4);
    if (cells.length !== expected.length || id !== account || !/^\d{4}-\d\d-\d\d$/.test(date) ||
        !/^[A-Z]{3}$/.test(currency) || values.some(v => !/^\d+(\.\d+)?$/.test(v))) throw invalid();
    const [spend, impressions, clicks, conversions] = values.map(Number);
    if (byCampaign) {
      if (!/^\d+$/.test(destination)) throw invalid();
      return [date,destination,cells[4],currency,spend,impressions,clicks,conversions];
    }
    return { date, account: id, currency, urls: destination ? [destination] : [], spend, impressions, clicks, conversions };
  });
}
export async function microsoftDelivery(env, since, until, signal, fetchImpl = fetch, byCampaign = false) {
  const { HUB_MSADS_CLIENT_ID: client, HUB_MSADS_CLIENT_SECRET: secret, HUB_MSADS_REFRESH_TOKEN: refresh,
    HUB_MSADS_DEVELOPER_TOKEN: developer, HUB_MSADS_CUSTOMER_ID: customer } = env;
  if (!client || !refresh || !developer || !customer) throw Object.assign(invalid(), { code:'not_configured' });
  async function send(url, init) {
    const res = await fetchImpl(url, { ...init, signal, redirect:'error' });
    if (!res.ok) throw invalid();
    return res;
  }
  const grant = await (await send('https://login.microsoftonline.com/common/oauth2/v2.0/token', { method:'POST',
    body:new URLSearchParams({ client_id:client, ...(secret ? {client_secret:secret} : {}), refresh_token:refresh,
      grant_type:'refresh_token', scope:'https://ads.microsoft.com/msads.manage offline_access' }) })).json();
  if (!grant.access_token) throw invalid();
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
    if (status?.Status !== 'Pending') throw invalid();
    await delay(2500, undefined, { signal });
  }
}
