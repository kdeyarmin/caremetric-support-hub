import { useCallback, useRef, useState } from "react";
import { Download } from "lucide-react";
import { Loading, ReadFailure } from "./AdminReads";
import { MarketingOverview } from "./MarketingOverview";
import { MarketingSocial, type SocialSelection } from "./MarketingSocial";
import { useAdminRead } from "./useAdminRead";
import { loadPerformanceCatalog, loadPerformanceReport, performanceCsv, type PerformanceCatalog, type PerformanceReport, type ReportMetadata } from "./marketingPerformanceClient";

const pageSize = 25;
const collected = new Intl.DateTimeFormat("en-US",{dateStyle:"medium",timeStyle:"short",timeZone:"America/New_York"});
const number = new Intl.NumberFormat("en-US",{maximumFractionDigits:4});
const shortState: Record<string,string> = {
  "No rows":"The source returned no rows for these dates.",
  "Blank result":"The source returned a blank row without a date or measurement.",
  "Withheld":"All returned rows contained private or identifying values.",
  "No eligible URLs":"No delivered destinations qualified for this check.",
  "Read failed":"The source could not return this report.",
  "Not configured":"This source needs a direct reporting connection.",
  "Delivery unavailable":"Delivery could not be verified for this period.",
};

function ReportTrend({report}: {report: PerformanceReport}) {
  const [metric,setMetric] = useState(-1);
  const dateIndex = report.columns.findIndex(c=>/^(?:(?:final|eastern|report) )?date(?: \(UTC\))?$|^month$/i.test(c));
  if (dateIndex < 0 || report.rows.length < 2) return null;
  const monthly = report.columns[dateIndex] === "Month";
  const byDate = new Map(report.rows.map(r=>[r[dateIndex],r]));
  if (byDate.size !== report.rows.length) return null;
  const options = report.columns.map((label,index)=>({label,index})).filter(({index})=>report.rows.some(r=>typeof r[index] === "number"));
  const chosen = options.find(c=>c.index===metric) ?? options[0];
  if (!chosen) return null;
  const dates: string[] = [];
  const cursor = new Date((monthly ? report.since.slice(0,7)+"-01" : report.since)+"T12:00:00Z");
  while (cursor.toISOString().slice(0,10) <= report.until && dates.length < 62) {
    dates.push(cursor.toISOString().slice(0,monthly ? 7 : 10));
    if (monthly) cursor.setUTCMonth(cursor.getUTCMonth()+1); else cursor.setUTCDate(cursor.getUTCDate()+1);
  }
  if (!dates.length || [...byDate.keys()].some(v=>typeof v !== "string" || !dates.includes(v))) return null;
  const values = dates.map(date=>{
    const row = byDate.get(date), value = row?.[chosen.index];
    return {date,value:typeof value === "number" ? value : null, label:row ? "Unavailable" : "No row"};
  });
  if (values.some(({value})=>value !== null && value<0)) return null;
  const maximum = Math.max(0,...values.map(v=>v.value ?? 0));
  return <figure className="marketing-trend">
    <figcaption><label className="analytics-select"><span>Trend metric</span><select value={chosen.index} onChange={e=>setMetric(Number(e.target.value))}>
      {options.map(c=><option value={c.index} key={c.index}>{c.label}</option>)}</select></label>
      <span>{monthly ? "Monthly" : "Daily"} · {number.format(maximum)} maximum</span></figcaption>
    <div className="marketing-trend-bars" role="img" aria-label={chosen.label+" from "+dates[0]+" through "+dates.at(-1)+". Exact measurements appear in the table."}>
      {values.map(({date,value,label})=><span key={date} className={value === null ? "is-missing" : "is-measured"}
        style={{height:value === null ? undefined : Math.max(2,value/(maximum || 1)*100)+"%"}} title={date+" · "+(value === null ? label : number.format(value))}/>)}
    </div>
    <div className="marketing-trend-range"><span>{dates[0]}</span><span>{dates.at(-1)}</span></div>
    {values.some(v=>v.value===null) && <small>Dashed marks indicate a missing measurement.</small>}
  </figure>;
}

