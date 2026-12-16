import { useState } from "react";
import { recheckMarketing, type AnalyticsData } from "./analyticsClient";
import { timeLabel } from "./readState";

export function MarketingHealth({ report: initial, asOf }: { report: AnalyticsData["marketingHealth"]; asOf: string }) {
  const [updated,setUpdated] = useState<AnalyticsData["marketingHealth"]>(null);
  const [checking,setChecking] = useState(false);
  const [message,setMessage] = useState("");
  const report = updated && (!initial || Date.parse(updated.checkedAt) >= Date.parse(initial.checkedAt)) ? updated : initial;
  async function recheck() {
    setChecking(true);
    setMessage("");
    try {
      const result = await recheckMarketing();
      setUpdated(result.report);
      setMessage({collected:"New reporting receipt saved.", busy:"A reporting check is already running.",
        recent:"A receipt was saved in the last ten minutes.", limit:"The next check will run in the next six-hour interval."}[result.status]);
    } catch (error) { setMessage(error instanceof Error ? error.message : "The reporting check could not be completed."); }
    finally {setChecking(false);}
  }
  const stale = report && Date.parse(asOf) - Date.parse(report.checkedAt) > 7 * 3600_000;
  return <section className="panel analytics-section">
    <h2>Marketing reporting health</h2>
    <button type="button" disabled={checking} onClick={recheck}>{checking ? "Checking sources…" : "Recheck reporting"}</button>
    {message && <p role="status">{message}</p>}
    {!report ? <p>No completed Hub collection is available yet.</p> : <>
    <p>{report.since} through {report.until} · Seven completed Eastern days · Last collection {timeLabel(report.checkedAt)}</p>
    {stale && <p role="status"><strong>Collection overdue.</strong> The figures below are from the last completed run.</p>}
    {report.issues.length > 0 && <details open><summary>{report.issues.length} items need attention</summary>
      <ul>{report.issues.map(issue => <li key={issue}>{issue}{report.opened.includes(issue) ? " (new)" : ""}</li>)}</ul>
    </details>}
    {report.resolved.length > 0 && <details><summary>Changes since the previous run</summary>
      <ul>{report.resolved.map(issue => <li key={issue}>Previously flagged: {issue}</li>)}</ul>
    </details>}
    {report.reports.map(source => <details key={source.account + source.name}>
      <summary>{source.name} · {source.account} · {source.state}</summary>
      {source.detail && <p>{source.detail}</p>}
      {source.rows.length > 0 && <div className="analytics-table-wrap"><table className="analytics-table">
        <caption>{source.name} ({source.account})</caption>
        <thead><tr>{source.columns.map(col => <th scope="col" key={col}>{col}</th>)}</tr></thead>
        <tbody>{source.rows.map((row,i) => <tr key={i}>{row.map((val,j) => <td key={source.columns[j]}>{val ?? "Unavailable"}</td>)}</tr>)}</tbody>
      </table></div>}
    </details>)}</>}
  </section>;
}
