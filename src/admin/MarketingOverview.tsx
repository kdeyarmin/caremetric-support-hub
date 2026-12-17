import type { PerformanceOverview } from "./marketingPerformanceClient";

type OpenReport = (id: string) => void;
type Weekly = NonNullable<PerformanceOverview["traffic"]>;
type WeeklyMetric = Weekly["properties"][number]["metrics"][number];
const number = new Intl.NumberFormat("en-US", {maximumFractionDigits:2});
const signed = new Intl.NumberFormat("en-US", {maximumFractionDigits:2,signDisplay:"exceptZero"});
const collected = new Intl.DateTimeFormat("en-US", {dateStyle:"medium",timeStyle:"short",timeZone:"America/New_York"});
const display = (value: number | null) => value === null ? "—" : number.format(value);
const dates = (period: {since: string; until: string}) => `${period.since} to ${period.until}`;
const money = (value: number | null, currency: string | null) => value === null || currency === null ? "—" :
  new Intl.NumberFormat("en-US", {style:"currency",currency,currencyDisplay:"code"}).format(value);

function OpenButton({id,label,open,text = "View report"}: {id: string | null; label: string; open: OpenReport; text?: string}) {
  return id && <button type="button" className="button button-secondary button-small" onClick={()=>open(id)} aria-label={`Open ${label} report`}>{text}</button>;
}

function WeeklyValues({metrics,period}: {metrics: WeeklyMetric[]; period: "current" | "previous"}) {
  return <div className="marketing-overview-values">{metrics.map(metric=><div key={metric.label}>
    {metrics.length > 1 && <span>{metric.label} </span>}<strong>{display(metric[period].value)}</strong>
    {metric[period].days < 7 && <small>{metric[period].days} of 7 days measured</small>}
  </div>)}</div>;
}

function WeeklySection({title,description,report,open}: {title: string; description: string; report: Weekly | null; open: OpenReport}) {
  return <section className="panel analytics-section">
    <div className="admin-section-title"><div><h2>{title}</h2><p>{description}</p></div></div>
    {report ? <>
      <div className="analytics-table-wrap"><table className="analytics-table">
        <caption className="sr-only">{title} by property</caption>
        <thead><tr><th scope="col">Property</th><th scope="col">Latest week<small>{dates(report.current)}</small></th>
          <th scope="col">Previous week<small>{dates(report.previous)}</small></th><th scope="col">Change</th><th scope="col">Details</th></tr></thead>
        <tbody>{report.properties.map(property=><tr key={property.account}>
          <th scope="row" className="marketing-overview-account">{property.brand}<small>{property.account}</small>
            {property.last && <small>Last data {property.last}</small>}
            {property.state !== "Reported" && <small>{property.state}</small>}
            {property.note && property.note !== "Final Google web-search data." && <small>{property.note}</small>}
          </th>
          <td><WeeklyValues metrics={property.metrics} period="current"/></td>
          <td><WeeklyValues metrics={property.metrics} period="previous"/></td>
          <td><div className="marketing-overview-values">{property.metrics.map(({label,change})=><div key={label}>
            {property.metrics.length > 1 && <span>{label} </span>}<strong>{change === null ? "—" : signed.format(change)}</strong>
          </div>)}</div></td>
          <td><OpenButton id={property.reportId} label={`${property.brand} ${title.toLowerCase()}`} open={open}/></td>
        </tr>)}</tbody>
      </table></div>
      <p className="analytics-note">Change is available when both weeks have seven measured days.</p>
    </> : <p className="analytics-note">No dated measurements were available in this collection.</p>}
  </section>;
}

const recordLabel: Record<string,string> = {
  county_report:"Saved county-report requests",demo_request:"Saved demo requests",trial_signup:"Saved signup forms",
  "Live billing trial":"Live billing trial starts",
};

function AcquisitionSection({overview,open}: {overview: PerformanceOverview; open: OpenReport}) {
  const {acquisition} = overview;
  return <section className="panel analytics-section">
    <div className="admin-section-title"><div><h2>Intel acquisition</h2><p>{dates(overview)}</p></div></div>
    <div className="analytics-grid">{acquisition.analytics.map(event=><div className="analytics-metric" key={event.event}>
      <p>{event.event === "generate_lead" ? "GA4 lead events" : "GA4 sign-up events"}</p>
      <strong>{display(event.raw)}</strong>
      <small>{display(event.keyEvents)} GA4 key events · {event.event}</small>
      {event.state !== "Reported" && <small>{event.state}</small>}
    </div>)}</div>
    {acquisition.eventNote && <p className="analytics-note">GA4 events · {acquisition.eventNote}</p>}
    <div className="marketing-overview-links"><OpenButton id={acquisition.eventReport} label="Intel GA4 events" open={open}/></div>
    <div className="analytics-table-wrap"><table className="analytics-table">
      <caption className="sr-only">Intel Support Hub aggregate records</caption>
      <thead><tr><th scope="col">Hub record</th><th scope="col">Likely external</th><th scope="col">Internal or QA</th>
        <th scope="col">Test</th><th scope="col">Unclassified</th></tr></thead>
      <tbody>{acquisition.records.map(record=><tr key={record.kind}><th scope="row">{recordLabel[record.kind] ?? record.kind}</th>
        <td>{display(record.external)}</td><td>{display(record.internal)}</td>
        <td>{record.kind === "Live billing trial" ? "N/A" : display(record.test)}</td><td>{display(record.unclassified)}</td>
      </tr>)}</tbody>
    </table></div>
    {acquisition.hubState !== "Reported" && <p className="analytics-note">Support Hub records · {acquisition.hubState}</p>}
    <div className="marketing-overview-links"><OpenButton id={acquisition.hubReport} label="Intel requests and live billing trials" open={open}/></div>
  </section>;
}

