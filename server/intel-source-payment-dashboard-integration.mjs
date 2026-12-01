// Disposable migrated-schema test; all temporary schema work rolls back. No production connections.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
const url=new URL(process.env.HUB_TEST_DATABASE_URL);
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'54322');
const audit=(await readFile(new URL('../scripts/audit-intel-source-payment-evidence.sql',import.meta.url),'utf8')).trim().replace(/;$/,'');
const original=await readFile(new URL('../supabase/migrations/20261201065558_intel_growth_evidence.sql',import.meta.url),'utf8');
const start=original.indexOf('CREATE FUNCTION private.intel_growth_evidence()');
const end=original.indexOf('\n$$;',start);
assert.ok(start>=0&&end>start);
const priorSql=original.slice(start,end+4).replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION');
const pool=new pg.Pool({connectionString:url.href});const db=await pool.connect();
const row=async query=>(await db.query(query)).rows[0];
try {
 await db.query('BEGIN');
 const installed=(await row('select private.intel_growth_evidence() as v')).v;
 assert.ok(Object.hasOwn(installed,'sourcePayment'),'CI must apply the versioned migration');
 const scope=(await row("select pg_get_functiondef('private.agent_lifecycle_snapshot(integer,text,text,integer)'::regprocedure) as v")).v;
 const expected=await row(audit);
 const {sourcePayment,sourcePaymentSince,...prior}=installed;
 assert.deepEqual(sourcePayment,expected.evidence);
 assert.equal(Date.parse(sourcePaymentSince),Date.parse(installed.conversionSince));
 await db.query(priorSql);
 assert.deepEqual((await row('select private.intel_growth_evidence() as v')).v,prior);
 assert.equal((await row("select pg_get_functiondef('private.agent_lifecycle_snapshot(integer,text,text,integer)'::regprocedure) as v")).v,scope);
 await db.query('ROLLBACK');
 assert.ok(Object.hasOwn((await row('select private.intel_growth_evidence() as v')).v,'sourcePayment'),'rollback preserves installed version');
 const boundary=await row("select has_function_privilege('hub_app_server','private.agent_lifecycle_snapshot(integer,text,text,integer)','execute') as server_allowed,not exists(select 1 from unnest(array['anon','authenticated','service_role']) r where has_function_privilege(r,'private.agent_lifecycle_snapshot(integer,text,text,integer)','execute')) as other_roles_denied,not exists(select 1 from unnest(array['anon','authenticated','service_role','hub_app_server']) r where has_function_privilege(r,'private.intel_growth_evidence()','execute')) as helper_denied");
 assert.deepEqual(boundary,{server_allowed:true,other_roles_denied:true,helper_denied:true});
 console.log('Matched source dashboard SQL: installed version, exact operator audit, prior totals, rollback and unchanged server scope verified.');
}finally{try{await db.query('ROLLBACK');}finally{db.release();await pool.end();}}
