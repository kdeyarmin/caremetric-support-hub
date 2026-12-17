import { z } from "zod";
import { config } from "../lib/config";
import { responseErrorMessage, sessionEvent } from "../lib/appSession";
import { hubFetch } from "../lib/stepUp";
import { TeamApiError } from "./teamClient";

const metadata = z.object({
  id:z.string(), platform:z.string(), brand:z.string(), account:z.string(), origin:z.enum(["Support Hub","Supermetrics"]),
  name:z.string(), since:z.iso.date(), until:z.iso.date(), capturedAt:z.iso.datetime(), state:z.string(),
  detail:z.string().nullable(), columns:z.array(z.string()), rowCount:z.number().int().nonnegative(),
});
const reportSchema = metadata.extend({rows:z.array(z.array(z.union([z.number(),z.string(),z.null()])))});
const period = z.object({since:z.iso.date(),until:z.iso.date()});
const measure = z.object({value:z.number().nullable(),days:z.number().int().min(0).max(7)});
const comparison = z.object({current:period,previous:period,properties:z.array(z.object({
  account:z.string(),brand:z.string(),state:z.string(),reportId:z.string().nullable(),last:z.iso.date().nullable(),note:z.string().nullable(),
  metrics:z.array(z.object({label:z.string(),current:measure,previous:measure,change:z.number().nullable()})),
}))});
const acquisition = z.object({eventReport:z.string().nullable(),eventNote:z.string().nullable(),hubReport:z.string().nullable(),hubState:z.string(),
  analytics:z.array(z.object({event:z.string(),raw:z.number().nullable(),keyEvents:z.number().nullable(),state:z.string()})),
  records:z.array(z.object({kind:z.string(),external:z.number().nullable(),internal:z.number().nullable(),test:z.number().nullable(),unclassified:z.number().nullable()})),
});
const paid = z.object({platform:z.string(),brand:z.string(),account:z.string(),state:z.string(),clicksLabel:z.string(),reportId:z.string().nullable(),
  totals:z.array(z.object({currency:z.string().nullable(),spend:z.number().nullable(),impressions:z.number().nullable(),clicks:z.number().nullable(),
    conversions:z.array(z.object({label:z.string(),value:z.number().nullable()})),
  })),
});
const overviewSchema = period.extend({capturedAt:z.iso.datetime(),traffic:comparison.nullable(),search:comparison.nullable(),acquisition,
  paid:z.array(paid),paidSessions:z.object({state:z.string(),note:z.string().nullable(),reportId:z.string().nullable(),
    rows:z.array(z.object({source:z.string(),campaign:z.string().nullable(),sessions:z.number().nullable()}))}),
  googleAdsLeads:z.object({actions:z.string().nullable(),settings:z.string().nullable()}).optional(),
  landing:z.array(z.object({destination:z.string(),status:z.string(),http:z.number().nullable(),final:z.string().nullable(),reportId:z.string()})),
  access:z.array(z.object({platform:z.string(),account:z.string(),brand:z.string(),reports:z.array(z.object({id:z.string(),name:z.string(),state:z.string()}))})),
});
const catalogSchema = z.object({nativeDay:z.iso.date().nullable(),days:z.array(z.iso.date()),reports:z.array(metadata),overview:overviewSchema.nullish()});
export type PerformanceReport = z.infer<typeof reportSchema>;
export type PerformanceCatalog = z.infer<typeof catalogSchema>;
export type ReportMetadata = z.infer<typeof metadata>;
export type PerformanceOverview = z.infer<typeof overviewSchema>;

async function request(input: {day?: string; id?: string}, signal: AbortSignal): Promise<unknown> {
  if (config.demoMode) throw new TeamApiError(503,"Marketing reports require a live Hub account.");
  const response = await hubFetch("/api/admin/team/marketingPerformance", {
    method:"POST", credentials:"same-origin", cache:"no-store", redirect:"error", headers:{"Content-Type":"application/json"},
    body:JSON.stringify(input), signal:AbortSignal.any([signal,AbortSignal.timeout(35_000)]),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event(sessionEvent));
    throw new TeamApiError(response.status,responseErrorMessage(data) ?? "The marketing report could not be loaded.");
  }
  return data;
}
export async function loadPerformanceCatalog(day: string, signal: AbortSignal) {
  return catalogSchema.parse(await request(day ? {day} : {},signal));
}
export async function loadPerformanceReport(id: string, signal: AbortSignal) {
  const report = reportSchema.parse(await request({id},signal));
  if (report.id !== id || report.rows.length !== report.rowCount || report.rows.some(r=>r.length !== report.columns.length))
    throw new Error("The selected report could not be verified.");
  return report;
}
export function performanceCsv(report: PerformanceReport) {
  const metadataRows = [["Source",report.platform],["Account",report.account],["Brand",report.brand],["Collected by",report.origin],
    ["Report",report.name],["From",report.since],["Through",report.until],["Collected at",report.capturedAt],["Status",report.state],["Notes",report.detail]];
  const encode = (value: string | number | null) => {
    let text = value === null ? "" : String(value);
    if (typeof value === "string" && /^[\s]*[=+@-]|^[\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"','""') + '"';
  };
  return [...metadataRows,[],report.columns,...report.rows].map(line=>line.map(encode).join(",")).join("\r\n");
}
