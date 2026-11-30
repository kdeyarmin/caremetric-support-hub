import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { monthlyReport, defaultProducts, requiredFamilies } from './model.mjs';

const window = { month:'2026-10', start:'2026-10-01T04:00:00.000Z', end:'2026-11-01T04:00:00.000Z', calendarClosed:true, empty:false };
const policy = { version:'fixture-v1', approved:true, approvalReceipt:'review-1', products:defaultProducts, sources:requiredFamilies.map(family=>({source:family,family,account:family==='stripe'?'acct_1SinLKB06O2UFlNz':'fixture-'+family,domain:family==='stripe'?'both':'expense',scope:'included'})) };
function row(economicId, scope='platform', kind='expense', minor=300) {
  return { economicId, evidenceId:'e-'+economicId, kind, minor, currency:'USD', at:window.start, basis:'canonical', scope, scopeVerified:true, category:'hosting', weights:{'caremetric-intel':1} };
}
function report(rowsBySource={}) {
  const receipts=policy.sources.map(spec=>{
    const rows=rowsBySource[spec.source]??[];
    const control={count:rows.length,collection:0,customer_return:0,tax:0,expense:0};
    for(const r of rows) control[r.kind]+=r.minor;
    return {source:spec.source,account:spec.account,mode:'live',currency:'USD',start:window.start,end:window.end,policyVersion:policy.version,complete:true,reconciled:true,reconciliationReceipt:'control-'+spec.source,reviewReceipt:'review-'+spec.source,rows,control};
  });
  return monthlyReport({window,policy,receipts});
}
function assertQuarantine(result, sources) {
  for (const source of sources) {
    const c=result.coverage.find(x=>x.source===source);
    assert.equal(c.state,'partial');
    assert.equal(c.reason,'duplicate_economic_event');
    assert.equal(c.observed,0);
  }
  assert.equal(result.expenseComplete,false);
  assert.equal(result.portfolio.operatingExpenses,null);
  assert.equal(result.portfolio.operatingMarginPct,null);
}

describe('all-scope economic identity reconciliation',()=>{
  for (const [a,b] of [['platform','excluded'],['excluded','platform'],['excluded','excluded'],['platform','platform']]) {
    it(`quarantines ${a}/${b} duplicate receipts`,()=>{
      const result=report({stripe:[row('same',a),row('other-stripe','platform','collection',1000)],railway:[row('same',b),row('other-railway')],supabase:[row('independent')]});
      assertQuarantine(result,['stripe','railway']);
      assert.equal(result.revenueComplete,false);
      assert.equal(result.portfolio.netCollected,null);
      assert.equal(result.portfolio.observed.expense,300);
      assert.equal(result.portfolio.observed.collection,0);
    });
  }
  it('marks all three conflicting sources even when first and last copies are excluded',()=>{
    const result=report({railway:[row('same','excluded')],supabase:[row('same')],advertising:[row('same','excluded')]});
    assertQuarantine(result,['railway','supabase','advertising']);
    assert.equal(result.portfolio.observed,null);
    assert.equal(result.revenueComplete,true);
    assert.equal(result.portfolio.netCollected,0);
  });
  it('does not treat distinct expense and excluded events as a duplicate',()=>{
    const result=report({stripe:[row('paid','platform','collection',1000)],railway:[row('unrelated','excluded')],supabase:[row('database')]});
    assert.equal(result.expenseComplete,true);
    assert.equal(result.revenueComplete,true);
    assert.equal(result.portfolio.operatingExpenses,300);
    assert.equal(result.portfolio.operatingResult,700);
    assert.equal(result.portfolio.operatingMarginPct,70);
  });
  it('preserves zero-cost verified empty receipts',()=>{
    const result=report();
    assert.equal(result.expenseComplete,true);
    assert.equal(result.portfolio.operatingExpenses,0);
    assert.equal(result.portfolio.operatingMarginPct,null);
  });
});
