import { useCallback, useState } from "react";
import { Loading, ReadFailure } from "./AdminReads";
import { loadPerformanceReport, type PerformanceCatalog, type PerformanceReport, type ReportMetadata } from "./marketingPerformanceClient";
import { instagramAudience, isContentReport, isInstagramAudience, measuredValue, rankedContent, socialAccounts, socialContent, socialReportOrder } from "./socialContentModel";
import { useAdminRead } from "./useAdminRead";

const pageSize = 20;
const dateTime = new Intl.DateTimeFormat("en-US", {dateStyle:"medium",timeStyle:"short",timeZone:"America/New_York"});
const number = new Intl.NumberFormat("en-US", {maximumFractionDigits:2});
const valueLabel = (value: number | null) => value === null ? "Unavailable" : number.format(value);
const time = (value: string) => `${dateTime.format(new Date(value))} ET`;
const originLabel = (origin: ReportMetadata["origin"]) => origin === "Support Hub" ? "Hub collection" : "Saved Supermetrics";
const period = (report: ReportMetadata) => `${report.since} to ${report.until}`;

function recordTime(value: string | null) {
  if (!value) return "Unavailable";
  return value.endsWith("Z") && Number.isFinite(Date.parse(value)) ? time(value) : value;
}

function useSocialReport(id: string) {
  const [revision,setRevision] = useState(0);
  const reader = useCallback((signal: AbortSignal)=>{void revision;return loadPerformanceReport(id,signal);},[id,revision]);
  return {state:useAdminRead(reader),retry:()=>setRevision(value=>value+1)};
}

function ContentRows({report,open}: {report: PerformanceReport; open: (id: string)=>void}) {
  const [sort,setSort] = useState("");
  const [filter,setFilter] = useState("");
  const [page,setPage] = useState(0);
  const {dateLabel,idLabel,otherLabel,metrics,rows} = socialContent(report);
  const measure = metrics.find(metric=>metric.label===sort) ?? metrics[0];
  const orderedMetrics = measure ? [measure,...metrics.filter(metric=>metric!==measure)] : [];
  const identifiers = new Set(rows.flatMap(row=>row.id ? [row.id] : []));
  const measured = measure ? rows.flatMap(row=>{
    const value = measuredValue(row.values[measure.index]);
    return value === null ? [] : [{id:row.id,value}];
  }) : [];
  const measuredIds = new Set(measured.flatMap(row=>row.id ? [row.id] : []));
  const bestValue = measured.length ? Math.max(...measured.map(row=>row.value)) : null;
  const requested = filter.trim().toLowerCase();
  const matches = rows.filter(row=>[row.id,row.other,row.type].some(value=>value?.toLowerCase().includes(requested)) || !requested);
  const ranked = rankedContent(matches,sort==="recent" ? null : measure?.index ?? null);
  const start = page * pageSize;
  const dateHeading = dateLabel === "Published (UTC)" ? "Published" : dateLabel;
  return <section className="panel analytics-section marketing-report">
    <div className="admin-section-title"><div><h2>{report.name}</h2><p>{report.platform} · {report.brand} · {report.account}</p></div>
      <button type="button" className="button button-secondary" onClick={()=>open(report.id)}>Open report and CSV</button></div>
    <dl className="marketing-report-facts">
      <div><dt>Source</dt><dd>{originLabel(report.origin)}</dd></div>
      <div><dt>{dateLabel === "Report date" ? "Activity window" : "Content window"}</dt><dd>{period(report)}</dd></div>
      <div><dt>Collected</dt><dd>{time(report.capturedAt)}</dd></div>
      <div><dt>Read status</dt><dd>{report.state}</dd></div>
    </dl>
    {report.detail && <p className="analytics-note">{report.detail}</p>}
    {rows.length > 0 ? <>
      <div className="analytics-grid">
        <div className="analytics-metric"><p>Distinct {idLabel === "Post ID" ? "posts" : `${(idLabel ?? "Content ID").replace(" ID", "").toLowerCase()} IDs`}</p>
          <strong>{number.format(identifiers.size)}</strong></div>
        {measure && <>
          <div className="analytics-metric"><p>{measure.label} coverage</p><strong>{number.format(measuredIds.size)} of {number.format(identifiers.size)}</strong>
            <small>Identified items with a returned measurement</small></div>
          <div className="analytics-metric"><p>Highest reported {measure.label.toLowerCase()}</p><strong>{valueLabel(bestValue)}</strong>
            {dateLabel === "Report date" && <small>One activity row</small>}</div>
        </>}
      </div>
      <div className="analytics-actions marketing-social-controls">
        <label className="analytics-select"><span>Sort content</span><select value={sort==="recent" ? "recent" : measure?.label ?? "recent"} onChange={event=>{setSort(event.target.value);setPage(0);}}>
          <option value="recent">Most recent date</option>{metrics.map(metric=><option key={metric.label} value={metric.label}>Highest {metric.label.toLowerCase()}</option>)}
        </select></label>
        <label className="analytics-select"><span>Find a post or media item</span><input type="search" value={filter} placeholder="ID or media type"
          onChange={event=>{setFilter(event.target.value);setPage(0);}}/></label>
      </div>
      {ranked.length ? <>
        <div className="analytics-table-wrap"><table className="analytics-table">
          <caption className="sr-only">{report.name} content results for {report.brand}</caption>
          <thead><tr><th scope="col">{idLabel ?? "Content ID"}</th><th scope="col">{dateHeading}</th>
            {orderedMetrics.map(metric=><th key={metric.label} scope="col">{metric.label}</th>)}
          </tr></thead>
          <tbody>{ranked.slice(start,start+pageSize).map(row=><tr key={row.key}>
            <th scope="row" className="marketing-social-id">{row.id ?? "Unavailable"}
              {row.other && <small>{otherLabel} {row.other}</small>}{row.type && <small>{row.type}</small>}</th>
            <td title={row.date ?? undefined}>{recordTime(row.date)}</td>
            {orderedMetrics.map(metric=><td key={metric.label}>{valueLabel(measuredValue(row.values[metric.index]))}</td>)}
          </tr>)}</tbody>
        </table></div>
        <div className="marketing-pager"><span>Rows {start+1}–{Math.min(start+pageSize,ranked.length)} of {number.format(ranked.length)}</span>
          {ranked.length>pageSize && <><button type="button" className="button button-secondary button-small" disabled={start===0} onClick={()=>setPage(value=>value-1)}>Previous</button>
            <button type="button" className="button button-secondary button-small" disabled={start+pageSize>=ranked.length} onClick={()=>setPage(value=>value+1)}>Next</button></>}</div>
      </> : <p role="status">No content matches this search.</p>}
    </> : <p className="analytics-note">{report.state === "No rows" ? "The source returned no content rows for this window." : "Content measurements are unavailable for this report."}</p>}
  </section>;
}