function ReportTable({report}: {report: PerformanceReport}) {
  const [page,setPage] = useState(0);
  const start = page * pageSize;
  const dates = report.columns.findIndex(c=> /^(?:(?:report|final|eastern) )?date(?: \(UTC\))?$|^month$|^published|^period ending|^media added|^video created/i.test(c));
  const last = dates < 0 ? null : report.rows.map(row=>row[dates]).filter((v): v is string=>typeof v === "string" && /^\d{4}-\d{2}/.test(v)).sort().at(-1);
  function download() {
    const url = URL.createObjectURL(new Blob([performanceCsv(report)],{type:"text/csv;charset=utf-8"}));
    const a = document.createElement("a");
    a.href = url;
    a.download = (report.platform + "-" + report.account + "-" + report.name + "-" + report.until).replace(/[^A-Za-z0-9-]+/g,"-") + ".csv";
    document.body.append(a); a.click(); a.remove();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <section className="panel analytics-section marketing-report">
    <div className="admin-section-title"><div><h2>{report.name}</h2><p>{report.brand} · {report.platform} · {report.account}</p></div>
      <button type="button" className="button button-secondary" onClick={download}><Download size={15} aria-hidden="true"/> Export CSV</button></div>
    <dl className="marketing-report-facts">
      <div><dt>Reporting period</dt><dd>{report.since} to {report.until}</dd></div>
      <div><dt>{report.origin === "Supermetrics" ? "Saved from Supermetrics" : "Collected by the Hub"}</dt><dd>{collected.format(new Date(report.capturedAt))} ET</dd></div>
      <div><dt>Read status</dt><dd>{report.state}</dd></div>
      {last && <div><dt>Latest {report.columns[dates].toLowerCase()}</dt><dd>{last}</dd></div>}
    </dl>
    {report.detail && <p className="analytics-note">{report.detail}</p>}
    {report.rows.length === 0 ? <p>{shortState[report.state] ?? "No measurements were available."}</p> : <>
      <ReportTrend report={report}/>
      <div className="analytics-table-wrap"><table className="analytics-table"><caption className="sr-only">{report.name} for {report.brand}</caption>
        <thead><tr>{report.columns.map((col,i)=><th scope="col" key={i}>{col}</th>)}</tr></thead>
        <tbody>{report.rows.slice(start,start+pageSize).map((row,i)=><tr key={start+i}>{row.map((cell,j)=>
          <td key={j}>{cell === null ? <span className="analytics-note">Unavailable</span> : typeof cell === "number" ? number.format(cell) : cell}</td>)}</tr>)}</tbody>
      </table></div>
      <div className="marketing-pager"><span>Rows {start+1}–{Math.min(start+pageSize,report.rowCount)} of {number.format(report.rowCount)}</span>
        {report.rowCount > pageSize && <><button type="button" className="button button-secondary button-small" disabled={page===0} onClick={()=>setPage(page-1)}>Previous</button>
          <button type="button" className="button button-secondary button-small" disabled={start+pageSize>=report.rowCount} onClick={()=>setPage(page+1)}>Next</button></>}</div>
    </>}
  </section>;
}

function SelectedReport({id}: {id: string}) {
  const [revision,setRevision] = useState(0);
  const reader = useCallback((signal: AbortSignal)=>{void revision; return loadPerformanceReport(id,signal);},[id,revision]);
  const state = useAdminRead(reader);
  if (state.status === "loading") return <Loading label="Loading report" app="CareMetric"/>;
  if (state.status === "error") return <ReadFailure error={state.error} retry={()=>setRevision(r=>r+1)}/>;
  return <ReportTable key={id} report={state.data}/>;
}

function ReportPicker({catalog,initial}: {catalog: PerformanceCatalog; initial: ReportMetadata | null}) {
  const [platform,setPlatform] = useState(initial?.platform ?? "Google Analytics 4");
  const [account,setAccount] = useState(initial?.account ?? "564321623");
  const [reportId,setReportId] = useState(initial?.id ?? "");
  const platforms = [...new Set(catalog.reports.map(r=>r.platform))].sort();
  const source = platforms.includes(platform) ? platform : platforms[0];
  const available = catalog.reports.filter(r=>r.platform === source);
  const accounts = [...new Map(available.map(r=>[r.account,r.brand])).entries()].sort((a,b)=>a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]));
  const selectedAccount = accounts.some(([id])=>id===account) ? account : accounts[0]?.[0];
  const reports = available.filter(r=>r.account === selectedAccount);
  const current = reports.find(r=>r.id===reportId) ?? reports.find(r=>r.name===initial?.name && r.origin===initial?.origin) ??
    reports.find(r=>r.name==="Daily audience") ?? reports.find(r=>r.state==="Reported") ?? reports[0];
  return <>
    {source && <div className="panel analytics-filters marketing-filters">
      <label className="analytics-select"><span>Source</span><select value={source} onChange={e=>setPlatform(e.target.value)}>{platforms.map(p=><option key={p}>{p}</option>)}</select></label>
        <label className="analytics-select"><span>Account or property</span><select value={selectedAccount} onChange={e=>setAccount(e.target.value)}>{accounts.map(([id,name])=><option value={id} key={id}>{name} · {id}</option>)}</select></label>
        <label className="analytics-select"><span>Report</span><select value={current?.id} onChange={e=>setReportId(e.target.value)}>
          {(["Support Hub","Supermetrics"] as const).map(origin=>{
            const group = reports.filter(r=>r.origin===origin);
            return group.length ? <optgroup key={origin} label={origin==="Support Hub" ? "Hub collections" : "Saved Supermetrics history"}>{group.map(r=><option key={r.id} value={r.id}>{r.name} · {r.since} to {r.until} · {r.state}</option>)}</optgroup> : null;
          })}
        </select></label>
    </div>}
    {current ? <SelectedReport id={current.id}/> : <p>No collections are available for this date.</p>}
  </>;
}

