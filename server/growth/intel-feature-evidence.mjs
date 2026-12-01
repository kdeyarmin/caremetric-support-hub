import { createHash } from 'node:crypto';

// Separate from appActivity: these receipts must not change lifecycle email eligibility,
// first value, opportunity stages, billing or contact permissions.
export const INTEL_FEATURE_EVIDENCE = 'platform.agents.intel-feature-evidence.v1';
export const INTEL_FEATURE_METRICS = Object.freeze(['report_generated','referral_research','crm_outreach_completed']);
const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export function parseIntelFeatureEvidence(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3 ||
    !['account','metric','occurredAt'].every(k=>Object.hasOwn(value,k))) return null;
  const {account,metric,occurredAt}=value;
  if(typeof account!=='string'|| !/^[0-9a-f]{24}$/.test(account)||account==='000000000000000000000000'||
    !INTEL_FEATURE_METRICS.includes(metric)||typeof occurredAt!=='string'||!utc.test(occurredAt))return null;
  const time=Date.parse(occurredAt);
  if(!Number.isFinite(time)||new Date(time).toISOString()!==occurredAt)return null;
  return {account,metric,occurredAt};
}
export async function receiveIntelFeatureEvidence({store,features,authorization,input,HttpError}) {
  if(!features?.has(INTEL_FEATURE_EVIDENCE))throw new HttpError(503,'Feature evidence is not available yet.');
  const match=typeof authorization==='string'&&/^Bearer (cmb_[A-Za-z0-9_-]{43})$/.exec(authorization);
  if(!match)throw new HttpError(401,'Application key required.');
  const data=parseIntelFeatureEvidence(input);
  if(!data)throw new HttpError(400,'Invalid feature evidence.');
  try {
    return await store.intelFeatureEvidence(createHash('sha256').update(match[1]).digest('hex'),data);
  } catch(error) {
    const status={'28000':401,'42501':403,'P0002':503,'22023':400,'40001':409}[error?.code];
    if(status)throw new HttpError(status,{401:'Application key required.',403:'Not permitted.',503:'Account not linked or active yet.',400:'Invalid feature evidence.',409:'Account binding conflict.'}[status]);
    throw error;
  }
}
