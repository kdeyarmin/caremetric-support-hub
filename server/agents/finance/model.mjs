/** Financial reporting in USD minor units. Pure; no payment or provider writes. */
export const categories = ['hosting','database','ai','advertising','payment_processing','communications','software','domains','payroll_contractors','professional_services','other'];
export const requiredFamilies = ['stripe','railway','supabase','advertising','ai','communications','software','other'];
export const defaultProducts = ['caremetric-intel','carebase','breathe','caremetric-pennsync','caremetric-emr','caremetric-go'];
const buckets = ['shared','unallocated'];
const kinds = ['collection','customer_return','tax','expense'];
const id = v => typeof v === 'string' && /^[A-Za-z0-9_.:@/-]{1,200}$/.test(v);
const money = n => { if (!Number.isSafeInteger(n)) throw Error('invalid_minor_units'); return n; };
const add = (a,b) => money(a+b);
const zero = () => ({collection:0,customer_return:0,tax:0,expense:0,byCategory:Object.fromEntries(categories.map(k=>[k,0]))});
const validProduct = key => typeof key === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key) && !buckets.includes(key) && key !== 'portfolio' && key !== 'constructor' && key !== 'prototype';
const validProducts = list => Array.isArray(list) && list.length > 0 && list.length <= 100 && list.every(validProduct) && new Set(list).size === list.length;
export function allocate(minor, weights, products) {
  money(minor);
  if (weights == null) return {unallocated:minor};
  if (typeof weights !== 'object' || Array.isArray(weights)) throw Error('invalid_allocation');
  if (Object.keys(weights).length === 0) return {unallocated:minor};
  const entries=Object.entries(weights);
  if (!entries.every(([key,value])=>[...products,...buckets].includes(key)&&Number.isSafeInteger(value)&&value>0)) throw Error('invalid_allocation');
  const total=entries.reduce((a,[,v])=>a+BigInt(v),0n);
  const amount=BigInt(Math.abs(minor));
  const parts=entries.map(([key,v])=>({key,q:amount*BigInt(v)/total,r:amount*BigInt(v)%total}));
  let remaining=amount-parts.reduce((a,p)=>a+p.q,0n);
  parts.sort((a,b)=>a.r===b.r?a.key.localeCompare(b.key,'en'):a.r>b.r?-1:1);
  for(const p of parts) if(remaining>0n){p.q++;remaining--;}
  return Object.fromEntries(parts.map(p=>[p.key,p.q===0n?0:Number(p.q)*Math.sign(minor)]));
}
function checkPolicy(policy) {
  if(!policy || !id(policy.version) || !validProducts(policy.products) || !Array.isArray(policy.sources) || policy.sources.length>100) return false;
  const names=new Set();
  for(const s of policy.sources){
    if(!s || !id(s.source)||names.has(s.source)||!id(s.account)||!requiredFamilies.includes(s.family)||!['revenue','expense','both'].includes(s.domain)||!['included','not_applicable'].includes(s.scope))return false;
    if(s.family==='stripe'&&(s.account!=='acct_1SinLKB06O2UFlNz'||s.domain!=='both'||s.scope!=='included'))return false;
    if(s.scope==='not_applicable'&&!id(s.exclusionReceipt))return false;
    names.add(s.source);
  }
  return requiredFamilies.every(f=>policy.sources.some(s=>s.family===f)) &&
    policy.sources.filter(s=>s.family==='stripe').length===1;
}
const defaultPolicy=()=>({version:'unconfigured',approved:false,products:defaultProducts,sources:requiredFamilies.map(f=>({source:f,family:f,account:f==='stripe'?'acct_1SinLKB06O2UFlNz':'unconfigured',domain:f==='stripe'?'both':'expense',scope:'included'}))});
function checkedReceipt(spec,receipt,window,products,policyVersion) {
  if(!receipt || receipt.account!==spec.account || receipt.mode!=='live' || receipt.currency!=='USD' || receipt.start!==window.start || receipt.end!==window.end || receipt.policyVersion!==policyVersion || !Array.isArray(receipt.rows) || receipt.rows.length>50000)throw Error('identity_or_period_mismatch');
  const control=Object.fromEntries(kinds.map(k=>[k,0]));
  const rows=[];const seen=new Set();
  for(const row of receipt.rows){
    if(!row || !id(row.economicId)||!id(row.evidenceId)||seen.has(row.economicId)||!kinds.includes(row.kind)||!Number.isSafeInteger(row.minor)||row.currency!=='USD'||typeof row.at!=='string'||!Number.isFinite(Date.parse(row.at))||Date.parse(row.at)<Date.parse(window.start)||Date.parse(row.at)>=Date.parse(window.end))throw Error('invalid_row');
    if((spec.domain==='expense'&&row.kind!=='expense')||(spec.domain==='revenue'&&row.kind==='expense')||(row.kind==='expense'&&!categories.includes(row.category)))throw Error('invalid_kind');
    if(row.basis!=='canonical'||!['platform','excluded'].includes(row.scope)||row.scopeVerified!==true)throw Error('unresolved_scope');
    seen.add(row.economicId);control[row.kind]=add(control[row.kind],row.minor);
    if(row.scope==='platform')rows.push({id:row.economicId,kind:row.kind,category:row.category,minor:row.minor,allocation:allocate(row.minor,row.weights,products)});
  }
  const matched=receipt.control && receipt.control.count===receipt.rows.length && kinds.every(k=>receipt.control[k]===control[k]);
  const verified=matched&&receipt.complete===true&&receipt.reconciled===true&&id(receipt.reconciliationReceipt)&&id(receipt.reviewReceipt);
  return {rows,identities:seen,verified};
}
export function monthlyReport({window,policy:given,receipts=[]}) {
  const configured=checkPolicy(given);
  const policy=configured?given:defaultPolicy();
  const products=policy.products, keys=[...products,...buckets];
  const totals=zero(), byProduct=Object.fromEntries(keys.map(k=>[k,zero()]));
  const coverage=[], candidates=new Map(), identities=new Map(), conflictedSources=new Set();
  const inventory=Array.isArray(receipts)?receipts:[];
  const unknown=inventory.some(r=>!r||!policy.sources.some(s=>s.source===r.source));
  for(const spec of policy.sources){
    const matches=inventory.filter(r=>r?.source===spec.source);
    const status={source:spec.source,domain:spec.domain,state:'not_configured',reason:'missing_receipt',observed:0};
    coverage.push(status);
    if(spec.scope==='not_applicable'){
      status.state=matches.length?'partial':'not_applicable';status.reason=matches.length?'unexpected_receipt':null;continue;
    }
    if(window.empty){status.reason='no_completed_days';continue;}
    if(!matches.length)continue;
    if(matches.length!==1){status.state='partial';status.reason='duplicate_receipt';continue;}
    try{
      const result=checkedReceipt(spec,matches[0],window,products,policy.version);
      status.state=result.verified?'verified':'partial';status.reason=result.verified?null:'unreconciled';
      // Check every validated identity, including excluded events, before aggregating platform rows.
      for(const identity of result.identities){
        if(identities.has(identity)){
          conflictedSources.add(identities.get(identity));
          conflictedSources.add(spec.source);
        }else identities.set(identity,spec.source);
      }
      for(const row of result.rows)candidates.set(row.id,{...row,source:spec.source});
    }catch{status.state='unavailable';status.reason='invalid_receipt';}
  }
  // Conflicting ownership invalidates both receipts as evidence; retain only independent sources.
  for(const status of coverage)if(conflictedSources.has(status.source)){
    status.state='partial';status.reason='duplicate_economic_event';
  }
  for(const [key,row] of candidates)if(conflictedSources.has(row.source))candidates.delete(key);
  const apply=(target,row,minor)=>{
    target[row.kind]=add(target[row.kind],minor);
    if(row.kind==='expense')target.byCategory[row.category]=add(target.byCategory[row.category],minor);
  };
  for(const row of candidates.values()){
    coverage.find(c=>c.source===row.source).observed++;
    apply(totals,row,row.minor);
    for(const [key,minor] of Object.entries(row.allocation))apply(byProduct[key],row,minor);
  }
  const approved=configured&&policy.approved===true&&id(policy.approvalReceipt);
  const complete=domain=>!window.empty&&approved&&!unknown&&coverage.some(c=>(c.domain===domain||c.domain==='both')&&c.state==='verified')&&coverage.filter(c=>c.domain===domain||c.domain==='both').every(c=>['verified','not_applicable'].includes(c.state));
  const revenueComplete=complete('revenue'),expenseComplete=complete('expense');
  const unassigned=r=>Object.entries(r.allocation).some(([k,v])=>buckets.includes(k)&&v!==0);
  const revenueAllocated=!Array.from(candidates.values()).some(r=>r.kind!=='expense'&&unassigned(r));
  const expensesAllocated=!Array.from(candidates.values()).some(r=>r.kind==='expense'&&unassigned(r));
  const allocationComplete=revenueAllocated&&expensesAllocated;
  for(const kind of kinds)if(keys.reduce((a,k)=>add(a,byProduct[k][kind]),0)!==totals[kind])throw Error('allocation_invariant');
  for(const cat of categories)if(keys.reduce((a,k)=>add(a,byProduct[k].byCategory[cat]),0)!==totals.byCategory[cat])throw Error('allocation_invariant');
  const assigned=new Set(Array.from(candidates.values()).flatMap(r=>Object.keys(r.allocation)));
  const summary=(row,allocatedRevenue,allocatedExpenses,observed)=>{
    const net=add(add(row.collection,-row.customer_return),-row.tax),result=add(net,-row.expense);
    const revenueReady=revenueComplete&&allocatedRevenue,expenseReady=expenseComplete&&allocatedExpenses;
    const ready=revenueReady&&expenseReady;
    return {observed:observed?{...row,netCollected:net,operatingResult:result}:null,netCollected:revenueReady?net:null,operatingExpenses:expenseReady?row.expense:null,operatingResult:ready?result:null,operatingMarginPct:ready&&net>0?result/net*100:null,burn:ready?Math.max(0,-result):null};
  };
  return {...window,currency:'USD',policyVersion:policy.version,policyApproved:approved,coverage,revenueComplete,expenseComplete,allocationComplete,portfolio:summary(totals,true,true,candidates.size>0),products:Object.fromEntries(keys.map(k=>[k,summary(byProduct[k],revenueAllocated&&!buckets.includes(k),expensesAllocated&&!buckets.includes(k),assigned.has(k))]))};
}

