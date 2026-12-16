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
const catalogSchema = z.object({nativeDay:z.iso.date().nullable(), days:z.array(z.iso.date()), reports:z.array(metadata)});
export type PerformanceReport = z.infer<typeof reportSchema>;
export type PerformanceCatalog = z.infer<typeof catalogSchema>;
export type ReportMetadata = z.infer<typeof metadata>;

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
