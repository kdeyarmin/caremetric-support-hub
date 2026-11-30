import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { easternDate, easternMidnight } from '../accounts/week.mjs';
import { monthlyReport, yearToDate } from './model.mjs';
import { stripeLedgerControls } from './stripe-ledger.mjs';
export function financeMonths(month,count=12,now=new Date()){
  const today=easternDate(now),current=today.slice(0,7);
  if(typeof month!=='string'||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)||month>current||!Number.isInteger(count)||count<1||count>12)throw new RangeError('Invalid financial month.');
  const [year,m]=month.split('-').map(Number);
  const first=offset=>new Date(Date.UTC(year,m-1+offset,1)).toISOString().slice(0,10);
  return Array.from({length:count},(_,i)=>{
    const a=first(i-count+1),b=first(i-count+2),last=b>today?today:b;
    return {month:a.slice(0,7),calendarClosed:b<=today,empty:last===a,start:easternMidnight(a).toISOString(),end:easternMidnight(last).toISOString()};
  });
}
// Only a deployment operator can mount this directory. No request-controlled path, uploads, writes or network calls.
// Every month is a single independently reviewed receipt bundle. No raw invoices, customer information or secrets.
export function reviewedFileReader(directory){
  return async month=>{
    if(!directory)return null;
    if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))throw Error('invalid_month');
    const file=await open(resolve(directory,month+'.json'),'r');
    try{
      const stat=await file.stat();
      if(!stat.isFile()||stat.size>8_000_000)throw Error('invalid_receipt_file');
      const bytes=await file.readFile({encoding:'utf8'});
      if(Buffer.byteLength(bytes)>8_000_000)throw Error('invalid_receipt_file');
      return JSON.parse(bytes);
    }finally{await file.close();}
  };
}
function controlsMatch(expected,actual){
  if(!expected||typeof expected!=='object'||Array.isArray(expected))return false;
  const keys=Object.keys(expected),actualKeys=Object.keys(actual);
  return keys.length===actualKeys.length&&keys.every(k=>Object.hasOwn(actual,k)&&['count','gross','fee','net'].every(f=>Number.isSafeInteger(expected[k]?.[f])&&expected[k][f]===actual[k][f]));
}
async function verifyLiveStripe(bundle,window,audit,signal){
  if(!Array.isArray(bundle?.policy?.sources)||!Array.isArray(bundle?.receipts))return bundle;
  const spec=bundle.policy.sources.find(s=>s?.family==='stripe');
  if(!spec)return bundle;
  // A policy can require a fresh direct read. Otherwise the reviewed export remains an explicit fallback.
  if(!audit&&spec.verification!=='live_ledger')return bundle;
  const matches=bundle.receipts.filter(r=>r?.source===spec.source);
  if(matches.length!==1)return bundle;
  const receipt=matches[0];
  let matched=false;
  try{
    if(audit&&receipt.ledgerControls&&receipt.ledgerControlReceipt){
      const actual=await audit({start:window.start,end:window.end,signal});
      matched=actual?.complete===true&&actual.account===spec.account&&actual.start===window.start&&actual.end===window.end&&controlsMatch(receipt.ledgerControls,actual.controls);
    }
  }catch{ /* missing access, timeout or mismatch must withhold certified totals */ }
  return {...bundle,receipts:bundle.receipts.map(r=>r===receipt?{...r,reconciled:r.reconciled===true&&matched}:r)};
}
export function financialDashboard({read=reviewedFileReader(process.env.HUB_FINANCE_REPORTS_DIR),stripeKey=process.env.HUB_FINANCE_STRIPE_READ_KEY,audit=stripeKey?input=>stripeLedgerControls({key:stripeKey,...input}):null,now=()=>new Date()}={}){
  // Authorize outside this cache on every request. No stale fallback or cached raw receipts.
  const cache=new Map();
  return async (month,count=12)=>{
    const moment=now(),windows=financeMonths(month,count,moment);
    const key=month+':'+count+':'+easternDate(moment),cached=cache.get(key);
    if(cached && cached.expires>moment.getTime())return cached.promise;
    if(cache.size>=24)cache.clear();
    const promise=(async()=>{
      const reports=[];
      const signal=AbortSignal.timeout(35_000);
      for(let i=0;i<windows.length;i+=3){
        reports.push(...await Promise.all(windows.slice(i,i+3).map(async window=>{
          let bundle=null;
          try{bundle=await read(window.month);if(!window.empty)bundle=await verifyLiveStripe(bundle,window,audit,signal);}catch{ bundle=null; /* invalid or inaccessible file remains unverified */ }
          try{return monthlyReport({window,policy:bundle?.policy,receipts:bundle?.receipts});}
          catch{return monthlyReport({window});}
        })));
      }
      return {version:1,month,loadedAt:now().toISOString(),reports,ytd:yearToDate(reports,month)};
    })();
    cache.set(key,{expires:moment.getTime()+60_000,promise});
    try{return await promise;}catch(error){cache.delete(key);throw error;}
  };
}