// Year-to-date uses calendar months January through the selected month, never a rolling year or mean of margins.
export function yearToDate(reports,month){
  const year=month.slice(0,4), expected=Number(month.slice(5,7));
  const selected=reports.filter(r=>r.month.startsWith(year+'-')&&r.month<=month);
  const whole=selected.length===expected&&selected.every((r,i)=>r.month===year+'-'+String(i+1).padStart(2,'0'));
  const keys=[...new Set(selected.flatMap(r=>Object.keys(r.products)))];
  const aggregate=key=>{
    const rows=selected.map(r=>key==='portfolio'?r.portfolio:r.products[key]);
    const sum=field=>whole&&rows.every(r=>Number.isSafeInteger(r?.[field]))?rows.reduce((n,r)=>add(n,r[field]),0):null;
    const netCollected=sum('netCollected'),operatingExpenses=sum('operatingExpenses');
    const operatingResult=netCollected===null||operatingExpenses===null?null:add(netCollected,-operatingExpenses);
    return {netCollected,operatingExpenses,operatingResult,operatingMarginPct:operatingResult!==null&&netCollected>0?operatingResult/netCollected*100:null,burn:operatingResult===null?null:Math.max(0,-operatingResult)};
  };
  return {startMonth:year+'-01',endMonth:month,months:expected,portfolio:aggregate('portfolio'),products:Object.fromEntries(keys.map(k=>[k,aggregate(k)]))};
}
