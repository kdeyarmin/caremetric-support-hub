import type { AnalyticsData } from "./analyticsClient";
import { timeLabel } from "./readState";

export function MarketingHealth({ report, asOf }: { report: AnalyticsData["marketingHealth"]; asOf: string }) {
  if (!report) return <section className="panel analytics-section"><h2>Marketing reporting health</h2><p>No completed Hub collection is available yet.</p></section>;
  const stale = Date.parse(asOf) - Date.parse(report.checkedAt) > 7 * 3600_000;
  return <section className="panel analytics-section">
    <h2>Marketing reporting health</h2>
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
      {source.rows.length > 0 && <div className="analytics-table-wrap"><table className="analytics-table">
        <caption>{source.name} ({source.account})</caption>
        <thead><tr>{source.columns.map(col => <th scope="col" key={col}>{col}</th>)}</tr></thead>
        <tbody>{source.rows.map((row,i) => <tr key={i}>{row.map((val,j) => <td key={source.columns[j]}>{val ?? "Unavailable"}</td>)}</tr>)}</tbody>
      </table></div>}
    </details>)}
  </section>;
}