function SelectedContent({id,open}: {id: string; open: (id: string)=>void}) {
  const {state,retry} = useSocialReport(id);
  if (state.status === "loading") return <Loading label="Loading social content" app="CareMetric"/>;
  if (state.status === "error") return <ReadFailure error={state.error} retry={retry}/>;
  return <ContentRows key={id} report={state.data} open={open}/>;
}

function InstagramProfile({report,open}: {report: ReportMetadata; open: (id: string)=>void}) {
  const {state,retry} = useSocialReport(report.id);
  const audience = state.status === "ready" ? instagramAudience(state.data) : null;
  return <section className="panel analytics-section">
    <div className="admin-section-title"><div><h2>Instagram profile audience</h2><p>{originLabel(report.origin)} · {audience?.day ? `Data for ${audience.day}` : period(report)}</p></div>
      <button type="button" className="button button-secondary button-small" onClick={()=>open(report.id)}>Open audience report</button></div>
    {state.status === "loading" ? <p role="status">Loading audience measurements…</p> : state.status === "error" ?
      <ReadFailure error={state.error} retry={retry}/> : audience && <>
        <div className="analytics-grid">{audience.measurements.map(metric=><div key={metric.label} className="analytics-metric">
          <p>{metric.label}</p><strong>{valueLabel(metric.value)}</strong>
        </div>)}</div>
        {state.data.state !== "Reported" && <p className="analytics-note">{[state.data.state,state.data.detail].filter(Boolean).join(" · ")}</p>}
      </>}
  </section>;
}

export type SocialSelection = {accountKey: string; origin: ReportMetadata["origin"]; reportId: string};

