import { createHash } from 'node:crypto';

export const INDUSTRY_FEATURE = 'platform.agents.intel-industry-sync.v1';
export const INDUSTRY_SEGMENTS = Object.freeze(['home_health','hospice','skilled_nursing','personal_care','assisted_living','general','unspecified']);
export function parseIntelIndustry(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3 ||
    !Object.hasOwn(value, 'account') || !Object.hasOwn(value, 'segment') || !Object.hasOwn(value, 'revision')) return null;
  const { account, segment, revision } = value;
  if (typeof account !== 'string' || !/^[0-9a-f]{24}$/.test(account) || !INDUSTRY_SEGMENTS.includes(segment) ||
      !Number.isInteger(revision) || revision < 1 || revision > 2147483647) return null;
  return { account, segment, revision };
}
/** The database independently checks the scoped key, canonical account and revision. */
export async function receiveIntelIndustry({ store, features, authorization, input, HttpError }) {
  if (!features?.has(INDUSTRY_FEATURE)) throw new HttpError(503, 'Industry synchronization is not available yet.');
  const match = typeof authorization === 'string' && /^Bearer (cmb_[A-Za-z0-9_-]{43})$/.exec(authorization);
  if (!match) throw new HttpError(401, 'Application key required.');
  const data = parseIntelIndustry(input);
  if (!data) throw new HttpError(400, 'Invalid industry profile.');
  try {
    return await store.intelIndustry(createHash('sha256').update(match[1]).digest('hex'), data);
  } catch (error) {
    const status = { '28000':401, '42501':403, 'P0002':503, '22023':400, '40001':409 }[error?.code];
    if (status) throw new HttpError(status, {401:'Application key required.',403:'Not permitted.',503:'Account not linked or active yet.',400:'Invalid industry profile.',409:'Industry profile revision conflict.'}[status]);
    throw error;
  }
}
