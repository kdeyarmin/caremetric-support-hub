import type { PerformanceReport, ReportMetadata } from "./marketingPerformanceClient";

const platforms = new Set(["LinkedIn Pages", "Facebook Pages", "Instagram Insights"]);
const idColumns = ["Post ID", "Media ID", "Video ID", "Content ID"];
const dateColumns = ["Published (UTC)", "Published", "Published date", "Media added (provider time)", "Video created (provider time)", "Report date"];
const metricColumns = ["Video views", "Post views", "Views", "Impressions", "Organic views", "Paid views", "Accounts reached",
  "Clicks", "Reactions", "Likes", "Comments", "Shares", "Saves", "Unique saves", "Watch time (ms)"];

export function socialAccounts(reports: ReportMetadata[]) {
  const accounts = new Map<string, {key: string; brand: string; platform: string; account: string; reports: ReportMetadata[]}>();
  for (const report of reports) {
    if (!platforms.has(report.platform)) continue;
    const key = `${report.platform}/${report.account}`;
    const profile = accounts.get(key) ?? {key,brand:report.brand,platform:report.platform,account:report.account,reports:[]};
    profile.reports.push(report);
    accounts.set(key,profile);
  }
  return [...accounts.values()].sort((a,b)=>a.platform.localeCompare(b.platform) || a.brand.localeCompare(b.brand));
}

export function isContentReport(report: ReportMetadata) {
  return idColumns.some(label=>report.columns.includes(label)) && dateColumns.some(label=>report.columns.includes(label));
}

export function socialReportOrder(a: ReportMetadata,b: ReportMetadata) {
  return b.until.localeCompare(a.until) || a.since.localeCompare(b.since) || b.capturedAt.localeCompare(a.capturedAt) || a.name.localeCompare(b.name);
}

type Cell = PerformanceReport["rows"][number][number];
const displayText = (value: Cell | undefined) => typeof value === "string" && value.trim() ? value : null;
export const measuredValue = (value: Cell | undefined) => typeof value === "number" && Number.isFinite(value) ? value : null;

export function socialContent(report: PerformanceReport) {
  const identifiers = idColumns.filter(label=>report.columns.includes(label));
  const [idLabel,otherLabel] = identifiers;
  const dateLabel = dateColumns.find(label=>report.columns.includes(label)) ?? "Date";
  const idIndex = report.columns.indexOf(idLabel), otherIndex = report.columns.indexOf(otherLabel);
  const dateIndex = report.columns.indexOf(dateLabel);
  const typeIndex = report.columns.findIndex(label=>["Media type","Post type","Content type"].includes(label));
  const metrics = metricColumns.flatMap(label=>{
    const index = report.columns.indexOf(label);
    return index >= 0 ? [{label,index}] : [];
  });
  const rows = report.rows.map((values,index)=>({key:index,id:displayText(values[idIndex]),other:displayText(values[otherIndex]),
    date:displayText(values[dateIndex]),type:displayText(values[typeIndex]),values}));
  return {idLabel,otherLabel,dateLabel,metrics,rows};
}

export type SocialContentRow = ReturnType<typeof socialContent>["rows"][number];

export function rankedContent(rows: SocialContentRow[], metric: number | null) {
  return [...rows].sort((a,b)=>{
    if (metric !== null) {
      const first = measuredValue(a.values[metric]), second = measuredValue(b.values[metric]);
      if (first === null && second !== null) return 1;
      if (first !== null && second === null) return -1;
      if (first !== null && second !== null && first !== second) return second - first;
    }
    return (b.date ?? "").localeCompare(a.date ?? "") || (a.id ?? "").localeCompare(b.id ?? "") || a.key - b.key;
  });
}

export function isInstagramAudience(report: ReportMetadata) {
  return report.platform === "Instagram Insights" && report.columns.some(label=>/^Unique accounts (reached|that saw)/.test(label));
}

export function instagramAudience(report: PerformanceReport) {
  const dateIndex = report.columns.indexOf("Date");
  const reach = report.columns.findIndex(label=>/^Unique accounts (reached|that saw)/.test(label));
  const views = report.columns.indexOf("Account-wide content views");
  const metrics = [reach,views].filter(index=>index >= 0);
  const measured = report.rows.filter(row=>metrics.some(index=>measuredValue(row[index]) !== null) &&
    (dateIndex < 0 || /^\d{4}-\d{2}-\d{2}$/.test(displayText(row[dateIndex]) ?? "")));
  const latest = dateIndex < 0 ? (measured.length === 1 ? measured[0] : undefined) : measured.sort((a,b)=>
    (displayText(b[dateIndex]) ?? "").localeCompare(displayText(a[dateIndex]) ?? ""))[0];
  return {day:displayText(latest?.[dateIndex]),measurements:metrics.map(index=>({label:report.columns[index],value:measuredValue(latest?.[index])}))};
}
