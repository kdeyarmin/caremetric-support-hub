import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import type { SupportCase } from "../domain";
import { repository } from "../data";
import { loadAnalytics } from "./analyticsClient";
import { dashboardAnalyticsPeriod, moneyLabel, numberLabel, sumKnown } from "./analyticsModel";
import { easternMonth, loadFinancialAnalytics } from "./FinancialAnalytics";
import { teamClient } from "./teamClient";
import { integrationSetupClient } from "./integrationSetupClient";
import { useAdminRead } from "./useAdminRead";
import { RecentLeads } from "./RecentLeads";
import "./admin.css";

/** `leads`: show who asked for information and how they found the website (the Leads screen's data, a platform administrator's). */
export function OwnerDashboard({ cases, leads = false }: { cases: SupportCase[]; leads?: boolean }) {
  const [revision, setRevision] = useState(0);
  const readGrowth = useCallback((signal: AbortSignal) => { void revision; return loadAnalytics("month", signal); }, [revision]);
  const readFinance = useCallback((signal: AbortSignal) => { void revision; return loadFinancialAnalytics(easternMonth(), signal); }, [revision]);
  const readTeam = useCallback((signal: AbortSignal) => { void revision; return teamClient.overview({ signal }); }, [revision]);
  const readHealth = useCallback((signal: AbortSignal) => { void revision; return integrationSetupClient.report({ signal }); }, [revision]);
  const readCases = useCallback(async () => { void revision; return repository.listCases(); }, [revision]);
  const caseRead = useAdminRead(readCases);
  const growth = useAdminRead(readGrowth), finance = useAdminRead(readFinance), team = useAdminRead(readTeam), health = useAdminRead(readHealth);
  const report = finance.status === "ready" ? finance.data.reports.at(-1) : undefined;
  const billing = growth.status === "ready" ? growth.data.billing : null;
  const traffic = growth.status === "ready" ? growth.data.visitors : [];
  const verifiedTrials = growth.status === "ready" ? growth.data.current : null;
  const growthPeriod = growth.status === "ready" ? dashboardAnalyticsPeriod(growth.data) : null;
  const urgent = (caseRead.status === "ready" ? caseRead.data : cases).filter(item => item.priority === "urgent" && item.status !== "closed" && item.status !== "resolved").length;
  const loadingLabel = (state: { status: string }, value: string) => state.status === "loading" ? "Loading…" : value;
  const approvals = team.status === "ready" ? team.data.team.approvalCount : null;
  const setupNeeded = health.status === "ready" ? health.data.integrations.filter(item => !item.ready).length : null;
  const failedRuns = team.status === "ready" ? team.data.team.agents.reduce((sum, agent) => sum + agent.counts.failedLast24h, 0) : null;
  const waitingActions = team.status === "ready" ? team.data.waitingActions : null;
  const metrics = [
    { label: "Net collected revenue", value: loadingLabel(finance, moneyLabel(report?.portfolio.netCollected)), to: "/admin/analytics?view=finance", note: "Month to date · cash collections" },
    { label: "Operating expenses", value: loadingLabel(finance, moneyLabel(report?.portfolio.operatingExpenses)), to: "/admin/analytics?view=finance", note: "Month to date · reconciled sources" },
    { label: "Operating surplus / loss", value: loadingLabel(finance, moneyLabel(report?.portfolio.operatingResult)), to: "/admin/analytics?view=finance", note: "Not a formal accounting statement" },
    { label: "Trialing subscriptions", value: loadingLabel(growth, numberLabel(billing ? sumKnown(billing.map(row => row.trialing)) : null)), to: "/admin/billing", note: "Current Stripe snapshot" },
    { label: "Active subscriptions", value: loadingLabel(growth, numberLabel(billing ? sumKnown(billing.map(row => row.active)) : null)), to: "/admin/billing", note: "Subscriptions, not unique customers" },
    { label: "Verified trial starts", value: loadingLabel(growth, numberLabel(verifiedTrials ? sumKnown(["caremetric-intel", "carebase"].map(key => verifiedTrials.products[key]?.verifiedTrialStarts)) : null)), to: "/admin/analytics", note: growthPeriod ? `${growthPeriod} · Intel and CareBase` : "Reporting period unavailable · Intel and CareBase" },
  ];
  return <div className="owner-dashboard">
    <header className="page-heading"><div><p className="eyebrow">CareMetric · Owner workspace</p><h1>Business dashboard</h1><p>Your business performance, decisions and exceptions in one place.</p></div><button type="button" className="button button-secondary" onClick={() => setRevision(value => value + 1)}>Refresh</button></header>
    <section className="panel" aria-labelledby="owner-attention-title"><h2 id="owner-attention-title">Needs your attention</h2><ul className="owner-attention">
      <li><Link to="/admin/team"><span>AI workforce approvals</span><strong>{loadingLabel(team, numberLabel(approvals))}</strong></Link></li>
      <li><Link to="/cases"><span>Urgent open support cases{caseRead.status !== "ready" && <small> · {caseRead.status === "error" ? "Refresh failed; sign-in snapshot" : "Refreshing"}</small>}</span><strong>{numberLabel(urgent)}</strong></Link></li>
      <li><Link to="/admin/team"><span>Approved messages needing a check</span><strong>{loadingLabel(team, numberLabel(waitingActions))}</strong></Link></li>
      <li><Link to="/admin/team"><span>Failed workforce tasks in the last 24 hours</span><strong>{loadingLabel(team, numberLabel(failedRuns))}</strong></Link></li>
      <li><Link to="/admin/system"><span>Integration prerequisites to review</span><strong>{loadingLabel(health, numberLabel(setupNeeded))}</strong></Link></li>
      <li><Link to="/admin/analytics"><span>Advertising performance &amp; spend</span><span>Review budget and costs</span></Link></li>
    </ul><p className="muted">Missing setup does not necessarily mean an integration has failed; review only services you use.</p></section>
    {leads && <RecentLeads revision={revision} />}
    <section aria-labelledby="owner-business-title"><div className="admin-section-title"><h2 id="owner-business-title">Business performance</h2><Link to="/admin/analytics">Full analytics</Link></div><div className="owner-metrics">{metrics.map(metric => <article className="panel owner-metric" key={metric.label}><span>{metric.label}</span><strong>{metric.value}</strong><small className="muted">{metric.note}</small><Link to={metric.to}>View details</Link></article>)}</div>
    <p className="muted">Unavailable values are not zero. Financial totals use the reviewed financial report and are never inferred from recurring revenue or partial spend.</p></section>
    <section className="panel" aria-labelledby="owner-traffic-title"><div className="admin-section-title"><h2 id="owner-traffic-title">Website traffic</h2><Link to="/admin/analytics">Traffic reports</Link></div>
      {growthPeriod && <p className="muted">{growthPeriod}</p>}
      {growth.status !== "ready" ? <p>{loadingLabel(growth, "Unavailable")}</p> : traffic.length ? <ul className="owner-attention">{traffic.map(row => <li key={row.product}><Link to="/admin/analytics"><span>{row.product === "caremetric-intel" ? "Intel" : row.product === "carebase" ? "CareBase" : row.product} · {row.metric === "anonymous_sessions" ? "Browser-tab sessions" : row.metric === "active_users" ? "Active users" : "Traffic"}</span><strong>{numberLabel(row.current)}</strong></Link></li>)}</ul> : <p>Unavailable</p>}<p className="muted">Different website measurements are shown separately, never added together.</p>
    </section>
    <section className="panel" aria-labelledby="owner-workforce-title"><div className="admin-section-title"><h2 id="owner-workforce-title">AI workforce</h2><Link to="/admin/team">Activity and assignments</Link></div><p>{team.status === "ready" ? (team.data.services.enabled ? "Workforce scheduler enabled" : "Workforce scheduler paused") : loadingLabel(team, "Workforce status unavailable")} · {team.status === "ready" ? team.data.team.agents.length + " agents registered" : "Agent count unavailable"}</p></section>
  </div>;
}