export function MarketingSocial({catalog,open,selection,onSelect}: {
  catalog: PerformanceCatalog; open: (id: string)=>void; selection: SocialSelection; onSelect: (selection: SocialSelection)=>void;
}) {
  const accounts = socialAccounts(catalog.reports);
  const {accountKey,origin,reportId} = selection;
  const account = accounts.find(item=>item.key===accountKey) ?? accounts.find(item=>item.platform==="LinkedIn Pages" && item.brand==="CareMetric Intel") ?? accounts[0];
  const available = account?.reports.filter(report=>report.origin===origin).sort(socialReportOrder) ?? [];
  const content = available.filter(isContentReport);
  const latest = content[0];
  const latestVideo = latest && content.find(item=>item.since===latest.since && item.until===latest.until && item.columns.includes("Video views"));
  const selected = content.find(item=>item.id===reportId) ?? latestVideo ?? latest;
  const audience = selected && available.find(item=>isInstagramAudience(item) && item.since===selected.since && item.until===selected.until);
  const pageReports = available.filter(item=>!isContentReport(item) && item.id!==audience?.id);
  const matchingReports = selected ? pageReports.filter(item=>item.since===selected.since && item.until===selected.until) : [];
  const links = matchingReports.length ? matchingReports : [...new Map([...pageReports].reverse().map(item=>[item.name,item])).values()].sort(socialReportOrder);
  const chooseAccount = (key: string) => onSelect({...selection,accountKey:key,reportId:""});
  return <>
    <div className="panel analytics-filters marketing-filters">
      <label className="analytics-select"><span>Page or profile</span><select value={account?.key ?? ""} onChange={event=>chooseAccount(event.target.value)}>
        {!accounts.length && <option value="">No social accounts available</option>}
        {accounts.map(item=><option key={item.key} value={item.key}>{item.brand} · {item.platform}</option>)}
      </select></label>
      <label className="analytics-select"><span>Data source</span><select value={origin} onChange={event=>onSelect({...selection,
        origin:event.target.value==="Supermetrics" ? "Supermetrics" : "Support Hub",reportId:""})}>
        <option value="Support Hub">Hub collection</option><option value="Supermetrics">Saved Supermetrics history</option>
      </select></label>
      {content.length>0 && <label className="analytics-select"><span>Content report</span><select value={selected?.id ?? ""} onChange={event=>onSelect({...selection,reportId:event.target.value})}>
        {content.map(item=><option key={item.id} value={item.id}>{item.name} · {period(item)}</option>)}
      </select></label>}
    </div>
    <details className="panel analytics-section marketing-overview-details">
      <summary>Social reporting coverage · {accounts.length} pages and profiles</summary>
      <div className="analytics-table-wrap"><table className="analytics-table">
        <thead><tr><th scope="col">Page or profile</th><th scope="col">Latest content window</th><th scope="col">Read status</th><th scope="col">Content</th></tr></thead>
        <tbody>{accounts.map(item=>{
          const latest = item.reports.filter(report=>report.origin===origin && isContentReport(report)).sort(socialReportOrder)[0];
          return <tr key={item.key}><th scope="row">{item.brand}<small>{item.platform} · {item.account}</small></th>
            <td>{latest ? period(latest) : "Unavailable"}</td><td>{latest?.state ?? "No report"}{latest && <small>{latest.name}</small>}</td>
            <td><button type="button" className="button button-secondary button-small" onClick={()=>chooseAccount(item.key)} aria-label={`Explore ${item.brand} on ${item.platform}`}>Explore</button></td></tr>;
        })}</tbody>
      </table></div>
    </details>
    {selected ? <SelectedContent key={selected.id} id={selected.id} open={open}/> :
      <section className="panel analytics-section"><p>No content report is available for this account and source.</p></section>}
    {audience && <InstagramProfile key={audience.id} report={audience} open={open}/>}
    {links.length > 0 && <section className="panel analytics-section"><h2>Page analytics</h2>
      <ul className="analytics-coverage">{links.map(item=><li key={item.id}><span>{item.name}<br/><small>{item.state} · {period(item)}</small></span>
        <button type="button" className="button button-secondary button-small" aria-label={`Open ${item.name}`} onClick={()=>open(item.id)}>View report</button></li>)}</ul>
    </section>}
  </>;
}
