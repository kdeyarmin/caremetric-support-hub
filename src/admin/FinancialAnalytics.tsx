import { useCallback, useState } from "react";
import { z } from "zod";
import { config } from "../lib/config";
import { responseErrorMessage, sessionEvent } from "../lib/appSession";
import { hubFetch } from "../lib/stepUp";
import { TeamApiError } from "./teamClient";
import { Loading, ReadFailure } from "./AdminReads";
import { useAdminRead } from "./useAdminRead";
import "./analytics.css";
const money = z.number().int().safe().nullable();
const observed = z.object({ collection: z.number().int(), customer_return: z.number().int(), tax: z.number().int(), expense: z.number().int(), netCollected: z.number().int(), operatingResult: z.number().int(), byCategory: z.record(z.string(), z.number().int()) }).nullable();
const summary = z.object({ observed, netCollected: money, operatingExpenses: money, operatingResult: money, operatingMarginPct: z.number().finite().nullable(), burn: money });
const monthSchema = z.object({ month:z.string().regex(/^\d{4}-\d{2}$/), start:z.string(), end:z.string(), calendarClosed:z.boolean(), empty:z.boolean(), currency:z.literal("USD"), policyVersion:z.string(), policyApproved:z.boolean(), revenueComplete:z.boolean(), expenseComplete:z.boolean(), allocationComplete:z.boolean(), portfolio:summary, products:z.record(z.string(),summary), coverage:z.array(z.object({source:z.string(),domain:z.string(),state:z.string(),reason:z.string().nullable(),observed:z.number().int().nonnegative()})) });
const ytdSummary=summary.omit({observed:true});
const schema = z.object({version:z.literal(1),month:z.string(),loadedAt:z.string(),reports:z.array(monthSchema).min(1).max(12),ytd:z.object({startMonth:z.string(),endMonth:z.string(),months:z.number().int().min(1).max(12),portfolio:ytdSummary,products:z.record(z.string(),ytdSummary)})});
type FinanceReport = z.infer<typeof monthSchema>;
const format = (n:number|null|undefined) => n == null ? "Unavailable" : new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(n/100);
const productName = (key:string) => ({"caremetric-intel":"CareMetric Intel",carebase:"CareBase / Train",breathe:"Breathe","caremetric-pennsync":"PennSync","caremetric-emr":"CareMetric EMR","caremetric-go":"CareMetric Go",shared:"Shared expenses",unallocated:"Unallocated"} as Record<string,string>)[key] ?? key;
const categoryName=(key:string)=>key.replaceAll("_"," ").replace(/^\w/,s=>s.toUpperCase());
export const easternMonth=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit"}).format(new Date());
export async function loadFinancialAnalytics(month:string,signal:AbortSignal){
  if(config.demoMode)throw new TeamApiError(503,"Live financial reporting is unavailable in preview.");
  const response=await hubFetch("/api/admin/team/financialAnalytics",{method:"POST",credentials:"same-origin",cache:"no-store",redirect:"error",headers:{"Content-Type":"application/json"},body:JSON.stringify({month,count:12}),signal:AbortSignal.any([signal,AbortSignal.timeout(55_000)])});
  const raw:unknown=await response.json().catch(()=>null);
  if(!response.ok){if(response.status===401)window.dispatchEvent(new Event(sessionEvent));throw new TeamApiError(response.status,responseErrorMessage(raw)??"Financial analytics could not be loaded.");}
  const result=schema.parse(raw);
  if(result.month!==month||result.reports.at(-1)?.month!==month)throw new Error("Financial period did not match request.");
  return result;
}
const metricKeys=["netCollected","operatingExpenses","operatingResult","burn"] as const;
const metricNames={netCollected:"Net collected revenue",operatingExpenses:"Operating expenses",operatingResult:"Operating surplus / loss",burn:"Operating burn"};
const csvCell=(v:unknown)=>{const s=v==null?"":String(v);return '"'+((typeof v==="string"&&/^[\s]*[=+\-@\t\r]/.test(s))?"'"+s:s).replaceAll('"','""')+'"';};
export function financialCsv(reports:FinanceReport[],ytd:z.infer<typeof schema>["ytd"]){
  const rows:unknown[][]=[["Month","Scope","Metric","Value","Unit","Coverage","Period start","Period end exclusive","Policy"]];
  for(const r of reports){
    for(const [key,s] of Object.entries({portfolio:r.portfolio,...r.products})){
      for(const k of metricKeys)rows.push([r.month,key,metricNames[k],s[k]===null?null:s[k]/100,"USD",s[k]===null?"Unavailable":"Verified sources",r.start,r.end,r.policyVersion]);
      rows.push([r.month,key,"Operating margin",s.operatingMarginPct,"percent",s.operatingMarginPct===null?"Unavailable":"Verified sources",r.start,r.end,r.policyVersion]);
      for(const [cat,value] of Object.entries(s.observed?.byCategory??{}))if(value!==0||r.expenseComplete)rows.push([r.month,key,categoryName(cat),value/100,"USD","Observed only",r.start,r.end,r.policyVersion]);
    }
    for(const c of r.coverage)rows.push([r.month,c.source,"Source coverage",c.observed,"records",c.state+(c.reason?": "+c.reason:""),r.start,r.end,r.policyVersion]);
  }
  for(const [key,s] of Object.entries({portfolio:ytd.portfolio,...ytd.products})){
    for(const k of metricKeys)rows.push([ytd.startMonth+" to "+ytd.endMonth,key,"YTD "+metricNames[k],s[k]===null?null:s[k]/100,"USD",s[k]===null?"Unavailable":"Verified months","","",""]);
    rows.push([ytd.startMonth+" to "+ytd.endMonth,key,"YTD operating margin",s.operatingMarginPct,"percent",s.operatingMarginPct===null?"Unavailable":"Verified months","","",""]);
  }
  return rows.map(r=>r.map(csvCell).join(",")).join("\r\n");
}
export function FinancialAnalytics(){
  const [month,setMonth]=useState(easternMonth);
  const [scope,setScope]=useState("portfolio");
  const [revision,setRevision]=useState(0);
  const retry=()=>setRevision(n=>n+1);
  const reader=useCallback((signal:AbortSignal)=>{void revision;return loadFinancialAnalytics(month,signal);},[month,revision]);
  const state=useAdminRead(reader);
  const report=state.status==="ready"?state.data.reports.at(-1):undefined;
  const selected=scope==="portfolio"?report?.portfolio:report?.products[scope];
  const ytd=state.status==="ready"?state.data.ytd:undefined;
  const selectedYtd=scope==="portfolio"?ytd?.portfolio:ytd?.products[scope];
  const exportData=()=>{if(state.status!=="ready")return;const url=URL.createObjectURL(new Blob([financialCsv(state.data.reports,state.data.ytd)],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download="caremetric-financial-"+month+".csv";document.body.append(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);};
  return <div className="analytics-page">
    <header className="page-heading"><div><p className="eyebrow">CareMetric · Executive intelligence</p><h1>Financial performance</h1><p>Cash collections and incurred operating expenses, separately from recurring revenue. Not a formal accounting statement.</p></div><div className="analytics-actions"><button className="button button-secondary" type="button" onClick={retry}>Refresh</button><button className="button button-secondary" type="button" disabled={state.status!=="ready"} onClick={exportData}>Export CSV</button></div></header>
    <div className="panel analytics-filters"><label className="analytics-select"><span>Calendar month</span><input type="month" min="2000-01" max={easternMonth()} value={month} onChange={e=>{if(e.target.value)setMonth(e.target.value);}} /></label><label className="analytics-select"><span>Financial scope</span><select value={scope} onChange={e=>setScope(e.target.value)}><option value="portfolio">All CareMetric products</option>{Object.keys(report?.products??{}).map(k=><option key={k} value={k}>{productName(k)}</option>)}</select></label></div>
    {state.status==="loading"?<Loading label="Loading financial analytics" app="CareMetric" />:state.status==="error"?<ReadFailure error={state.error} retry={retry} />:report&&selected?<><section className="panel analytics-section"><h2>{report.month} · {scope==="portfolio"?"Portfolio":productName(scope)}</h2><p className="analytics-note">{report.empty?"No completed days.":report.calendarClosed?"Completed calendar month; source reconciliation is required.":"Month to date, completed Eastern days only; provisional."} {report.policyApproved?"Reviewed source inventory.":"Source inventory has not been approved."} {!report.allocationComplete&&"Shared or unallocated expenses remain; fully loaded product margins are withheld."}</p><div className="analytics-grid">{metricKeys.map(k=><div className="analytics-metric" key={k}><p>{metricNames[k]}</p><strong>{format(selected[k])}</strong></div>)}<div className="analytics-metric"><p>Operating margin</p><strong>{selected.operatingMarginPct===null?"Unavailable":selected.operatingMarginPct.toFixed(1)+"%"}</strong></div></div><p className="analytics-note">Unavailable means missing, unreviewed or unreconciled coverage, not zero. MRR remains in Growth &amp; operations.</p></section>
    {selectedYtd&&ytd&&<section className="panel analytics-section"><h2>Year to date · {ytd.startMonth} to {ytd.endMonth}</h2><p className="analytics-note">Each included month must be independently complete. Margin uses year-to-date totals, not the average of monthly percentages.</p><div className="analytics-grid">{metricKeys.map(k=><div className="analytics-metric" key={k}><p>{metricNames[k]}</p><strong>{format(selectedYtd[k])}</strong></div>)}<div className="analytics-metric"><p>Operating margin</p><strong>{selectedYtd.operatingMarginPct===null?"Unavailable":selectedYtd.operatingMarginPct.toFixed(1)+"%"}</strong></div></div></section>}
    <section className="panel analytics-section"><h2>Product financial results</h2><div className="analytics-table-wrap"><table className="analytics-table"><thead><tr><th>Product</th><th>Net collections</th><th>Operating expenses</th><th>Operating result</th><th>Margin</th></tr></thead><tbody>{Object.entries(report.products).map(([k,s])=><tr key={k}><th scope="row">{productName(k)}</th><td>{format(s.netCollected)}</td><td>{format(s.operatingExpenses)}</td><td>{format(s.operatingResult)}</td><td>{s.operatingMarginPct===null?"Unavailable":s.operatingMarginPct.toFixed(1)+"%"}</td></tr>)}</tbody></table></div></section>
    {selected.observed&&<section className="panel analytics-section"><h2>Observed financial activity</h2><p className="analytics-note">Directly attributable records only. Incomplete observed amounts are not certified totals or fully loaded product profit.</p><div className="analytics-grid">{([["Gross collections",selected.observed.collection],["Net refunds and chargebacks",selected.observed.customer_return],["Net sales taxes",selected.observed.tax],["Operating expenses",selected.observed.expense]] as const).map(([label,value])=><div className="analytics-metric" key={label}><p>{label}</p><strong>{value===0&&!(report.expenseComplete&&report.revenueComplete)?"Unavailable":format(value)}</strong></div>)}</div></section>}
    <section className="panel analytics-section"><h2>Observed expense breakdown</h2><p className="analytics-note">Observed canonical amounts may be incomplete; not a certified expense total. Zero-valued categories are not shown as measured zero without complete coverage.</p>{selected.observed?<div className="analytics-table-wrap"><table className="analytics-table"><thead><tr><th>Category</th><th>Observed cost</th></tr></thead><tbody>{Object.entries(selected.observed.byCategory).filter(([,value])=>value!==0||report.expenseComplete).map(([k,v])=><tr key={k}><th scope="row">{categoryName(k)}</th><td>{format(v)}</td></tr>)}</tbody></table></div>:<p>No canonical records available.</p>}</section>
    <section className="panel analytics-section"><h2>12-month financial history</h2><div className="analytics-table-wrap"><table className="analytics-table"><thead><tr><th>Month</th><th>Net collections</th><th>Expenses</th><th>Operating result</th></tr></thead><tbody>{state.data.reports.map(r=>{const s=scope==="portfolio"?r.portfolio:r.products[scope];return <tr key={r.month}><th scope="row">{r.month}{!r.calendarClosed?" (provisional)":""}</th><td>{format(s?.netCollected)}</td><td>{format(s?.operatingExpenses)}</td><td>{format(s?.operatingResult)}</td></tr>;})}</tbody></table></div></section>
    <section className="panel analytics-section"><h2>Source coverage</h2><ul className="analytics-coverage">{report.coverage.map(c=><li key={c.source}><span>{c.source}</span><span>{c.state.replaceAll("_"," ")}{c.reason?" · "+c.reason.replaceAll("_"," "):""} · {c.observed} observed records</span></li>)}</ul><p>Only reviewed, reconciled reporting receipts count toward financial totals. No provider payments, campaigns or settings are changed by this page.</p></section></>:<section className="panel analytics-section"><p>Selected product is not available for this month. Choose another product or portfolio.</p></section>}
  </div>;
}
