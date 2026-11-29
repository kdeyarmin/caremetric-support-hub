// No new Stripe API key is required to review provider evidence collected
// through the existing sandbox connection, dashboard or authenticated CLI.
// This checks receipt consistency, not authenticity; independently read the
// provider objects and require application E2E evidence before production release.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {paidYear} from '../server/intel-fixed-intro.mjs';
const evidence=JSON.parse(readFileSync(new URL('../docs/evidence/intel-fixed-first-year-sandbox-20261129.json',import.meta.url),'utf8'));
const catalog=JSON.parse(readFileSync(new URL('../server/fixtures/intel-fixed-catalog.json',import.meta.url),'utf8'));
assert.equal(evidence.account,'acct_1UVIE766OwFQY1wC','Evidence must come from the existing Intel Sandbox');
assert.equal(evidence.livemode,false,'No live-mode evidence or payment');
assert.equal(evidence.results.length,6,'Six plan/interval results required');
assert.equal(new Set(evidence.results.map(r=>r.test_clock)).size,6,'Six independent test clocks required');
const missing=[];
const invoices=new Set();
for(const expected of catalog.founding_offer.rates){
  const matches=evidence.results.filter(r=>r.plan===expected.plan&&r.interval===expected.interval);
  assert.equal(matches.length,1,'Exactly one result for '+expected.plan+' '+expected.interval);
  const result=matches[0];
  assert.equal(result.trial_end-result.trial_start,30*86400);
  assert.equal(result.trial_invoice_amount,0);
  assert.equal(result.default_payment_method,null);
  assert.equal(result.missing_payment_method,'cancel');
  assert.equal(result.introductory_preview,expected.introductory_cents);
  assert.equal(result.regular_preview,expected.regular_cents);
  const count=expected.interval==='month'?12:1;
  if(!Array.isArray(result.receipts)||result.receipts.length!==count+1){missing.push(expected.plan+' '+expected.interval);continue;}
  assert.equal(result.receipts[0].start,result.trial_end);
  assert.equal(result.receipts[count].start,paidYear(result.trial_end).end);
  for(let i=0;i<result.receipts.length;i++){
    const invoice=result.receipts[i];
    assert.match(invoice.invoice,/^in_[A-Za-z0-9]+$/);
    assert.ok(!invoices.has(invoice.invoice),'Provider invoice receipts must be unique');
    invoices.add(invoice.invoice);
    assert.equal(invoice.status,'paid');
    assert.equal(invoice.amount,i<count?expected.introductory_cents:expected.regular_cents);
    assert.ok(Number.isSafeInteger(invoice.start)&&Number.isSafeInteger(invoice.end)&&invoice.end>invoice.start);
    if(i)assert.equal(invoice.start,result.receipts[i-1].end,'Paid service intervals must be contiguous');
  }
}
if(missing.length)throw Error('Actual Sandbox paid-invoice and anniversary evidence is incomplete: '+missing.join(', ')+'. Advance the existing test clocks and verify Stripe receipts; no new API key is required.');
assert.equal(evidence.verified,true,'Independent provider readback is required; receipt validation alone is not proof.');
console.log('All six recorded test-clock invoice sequences match the approved catalog. Independent provider and application release review remains required.');
