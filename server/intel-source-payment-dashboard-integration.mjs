// Disposable rollback-only staged SQL test, no production connections.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
const url=new URL(process.env.HUB_TEST_DATABASE_URL);
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'54322');
const sql=await readFile(new URL('../scripts/migrations/intel_source_payment_dashboard.sql',import.meta.url),'utf8');
const audit=(await readFile(new URL('../scripts/audit-intel-source-payment-evidence.sql',import.meta.url),'utf8')).trim().replace(/;$/,'');
const pool=new pg.Pool({connectionString:url.href});const db=await pool.connect();
const row=async query=>(await db.query(query)).rows[0];
try {
 await db.query('BEGIN');
 const before=(await row('select private.intel_growth_evidence() as v')).v;
 const scope=(await row("select pg_get_functiondef('private.agent_lifecycle_snapshot(integer,text,text,integer)'::regprocedure) as v")).v;
 const expected=await row(audit);
 await db.query(sql);
 const after=(await row('select private.intel_growth_evidence() as v')).v;
 const {sourcePayment,sourcePaymentSince,...prior}=after;
 assert.deepEqual(prior,before);
 assert.deepEqual(sourcePayment,expected.evidence);
 assert.equal(Date.parse(sourcePaymentSince),Date.parse(after.conversionSince));
 assert.equal((await row("select pg_get_functiondef('private.agent_lifecycle_snapshot(integer,text,text,integer)'::regprocedure) as v")).v,scope);
 await db.query('ROLLBACK');
 assert.equal(Object.hasOwn((await row('select private.intel_growth_evidence() as v')).v,'sourcePayment'),false);
 console.log('Matched source dashboard SQL: exact operator audit, prior totals and unchanged server scope verified; staged DDL rolled back.');
}finally{try{await db.query('ROLLBACK');}finally{db.release();await pool.end();}}
