import {useState} from 'react';
import type {PortfolioCapabilities,PortfolioProduct} from '../../supabase/functions/_shared/portfolioProtocol';
import {adminRegistry} from '../../supabase/functions/_shared/adminRegistry';
import {functionAvailable,searchFunctions} from './functionCatalog';
import type {AdminView} from './functionCatalog';
import {Link} from 'react-router-dom';

export function AdminFunctionCatalog({product,capabilities,onNavigate}:{product:PortfolioProduct;capabilities:PortfolioCapabilities|null;onNavigate:(view:AdminView)=>void}){
  const [query,setQuery]=useState('');
  const [diagnostics,setDiagnostics]=useState(false);
  const functions=searchFunctions(query).filter(item=>diagnostics||functionAvailable(item,product,capabilities));
  return <section className="panel admin-inventory" aria-labelledby="current-functions-heading">
    <div className="panel-heading"><div><h2 id="current-functions-heading">Find an available control</h2><p>Only verified controls for {adminRegistry[product].name} are listed by default.</p></div></div>
    <div className="admin-section-body">
      <h3>{adminRegistry[product].name} controls</h3>
      <label className="admin-search"><span className="admin-field-label">Find a control</span><input type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Billing, courses, access, jobs…"/></label>
      <p role="status">{functions.length} matching controls. {capabilities?'Availability reflects the selected app’s latest connection check.':'The app connection is not verified.'}</p>
      <label><input type="checkbox" checked={diagnostics} onChange={event=>setDiagnostics(event.target.checked)}/> Show unavailable functions for troubleshooting</label>
      <ul className="admin-function-list">{functions.map(item=>{
        const available=functionAvailable(item,product,capabilities);
        return <li key={item.id}><div><strong>{item.title}</strong><p>{item.description}</p></div><div>
          {available?<button className="button button-secondary button-small" type="button" onClick={()=>onNavigate(item.view)} aria-label={`Open ${item.title}`}>Open control</button>:<span className="admin-status admin-status-muted">{item.carebaseOnly&&product!=='carebase'?'CareBase only':item.advisorsOnly&&product!=='advisors'?'Healthcare Advisors only':capabilities?'Not connected for this app':'Connection not verified'}</span>}
        </div></li>;
      })}</ul>
      {!functions.length&&<p>{capabilities?'No available controls match. Try another search.':'No application controls can be verified. Open system health to check the connection.'}</p>}
      {!capabilities&&<Link to="/admin/system">System health</Link>}
    </div>
  </section>;
}
