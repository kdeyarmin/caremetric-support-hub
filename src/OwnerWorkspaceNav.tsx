import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ownerSearch, ownerWorkspace, ownerWorkspaces } from "./ownerWorkspaces";
import { caseCode, type Product, type SupportCase } from "./domain";
import { isHubAdminApp } from "./hubScope";
import "./ownerWorkspace.css";

export function OwnerSidebar({ onNavigate }: { onNavigate: () => void }) {
  const { pathname, search, hash } = useLocation();
  const active = ownerWorkspace(pathname, search, hash);
  return <div className="nav-section"><p className="nav-label" id="owner-workspaces">Your workspace</p>
    <ul aria-labelledby="owner-workspaces">{ownerWorkspaces.map(workspace => {
      const Icon = workspace.icon;
      const to = workspace.destinations[0].to;
      return <li key={workspace.label}><Link to={to} className={workspace === active ? "active" : undefined} aria-current={workspace === active ? "location" : undefined} onClick={onNavigate}><Icon size={18} aria-hidden="true" /><span>{workspace.label}</span></Link></li>;
    })}</ul></div>;
}

export function OwnerWorkspaceTools({ products, cases }: { products: Product[]; cases: SupportCase[] }) {
  const { pathname, search, hash } = useLocation();
  const active = ownerWorkspace(pathname, search, hash);
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const submittedTerm = query.trim().slice(0, 100);
  const destinations = ownerSearch(query);
  const recordResults = term ? [
    ...products.filter(product => product.status !== "retired" && isHubAdminApp(product.slug) && (product.name + " " + product.slug).toLowerCase().includes(term)).map(product => ({ to: "/admin/apps?product=" + encodeURIComponent(product.slug), label: product.name, kind: "Application" })),
    ...cases.filter(item => [item.subject, String(item.caseNumber), caseCode(item.caseNumber), item.tenantName].some(value => value.toLowerCase().includes(term))).map(item => ({ to: "/cases?case=" + encodeURIComponent(item.id), label: caseCode(item.caseNumber) + " · " + item.subject, kind: "Support case" })),
  ].slice(0, 10) : [];
  const exact = pathname + search + hash;
  const chosen = active?.destinations.find(destination => destination.to === exact)
    ?? active?.destinations.filter(destination => !/[?#]/.test(destination.to) && (pathname === destination.to || pathname.startsWith(destination.to + "/"))).sort((a, b) => b.to.length - a.to.length)[0];
  return <div className="owner-tools">
    <div className="owner-search">
      <label htmlFor="owner-find">Find in the Hub</label>
      <input id="owner-find" type="search" placeholder="e.g. LinkedIn, billing, approvals…" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === "Escape") setQuery(""); }} />
      {term && <div className="owner-search-results"><p className="muted" role="status">{destinations.length + recordResults.length} matching destinations or loaded records</p>
        <ul>{destinations.map(destination => <li key={destination.to}><Link to={destination.to} onClick={() => setQuery("")}>{destination.label}</Link></li>)}{recordResults.map(result => <li key={result.to}><Link to={result.to} onClick={() => setQuery("")}>{result.label} <small>· {result.kind}</small></Link></li>)}</ul>
        {!destinations.length && !recordResults.length && <p>No matches. Try a shorter term or search inside the relevant workspace.</p>}
        <p className="muted">Search records in a workspace</p>
        <ul>{[{to:"/admin/billing?tab=customers",label:"Customer accounts"},{to:"/communications?status=all",label:"Communications"},{to:"/admin/launches",label:"State campaigns"},{to:"/admin/settings",label:"Business preferences"},{to:"/admin/settings?technical=1",label:"Technical settings"}].map(item => <li key={item.to}><Link to={item.to} state={{ownerSearch:submittedTerm}} onClick={()=>setQuery("")}>Search {item.label.toLowerCase()} for “{submittedTerm}”</Link></li>)}</ul>
        <small>Navigation and loaded applications/cases match here. Record searches open the existing authorized workspace and do not query unrelated providers.</small>
      </div>}
    </div>
    {active && active.destinations.length > 1 && <nav className="owner-workspace-tabs" aria-label={active.label + " workspace"}>
      {active.destinations.slice(0,4).map(destination => <Link key={destination.to} to={destination.to} aria-current={destination === chosen ? "page" : undefined} className={destination === chosen ? "owner-tab-current" : undefined}>{destination.label}</Link>)}
      {active.destinations.length > 4 && <details className="owner-more"><summary className={chosen && active.destinations.slice(4).includes(chosen) ? "owner-tab-current" : undefined}>{chosen && active.destinations.slice(4).includes(chosen) ? chosen.label + " · More" : "More"}</summary><div>{active.destinations.slice(4).map(destination => <Link key={destination.to} to={destination.to} aria-current={destination === chosen ? "page" : undefined} className={destination === chosen ? "owner-tab-current" : undefined}>{destination.label}</Link>)}</div></details>}
    </nav>}
  </div>;
}
