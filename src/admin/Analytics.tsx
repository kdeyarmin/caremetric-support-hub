import { useCallback, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Activity, Download, RefreshCw } from "lucide-react";
import { Loading, ReadFailure } from "./AdminReads";
import { FinancialAnalytics } from "./FinancialAnalytics";
import { useAdminRead } from "./useAdminRead";
import { timeLabel } from "./readState";
import { loadAnalytics, type AnalyticsData, type AnalyticsPeriod, type AnalyticsProduct } from "./analyticsClient";
import { intelReportBreakdown, intelInboundMetrics, intelFeatureFields, intelFeatureRows, intelSourceLabels, intelSourceMetrics, intelAttributionMetrics, intelConversionMetrics, intelTrialMetrics, intelTrialSegments, analyticsCsv, changeLabel, dateRange, metricLabels, metricTotal, moneyLabel, numberLabel, percentLabel, productName, products, ratio, stateLabel, sumKnown, trackedSpend, type ProductScope } from "./analyticsModel";
import "./admin.css";
import "./analytics.css";
import { MarketingHealth } from "./MarketingHealth";
import { MarketingPerformance } from "./MarketingPerformance";

const periodOptions: { value: AnalyticsPeriod; label: string }[] = [
  { value: "month", label: "Month to date" }, { value: "lastMonth", label: "Last calendar month" },
  { value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }, { value: "90", label: "Last 90 days" },
];
const acquisition: (keyof AnalyticsProduct)[] = ["countyReports", "trialStarts", "verifiedTrialStarts", "activated", "verifiedPaid"];
const outreach: (keyof AnalyticsProduct)[] = ["delivered", "replies", "bounces", "complaints"];
type TrendMetric = keyof AnalyticsProduct | "aiSpendCents" | "outsideIntelTrials";
function Metric({ label, value, detail, previous, current }: { label: string; value: string; detail?: string; previous?: number | null; current?: number | null }) {
  return <div className="analytics-metric"><p>{label}</p><strong>{value}</strong>{current !== undefined && <small>{changeLabel(current, previous)}</small>}{detail && <small>{detail}</small>}</div>;
}
function Status({ state }: { state: string }) {
  return <span className={`analytics-status analytics-status-${state}`}>{stateLabel(state)}</span>;
}
function Comparison({ data, fields, scope }: { data: AnalyticsData; fields: (keyof AnalyticsProduct)[]; scope: ProductScope }) {
  const keys = scope === "all" ? products : [scope];
  return <div className="analytics-table-wrap"><table className="analytics-table"><thead><tr><th scope="col">Metric</th>{keys.map(key => <th scope="col" key={key}>{productName(key)}</th>)}{scope === "all" && <th scope="col">Combined</th>}</tr></thead><tbody>
    {fields.map(field => <tr key={field}><th scope="row">{metricLabels[field]}</th>{keys.map(key => {
      const current = data.current.products[key]?.[field] ?? null, previous = data.previous.products[key]?.[field] ?? null;
      return <td key={key}><strong>{numberLabel(current)}</strong><small>Prior: {numberLabel(previous)} · {changeLabel(current, previous)}</small></td>;
    })}{scope === "all" && <td><strong>{numberLabel(metricTotal(data.current, field, scope))}</strong><small>Prior: {numberLabel(metricTotal(data.previous, field, scope))}</small></td>}</tr>)}
  </tbody></table></div>;
}
function Trend({ data, scope }: { data: AnalyticsData; scope: ProductScope }) {
  const [metric, setMetric] = useState<TrendMetric>(scope === "caremetric-intel" ? "outsideIntelTrials" : "verifiedTrialStarts");
  const rows = data.trend.map(row => ({ ...row, value: metric === "outsideIntelTrials" ? row.intelInbound?.outside_billing_trial_accounts ?? null : metric === "aiSpendCents" ? row.aiSpendCents : metricTotal(row, metric, scope) }));
  const max = Math.max(1, ...rows.map(row => row.value ?? 0));
  const label = metric === "outsideIntelTrials" ? "Confirmed outside trial starts" : metric === "aiSpendCents" ? "Portfolio AI cost" : metricLabels[metric];
  return <section className="panel analytics-section">
    <div className="admin-section-title"><div><h2>Performance over time</h2><p>Seven-day buckets beginning at the selected period's start; the final bucket may be shorter.</p></div>
      <label className="analytics-select"><span>Trend metric</span><select value={metric} onChange={event => setMetric(event.target.value as TrendMetric)}>{scope !== "carebase" && <option value="outsideIntelTrials">Confirmed outside trial starts · Intel</option>}{Object.entries(metricLabels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}<option value="aiSpendCents">Portfolio AI cost</option></select></label>
    </div>
    <div className="analytics-trend" aria-label={label + " by period"}>{rows.map(row => <div className="analytics-trend-row" key={row.start}><span>{dateRange(row.start, row.end)}</span><div className="analytics-bar-track">{row.value === null ? <span className="analytics-bar-unknown">Not measured</span> : <div className="analytics-bar" style={{ width: (row.value / max * 100) + "%" }} />}</div><strong>{metric === "aiSpendCents" ? moneyLabel(row.value) : numberLabel(row.value)}</strong></div>)}</div>
  </section>;
}
function Traffic({ data, scope }: { data: AnalyticsData; scope: ProductScope }) {
  return <section className="panel analytics-section"><div className="admin-section-title"><div><h2>Website traffic &amp; organic search</h2><p>Native Intel sessions and Google Analytics active users are different measurements, so they are never added together.</p></div><Link to="/admin/settings#settings-analytics">Analytics settings</Link></div>
    <div className="analytics-table-wrap"><table className="analytics-table"><thead><tr><th>Product / measurement</th><th>Current period</th><th>Previous period</th><th>Change</th><th>Source</th></tr></thead><tbody>{data.visitors.filter(row => scope === "all" || row.product === scope).map(row => <tr key={row.product}><th scope="row">{productName(row.product)}<small>{row.metric === "anonymous_sessions" ? "Anonymous browser-tab sessions" : row.metric === "active_users" ? "GA4 active users" : "Website traffic"}</small></th><td>{numberLabel(row.current)}</td><td>{numberLabel(row.previous)}</td><td>{changeLabel(row.current, row.previous)}</td><td><Status state={row.state} /></td></tr>)}</tbody></table></div>
    <h3>Google organic search</h3>{data.search ? <><p className="analytics-note">Search Console final-data windows: {data.search.window.current.startDate} – {data.search.window.current.endDate}; prior {data.search.window.previous.startDate} – {data.search.window.previous.endDate}. These may lag the selected dates. Overlapping configured properties can count the same search clicks.</p><div className="analytics-table-wrap"><table className="analytics-table"><thead><tr><th>Product</th><th>Search clicks</th><th>Prior</th><th>Property coverage</th></tr></thead><tbody>{products.filter(key => scope === "all" || scope === key).map(key => {
      const row = data.search?.products[key];
      const complete = row && row.properties > 0 && row.failed === 0;
      return <tr key={key}><th scope="row">{productName(key)}</th><td>{complete ? numberLabel(row.clicks) : "Unavailable"}</td><td>{complete ? numberLabel(row.previous) : "Unavailable"}</td><td>{row ? row.properties + " read · " + row.failed + " failed" : "Not connected"}</td></tr>;
    })}</tbody></table></div></> : <p className="analytics-note">Search Console is not connected or could not be read.</p>}
    {scope !== "carebase" && <><h3>Bing organic search</h3>{data.bing ? <><p className="analytics-note">Bing Webmaster Tools for caremetricintel.com{data.bing.latest ? ", through " + data.bing.latest : ""}. Bing publishes each day's figures a few days late, so the newest days may not be counted yet.</p><div className="analytics-table-wrap"><table className="analytics-table"><thead><tr><th>Product</th><th>Search clicks</th><th>Prior</th><th>Impressions</th><th>Prior impressions</th></tr></thead><tbody><tr><th scope="row">{productName("caremetric-intel")}</th><td>{numberLabel(data.bing.current.clicks)}</td><td>{numberLabel(data.bing.previous.clicks)}</td><td>{numberLabel(data.bing.current.impressions)}</td><td>{numberLabel(data.bing.previous.impressions)}</td></tr></tbody></table></div></> : <p className="analytics-note">Bing Webmaster Tools is not connected or could not be read.</p>}</>}
  </section>;
}
function Advertising({ data }: { data: AnalyticsData }) {
  const spend = trackedSpend(data, "current"), previous = trackedSpend(data, "previous");
  const trials = metricTotal(data.current, "verifiedTrialStarts", "all"), paid = metricTotal(data.current, "verifiedPaid", "all");
  const acquisitionCost = spend.complete && data.current.marketingSpendCents !== null && spend.ads !== null ? spend.ads + data.current.marketingSpendCents : null;
  return <section className="panel analytics-section"><div className="admin-section-title"><div><h2>Advertising, costs &amp; efficiency</h2><p>Portfolio-wide actual ad-account reporting and recorded AI costs. Channel spend is not allocated to a product without attribution evidence.</p></div><Link to="/admin/team">AI team &amp; ads</Link></div>
    <div className="analytics-grid">
      <Metric label="Tracked USD ad spend" value={moneyLabel(spend.ads)} detail={spend.read + " of " + spend.expected + " ad accounts reporting USD"} current={spend.complete && previous.complete ? spend.ads : undefined} previous={previous.ads} />
      <Metric label="Recorded AI model cost" value={moneyLabel(spend.ai)} current={spend.ai} previous={previous.ai} detail="Agent runs; not a reconciled provider bill" />
      <Metric label="Known tracked spend subtotal" value={moneyLabel(spend.total)} detail={spend.complete ? "All ad sources and agent model costs" : "Partial coverage; excludes unknown sources and non-USD spend"} />
      <Metric label="Marketing Manager AI cost" value={moneyLabel(data.current.marketingSpendCents)} current={data.current.marketingSpendCents} previous={data.previous.marketingSpendCents} detail="Included in recorded AI cost, not additional" />
      <Metric label="Tracked cost per verified trial" value={moneyLabel(ratio(acquisitionCost, trials))} detail="Ad spend + marketing AI ÷ verified trials; not attribution" />
      <Metric label="Tracked cost per new paying customer" value={moneyLabel(ratio(acquisitionCost, paid))} detail="Blended period ratio; not cohort CAC" />
      <Metric label="Current monthly new-campaign budget" value={moneyLabel(data.monthlyNewCampaignBudgetCents)} detail="Configured launch allowance, not spend or remaining balance" />
    </div>
    <div className="analytics-table-wrap"><table className="analytics-table"><thead><tr><th>Ad platform</th><th>Spend</th><th>Prior spend</th><th>Impressions</th><th>Clicks</th><th>CTR</th><th>Cost / click</th><th>Source</th></tr></thead><tbody>{data.advertising.map(channel => {
      const row = channel.current, prior = channel.previous;
      return <tr key={channel.name}><th scope="row">{channel.name}</th><td>{moneyLabel(row.spendCents, row.currency ?? "USD")}</td><td>{moneyLabel(prior.spendCents, prior.currency ?? "USD")}</td><td>{numberLabel(row.impressions)}</td><td>{numberLabel(row.clicks)}</td><td>{percentLabel(ratio(row.clicks, row.impressions, 100))}</td><td>{moneyLabel(ratio(row.spendCents, row.clicks), row.currency ?? "USD")}</td><td><Status state={channel.state} /></td></tr>;
    })}</tbody></table></div>
    <p className="analytics-note">Meta clicks are inline link clicks; Google, LinkedIn and Microsoft report their platform click metrics. Ads use each provider's account calendar. Spend excludes unintegrated infrastructure, SaaS subscriptions, email-provider bills, payment fees, and other operating expenses. Revenue is not profit.</p>
  </section>;
}
function Billing({ data }: { data: AnalyticsData }) {
  const mrr = data.billing ? sumKnown(data.billing.map(row => row.mrrCents)) : null;
  const count = (field: "active" | "trialing" | "pastDue" | "canceling") => data.billing ? sumKnown(data.billing.map(row => row[field])) : null;
  return <section className="panel analytics-section"><div className="admin-section-title"><div><h2>Revenue &amp; subscriptions</h2><p>Current live Stripe billing snapshot for all subscription products, independent of the date filter.</p></div><Link to="/admin/billing">Open billing</Link></div>
    <div className="analytics-grid"><Metric label="Monthly recurring revenue" value={moneyLabel(mrr)} detail="Discount-adjusted active and past-due recurring value" /><Metric label="Annualized recurring revenue" value={moneyLabel(mrr === null ? null : mrr * 12)} detail="Current MRR × 12; not recognized revenue" /><Metric label="Active subscriptions" value={numberLabel(count("active"))} /><Metric label="Trialing subscriptions" value={numberLabel(count("trialing"))} /><Metric label="Past due subscriptions" value={numberLabel(count("pastDue"))} /><Metric label="Scheduled cancellations" value={numberLabel(count("canceling"))} /></div>
    {data.billing ? <div className="analytics-table-wrap"><table className="analytics-table"><thead><tr><th>Product</th><th>MRR</th><th>Potential trial MRR</th><th>Active</th><th>Trialing</th><th>Past due</th><th>Paused</th><th>Canceled</th><th>Canceling</th></tr></thead><tbody>{data.billing.map(row => <tr key={row.product}><th scope="row">{productName(row.product)}</th><td>{moneyLabel(row.mrrCents)}</td><td>{moneyLabel(row.trialMrrCents)}</td><td>{numberLabel(row.active)}</td><td>{numberLabel(row.trialing)}</td><td>{numberLabel(row.pastDue)}</td><td>{numberLabel(row.paused)}</td><td>{numberLabel(row.canceled)}</td><td>{numberLabel(row.canceling)}</td></tr>)}</tbody></table></div> : <p className="analytics-note">Live billing snapshot is unavailable, incomplete or not verified as live mode. Test-mode subscriptions are not used.</p>}
    <p className="analytics-note">MRR is not collected cash. Scheduled cancellation is a subset of active, trialing or past-due subscriptions. Mixed or unsupported billing currencies are not summed.</p>
  </section>;
}
function IntelTrials({ data }: { data: AnalyticsData }) {
  const cohort = data.intelTrials;
  return <section className="panel analytics-section"><div className="admin-section-title"><div><h2>Intel trial activation</h2><p>Current live external trials, independent of the historical date filter.</p></div><Link to="/admin/growth">Customer growth</Link></div>
    {cohort ? <><p className="analytics-note">Snapshot {timeLabel(cohort.asOf)} · One count per account.</p><div className="analytics-grid">{intelTrialMetrics.map(([key, label]) => <Metric key={key} label={label} value={numberLabel(cohort[key])} />)}</div>
      <div className="analytics-table-wrap"><table className="analytics-table"><thead><tr><th scope="col">Onboarding market</th><th scope="col">Current trials</th></tr></thead><tbody>{intelTrialSegments.map(([key,label]) => <tr key={key}><th scope="row">{label}</th><td>{numberLabel(cohort.segments[key])}</td></tr>)}</tbody></table></div>
      <p className="analytics-note">Counts are observed milestones, not proof of missing usage or a missing card. Territory may predate the trial; activity includes setup. The trial first-value total is unavailable when any lifetime earliest receipt predates the trial, because later receipts cannot be determined from this snapshot. Past-end trials still marked trialing are reported separately from the current cohort. These stages are not a paid-conversion funnel.</p></> : <p className="analytics-note">Current trial cohort unavailable: the live lifecycle snapshot was incomplete or could not be verified. Missing evidence is not zero.</p>}
  </section>;
}
function IntelFeatures({ data }: { data: AnalyticsData }) {
  const evidence = data.intelFeatures;
  const rows = intelFeatureRows(data);
  return <section className="panel analytics-section"><div className="admin-section-title"><div><h2>Intel meaningful feature engagement</h2><p>Current external trial accounts, independent of the historical date filter.</p></div></div>
    {evidence && rows ? <><p className="analytics-note">Snapshot {timeLabel(evidence.asOf)} · Receiver installed {timeLabel(evidence.receiverInstalledAt)}. Installation does not establish full source coverage.</p>
      <div className="analytics-grid"><Metric label="Current external trials" value={numberLabel(evidence.currentTrials)} /><Metric label="Indeterminate trial windows" value={numberLabel(evidence.indeterminateWindows)} /></div>
      <div className="analytics-table-wrap"><table className="analytics-table"><thead><tr><th scope="col">Feature completion evidence</th>{intelFeatureFields.map(([key,label])=><th key={key} scope="col">{label}</th>)}</tr></thead><tbody>{rows.map(row=><tr key={row.label}><th scope="row">{row.label}</th>{intelFeatureFields.map(([key])=><td key={key}>{numberLabel(row[key])}</td>)}</tr>)}</tbody></table></div>
      <p className="analytics-note">Distinct accounts, prospective receipts only. Unknown means no qualifying receipt was observed, not inactivity. Setup, heartbeat, empty results and synthetic traffic do not qualify. Returned research does not establish that a human examined it; not all feature paths are covered. These counts are not activation or paid conversion.</p></> : <p className="analytics-note">Feature evidence unavailable. No verified measurement coverage; missing evidence is not zero.</p>}
  </section>;
}
function IntelGrowthEvidence({ data }: { data: AnalyticsData }) {
  const evidence=data.intelGrowth;
  return <section className="panel analytics-section"><div className="admin-section-title"><div><h2>Intel acquisition &amp; conversion evidence</h2><p>Independent current and first-observed-trial cohorts, not a matched advertising funnel.</p></div></div>
    <h3>Signup matching and source coverage</h3>
    {evidence?.attribution&&evidence.attributionSince ? <><p className="analytics-note">Signup receipts {timeLabel(evidence.attributionSince)} through {timeLabel(evidence.asOf)}. Matching is limited to a fully observed 24-hour window on each side of trial start.</p><div className="analytics-grid">{intelAttributionMetrics.map(([key,label])=><Metric key={key} label={label} value={numberLabel(evidence.attribution?.[key])}/>)}</div><p className="analytics-note">A tag is browser evidence, not provider-verified paid attribution. No recorded tag means unknown, not organic. The billing audit uses the newest subscription of any status; its current-trial count may differ from lifecycle eligibility.</p></> : <p className="analytics-note">Signup attribution evidence unavailable.</p>}
    <h3>Observed trial payment outcomes</h3>
    {evidence?.conversion&&evidence.conversionSince ? <><p className="analytics-note">First observed trials since {timeLabel(evidence.conversionSince)}, as of {timeLabel(evidence.asOf)}.</p><div className="analytics-grid">{intelConversionMetrics.map(([key,label])=><Metric key={key} label={label} value={numberLabel(evidence.conversion?.[key])}/>)}</div><p className="analytics-note">A verified payment requires a processed paid receipt and a positive live invoice on the same trial subscription, with no competing earlier payment evidence. An elapsed trial without observed payment is not automatically lost. These are observed counts, not a conversion percentage, campaign credit, or collected-revenue total.</p></> : <p className="analytics-note">Trial payment evidence unavailable.</p>}
    <h3>Matched signup source and payment evidence</h3>
    {evidence?.sourcePayment&&evidence.conversionSince ? <><p className="analytics-note">Same {numberLabel(evidence.sourcePayment.cohortAccounts)} first-observed trial accounts, from {timeLabel(evidence.conversionSince)} through {timeLabel(evidence.asOf)}. Each account belongs to exactly one source category.</p>
      <div className="analytics-table-wrap"><table className="analytics-table"><thead><tr><th scope="col">Signup source evidence</th>{intelSourceMetrics.map(([key,label])=><th key={key} scope="col">{label}</th>)}</tr></thead><tbody>{evidence.sourcePayment.sources.map(row=><tr key={row.source}><th scope="row">{intelSourceLabels[row.source]}</th>{intelSourceMetrics.map(([key])=><td key={key}>{row[key]===null?"Not applicable":numberLabel(row[key])}</td>)}</tr>)}</tbody></table></div>
      <p className="analytics-note">Browser tags and sent signup uploads are not provider-confirmed paid attribution. A payment before signup evidence is not credited to that signup. Unknown and incomplete sources remain unassigned. In-flight trials are not failed conversions. Advertising spend above uses an independent period; this table does not calculate campaign ROI or cost per acquired customer.</p></> : <p className="analytics-note">Matched signup source and payment evidence unavailable. No channel credit can be inferred.</p>}
  </section>;
}
function Dashboard({ data, scope }: { data: AnalyticsData; scope: ProductScope }) {
  return <>
    <div className="analytics-period-note"><strong>{dateRange(data.start, data.end)}</strong><span>Compared with {dateRange(data.previousStart, data.start)} · Eastern time · completed days only</span><small>Loaded {timeLabel(data.loadedAt)}. Results may be cached for one minute.</small>{data.fallback && <small>There are no completed days in this month yet; showing last month instead.</small>}</div>
    <section className="panel analytics-section"><div className="admin-section-title"><div><h2>Acquisition overview</h2><p>{scope === "all" ? "Intel and CareBase" : productName(scope)} · Separate observed stages, not a matched conversion funnel.</p></div><Link to="/admin/growth">Customer growth</Link></div><div className="analytics-grid">
      {acquisition.map(key => { const current = metricTotal(data.current, key, scope), previous = metricTotal(data.previous, key, scope); return <Metric key={key} label={metricLabels[key]} value={numberLabel(current)} current={current} previous={previous} />; })}
      {data.visitors.filter(row => scope === "all" || row.product === scope).map(row => <Metric key={row.product} label={productName(row.product) + (row.metric === "anonymous_sessions" ? " sessions" : row.metric === "active_users" ? " active users" : " website traffic")} value={numberLabel(row.current)} current={row.current} previous={row.previous} detail={stateLabel(row.state)} />)}
    </div><Comparison data={data} fields={acquisition} scope={scope} /><p className="analytics-note">Website forms, verified product trials, first-value events and verified paid events are independent counts. Verified lifecycle data before measurement began is unavailable, never zero. Test lead forms are excluded.</p></section>
    {scope !== "carebase" && <><section className="panel analytics-section"><h2>Intel outside acquisition</h2>
      <p>Each organization counts once, on its first recorded billing trial. An outside trial has a usable billing contact after internal and test activity is excluded.</p>
      <div className="analytics-grid">{intelInboundMetrics.map(([field, label]) => {
        const current = data.current.intelInbound?.[field] ?? null;
        return <Metric key={field} label={label} value={numberLabel(current)} current={current} previous={data.previous.intelInbound?.[field] ?? null} />;
      })}</div>
      <details>
        <summary>County report request breakdown</summary>
        <div className="analytics-table-wrap">
          <table className="analytics-table" aria-label="County report requests by contact type">
            <thead><tr><th scope="col">Requests</th><th scope="col">This period</th><th scope="col">Previous period</th></tr></thead>
            <tbody>{[...intelReportBreakdown, ["outside_report_requests", "Outside requests"] as const].map(([field, label]) => (
              <tr key={field}><th scope="row">{label}</th><td>{numberLabel(data.current.intelInbound?.[field])}</td><td>{numberLabel(data.previous.intelInbound?.[field])}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </details>
    </section><IntelTrials data={data} /><IntelFeatures data={data} /><IntelGrowthEvidence data={data} /></>}
    <Trend key={scope} data={data} scope={scope} />
    <Traffic data={data} scope={scope} />
    <Advertising data={data} />
    <Billing data={data} />
    <section className="panel analytics-section"><div className="admin-section-title"><div><h2>Email &amp; outreach</h2><p>Hub-recorded delivery and response events, not all external email-provider activity.</p></div><Link to="/admin/launches">State launches</Link></div><Comparison data={data} fields={outreach} scope={scope} /><p className="analytics-note">Replies and bounces can refer to messages sent outside the selected period; these are event counts, not matched campaign conversion rates.</p></section>
    <MarketingHealth report={data.marketingHealth} asOf={data.loadedAt} />
    <section className="panel analytics-section"><div className="admin-section-title"><div><h2>Data coverage &amp; interpretation</h2><p>Unavailable data is deliberately distinguished from measured zero activity.</p></div><Link to="/admin/portfolio">Portfolio rollup</Link></div><ul className="analytics-coverage">
      {data.visitors.map(row => <li key={row.product}><span>{productName(row.product)} website traffic</span><Status state={row.state} /></li>)}
      {data.advertising.map(row => <li key={row.name}><span>{row.name} reporting</span><Status state={row.state} /></li>)}
      <li><span>Verified lifecycle — current period</span><Status state={metricTotal(data.current, "verifiedTrialStarts", "all") === null || metricTotal(data.current, "verifiedPaid", "all") === null ? "unavailable" : "read"} /></li>
      <li><span>Stripe live billing</span><Status state={data.billing ? "read" : "unavailable"} /></li>
      <li><span>Hub recorded agent cost</span><Status state={data.current.aiSpendCents === null ? "unavailable" : "read"} /></li>
      <li><span>Organic search</span><Status state={data.search ? Object.values(data.search.products).some(row => row.properties > 0) ? Object.values(data.search.products).every(row => row.failed === 0 && row.properties > 0) ? "read" : "partial" : "unavailable" : "unavailable"} /></li>
    </ul><p className="analytics-note">This growth comparison covers Intel and CareBase. Open <Link to="/admin/analytics?view=marketing">Marketing performance</Link> for individual accounts, campaigns, search terms and published content.</p></section>
  </>;
}
export function Analytics() {
  const [params, setParams] = useSearchParams();
  const tabs = {growth:"Growth & operations", marketing:"Marketing performance", finance:"Financial performance"} as const;
  const selected = params.get("view");
  const tab = selected === "finance" || selected === "marketing" ? selected : "growth";
  const setTab = (view: keyof typeof tabs) => setParams(previous => { const next = new URLSearchParams(previous); if (view === "growth") next.delete("view"); else next.set("view", view); return next; });
  return <><div className="panel analytics-filters" role="group" aria-label="Analytics view">
    {(Object.keys(tabs) as (keyof typeof tabs)[]).map(view => <button key={view} type="button" className="button button-secondary" aria-pressed={tab === view} onClick={() => setTab(view)}>{tabs[view]}</button>)}
  </div>{tab === "finance" ? <FinancialAnalytics /> : tab === "marketing" ? <MarketingPerformance /> : <GrowthAnalytics />}</>;
}
function GrowthAnalytics() {
  const [period, setPeriod] = useState<AnalyticsPeriod>("month");
  const [scope, setScope] = useState<ProductScope>("all");
  const [revision, setRevision] = useState(0);
  const retry = () => setRevision(value => value + 1);
  const reader = useCallback((signal: AbortSignal) => { void revision; return loadAnalytics(period, signal); }, [period, revision]);
  const state = useAdminRead(reader);
  const exportData = () => {
    if (state.status !== "ready") return;
    const url = URL.createObjectURL(new Blob([analyticsCsv(state.data)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = "caremetric-analytics-" + state.data.start + ".csv"; document.body.append(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <div className="analytics-page"><header className="page-heading"><div><p className="eyebrow">CareMetric · Executive intelligence</p><h1><Activity size={26} aria-hidden="true" /> Analytics</h1><p>Website performance, growth, advertising, costs and subscription health in one place.</p></div><div className="analytics-actions"><button type="button" className="button button-secondary" onClick={retry} disabled={state.status === "loading"}><RefreshCw size={15} aria-hidden="true" /> Refresh</button><button type="button" className="button button-secondary" onClick={exportData} disabled={state.status !== "ready"}><Download size={15} aria-hidden="true" /> Export CSV</button></div></header>
    <div className="panel analytics-filters"><label className="analytics-select"><span>Reporting period</span><select value={period} onChange={event => setPeriod(event.target.value as AnalyticsPeriod)}>{periodOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label><label className="analytics-select"><span>Traffic &amp; acquisition scope</span><select value={scope} onChange={event => setScope(event.target.value as ProductScope)}><option value="all">Intel + CareBase</option>{products.map(key => <option value={key} key={key}>{productName(key)}</option>)}</select></label></div>
    {state.status === "loading" ? <Loading label="Loading analytics" app="CareMetric" /> : state.status === "error" ? <ReadFailure error={state.error} retry={retry} /> : <Dashboard data={state.data} scope={scope} />}
  </div>;
}
