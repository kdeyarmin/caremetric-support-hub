/** GET-only audit of Stripe's live account balance ledger. Returns controls, not customer data.
 * Compare to independently exported activity/payout controls and reviewed transaction ownership
 * before building a canonical monthly receipt. This reader never certifies revenue by itself.
 */
const accountId='acct_1SinLKB06O2UFlNz';
const safe=n=>Number.isSafeInteger(n);
export async function stripeLedgerControls({key,start,end,fetchImpl=fetch,signal,maxPages=100}){
  if(typeof key!=='string'||!key.startsWith('rk_live_'))throw Error('restricted_live_key_required');
  const a=Date.parse(start)/1000,b=Date.parse(end)/1000;
  if(!safe(a)||!safe(b)||a>=b||!safe(maxPages)||maxPages<1||maxPages>100)throw Error('invalid_window');
  const deadline=AbortSignal.timeout(30_000);
  const get=async(path,params={})=>{
    if(!['/v1/account','/v1/balance_transactions'].includes(path))throw Error('invalid_path');
    const url=new URL(path,'https://api.stripe.com');
    for(const [k,v] of Object.entries(params))url.searchParams.set(k,String(v));
    const response=await fetchImpl(url,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+key,'Stripe-Version':'2026-02-25.clover'},signal:AbortSignal.any([deadline,...(signal?[signal]:[])])});
    if(!response.ok)throw Error('stripe_read_failed');
    return response.json();
  };
  if((await get('/v1/account')).id!==accountId)throw Error('wrong_stripe_account');
  const rows=new Set(),controls=new Map();let cursor;
  for(let i=0;i<maxPages;i++){
    const p=await get('/v1/balance_transactions',{'created[gte]':a,'created[lt]':b,limit:100,...(cursor?{starting_after:cursor}:{})});
    if(p.object!=='list'||!Array.isArray(p.data)||typeof p.has_more!=='boolean'||(p.has_more&&!p.data.length))throw Error('invalid_page');
    for(const t of p.data){
      if(!t||!/^txn_[A-Za-z0-9]+$/.test(t.id)||rows.has(t.id)||!safe(t.created)||t.created<a||t.created>=b||![t.amount,t.fee,t.net].every(safe)||t.net!==t.amount-t.fee||!/^[a-z]{3}$/.test(t.currency)||!/^[a-z_]{1,80}$/.test(t.reporting_category))throw Error('invalid_transaction');
      rows.add(t.id);
      const k=t.currency+':'+t.reporting_category,v=controls.get(k)??{count:0,gross:0,fee:0,net:0};
      const next={count:v.count+1,gross:v.gross+t.amount,fee:v.fee+t.fee,net:v.net+t.net};
      if(!Object.values(next).every(safe))throw Error('overflow');
      controls.set(k,next);
    }
    if(!p.has_more)return {account:accountId,start,end,complete:true,records:rows.size,controls:Object.fromEntries(controls)};
    cursor=p.data.at(-1).id;
  }
  throw Error('truncated_ledger');
}
