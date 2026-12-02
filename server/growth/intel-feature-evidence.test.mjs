import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseIntelFeatureEvidence,receiveIntelFeatureEvidence,INTEL_FEATURE_EVIDENCE,INTEL_FEATURE_METRICS } from './intel-feature-evidence.mjs';
const payload={account:'000000000000000000000002',metric:'report_generated',occurredAt:'2026-12-01T06:20:00.000Z'};
const key='cmb_'+'x'.repeat(43);
class HttpError extends Error {constructor(status,message){super(message);this.status=status;}}
for(const metric of INTEL_FEATURE_METRICS)test('accepts only approved metric '+metric,()=>assert.deepEqual(parseIntelFeatureEvidence({...payload,metric}),{...payload,metric}));
for(const bad of [null,[],{}, {...payload,account:'2'},{...payload,account:'0'.repeat(24)},{...payload,account:'F'.repeat(24)},{...payload,metric:'heartbeat'},{...payload,metric:'first_value'},{...payload,metric:'report_viewed'},{...payload,occurredAt:'2026-02-30T00:00:00.000Z'},{...payload,occurredAt:'2026-12-01T01:00:00-05:00'},{...payload,occurredAt:42},{...payload,providerId:'private'},{...payload,reportContent:'private'},{...payload,contactEmail:'fixture@example.invalid'},{...payload,county:'42021'},{...payload,tenantId:'private'}])test('invalid evidence refused: '+JSON.stringify(bad),()=>assert.equal(parseIntelFeatureEvidence(bad),null));
test('passes only validated payload and hashed key to private receiver',async()=>{
  const seen=[];const result=await receiveIntelFeatureEvidence({store:{intelFeatureEvidence:async(...args)=>{seen.push(args);return {accepted:true,recorded:true};}},features:new Set([INTEL_FEATURE_EVIDENCE]),authorization:'Bearer '+key,input:payload,HttpError});
  assert.deepEqual(seen,[[createHash('sha256').update(key).digest('hex'),payload]]);assert.deepEqual(result,{accepted:true,recorded:true});
});
test('feature gate, auth and strict payload reject before database call',async()=>{
  let called=0;const base={store:{intelFeatureEvidence:async()=>{called++;}},features:new Set([INTEL_FEATURE_EVIDENCE]),authorization:'Bearer '+key,input:payload,HttpError};
  for(const [over,status] of [[{features:new Set()},503],[{authorization:'Bearer bad'},401],[{input:{...payload,details:{}}},400]])await assert.rejects(receiveIntelFeatureEvidence({...base,...over}),e=>e.status===status);
  assert.equal(called,0);
});
for(const [code,status] of [['28000',401],['42501',403],['P0002',503],['22023',400],['40001',409]])test('sanitized refusal '+code,async()=>{
 await assert.rejects(receiveIntelFeatureEvidence({store:{intelFeatureEvidence:async()=>{throw Object.assign(new Error('private detail'),{code});}},features:new Set([INTEL_FEATURE_EVIDENCE]),authorization:'Bearer '+key,input:payload,HttpError}),e=>e.status===status&&!e.message.includes('private detail'));
});