function PaidSection({overview,open}: {overview: PerformanceOverview; open: OpenReport}) {
  const {paid,paidSessions,googleAdsLeads} = overview;
  return <section className="panel analytics-section">
    <div className="admin-section-title"><div><h2>Paid advertising</h2><p>{dates(overview)} · CareMetric campaigns only for Meta</p></div></div>
    <div className="analytics-table-wrap"><table className="analytics-table">
      <caption className="sr-only">Paid advertising results by account and currency</caption>
      <thead><tr><th scope="col">Account</th><th scope="col">Spend</th><th scope="col">Impressions</th>
        <th scope="col">Clicks</th><th scope="col">Cost per click</th><th scope="col">Platform conversions</th><th scope="col">Details</th></tr></thead>
      <tbody>{paid.flatMap(account=>(account.totals.length ? account.totals : [null]).map(total=><tr key={`${account.platform}/${account.account}/${total?.currency ?? "missing"}`}>
        <th scope="row" className="marketing-overview-account">{account.platform}<small>{account.brand} · {account.account}</small>
          {account.state !== "Reported" && <small>{account.state}</small>}
        </th>
        <td>{money(total?.spend ?? null,total?.currency ?? null)}</td>
        <td>{display(total?.impressions ?? null)}</td><td>{display(total?.clicks ?? null)}
          {total && account.clicksLabel !== "Clicks" && <small>{account.clicksLabel}</small>}</td>
        <td>{total?.spend != null && total.clicks != null && total.clicks > 0 ? money(total.spend / total.clicks,total.currency) : "—"}</td>
        <td>{total ? total.conversions.map(metric=><div key={metric.label}>{display(metric.value)} <small>{metric.label}</small></div>) : "—"}</td>
        <td><OpenButton id={account.reportId} label={`${account.platform} ${account.account}`} open={open}/></td>
      </tr>))}</tbody>
    </table></div>
    {(googleAdsLeads?.actions || googleAdsLeads?.settings) && <div className="marketing-overview-links">
      <OpenButton id={googleAdsLeads.actions} label="Google Ads Intel lead actions by conversion date" text="Intel lead actions by date" open={open}/>
      <OpenButton id={googleAdsLeads.settings} label="Google Ads conversion settings" text="Google Ads conversion settings" open={open}/>
    </div>}
    <details className="marketing-overview-details">
      <summary>Intel paid sessions in GA4</summary>
      {(paidSessions.state !== "Reported" || paidSessions.note) && <p className="analytics-note">
        {[paidSessions.state !== "Reported" && paidSessions.state,paidSessions.note].filter(Boolean).join(" · ")}
      </p>}
      {paidSessions.rows.length ? <div className="analytics-table-wrap"><table className="analytics-table">
        <thead><tr><th scope="col">Session source / medium</th><th scope="col">Session campaign</th><th scope="col">Sessions</th></tr></thead>
        <tbody>{paidSessions.rows.map((row,index)=><tr key={`${row.source}/${row.campaign}/${index}`}>
          <th scope="row">{row.source}</th><td>{row.campaign ?? "Unavailable"}</td><td>{display(row.sessions)}</td>
        </tr>)}</tbody>
      </table></div> : paidSessions.state === "Reported" && <p className="analytics-note">No rows matched the paid sources.</p>}
      <OpenButton id={paidSessions.reportId} label="Intel session source, medium and campaign" open={open}/>
    </details>
  </section>;
}

export function MarketingOverview({overview,open}: {overview: PerformanceOverview; open: OpenReport}) {
  return <>
    <p className="analytics-note">Hub collection completed {collected.format(new Date(overview.capturedAt))} ET</p>
    <WeeklySection title="Website sessions" description="Google Analytics 4 · Active properties" report={overview.traffic} open={open}/>
    <WeeklySection title="Google organic search" description="Search Console · Latest final dates" report={overview.search} open={open}/>
    <AcquisitionSection overview={overview} open={open}/>
    <PaidSection overview={overview} open={open}/>
    <section className="panel analytics-section">
      <h2>Landing pages and redirects</h2>
      {overview.landing.length ? <div className="analytics-table-wrap"><table className="analytics-table">
        <thead><tr><th scope="col">Destination</th><th scope="col">Check</th><th scope="col">Final page</th><th scope="col">Details</th></tr></thead>
        <tbody>{overview.landing.map(row=><tr key={row.destination}><th scope="row" className="marketing-overview-url">{row.destination}</th>
          <td>{row.status}{row.http !== null && <small>HTTP {row.http}</small>}</td><td className="marketing-overview-url">{row.final ?? "Unavailable"}</td>
          <td><OpenButton id={row.reportId} label={row.destination} open={open}/></td></tr>)}</tbody>
      </table></div> : <p className="analytics-note">Landing-page checks are unavailable for this snapshot.</p>}
    </section>
    {overview.access.length > 0 && <details className="panel analytics-section marketing-overview-details">
      <summary>Limited reporting access · {number.format(overview.access.length)} accounts</summary>
      <div className="analytics-table-wrap"><table className="analytics-table">
        <thead><tr><th scope="col">Account</th><th scope="col">Report or connection status</th></tr></thead>
        <tbody>{overview.access.map(item=><tr key={`${item.platform}/${item.account}`}>
          <th scope="row" className="marketing-overview-account">{item.platform}<small>{item.brand} · {item.account}</small></th>
          <td>{item.reports.map(report=><div className="marketing-overview-access" key={report.id}>
            <span>{report.name}<small>{report.state}</small></span><OpenButton id={report.id} label={`${item.brand} ${report.name}`} open={open}/>
          </div>)}</td>
        </tr>)}</tbody>
      </table></div>
    </details>}
  </>;
}
