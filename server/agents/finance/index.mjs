import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { easternDate, easternMidnight } from '../accounts/week.mjs';
import { monthlyReport } from './model.mjs';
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
export function financialDashboard({read=reviewedFileReader(process.env.HUB_FINANCE_REPORTS_DIR),now=()=>new Date()}={}){
  // Authorize outside this cache on every request. No stale fallback or cached raw receipts.
  const cache=new Map();
  return async (month,count=12)=>{
    const moment=now(),windows=financeMonths(month,count,moment);
    const key=month+':'+count+':'+easternDate(moment),cached=cache.get(key);
    if(cached && cached.expires>moment.getTime())return cached.promise;
    if(cache.size>=24)cache.clear();
    const promise=(async()=>{
      const reports=[];
      for(let i=0;i<windows.length;i+=3){
        reports.push(...await Promise.all(windows.slice(i,i+3).map(async window=>{
          let bundle=null;
          try{bundle=await read(window.month);}catch{ /* invalid or inaccessible file remains unverified */ }
          try{return monthlyReport({window,policy:bundle?.policy,receipts:bundle?.receipts});}
          catch{return monthlyReport({window});}
        })));
      }
      return {version:1,month,loadedAt:now().toISOString(),reports};
    })();
    cache.set(key,{expires:moment.getTime()+60_000,promise});
    try{return await promise;}catch(error){cache.delete(key);throw error;}
  };
}