export function MarketingPerformance() {
  const [day,setDay] = useState("");
  const [view,setView] = useState<"overview" | "social" | "reports">("overview");
  const [socialSelection,setSocialSelection] = useState<SocialSelection>({accountKey:"",origin:"Support Hub",reportId:""});
  const [initial,setInitial] = useState<ReportMetadata | null>(null);
  const [revision,setRevision] = useState(0);
  const reportsTab = useRef<HTMLButtonElement>(null);
  const reader = useCallback((signal: AbortSignal)=>{void revision; return loadPerformanceCatalog(day,signal);},[day,revision]);
  const state = useAdminRead(reader);
  function openReport(id: string) {
    const selected = state.status === "ready" ? state.data.reports.find(report=>report.id===id) : null;
    if (!selected) return;
    setInitial(selected);
    setView("reports");
    reportsTab.current?.focus();
  }
  return <div className="analytics-page"><header className="page-heading"><div><h1>Marketing performance</h1>
    <p>Track traffic, search, advertising, published content and acquisition.</p></div></header>
    {state.status==="loading" ? <Loading label="Loading marketing reports" app="CareMetric"/> : state.status==="error" ? <ReadFailure error={state.error} retry={()=>setRevision(r=>r+1)}/> : <>
      <div className="panel analytics-filters marketing-overview-toolbar">
        <div className="marketing-overview-switch" role="group" aria-label="Marketing performance view">
          <button type="button" className="button button-secondary" aria-pressed={view==="overview"} onClick={()=>setView("overview")}>Overview</button>
          <button type="button" className="button button-secondary" aria-pressed={view==="social"} onClick={()=>setView("social")}>Social content</button>
          <button ref={reportsTab} type="button" className="button button-secondary" aria-pressed={view==="reports"} onClick={()=>setView("reports")}>Reports</button>
        </div>
        <label className="analytics-select"><span>Hub reporting through</span><select value={day} onChange={e=>setDay(e.target.value)}>
          <option value="">Latest{state.data.days[0] ? " · " + state.data.days[0] : ""}</option>
          {state.data.days.map(date=><option key={date} value={date}>{date}</option>)}
        </select></label>
      </div>
      {view==="reports" ? <ReportPicker catalog={state.data} initial={initial}/> : view==="social"
        ? <MarketingSocial catalog={state.data} open={openReport} selection={socialSelection} onSelect={setSocialSelection}/>
        : state.data.overview
        ? <MarketingOverview overview={state.data.overview} open={openReport}/>
        : <section className="panel analytics-section"><p>No detailed Hub collection is available for this date.</p>
          <button type="button" className="button button-secondary" onClick={()=>setView("reports")}>Browse reports</button></section>}
    </>}
  </div>;
}
