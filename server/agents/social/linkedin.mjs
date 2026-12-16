/**
 * The Social Media Manager's only path to LinkedIn: the REST API (api.linkedin.com/rest) for CareMetric's Company Page (posts,
 * comments on them, engagement) and its LinkedIn ad account (campaigns, creatives, analytics). Server-only. The access token
 * (HUB_LINKEDIN_ACCESS_TOKEN, from an admin of the Page through the owner's LinkedIn developer app) is sent only to api.linkedin.com;
 * when a refresh token and the app's client id and secret are set, an expired token is renewed once through www.linkedin.com. LinkedIn
 * keeps its Page API (Community Management) on an app of its own, so the ad account may use a second app's token
 * (HUB_LINKEDIN_ADS_ACCESS_TOKEN and its own refresh settings); without one, the Page token is used for ads too. No token is ever
 * logged, stored or put in an error. Every call is one HTTPS request to a fixed host, bounded to 15 seconds and 1 MB.
 *
 * LinkedIn offers no API for a Page's private messages, so those stay with the owner. LinkedIn has no "hide" for a comment either:
 * moderation deletes it, which cannot be undone, so a deletion always needs the owner's own approval (never an automatic one).
 *
 * The client returns the same shapes as meta.mjs, so the tasks, the ad rules and the executors treat both platforms alike: a
 * campaign is an "ad set" (it holds the daily budget) and a creative is an "ad". Ids are LinkedIn's numeric ids; posts and comments
 * keep their URNs. An ad's "image hash" is the image URN of the post it sponsors, so a new ad can reuse its image.
 *
 * LinkedIn does not build a link preview for a post made through its API, so a post's image is uploaded first (Images API) from one of
 * the owner's approved brand images: fetched without any credential, at most 8 MB of JPEG, PNG or GIF, and sent with the token only to
 * the upload address LinkedIn returns on a linkedin.com host. An image that cannot be uploaded leaves the post without one.
 *
 * `tier` is the Community Management API tier LinkedIn approved for the Page's app (Settings → Social media → LinkedIn API tier).
 * Development allows 100 calls a day for each person's token and no batch reads, so on it engagement is read one post at a time for
 * the newest few posts, and the inbox reads comments on fewer posts (tasks.mjs also reads LinkedIn's inbox less often).
 *
 * Errors carry a code the Team screen can show: linkedin_token_invalid, linkedin_permission, linkedin_rate_limited and
 * linkedin_unavailable (transient: retried), linkedin_invalid_request, linkedin_unconfirmed (a write LinkedIn may have received).
 */
import { createHash } from 'node:crypto';

const api = 'https://api.linkedin.com/rest';
const oauth = 'https://www.linkedin.com/oauth/v2/accessToken';
const readLimit = 1_000_000;
const imageLimit = 8_000_000;
// The Hub's creative-file store caps assets at 60 MiB; do not buffer arbitrary provider-sized (500 MB) videos in the worker.
const videoLimit = 60 * 1024 * 1024;
const imageUrn = value => (typeof value === 'string' && /^urn:li:image:[A-Za-z0-9_-]{1,100}$/.test(value) ? value : null);
export const linkedinVideo = value => (typeof value === 'string' && /^urn:li:video:[A-Za-z0-9_-]{1,100}$/.test(value) ? value : null);
const linkedinHost = host => host === 'linkedin.com' || host.endsWith('.linkedin.com');
const numeric = value => (typeof value === 'string' && /^\d{1,30}$/.test(value) ? value : null);
// The separately selected Intel paid identity is one atomic setting, never a mixed pair of Page and ad-account ids.
export const linkedinPaidIdentity = value => {
  const match = typeof value === 'string' && /^([1-9]\d{0,29}):([1-9]\d{0,29})$/.exec(value);
  return match ? { account: match[1], organization: match[2] } : null;
};
export const intelExecutiveMarketingAudience = 'pa-healthcare-executive-marketing-v1';
const facetUrn = name => `urn:li:adTargetingFacet:${name}`;
/** The ordinary prospecting audience: roster locations (or the United States), English, Hospitals and Health Care, manager and above. */
const prospectingCriteria = locations => ({ include: { and: [
  { or: { [facetUrn('locations')]: locations } },
  { or: { [facetUrn('interfaceLocales')]: ['urn:li:locale:en_US'] } },
  { or: { [facetUrn('industries')]: ['urn:li:industry:14'] } },
  { or: { [facetUrn('seniorities')]: ['urn:li:seniority:5', 'urn:li:seniority:6', 'urn:li:seniority:7', 'urn:li:seniority:8', 'urn:li:seniority:9', 'urn:li:seniority:10'] } },
] } });
// Compare the exact AND/OR structure, independent of provider ordering. Reject extra clauses/facets or exclusions.
function canonicalTargeting(criteria) {
  if (!criteria || Object.keys(criteria).some(k => !['include', 'exclude'].includes(k)) || Object.keys(criteria.include ?? {}).length !== 1 || !Array.isArray(criteria.include?.and)) return null;
  const exclude = criteria.exclude;
  if (exclude != null && (Object.keys(exclude).some(k => k !== 'or') || Object.keys(exclude.or ?? {}).length)) return null;
  const clauses = [];
  for (const clause of criteria.include.and) {
    if (!clause || Object.keys(clause).length !== 1 || !clause.or || !Object.keys(clause.or).length) return null;
    const facets = [];
    for (const [key, values] of Object.entries(clause.or)) {
      if (!/^urn:li:adTargetingFacet:[A-Za-z]+$/.test(key) || !Array.isArray(values) || !values.length || values.some(value => typeof value !== 'string' || !value.startsWith('urn:li:'))) return null;
      facets.push([key, [...values].sort()]);
    }
    clauses.push(JSON.stringify(facets.sort(([a], [b]) => a.localeCompare(b))));
  }
  return JSON.stringify(clauses.sort());
}
const postUrn = /^urn:li:(?:share|ugcPost):\d{1,30}$/;
const commentUrn = /^urn:li:comment:\(urn:li:(?:activity|share|ugcPost):\d{1,30},\d{1,30}\)$/;
export const linkedinPost = value => (typeof value === 'string' && postUrn.test(value) ? value : null);
export const linkedinComment = value => (typeof value === 'string' && commentUrn.test(value) ? value : null);
/** A comment URN names what it is on and its own id: urn:li:comment:(urn:li:activity:1,2) is comment 2 on activity 1. */
const commentParts = value => {
  const match = /^urn:li:comment:\((urn:li:(?:activity|share|ugcPost):\d{1,30}),(\d{1,30})\)$/.exec(linkedinComment(value) ?? '');
  return match ? { object: match[1], id: match[2] } : null;
};

const failure = (code, transient = false) => Object.assign(new Error('LinkedIn refused the request.'), { code, transient });
/**
 * A refusal of the paid release's own checks, with the check that failed (a fixed tag) and facts already reduced to LinkedIn's documented
 * enums, counts and booleans, never provider text, names, ids or tokens. Added December 5, 2026: the reviewed campaign retry was refused
 * twice and the generic 409 could not say whether the account, the token or the inventory had stopped it.
 */
const refused = (code, check, facts = {}) => Object.assign(failure(code), { check, facts });
/**
 * LinkedIn's ad account roles (Ad Account Users API), with the words Campaign Manager uses. Only the last three may create and edit
 * campaigns; a Creative manager makes ads only and a Viewer only reads, whatever permissions the token carries.
 */
export const adAccountRoles = Object.freeze({ VIEWER: 'Viewer', CREATIVE_MANAGER: 'Creative manager', CAMPAIGN_MANAGER: 'Campaign manager',
  ACCOUNT_MANAGER: 'Account manager', ACCOUNT_BILLING_ADMIN: 'Billing admin' });
export const campaignRoles = Object.freeze(['CAMPAIGN_MANAGER', 'ACCOUNT_MANAGER', 'ACCOUNT_BILLING_ADMIN']);
function codeFor(status) {
  if (status === 401) return failure('linkedin_token_invalid');
  if (status === 403) return failure('linkedin_permission');
  if (status === 429) return failure('linkedin_rate_limited', true);
  if (status >= 500) return failure('linkedin_unavailable', true);
  return failure('linkedin_invalid_request');
}

// Only fixed resource names cross the worker/log boundary, never paths, queries, credentials or provider text.
const diagnosticResources = Object.freeze(['adCampaignGroups', 'adCampaigns', 'creatives', 'posts', 'adTargetingEntities',
  'adAccounts', 'adAccountUsers', 'organizationAcls', 'organizationalEntityCreateShareAuthorizations', 'audienceCounts', 'videos', 'userinfo', 'other']);
/**
 * LinkedIn's own words for why it refused a token, kept as they come from a fixed, documented list and nothing else (no message text):
 * https://learn.microsoft.com/en-us/linkedin/shared/api-guide/concepts/error-handling. Added December 2, 2026: every founder post since
 * November 16 was refused as "linkedin_token_invalid" while the weekly check of the same token passed, and nothing said why.
 */
const authCodes = new Set(['INVALID_ACCESS_TOKEN', 'EXPIRED_ACCESS_TOKEN', 'REVOKED_ACCESS_TOKEN', 'ACCESS_DENIED']);
// Fixed, documented validation categories and schema fields only. Never retain provider descriptions,
// submitted values, entity IDs or arbitrary field/parameter paths in the action result or logs.
// https://learn.microsoft.com/en-us/linkedin/marketing/error-responses?view=li-lms-2026-09
const validationResources = new Set(['adCampaignGroups', 'adCampaigns', 'adAccounts']);
const validationCodes = new Set([
  'BILLING_NOT_EDITABLE_FOR_LMS_ENTERPRISE', 'CAMPAIGN_GROUP_CREATION_NOT_ALLOWED', 'CANNOT_UPDATE_BACKFILLED_CAMPAIGN_GROUPS',
  'CONDITIONAL_FIELD_NOT_ALLOWED', 'CONDITIONAL_INVALID_VALUE', 'CONDITIONAL_MISSING_FIELD',
  'CONDITIONAL_VALUE_TOO_HIGH', 'CONDITIONAL_VALUE_TOO_LOW', 'DATE_IMMUTABLE_WHEN_PASSED', 'DATE_TOO_EARLY',
  'ENTITY_WITH_SAME_KEY_ALREADY_EXISTS', 'FIELD_LENGTH_TOO_LONG', 'FIELD_NOT_ALLOWED_FOR_ENTERPRISE_LMS_ACCOUNTS',
  'FIELD_NOT_ALLOWED', 'FIELD_VALUE_DOES_NOT_EXIST', 'FIELD_VALUE_NOT_ACTIVE', 'FIELD_VALUE_TOO_HIGH', 'FIELD_VALUE_TOO_LOW',
  'INSUFFICIENT_CAMPAIGN_GROUP_BUDGET', 'INVALID_BILLING_REFERENCE', 'INVALID_BILLING_PARENT_REFERENCE',
  'INVALID_VALUE_BLANK_FIELD', 'INVALID_VALUE_DUPLICATE_EXIST', 'INVALID_VALUE_FOR_FIELD', 'MISMATCH_FIELDS',
  'MISSING_FIELD', 'MISSING_POSITIVE_OPTION', 'MULTIPLE_VALIDATIONS_FAILED', 'MULTIPLE_VALUES_NOT_ALLOWED',
]);
const validationFieldPaths = new Set(['', '/CampaignGroup', '/Campaign', '/AdAccount'].flatMap(root => [
  'account', 'name', 'status', 'type', 'reference', 'currency', 'test', 'objectiveType', 'format', 'costType', 'politicalIntent',
  'locale', 'locale/country', 'locale/language', 'unitCost', 'unitCost/amount', 'unitCost/currencyCode', 'targetingCriteria',
  'pacingStrategy', 'creativeSelection', 'runSchedule', 'dailyBudget', 'totalBudget',
  'optimizationTargetType', 'associatedEntity', 'campaignGroup', 'audienceExpansionEnabled', 'offsiteDeliveryEnabled',
  'runSchedule/start', 'runSchedule/end', 'totalBudget/amount', 'totalBudget/currencyCode',
  'dailyBudget/amount', 'dailyBudget/currencyCode', 'beneficiaryReference', 'billingReference', 'billingParentReference',
  'buyingType', 'budgetOptimization/bidStrategy', 'budgetOptimization/budgetOptimizationStrategy',
].map(field => `${root}/${field}`)));
/**
 * Every campaign the Hub creates says it is not political advertising. LinkedIn's 202609 campaign schema marks politicalIntent required
 * (create-and-manage-campaigns, li-lms-2026-09); without it LinkedIn refused the December video campaign with HTTP 422 on December 2, 2026,
 * after the campaign group it belongs to had been accepted, and very likely the November 16 and 17 monthly campaigns too.
 */
const politicalIntent = 'NOT_POLITICAL';
/**
 * A request LinkedIn's schema layer refuses (HTTP 422, before its own validation) says which field in its message: "ERROR :: /politicalIntent
 * :: field is required but not found and has no default value", or "Unpermitted fields present in REQUEST_BODY: … [/a, /b]". Only the
 * field path and a fixed category are kept, mapped to LinkedIn's documented validation codes, and only paths on the list above survive.
 */
export function schemaRefusalFields(message) {
  if (typeof message !== 'string') return [];
  const text = message.slice(0, 4000), fields = [];
  for (const match of text.matchAll(/ERROR :: (\/[A-Za-z0-9/]{1,80}) :: ([^\n]{0,200})/g)) {
    fields.push({ code: /field is required but not found/.test(match[2]) ? 'MISSING_FIELD' : 'INVALID_VALUE_FOR_FIELD', fieldPath: match[1] });
  }
  const unpermitted = /Unpermitted fields present in REQUEST_BODY[^[]{0,200}\[([^\]]{0,600})\]/.exec(text);
  if (unpermitted) for (const path of unpermitted[1].split(',')) {
    const field = path.trim();
    if (/^\/[A-Za-z0-9/]{1,80}$/.test(field)) fields.push({ code: 'FIELD_NOT_ALLOWED', fieldPath: field });
  }
  return fields.slice(0, 8);
}
// Only structured, bounded diagnostics cross the worker/log boundary; response text may contain tokens or member data.
/** LinkedIn's reason for refusing the founder's own token, in plain words for the owner, or null when it gave none we know. */
export function memberRefusal(error) {
  const detail = error?.linkedin ?? {};
  if (detail.errorCode === 'EXPIRED_ACCESS_TOKEN') return 'LinkedIn says the token has expired: a personal token lasts 60 days.';
  if (detail.errorCode === 'REVOKED_ACCESS_TOKEN') return 'LinkedIn says the token was revoked. That happens when you sign out of the app\'s access on LinkedIn, or when a new token is made for the same app with different permissions.';
  if (detail.errorCode === 'ACCESS_DENIED' || detail.status === 403 || error?.code === 'linkedin_permission') {
    return 'LinkedIn says the token may sign in but may not post: make it with w_member_social ticked, from an app that has the Share on LinkedIn product.';
  }
  if (detail.errorCode === 'INVALID_ACCESS_TOKEN') return 'LinkedIn says the token is not one it recognizes: copy it again in full.';
  return null;
}

export function linkedinFailureDetails(error) {
  const detail = error?.linkedin;
  if (!/^linkedin_/.test(error?.code ?? '') || !Number.isInteger(detail?.status) || detail.status < 400 || detail.status > 599
    || !['GET', 'POST', 'PUT', 'DELETE'].includes(detail.method)
    || !diagnosticResources.includes(detail.resource)) return {};
  const validation = validationResources.has(detail.resource);
  const fieldErrors = validation && Array.isArray(detail.fieldErrors) ? detail.fieldErrors.slice(0, 8)
    .filter(item => validationCodes.has(item?.code) && validationFieldPaths.has(item?.fieldPath))
    .map(item => ({ code: item.code, fieldPath: item.fieldPath })) : [];
  return { linkedin: { status: detail.status, method: detail.method, resource: detail.resource,
    ...(Number.isSafeInteger(detail.serviceErrorCode) && detail.serviceErrorCode >= 0 ? { serviceErrorCode: detail.serviceErrorCode } : {}),
    ...((validation && validationCodes.has(detail.errorCode)) || authCodes.has(detail.errorCode) ? { errorCode: detail.errorCode } : {}),
    ...(fieldErrors.length ? { fieldErrors } : {}),
  } };
}

// The paid release's own check tags and the only facts that may travel with them (see `refused`). Each fact is checked again here, at
// the boundary, so a fact that is not one of LinkedIn's documented enums, a small count or a boolean never reaches a log or a screen.
const paidChecks = new Set(['identity', 'input', 'account_not_ready', 'role', 'scopes', 'video', 'inventory', 'baseline', 'campaigns',
  'other_groups', 'group_status', 'group_fields', 'still_listed', 'baseline_changed', 'slow', 'row', 'shape', 'paging', 'duplicate',
  'total', 'token', 'pages']);
const entityStatuses = ['ACTIVE', 'ARCHIVED', 'CANCELED', 'COMPLETED', 'DRAFT', 'PAUSED', 'PENDING_DELETION', 'REMOVED', 'missing'];
const servingHolds = ['RUNNABLE', 'STOPPED', 'BILLING_HOLD', 'ACCOUNT_TOTAL_BUDGET_HOLD', 'ACCOUNT_END_DATE_HOLD', 'RESTRICTED_HOLD', 'INTERNAL_HOLD', 'UNKNOWN'];
const oneOf = values => value => values.includes(value);
const listOf = values => value => Array.isArray(value) && value.length <= 20 && value.every(item => values.includes(item));
const flag = value => typeof value === 'boolean';
const count = value => Number.isSafeInteger(value) && value >= 0 && value <= 10_000;
const paidFactRules = Object.freeze({
  resource: oneOf(['adCampaignGroups', 'adCampaigns']),
  fields: listOf(['id', 'account', 'test', 'test_missing', 'status', 'name', 'start', 'end', 'currency', 'amount', 'optimization']),
  groups: count, campaigns: count, baseline: oneOf(entityStatuses), baselineRenamed: flag, target: oneOf(entityStatuses),
  groupStatuses: listOf(entityStatuses), campaignStatuses: listOf(entityStatuses),
  accountStatus: oneOf(['ACTIVE', 'CANCELED', 'DRAFT', 'PENDING_DELETION', 'REMOVED']), accountType: oneOf(['BUSINESS', 'ENTERPRISE']),
  holds: listOf(servingHolds), currency: value => typeof value === 'string' && /^[A-Z]{3}$/.test(value),
  test: flag, accountMatches: flag, organizationMatches: flag,
  verified: flag, active: flag, canWrite: flag, canReport: flag, tokenReason: oneOf(['app_credentials_missing', 'introspection_unavailable']),
  videoReady: flag, videoFailed: flag,
});
/** The failed check of a paid release refusal and its bounded facts, or {} for any other error. */
export function linkedinCheckDetails(error) {
  if (!/^linkedin_[a-z_]{1,40}$/.test(error?.code ?? '') || !paidChecks.has(error?.check)) return {};
  const facts = Object.fromEntries(Object.entries(paidFactRules)
    .filter(([key, rule]) => Object.hasOwn(error.facts ?? {}, key) && rule(error.facts[key]))
    .map(([key]) => [key, Array.isArray(error.facts[key]) ? [...error.facts[key]] : error.facts[key]]));
  return { check: error.check, ...(Object.keys(facts).length ? { facts } : {}) };
}

/**
 * LinkedIn's "little text" format reserves | { } @ [ ] ( ) < > # \ * _ ~ in a post's commentary: each is escaped, so nothing a draft
 * says can become a mention or markup, and a #Hashtag becomes a real hashtag.
 */
export function littleText(text) {
  // Only a # that starts a word is a hashtag; one inside a word or a link is escaped like any other reserved character.
  const parts = String(text ?? '').split(/((?<=^|\s)#[A-Za-z][A-Za-z0-9]{1,29}\b)/);
  return parts.map(part => (/^#[A-Za-z][A-Za-z0-9]{1,29}$/.test(part) ? `{hashtag|\\#|${part.slice(1)}}` : part.replace(/[|{}@[\]()<>#\\*_~]/g, char => `\\${char}`))).join('');
}

const enc = value => encodeURIComponent(value);
// On the Development tier: engagement for the eight newest posts (a call each), and comments on the three newest.
export const developmentLimits = Object.freeze({ engagementPosts: 8, inboxPosts: 3 });
const dateParam = day => `(year:${day.getUTCFullYear()},month:${day.getUTCMonth() + 1},day:${day.getUTCDate()})`;
const money = amount => Math.round(Number(amount ?? 0) * 100);

export function linkedinClient({
  token = '', refreshToken = '', clientId = '', clientSecret = '',
  adsToken = '', adsRefreshToken = '', adsClientId = '', adsClientSecret = '', memberToken = '',
  organizationId = '', adAccountId = '', paidIdentity = null, version = '202609', tier = 'standard', fetchImpl = fetch, timeoutMs = 15_000,
} = {}) {
  const development = tier === 'development';
  const organization = numeric(String(organizationId ?? '').replace(/^urn:li:organization:/, ''));
  const dedicated = linkedinPaidIdentity(paidIdentity);
  const paidOrganization = dedicated?.organization ?? organization;
  const account = dedicated?.account ?? numeric(String(adAccountId ?? '').replace(/^urn:li:sponsoredAccount:/, ''));
  const org = organization ? `urn:li:organization:${organization}` : null;
  const paidOrg = paidOrganization ? `urn:li:organization:${paidOrganization}` : null;
  const accountUrn = account ? `urn:li:sponsoredAccount:${account}` : null;
  const apiVersion = /^20\d{4}$/.test(version) ? version : '202609';
  // One credential per LinkedIn app: the Page's, and the ad account's when it has an app of its own.
  const credential = (value, refresh, id, secret) => ({
    id, secret, renewing: null,
    current: typeof value === 'string' && value.length >= 20 ? value : '',
    refresh: typeof refresh === 'string' && refresh.length >= 20 && id && secret ? { refresh, id, secret } : null,
  });
  const pageAuth = credential(token, refreshToken, clientId, clientSecret);
  const separateApp = Boolean(adsClientId && adsClientId !== clientId);
  const ownAds = credential(adsToken, adsRefreshToken, adsClientId || clientId, adsClientSecret || (separateApp ? '' : clientSecret));
  // A separately configured advertising app must never silently use the Page app's token or secret.
  const adsAuth = separateApp || adsToken || adsRefreshToken || adsClientSecret ? ownAds : pageAuth;
  const usable = auth => Boolean(auth.current || auth.refresh);
  let memberUrn = null;
  // The founder's own profile: a "Share on LinkedIn" token (scopes openid, profile, w_member_social), with no renewal.
  const memberAuth = credential(memberToken, '', '', '');
  const configured = { page: usable(pageAuth) && Boolean(org), ads: usable(adsAuth) && Boolean(account), member: usable(memberAuth) };

  async function readBytes(response, limit) {
    if (!response.body?.getReader) {
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > limit) throw failure('linkedin_response_too_large');
      return bytes;
    }
    const reader = response.body.getReader();
    const chunks = [];
    let bytes = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > limit) throw failure('linkedin_response_too_large');
        chunks.push(Buffer.from(value));
      }
    } finally { await reader.cancel().catch(() => {}); }
    return Buffer.concat(chunks);
  }
  const bounded = async response => (await readBytes(response, readLimit)).toString('utf8');
  const timeout = signal => (signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs));

  async function requestRenewal(auth, signal) {
    if (!auth.refresh) return false;
    let response;
    try {
      response = await fetchImpl(oauth, { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: auth.refresh.refresh, client_id: auth.refresh.id, client_secret: auth.refresh.secret }).toString(),
        signal: timeout(signal) });
    } catch { return false; }
    let data = null;
    try { data = JSON.parse(await bounded(response)); } catch { data = null; }
    if (!response.ok || typeof data?.access_token !== 'string' || data.access_token.length < 20) return false;
    auth.current = data.access_token;
    return true;
  }

  // Reads and token introspection can discover the same expired token concurrently.
  // Share a renewal and reuse a newer token when another request has already replaced it.
  async function renew(auth, signal, rejected = auth.current) {
    if (auth.current && auth.current !== rejected) return true;
    if (!auth.refresh) return false;
    if (!auth.renewing) auth.renewing = requestRenewal(auth, signal).finally(() => { auth.renewing = null; });
    return auth.renewing;
  }

  /**
   * One call. `path` is built here from validated ids only; `query` is LinkedIn's Rest.li query string, already encoded. `auth` is the
   * Page's credential unless the call is for the ad account.
   */
  async function call(method, path, { query = '', body = null, headers = {}, signal, retried = false, auth = pageAuth, allowAuthRefresh = true } = {}) {
    if (!auth.current && (!allowAuthRefresh || !(await renew(auth, signal)))) throw failure('linkedin_not_configured');
    const url = `${api}/${path}${query ? `?${query}` : ''}`;
    const usedToken = auth.current;
    let response;
    try {
      response = await fetchImpl(url, {
        method, redirect: 'error',
        headers: { Authorization: `Bearer ${usedToken}`, 'LinkedIn-Version': apiVersion, 'X-Restli-Protocol-Version': '2.0.0', Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: timeout(signal),
      });
    } catch (error) {
      if (signal?.aborted && method === 'GET') throw error;
      throw failure(method === 'GET' ? 'linkedin_unavailable' : 'linkedin_unconfirmed', method === 'GET');
    }
    if (response.status === 401 && !retried && auth.refresh && allowAuthRefresh) {
      // LinkedIn did not act on a request it refused as unauthorised, so it is safe to send again once with a renewed token.
      await response.body?.cancel?.().catch(() => {});
      if (await renew(auth, signal, usedToken)) return call(method, path, { query, body, headers, signal, retried: true, auth, allowAuthRefresh });
      throw failure('linkedin_token_invalid');
    }
    let text;
    try { text = await bounded(response); }
    catch (error) { if (method !== 'GET') throw failure('linkedin_unconfirmed'); throw error; }
    if (!response.ok) {
      const error = method !== 'GET' && response.status >= 500 ? failure('linkedin_unconfirmed') : codeFor(response.status);
      let data;
      try { data = JSON.parse(text); } catch { data = null; }
      const resource = path.split('/').findLast(part => diagnosticResources.includes(part)) ?? 'other';
      const inputs = data?.errorDetailType === 'com.linkedin.common.error.BadRequest'
        ? [data?.errorDetails?.inputErrors, data?.errorDetails?.conditionalInputErrors]
          .flatMap(items => Array.isArray(items) ? items.slice(0, 8) : []).slice(0, 8) : [];
      const fieldErrors = inputs.length ? inputs.map(item => ({ code: item?.code, fieldPath: item?.input?.inputPath?.fieldPath }))
        : response.status === 422 ? schemaRefusalFields(data?.message) : [];
      Object.assign(error, linkedinFailureDetails({ code: error.code, linkedin: {
        status: response.status, method, resource, serviceErrorCode: data?.serviceErrorCode, errorCode: data?.code, fieldErrors,
      } }));
      throw error;
    }
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
    return { data, id: response.headers?.get?.('x-restli-id') ?? response.headers?.get?.('x-linkedin-id') ?? null };
  }
  async function memberOf(signal, fresh = false) {
    if (!configured.member) throw failure('linkedin_not_configured');
    if (fresh) memberUrn = null;
    if (memberUrn) return memberUrn;
    let response;
    try {
      response = await fetchImpl('https://api.linkedin.com/v2/userinfo', { method: 'GET', redirect: 'error', signal: timeout(signal),
        headers: { Authorization: `Bearer ${memberAuth.current}`, Accept: 'application/json' } });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw failure('linkedin_unavailable', true);
    }
    if (!response.ok) {
      // Why LinkedIn refused the founder's token, from its documented codes only (linkedinFailureDetails).
      let refused = {};
      try { refused = JSON.parse(await bounded(response)); } catch { refused = {}; }
      const error = codeFor(response.status);
      throw Object.assign(error, linkedinFailureDetails({ code: error.code, linkedin: { status: response.status, method: 'GET', resource: 'userinfo',
        serviceErrorCode: refused?.serviceErrorCode, errorCode: refused?.code } }));
    }
    let data = {};
    try { data = JSON.parse(await bounded(response)); } catch { data = {}; }
    if (typeof data?.sub !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(data.sub)) throw failure('linkedin_invalid_request');
    memberUrn = `urn:li:person:${data.sub}`;
    return memberUrn;
  }
  const get = (path, query, options = {}) => call('GET', path, { ...options, query }).then(result => result.data);
  const elements = data => (Array.isArray(data?.elements) ? data.elements : []);
  const iso = ms => (Number.isFinite(Number(ms)) && Number(ms) > 0 ? new Date(Number(ms)).toISOString() : null);
  const postUrl = urn => `https://www.linkedin.com/feed/update/${urn}/`;
  const needPage = () => { if (!configured.page) throw failure('linkedin_not_configured'); };
  const needAds = () => { if (!configured.ads) throw failure('linkedin_not_configured'); };
  const campaignId = value => { const id = numeric(String(value ?? '')); if (!id) throw failure('linkedin_invalid_request'); return id; };
  const bareId = (value, prefix) => numeric(String(value ?? '').replace(prefix, ''));

  /** Uploads an approved brand image for the organization and returns its URN, or null when it cannot (the post then goes without). */
  async function uploadImage(imageUrl, auth, signal, owner = org) {
    let source;
    try { source = new URL(imageUrl); } catch { return null; }
    if (source.protocol !== 'https:' || source.username || source.password || !owner) return null;
    try {
      const image = await fetchImpl(source.toString(), { redirect: 'error', signal: timeout(signal) });
      const type = String(image.headers?.get?.('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (!image.ok || !['image/jpeg', 'image/png', 'image/gif'].includes(type)) { await image.body?.cancel?.().catch(() => {}); return null; }
      const bytes = await readBytes(image, imageLimit);
      const started = await call('POST', 'images', { query: 'action=initializeUpload', auth, signal, body: { initializeUploadRequest: { owner } } });
      const { uploadUrl, image: urn } = started.data?.value ?? {};
      const target = new URL(String(uploadUrl ?? ''));
      if (target.protocol !== 'https:' || !linkedinHost(target.hostname) || !imageUrn(urn)) return null;
      const put = await fetchImpl(target.toString(), { method: 'PUT', redirect: 'error', headers: { Authorization: `Bearer ${auth.current}`, 'Content-Type': type }, body: bytes, signal: timeout(signal) });
      await put.body?.cancel?.().catch(() => {});
      return put.ok ? urn : null;
    } catch (error) {
      if (signal?.aborted) throw error;
      return null;
    }
  }

  /**
   * The Videos API's multipart upload, using the exact byte ranges LinkedIn returns. It prepares a private media asset only; the
   * caller persists the returned URN and polls readVideo before a separate approved publish. Captions are already burned into Hub
   * creative. See https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api?view=li-lms-2026-09.
   */
  async function prepareVideo({ videoUrl }, { signal } = {}) {
    needPage();
    let source;
    try { source = new URL(videoUrl); } catch { throw failure('linkedin_invalid_video'); }
    if (source.protocol !== 'https:' || source.username || source.password || source.port || source.hash || source.search
      || !/^\/api\/creative\/a\/[0-9a-f]{64}\.mp4$/.test(source.pathname)) throw failure('linkedin_invalid_video');
    let response;
    try { response = await fetchImpl(source.toString(), { redirect: 'error', signal: timeout(signal) }); }
    catch (error) { if (signal?.aborted) throw error; throw failure('linkedin_video_unavailable', true); }
    const type = String(response.headers?.get?.('content-type') ?? '').split(';')[0].trim().toLowerCase();
    const length = Number(response.headers?.get?.('content-length'));
    if (!response.ok || type !== 'video/mp4' || length > videoLimit) {
      await response.body?.cancel?.().catch(() => {});
      throw failure('linkedin_invalid_video');
    }
    const bytes = await readBytes(response, videoLimit);
    if (bytes.length < 75_000 || bytes.toString('ascii', 4, 8) !== 'ftyp') throw failure('linkedin_invalid_video');
    return uploadVideoBytes(bytes, org, pageAuth, signal);
  }

  // Shared transport only. Paid preparation is intentionally separate from organic publication.
  async function uploadVideoBytes(bytes, owner, auth, signal, record = null, verifyInitialized = null) {
    // Paid callers supply durable one-shot receipts; never persist tokens, signed upload URLs or ETags.
    if (record) await record('video_upload_attempted');
    const started = await call('POST', 'videos', { query: 'action=initializeUpload', signal, auth,
      body: { initializeUploadRequest: { owner, fileSizeBytes: bytes.length, uploadCaptions: false, uploadThumbnail: false } } });
    const { video, uploadToken, uploadInstructions } = started.data?.value ?? {};
    if (!linkedinVideo(video) || typeof uploadToken !== 'string' || uploadToken.length > 10_000
      || !Array.isArray(uploadInstructions) || !uploadInstructions.length || uploadInstructions.length > 64) throw failure('linkedin_unconfirmed');
    if (record) await record('video_upload_initialized', { videoId: video });
    // Paid media must positively read back the same id and owner before any bytes leave the Hub.
    if (verifyInitialized) await verifyInitialized(video);
    // Validate every destination and range before sending any bytes or credential. Parts must cover the entire file exactly once.
    let nextByte = 0;
    const parts = uploadInstructions.map(part => {
      let target;
      try { target = new URL(part.uploadUrl); } catch { throw failure('linkedin_invalid_upload'); }
      if (target.protocol !== 'https:' || target.username || target.password || target.port || target.hash || !linkedinHost(target.hostname)
        || !Number.isSafeInteger(part.firstByte) || !Number.isSafeInteger(part.lastByte) || part.firstByte !== nextByte
        || part.lastByte < part.firstByte || part.lastByte >= bytes.length) throw failure('linkedin_invalid_upload');
      nextByte = part.lastByte + 1;
      return { url: target.toString(), first: part.firstByte, end: nextByte };
    });
    if (nextByte !== bytes.length) throw failure('linkedin_invalid_upload');
    const uploadedPartIds = [];
    for (const part of parts) {
      signal?.throwIfAborted();
      let put;
      try { put = await fetchImpl(part.url, { method: 'PUT', redirect: 'error', headers: { Authorization: `Bearer ${auth.current}`, 'Content-Type': 'application/octet-stream' }, body: bytes.subarray(part.first, part.end), signal: timeout(signal) }); }
      catch { throw failure('linkedin_unconfirmed'); }
      await put.body?.cancel?.().catch(() => {});
      if (!put.ok) throw codeFor(put.status);
      const etag = put.headers?.get?.('etag')?.replace(/^"(.*)"$/, '$1');
      if (typeof etag !== 'string' || !etag.length || etag.length > 10_000 || /[\u0000-\u001f\u007f]/.test(etag)) throw failure('linkedin_unconfirmed');
      uploadedPartIds.push(etag);
    }
    if (record) await record('video_finalize_attempted', { videoId: video });
    await call('POST', 'videos', { query: 'action=finalizeUpload', signal, auth, body: { finalizeUploadRequest: { video, uploadToken, uploadedPartIds } } });
    if (record) await record('video_finalized', { videoId: video });
    return { id: video };
  }

  // This proves the authenticated ad-account role, not a Page grant. The Videos API enforces owner
  // ADMIN/DSC authorization at initializeUpload; its migration guide removes the legacy sharing precheck.
  // https://learn.microsoft.com/en-us/linkedin/marketing/community-management/contentapi-migration-guide
  async function paidVideoAccountAccess({ expectedPaidIdentity, signal } = {}) {
    needAds();
    if (!dedicated || !expectedPaidIdentity || expectedPaidIdentity !== paidIdentity) throw failure('linkedin_identity_changed');
    const users = await get('adAccountUsers', 'q=authenticatedUser', { signal, auth: adsAuth });
    const mine = elements(users).filter(item => item?.account === accountUrn);
    if (mine.length !== 1 || !campaignRoles.includes(mine[0]?.role) ||
      !/^urn:li:person:[A-Za-z0-9_-]{1,100}$/.test(mine[0]?.user ?? '')) return { verified: false };
    if (!/^urn:li:organization:[0-9]{1,30}$/.test(paidOrg) || !/^urn:li:sponsoredAccount:[0-9]{1,30}$/.test(accountUrn)) throw failure('linkedin_identity_changed');
    return { verified: true };
  }

  // Paid video upload takes already-read private-store bytes, never a caller-provided remote URL.
  // This is preparation only, not a reservation, sponsored post, creative or campaign launch.
  async function preparePaidVideo({ bytes, sha256, expectedPaidIdentity, checkpoint }, { signal } = {}) {
    needAds();
    if (!dedicated || !expectedPaidIdentity || expectedPaidIdentity !== paidIdentity) throw failure('linkedin_identity_changed');
    if (!Buffer.isBuffer(bytes) || bytes.length < 75_000 || bytes.length > videoLimit || !/^[a-f0-9]{64}$/.test(sha256 ?? '')) throw failure('linkedin_invalid_video');
    const snapshot = Buffer.from(bytes);
    if (snapshot.toString('ascii', 4, 8) !== 'ftyp' || createHash('sha256').update(snapshot).digest('hex') !== sha256) throw failure('linkedin_invalid_video');
    if (typeof checkpoint !== 'function') throw failure('linkedin_video_checkpoint_required');
    if (!(await client.adAccountStatus({ signal })).ready) throw failure('linkedin_account_not_ready');
    if (!(await paidVideoAccountAccess({ expectedPaidIdentity, signal })).verified) throw failure('linkedin_account_role');
    const record = async (stage, extra = {}) => {
      if (await checkpoint({ identity: expectedPaidIdentity, sha256, ...extra, stage }) !== true)
        throw failure('linkedin_video_checkpoint_required');
    };
    return uploadVideoBytes(snapshot, paidOrg, adsAuth, signal, record, async video => {
      const media = await readPaidVideo(video, { expectedPaidIdentity, signal });
      if (media.failed) throw failure('linkedin_invalid_video');
    });
  }

  async function readPaidVideo(id, { expectedPaidIdentity, signal } = {}) {
    needAds();
    if (!dedicated || !expectedPaidIdentity || expectedPaidIdentity !== paidIdentity) throw failure('linkedin_identity_changed');
    if (!linkedinVideo(id)) throw failure('linkedin_invalid_video');
    const data = await get(`videos/${enc(id)}`, '', { signal, auth: adsAuth });
    // A paid read requires positive evidence of the exact media id and beneficiary, not just absence of a mismatch.
    if (data.id !== id || data.owner !== paidOrg) throw failure('linkedin_invalid_video');
    return { ready: data.status === 'AVAILABLE', failed: data.status === 'PROCESSING_FAILED' };
  }

  async function readVideo(id, { signal } = {}) {
    needPage();
    if (!linkedinVideo(id)) throw failure('linkedin_invalid_video');
    const data = await get(`videos/${enc(id)}`, '', { signal });
    if ((data.id && data.id !== id) || (data.owner && data.owner !== org)) throw failure('linkedin_invalid_video');
    return { ready: data.status === 'AVAILABLE', failed: data.status === 'PROCESSING_FAILED' };
  }

  async function publishVideo({ videoId, message }, { signal } = {}) {
    needPage();
    if (!linkedinVideo(videoId)) throw failure('linkedin_invalid_video');
    // The durable executor waits for readVideo().ready, then records publishing intent before this one write. Do not introduce a
    // second status read after that checkpoint: a failed read would leave a known-unsent post looking uncertain.
    const result = await call('POST', 'posts', { signal, body: {
      author: org, commentary: littleText(message), visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false, content: { media: { id: videoId } },
    } });
    if (!linkedinPost(result.id)) throw failure('linkedin_unconfirmed');
    return { id: result.id };
  }

  // LinkedIn's location for each US state, found by its ad targeting lookup (typeahead), never written by hand; kept for the process.
  // `states` is [{ code, name }]. A state with no exact "<State>, United States" location fails as linkedin_geo_unresolved.
  const geoCache = new Map();
  async function geoUrns(states, signal) {
    const urns = [];
    for (const state of states) {
      const code = String(state?.code ?? '');
      const wanted = `${String(state?.name ?? '')}, United States`.toLowerCase();
      if (!/^[A-Z]{2}$/.test(code) || !state?.name) throw failure('linkedin_geo_unresolved');
      if (!geoCache.has(code)) {
        const data = await get('adTargetingEntities', `q=typeahead&facet=${enc('urn:li:adTargetingFacet:locations')}&query=${enc(state.name)}`, { signal, auth: adsAuth });
        const match = elements(data).find(item => String(item.name ?? '').toLowerCase() === wanted && /^urn:li:geo:[0-9]{1,20}$/.test(String(item.urn ?? '')));
        if (!match) throw failure('linkedin_geo_unresolved');
        geoCache.set(code, String(match.urn));
      }
      urns.push(geoCache.get(code));
    }
    return urns;
  }

  async function pagePosts(signal) {
    const data = await get('posts', `author=${enc(org)}&q=author&count=20&sortBy=LAST_MODIFIED`, { signal });
    return elements(data).filter(item => linkedinPost(item.id) && (item.lifecycleState ?? 'PUBLISHED') === 'PUBLISHED' && !item.adContext);
  }
  async function comments(urn, signal) {
    const data = await get(`socialActions/${enc(urn)}/comments`, 'count=50', { signal });
    return elements(data).map(item => ({
      urn: linkedinComment(item.commentUrn ?? item.$URN ?? '') ?? null, actor: String(item.actor ?? ''), text: String(item.message?.text ?? ''), at: iso(item.created?.time),
      parent: typeof item.parentComment === 'string' ? item.parentComment : null,
    })).filter(item => item.urn);
  }

  // Resolve both professional facets from LinkedIn's own standardized entities, not guessed IDs.
  const audienceFacetCache = new Map();
  async function namedFacet(name, labels, urnType, signal) {
    const facet = facetUrn(name);
    if (!audienceFacetCache.has(name)) {
      const data = await get('adTargetingEntities', `q=adTargetingFacet&queryVersion=QUERY_USES_URNS&facet=${enc(facet)}&locale=(language:en,country:US)`, { signal, auth: adsAuth });
      if (!Array.isArray(data?.elements)) throw failure('linkedin_audience_unresolved');
      const resolved = labels.map(aliases => {
        const matches = data.elements.filter(item => item?.facetUrn === facet && aliases.includes(String(item.name ?? '').trim().toLowerCase()) && new RegExp('^urn:li:' + urnType + ':[0-9]{1,20}$').test(item.urn ?? ''));
        if (matches.length !== 1) throw failure('linkedin_audience_unresolved');
        return matches[0].urn;
      });
      if (new Set(resolved).size !== labels.length) throw failure('linkedin_audience_unresolved');
      audienceFacetCache.set(name, resolved);
    }
    return audienceFacetCache.get(name);
  }
  async function intelAudienceCriteria(states, signal) {
    if (!dedicated || states?.length !== 1 || states[0]?.code !== 'PA' || states[0]?.name !== 'Pennsylvania') throw failure('linkedin_audience_unresolved');
    const [locations, seniorities, functions] = await Promise.all([
      geoUrns(states, signal),
      namedFacet('seniorities', [['director'], ['vp', 'vice president'], ['cxo', 'c-suite'], ['partner'], ['owner']], 'seniority', signal),
      namedFacet('jobFunctions', [['marketing'], ['business development']], 'function', signal),
    ]);
    return { include: { and: [
      { or: { [facetUrn('locations')]: locations } },
      { or: { [facetUrn('interfaceLocales')]: ['urn:li:locale:en_US'] } },
      { or: { [facetUrn('industries')]: ['urn:li:industry:14'] } },
      { or: { [facetUrn('seniorities')]: seniorities, [facetUrn('jobFunctions')]: functions } },
    ] } };
  }
  async function countIntelAudience(criteria, signal) {
    // Rest.li targetingCriteriaV2 retains OR across different facets in a single clause.
    const and = criteria.include.and.map(clause => `(or:(${Object.entries(clause.or).map(([key, values]) => `${enc(key)}:List(${values.map(enc).join(',')})`).join(',')}))`).join(',');
    const data = await get('audienceCounts', `q=targetingCriteriaV2&targetingCriteria=(include:(and:List(${and})))`, { signal, auth: adsAuth });
    const total = data?.elements?.length === 1 ? data.elements[0]?.total : null;
    if (!Number.isSafeInteger(total) || total < 300) throw failure('linkedin_audience_too_small_or_unverified');
    return total;
  }

  // Original authorization remains ten days. A reviewed provider schedule may only
  // shorten that window; it never changes the original binding or moves its end.
  function paidVideoSchedule({ startAt, endAt, providerSchedule = null }) {
    const originalStart = Date.parse(startAt), end = Date.parse(endAt);
    if (typeof startAt !== 'string' || typeof endAt !== 'string' || !Number.isFinite(originalStart) || !Number.isFinite(end) ||
      end - originalStart !== 10 * 86_400_000 || originalStart < Date.parse('2026-12-01T05:00:00Z') || end > Date.parse('2027-01-01T05:00:00Z'))
      throw failure('linkedin_invalid_request');
    if (providerSchedule === null) return { start: originalStart, end, fields: { startAt, endAt }, amendment: null };
    const s = providerSchedule;
    const keys = ['id', 'hash', 'startAt', 'endAt', 'originalBindingHash'];
    if (!s || typeof s !== 'object' || Array.isArray(s) || Object.keys(s).length !== keys.length || keys.some(key => !Object.hasOwn(s, key)) ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(s.id ?? '') || !/^[a-f0-9]{64}$/.test(s.hash ?? '') ||
      !/^[a-f0-9]{64}$/.test(s.originalBindingHash ?? '') || s.endAt !== endAt || typeof s.startAt !== 'string' ||
      !Number.isFinite(Date.parse(s.startAt)) || new Date(Date.parse(s.startAt)).toISOString() !== s.startAt ||
      Date.parse(s.startAt) <= originalStart || Date.parse(s.startAt) >= end || end <= Date.now()) throw failure('linkedin_invalid_request');
    return { start: Date.parse(s.startAt), end, fields: { startAt: s.startAt, endAt, scheduleHash: s.hash }, amendment: Object.freeze({ ...s }) };
  }
  function paidCreateStart(schedule) {
    if (schedule.start < Date.now() + 60_000 || schedule.end <= Date.now()) throw failure('linkedin_video_start_elapsed');
  }
  const amendmentBaselineGroup = '1262446994';
  /**
   * Empty draft groups of a refused December request, by id, with the schedule they were created with. The December 2, 2026 campaign
   * request was refused (HTTP 422, no politicalIntent) one second after its group 1262996744 was accepted. The owner's reviewed campaign
   * retry deletes that group, read back as still an empty draft first, and the flight is created again from its finalized video. Once
   * deleted, and only in a status that can never serve, it is left out of the inventories that otherwise require an empty account.
   */
  const retiredDraftGroups = new Map([['1262996744', Object.freeze({ start: Date.parse('2026-12-02T04:26:00.000Z'), end: Date.parse('2026-12-12T01:38:00.000Z') })]]);
  const retiredStatuses = Object.freeze(['REMOVED', 'PENDING_DELETION', 'CANCELED', 'ARCHIVED']);
  const retiredGroup = (id, status) => retiredDraftGroups.has(String(id ?? '')) && retiredStatuses.includes(status);
  // Both account-scoped search APIs require criteria. These are ALL documented search statuses.
  // https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-campaign-groups?view=li-lms-2026-09
  // https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-campaigns?view=li-lms-2026-09
  const amendmentStatuses = Object.freeze({
    adCampaignGroups: ['ACTIVE', 'ARCHIVED', 'CANCELED', 'DRAFT', 'PAUSED', 'PENDING_DELETION', 'REMOVED'],
    adCampaigns: ['ACTIVE', 'PAUSED', 'ARCHIVED', 'COMPLETED', 'CANCELED', 'DRAFT', 'PENDING_DELETION', 'REMOVED'],
  });
  const amendmentHash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  function amendmentInventoryRow(item, resource) {
    const id = typeof item?.id === 'string' ? item.id : Number.isSafeInteger(item?.id) ? String(item.id) : null;
    const bad = [!id || !/^[1-9]\d{0,29}$/.test(id) ? 'id' : null, item?.account !== accountUrn ? 'account' : null,
      item?.test === undefined ? 'test_missing' : item?.test !== false ? 'test' : null,
      !amendmentStatuses[resource].includes(item?.status) ? 'status' : null,
      typeof item?.name !== 'string' || Buffer.byteLength(item.name) > 200 ? 'name' : null].filter(Boolean);
    if (bad.length) throw refused('linkedin_inventory_unread', 'row', { resource, fields: bad });
    return { id, account: item.account, test: false, status: item.status, name: item.name,
      runSchedule: { start: item.runSchedule?.start ?? null, end: item.runSchedule?.end ?? null },
      totalBudget: { amount: item.totalBudget?.amount ?? null, currencyCode: item.totalBudget?.currencyCode ?? null },
      dailyBudget: item.dailyBudget ?? null, budgetOptimization: item.budgetOptimization ?? null, campaignGroup: item.campaignGroup ?? null };
  }
  async function amendmentInventory(signal, { keepRetired = false } = {}) {
    const inspect = async resource => {
      const rows = [], seenIds = new Set(), seenTokens = new Set();
      let token = null;
      for (let page = 1; page <= 10; page++) {
        const query = `q=search&search=(status:(values:List(${amendmentStatuses[resource].join(',')})))&pageSize=100${token ? `&pageToken=${enc(token)}` : ''}`;
        const data = await get(`adAccounts/${account}/${resource}`, query, { signal, auth: adsAuth });
        if (!Array.isArray(data?.elements) || data.elements.length > 100 ||
          (data.metadata !== undefined && (data.metadata === null || typeof data.metadata !== 'object' || Array.isArray(data.metadata)))) throw refused('linkedin_inventory_unread', 'shape', { resource });
        const paging = data.paging;
        if (paging !== undefined && (!paging || typeof paging !== 'object' || Array.isArray(paging) ||
          (paging.links !== undefined && (!Array.isArray(paging.links) || paging.links.some(link => !link || typeof link.rel !== 'string' || link.rel === 'next'))) ||
          ['start', 'count', 'total'].some(key => paging[key] !== undefined && (!Number.isSafeInteger(paging[key]) || paging[key] < 0))))
          throw refused('linkedin_inventory_unread', 'paging', { resource });
        for (const item of data.elements) {
          const row = amendmentInventoryRow(item, resource);
          if (seenIds.has(row.id)) throw refused('linkedin_inventory_unread', 'duplicate', { resource });
          seenIds.add(row.id); rows.push(row);
        }
        const next = data.metadata?.nextPageToken;
        if (next === undefined || next === null) {
          if (paging?.total !== undefined && paging.total > rows.length) throw refused('linkedin_inventory_unread', 'total', { resource });
          const kept = keepRetired || resource !== 'adCampaignGroups' ? rows : rows.filter(row => !retiredGroup(row.id, row.status));
          return { rows: kept.sort((a, b) => a.id.localeCompare(b.id)), pages: page };
        }
        if (typeof next !== 'string' || !next.length || next.length > 4096 || seenTokens.has(next)) throw refused('linkedin_inventory_unread', 'token', { resource });
        seenTokens.add(next); token = next;
      }
      throw refused('linkedin_inventory_unread', 'pages', { resource });
    };
    const [groups, campaigns] = await Promise.all([inspect('adCampaignGroups'), inspect('adCampaigns')]);
    return { groups, campaigns };
  }
  function amendmentInventoryClear(inventory, groupId = null, campaignId = null) {
    const baseline = inventory.groups.rows.find(row => row.id === amendmentBaselineGroup);
    return baseline?.status === 'ACTIVE' && baseline.name !== 'CareMetric Intel 2026-12 video' &&
      inventory.groups.rows.length === (groupId === null ? 1 : 2) &&
      inventory.groups.rows.every(row => row.id === amendmentBaselineGroup || (row.id === groupId && ['DRAFT', 'ACTIVE'].includes(row.status))) &&
      inventory.campaigns.rows.length === (campaignId === null ? 0 : 1) &&
      inventory.campaigns.rows.every(row => row.id === campaignId && row.campaignGroup === `urn:li:sponsoredCampaignGroup:${groupId}` && ['DRAFT', 'ACTIVE'].includes(row.status));
  }
  const accountFacts = status => ({ accountStatus: status?.status, accountType: status?.type, holds: status?.holds, currency: status?.currency,
    test: status?.test, accountMatches: status?.accountMatches, organizationMatches: status?.organizationMatches });
  const tokenFacts = scopes => ({ verified: scopes?.verified, active: scopes?.active, canWrite: scopes?.canWrite, canReport: scopes?.canReport, tokenReason: scopes?.reason });
  const inventoryFacts = (inventory, groupId = null) => {
    const baseline = inventory.groups.rows.find(row => row.id === amendmentBaselineGroup);
    const target = groupId === null ? undefined : inventory.groups.rows.find(row => row.id === String(groupId));
    return { groups: inventory.groups.rows.length, campaigns: inventory.campaigns.rows.length,
      baseline: baseline?.status ?? 'missing', baselineRenamed: baseline?.name === 'CareMetric Intel 2026-12 video',
      ...(groupId === null ? {} : { target: target?.status ?? 'missing' }),
      groupStatuses: inventory.groups.rows.filter(row => row.id !== amendmentBaselineGroup && row.id !== String(groupId)).map(row => row.status),
      campaignStatuses: inventory.campaigns.rows.map(row => row.status) };
  };
  async function inspectPaidStartAmendment({ expectedPaidIdentity, states, originalStartAt, endAt, videoId }, { signal } = {}) {
    needAds();
    paidVideoSchedule({ startAt: originalStartAt, endAt });
    const startedAt = Date.now();
    if (!dedicated || expectedPaidIdentity !== paidIdentity || expectedPaidIdentity !== '561614589:147049306' || apiVersion !== '202609') throw failure('linkedin_identity_changed');
    if (!(Date.parse(endAt) > Date.now()) || !Array.isArray(states) || states.length !== 1 || states[0]?.code !== 'PA' || states[0]?.name !== 'Pennsylvania' || !linkedinVideo(videoId))
      throw failure('linkedin_invalid_request');
    const [status, access, scopes, media] = await Promise.all([
      client.adAccountStatus({ signal }), paidVideoAccountAccess({ expectedPaidIdentity, signal }), client.adTokenStatus({ signal }), readPaidVideo(videoId, { expectedPaidIdentity, signal }),
    ]);
    if (status.ready !== true || status.type !== 'BUSINESS' || status.accountMatches !== true || status.organizationMatches !== true)
      throw refused('linkedin_account_not_ready', 'account_not_ready', accountFacts(status));
    if (access.verified !== true) throw refused('linkedin_account_role', 'role');
    if (scopes.verified !== true || scopes.active !== true || scopes.canWrite !== true || scopes.canReport !== true)
      throw refused('linkedin_scopes_unverified', 'scopes', tokenFacts(scopes));
    if (media.ready !== true || media.failed === true) throw refused('linkedin_invalid_video', 'video', { videoReady: media.ready === true, videoFailed: media.failed === true });
    const inventory = await amendmentInventory(signal);
    if (!amendmentInventoryClear(inventory)) throw refused('linkedin_video_inventory_conflict', 'inventory', inventoryFacts(inventory));
    const baseline = amendmentInventoryRow(await get(`adAccounts/${account}/adCampaignGroups/${amendmentBaselineGroup}`, '', { signal, auth: adsAuth }), 'adCampaignGroups');
    if (amendmentHash(baseline) !== amendmentHash(inventory.groups.rows[0])) throw refused('linkedin_inventory_unread', 'baseline_changed');
    if (Date.now() - startedAt > 30_000) throw refused('linkedin_inventory_unread', 'slow');
    return Object.freeze({ verified: true, identity: expectedPaidIdentity, accountType: 'BUSINESS', videoId, videoAvailable: true,
      baselineGroupId: amendmentBaselineGroup, inventoryScope: 'all-documented-statuses-v1', complete: true,
      groupCount: 1, campaignCount: 0, groupPages: inventory.groups.pages, campaignPages: inventory.campaigns.pages,
      checkedAt: new Date().toISOString(), inventorySha256: amendmentHash({ groups: inventory.groups.rows, campaigns: inventory.campaigns.rows }) });
  }
  /**
   * The owner's reviewed campaign retry, before a new schedule is proposed: delete the empty draft group the refused December campaign
   * request left behind. It is deleted only while every read shows it is that same empty draft (no campaign anywhere on the account, the
   * baseline group unchanged, nothing else); one already gone or retired is left as it is. DELETE is LinkedIn's documented way to remove a
   * DRAFT campaign group (create-and-manage-campaign-groups, li-lms-2026-09). Nothing is created here.
   */
  async function retireRefusedPaidGroup({ expectedPaidIdentity, groupId }, { signal } = {}) {
    needAds();
    if (!dedicated || expectedPaidIdentity !== paidIdentity || expectedPaidIdentity !== '561614589:147049306' || apiVersion !== '202609') throw refused('linkedin_identity_changed', 'identity');
    const retired = retiredDraftGroups.get(String(groupId ?? ''));
    if (!retired) throw refused('linkedin_invalid_request', 'input');
    const [status, access, scopes] = await Promise.all([
      client.adAccountStatus({ signal }), paidVideoAccountAccess({ expectedPaidIdentity, signal }), client.adTokenStatus({ signal }),
    ]);
    if (status.ready !== true || status.type !== 'BUSINESS' || status.accountMatches !== true || status.organizationMatches !== true)
      throw refused('linkedin_account_not_ready', 'account_not_ready', accountFacts(status));
    if (access.verified !== true) throw refused('linkedin_account_role', 'role');
    if (scopes.verified !== true || scopes.active !== true || scopes.canWrite !== true) throw refused('linkedin_scopes_unverified', 'scopes', tokenFacts(scopes));
    const read = async () => {
      const inventory = await amendmentInventory(signal, { keepRetired: true });
      const baseline = inventory.groups.rows.find(row => row.id === amendmentBaselineGroup);
      const check = baseline?.status !== 'ACTIVE' || baseline.name === 'CareMetric Intel 2026-12 video' ? 'baseline'
        : inventory.campaigns.rows.length !== 0 ? 'campaigns'
          : inventory.groups.rows.some(row => row.id !== amendmentBaselineGroup && row.id !== String(groupId)) ? 'other_groups' : null;
      if (check) throw refused('linkedin_video_inventory_conflict', check, inventoryFacts(inventory, groupId));
      return inventory.groups.rows.find(row => row.id === String(groupId)) ?? null;
    };
    const group = await read();
    if (!group || retiredStatuses.includes(group.status)) return { retired: true, deleted: false, groupId: String(groupId) };
    if (group.status !== 'DRAFT') throw refused('linkedin_video_inventory_conflict', 'group_status', { target: group.status });
    const fields = [group.name !== 'CareMetric Intel 2026-12 video' ? 'name' : null, group.runSchedule.start !== retired.start ? 'start' : null,
      group.runSchedule.end !== retired.end ? 'end' : null, group.totalBudget.currencyCode !== 'USD' ? 'currency' : null,
      Number(group.totalBudget.amount) !== 100 ? 'amount' : null, group.budgetOptimization != null ? 'optimization' : null].filter(Boolean);
    if (fields.length) throw refused('linkedin_video_inventory_conflict', 'group_fields', { fields });
    await call('DELETE', `adAccounts/${account}/adCampaignGroups/${String(groupId)}`, { signal, auth: adsAuth, allowAuthRefresh: false });
    const after = await read();
    if (after && !retiredStatuses.includes(after.status)) throw refused('linkedin_unconfirmed', 'still_listed', { target: after.status });
    return { retired: true, deleted: true, groupId: String(groupId) };
  }
  const client = {
    configured,
    tier: development ? 'development' : 'standard',
    ids: { organization, account, ...(dedicated ? { paidOrganization } : {}) },
    prepareVideo, readVideo, publishVideo, preparePaidVideo, readPaidVideo, paidVideoAccountAccess, inspectPaidStartAmendment, retireRefusedPaidGroup,

    /** Read-only setup check; publishing and ad changes retain their normal approval path. */
    async checkConnection({ signal, includeAds = true } = {}) {
      if (!configured.page) throw failure('linkedin_not_configured');
      await get('posts', `author=${enc(org)}&q=author&count=1&sortBy=LAST_MODIFIED`, { signal });
      if (includeAds && configured.ads) await get(`adAccounts/${account}`, '', { signal, auth: adsAuth });
    },

    /**
     * The role on this ad account of the person whose token the ads connection uses (review 2026-11-19: November's campaign creation was
     * refused for permission, and nothing in the Hub could say which role the token held). Read only: LinkedIn's "find ad accounts by
     * authenticated user". `{ role, canCreateCampaigns }`, role null when that person has no role on this account. It does not show
     * whether the token carries rw_ads; LinkedIn reports that only when a write is refused.
     */
    async adAccountRole({ signal } = {}) {
      needAds();
      const data = await get('adAccountUsers', 'q=authenticatedUser', { signal, auth: adsAuth });
      const mine = elements(data).find(item => item?.account === accountUrn);
      const role = typeof mine?.role === 'string' && Object.hasOwn(adAccountRoles, mine.role) ? mine.role : null;
      return { role, canCreateCampaigns: campaignRoles.includes(role) };
    },

    async verifyIntelAudience({ states }, { signal } = {}) {
      needAds();
      const criteria = await intelAudienceCriteria(states, signal);
      return { audience: intelExecutiveMarketingAudience, total: await countIntelAudience(criteria, signal) };
    },

    /** Account status and serving holds are independent of OAuth scope and the account user's role. */
    async adAccountStatus({ signal } = {}) {
      needAds();
      const data = await get(`adAccounts/${account}`, '', { signal, auth: adsAuth });
      const allowed = ['RUNNABLE', 'STOPPED', 'BILLING_HOLD', 'ACCOUNT_TOTAL_BUDGET_HOLD', 'ACCOUNT_END_DATE_HOLD', 'RESTRICTED_HOLD', 'INTERNAL_HOLD'];
      const holds = Array.isArray(data?.servingStatuses) ? data.servingStatuses.map(value => allowed.includes(value) ? value : 'UNKNOWN').slice(0, 10) : [];
      const status = ['ACTIVE', 'CANCELED', 'DRAFT', 'PENDING_DELETION', 'REMOVED'].includes(data?.status) ? data.status : null;
      const type = ['BUSINESS', 'ENTERPRISE'].includes(data?.type) ? data.type : null;
      const currency = typeof data?.currency === 'string' && /^[A-Z]{3}$/.test(data.currency) ? data.currency : null;
      const accountMatches = String(data?.id ?? '') === account;
      const organizationMatches = data?.reference === paidOrg;
      return { status, type, holds, currency, test: data?.test === true, accountMatches,
        ...(dedicated ? { accountId: account, organizationId: paidOrganization, organizationMatches } : {}),
        ready: accountMatches && (!dedicated || organizationMatches) && status === 'ACTIVE' && currency === 'USD' && data?.test === false && holds.length === 1 && holds[0] === 'RUNNABLE' };
    },

    /** Read every relevant provider page before the one-time December flight. An unread or truncated inventory is not clearance. */
    async decemberFlightInventory({ signal, allowedCampaignGroupId = null, allowedCampaignId = null } = {}) {
      needAds();
      if ((allowedCampaignGroupId !== null && !numeric(String(allowedCampaignGroupId))) ||
        (allowedCampaignId !== null && !numeric(String(allowedCampaignId)))) throw failure('linkedin_invalid_request');
      const from = Date.parse('2026-12-01T05:00:00Z');
      const until = Date.parse('2027-01-01T05:00:00Z');
      const inspect = async (resource, groups) => {
        let token = null, blockers = 0, checked = 0;
        const seen = new Set();
        for (let page = 0; page < 10; page++) {
          const data = await get(`adAccounts/${account}/${resource}`, `q=search&search=(status:(values:List(ACTIVE,DRAFT,PAUSED,ARCHIVED,CANCELED)))&pageSize=100${token ? `&pageToken=${enc(token)}` : ''}`, { signal, auth: adsAuth });
          if (!Array.isArray(data?.elements)) throw failure('linkedin_inventory_unread');
          for (const item of data.elements) {
            if (item?.test === true) continue;
            checked++;
            // Recovery/activation may exclude only its already recorded objects; their complete
            // identity, budget, dates and audience are independently read back before any write.
            const allowed = groups ? allowedCampaignGroupId : allowedCampaignId;
            if (allowed !== null && String(item?.id ?? '') === String(allowed)) continue;
            // A deleted, reviewed empty draft group of the refused December request can never serve.
            if (groups && retiredGroup(item?.id, item?.status)) continue;
            const start = item?.runSchedule?.start;
            const end = item?.runSchedule?.end;
            const name = typeof item?.name === 'string' ? item.name : '';
            const active = ['ACTIVE', 'PAUSED'].includes(item?.status);
            // LinkedIn provides a default group; an active group is not a campaign. A draft group may be a partial prior create.
            if (!['ACTIVE','DRAFT','PAUSED','ARCHIVED','CANCELED'].includes(item?.status) || item.status === 'DRAFT' || /2026-12/.test(name) ||
                (!groups && active && (!Number.isFinite(start) || (start < until && (!Number.isFinite(end) || end >= from))))) blockers++;
          }
          token = data?.metadata?.nextPageToken;
          if (!token) return { checked, blockers };
          if (typeof token !== 'string' || token.length > 4096 || seen.has(token)) throw failure('linkedin_inventory_unread');
          seen.add(token);
        }
        throw failure('linkedin_inventory_unread');
      };
      try {
        const [groups, campaigns] = await Promise.all([inspect('adCampaignGroups', true), inspect('adCampaigns', false)]);
        return { clear: groups.blockers === 0 && campaigns.blockers === 0, groups, campaigns };
      } catch (error) {
        if (signal?.aborted) signal.throwIfAborted();
        return { clear: false, code: /^linkedin_[a-z_]{1,40}$/.test(error?.code ?? '') ? error.code : 'linkedin_inventory_unread' };
      }
    },

    /** A bounded, read-only readiness receipt, usable in background jobs as well as Settings. */
    async advertisingReadiness({ signal } = {}) {
      if (!configured.ads || !paidOrg) return { ready: false, code: 'linkedin_not_configured' };
      const checked = await Promise.allSettled([client.adAccountStatus({ signal }), client.adAccountRole({ signal }), client.adTokenStatus({ signal })]);
      if (signal?.aborted) signal.throwIfAborted();
      const summary = checked.map(item => item.status === 'fulfilled' ? item.value : { code: /^linkedin_[a-z_]{1,40}$/.test(item.reason?.code ?? '') ? item.reason.code : 'linkedin_unavailable' });
      const [accountStatus, role, scopes] = summary;
      const code = accountStatus.code || role.code || scopes.code || (!accountStatus.ready ? 'linkedin_account_not_ready' : !role.canCreateCampaigns ? 'linkedin_account_role' : !scopes.verified ? 'linkedin_scopes_unverified' : !scopes.active ? 'linkedin_token_invalid' : !scopes.canWrite || !scopes.canReport ? 'linkedin_missing_scopes' : null);
      const inventory = code === null ? await client.decemberFlightInventory({ signal }) : null;
      return { ready: code === null, code, account: accountStatus, role, scopes, inventory };
    },

    /** OAuth token introspection is read-only; never return a token, secret, or raw provider response. */
    async adTokenStatus({ signal, retried = false } = {}) {
      needAds();
      if (!adsAuth.id || !adsAuth.secret) return { verified: false, reason: 'app_credentials_missing' };
      if (!adsAuth.current && !(await renew(adsAuth, signal))) throw failure('linkedin_token_invalid');
      const usedToken = adsAuth.current;
      let response;
      try {
        response = await fetchImpl('https://www.linkedin.com/oauth/v2/introspectToken', {
          method: 'POST', redirect: 'error',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
          body: new URLSearchParams({ token: usedToken, client_id: adsAuth.id, client_secret: adsAuth.secret }).toString(),
          signal: timeout(signal),
        });
      } catch { return { verified: false, reason: 'introspection_unavailable' }; }
      let data;
      try { data = JSON.parse(await bounded(response)); } catch { return { verified: false, reason: 'introspection_unavailable' }; }
      if (!response.ok || typeof data?.active !== 'boolean') return { verified: false, reason: 'introspection_unavailable' };
      if (!data.active || (data.client_id && data.client_id !== adsAuth.id)) {
        if (!retried && await renew(adsAuth, signal, usedToken)) return client.adTokenStatus({ signal, retried: true });
        return { verified: true, active: false, canWrite: false, canReport: false };
      }
      const scopes = typeof data.scope === 'string' ? data.scope.split(/[,\s]+/) : [];
      return { verified: true, active: true, canWrite: scopes.includes('rw_ads'), canReport: scopes.includes('r_ads_reporting') };
    },

    async recentPosts({ signal } = {}) {
      if (!configured.page) return [];
      const all = await pagePosts(signal);
      if (!all.length) return [];
      // The Development tier refuses batch reads, so there each post's engagement is its own read.
      const posts = development ? all.slice(0, developmentLimits.engagementPosts) : all;
      let results = {};
      if (development) for (const post of posts) results[post.id] = await get(`socialMetadata/${enc(post.id)}`, '', { signal });
      else results = (await get('socialMetadata', `ids=List(${posts.map(post => enc(post.id)).join(',')})`, { signal }))?.results ?? {};
      return posts.map(post => {
        const social = results[post.id] ?? {};
        const reactions = Object.values(social.reactionSummaries ?? {}).reduce((sum, entry) => sum + Number(entry?.count ?? 0), 0);
        return { platform: 'linkedin', id: post.id, text: String(post.commentary ?? ''), at: iso(post.publishedAt ?? post.createdAt), url: postUrl(post.id),
          reactions, comments: Number(social.commentSummary?.count ?? 0), shares: 0 };
      });
    },

    /** New top-level comments by other people on the Page's recent posts: URNs, where and when only. */
    async recentInbox({ signal, now = new Date(), hours = 48 } = {}) {
      if (!configured.page) return [];
      const since = now.getTime() - hours * 3_600_000;
      const items = [];
      for (const post of (await pagePosts(signal)).slice(0, development ? developmentLimits.inboxPosts : 10)) {
        for (const comment of await comments(post.id, signal)) {
          if (comment.actor === org || comment.parent || (Date.parse(comment.at ?? '') || 0) < since) continue;
          items.push({ platform: 'linkedin', kind: 'comment', id: comment.urn, parentId: post.id, url: postUrl(post.id), at: comment.at });
        }
      }
      return items;
    },

    /** One comment, read now: its text, and whether the Page already answered it. */
    async readItem(item, { signal } = {}) {
      if (!linkedinPost(item.parentId) || !linkedinComment(item.id)) return { gone: true };
      const found = (await comments(item.parentId, signal)).find(comment => comment.urn === item.id);
      if (!found) return { gone: true };
      // Replies to a comment are comments on the comment.
      const replies = await get(`socialActions/${enc(item.id)}/comments`, 'count=50', { signal });
      return { text: found.text, fromPage: found.actor === org, answered: elements(replies).some(reply => String(reply.actor ?? '') === org), history: [] };
    },

    /** A Page post: the text, and the link as a card with the image as its thumbnail (or the image alone without a link). */
    async publishPost({ message, link = null, linkTitle = null, imageUrl = null }, { signal } = {}) {
      needPage();
      const image = imageUrl ? await uploadImage(imageUrl, pageAuth, signal) : null;
      const content = link ? { article: { source: link, title: String(linkTitle ?? 'CareMetric').slice(0, 200), ...(image ? { thumbnail: image } : {}) } }
        : image ? { media: { id: image } } : null;
      const result = await call('POST', 'posts', { signal, body: {
        author: org, commentary: littleText(message), visibility: 'PUBLIC',
        distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
        lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false,
        ...(content ? { content } : {}),
      } });
      if (!linkedinPost(result.id)) throw failure('linkedin_unconfirmed');
      return { id: result.id, image: Boolean(image) };
    },

    /** The founder's member URN, from the OpenID userinfo the token's own profile answers (read once). */
    member: ({ signal, fresh } = {}) => memberOf(signal, fresh),

    /**
     * A post on the founder's own profile, published only after the owner approved its exact words. LinkedIn does not build a link
     * preview for a post made through its API, so a link is an article card (its image uploaded as the founder's own thumbnail).
     */
    async publishMemberPost({ message, link = null, linkTitle = null, imageUrl = null }, { signal } = {}) {
      const author = await memberOf(signal);
      if (link !== null) {
        let destination;
        try { destination = new URL(link); } catch { throw failure('linkedin_invalid_request'); }
        if (destination.protocol !== 'https:' || destination.username || destination.password) throw failure('linkedin_invalid_request');
      }
      const image = imageUrl ? await uploadImage(imageUrl, memberAuth, signal, author) : null;
      const content = link ? { article: { source: link, title: String(linkTitle ?? 'CareMetric').slice(0, 200), ...(image ? { thumbnail: image } : {}) } }
        : image ? { media: { id: image } } : null;
      const result = await call('POST', 'posts', { signal, auth: memberAuth, body: {
        author, commentary: littleText(message), visibility: 'PUBLIC',
        distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
        lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false,
        ...(content ? { content } : {}),
      } });
      if (!linkedinPost(result.id)) throw failure('linkedin_unconfirmed');
      return { id: result.id, image: Boolean(image) };
    },

    /** A reply nested under the comment: posted on the comment, naming what the comment is on and the comment as its parent. */
    async reply({ id, parentId, message }, { signal } = {}) {
      needPage();
      const parts = commentParts(id);
      if (!linkedinPost(parentId) || !parts) throw failure('linkedin_invalid_request');
      const result = await call('POST', `socialActions/${enc(id)}/comments`, { signal, body: { actor: org, object: parts.object, parentComment: id, message: { text: message } } });
      if (!linkedinComment(result.id) && !numeric(result.id)) throw failure('linkedin_unconfirmed');
      return { id: result.id };
    },

    /** Deletes another member's comment on the Page's post (LinkedIn has no "hide"). */
    async remove({ id, parentId }, { signal } = {}) {
      needPage();
      const parts = commentParts(id);
      if (!linkedinPost(parentId) || !parts) throw failure('linkedin_invalid_request');
      await call('DELETE', `socialActions/${enc(parts.object)}/comments/${parts.id}`, { signal, query: `actor=${enc(org)}` });
      return { deleted: true };
    },

    /** Account-wide totals for exact provider-calendar dates. No campaign status filter. */
    async paidCoverage(since, until, signal) {
      needAds();
      const start = dateParam(new Date(since+'T00:00Z')), end = dateParam(new Date(until+'T00:00Z'));
      const [info,data] = await Promise.all([get(`adAccounts/${account}`,'',{signal,auth:adsAuth}),
        get('adAnalytics',`q=analytics&pivot=ACCOUNT&timeGranularity=DAILY&dateRange=(start:${start},end:${end})&accounts=List(${enc(accountUrn)})&fields=dateRange,costInLocalCurrency,impressions,clicks,externalWebsiteConversions,pivotValues`,{signal,auth:adsAuth})]);
      if (!/^[A-Z]{3}$/.test(info.currency) || !Array.isArray(data.elements)) throw failure('linkedin_response_invalid');
      return data.elements.map(row => {
        const start = row.dateRange?.start;
        const day = [start?.year,String(start?.month).padStart(2,'0'),String(start?.day).padStart(2,'0')].join('-');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < since || day > until || !row.pivotValues?.includes(accountUrn)) throw failure('linkedin_response_invalid');
        return [day,info.currency,Number(row.costInLocalCurrency),row.impressions,row.clicks,row.externalWebsiteConversions ?? null];
      });
    },
    async publishedVideos(start, end, signal) {
      return client.publishedContent(start,end,signal,true);
    },
    async publishedContent(start, end, signal, videoOnly = false) {
      needPage();
      const rows = [], seen = new Set();
      let readError;
      for (let offset=0; offset<500; offset+=50) {
        const data = await get('posts', `author=${enc(org)}&q=author&count=50&start=${offset}&sortBy=LAST_MODIFIED`, {signal});
        if (!Array.isArray(data.elements)) throw failure('linkedin_response_invalid');
        for (const post of data.elements) {
          if (post.lastModifiedAt > 0 && post.lastModifiedAt < start) return {rows,readError};
          if (post.adContext || post.lifecycleState !== 'PUBLISHED' || !linkedinPost(post.id)) continue;
          const media = post.content?.media?.id;
          if (videoOnly && !linkedinVideo(media)) continue;
          const published = Number(post.publishedAt);
          if (!Number.isSafeInteger(published) || published <= 0 || post.author !== org) throw failure('linkedin_response_invalid');
          if (published < start || published >= end || seen.has(post.id)) continue;
          seen.add(post.id);
          const at = new Date(published).toISOString();
          const mediaId = /^urn:li:(?:video|image|document|digitalmediaAsset):[A-Za-z0-9_-]+$/.test(media ?? '') ? media : null;
          const row = videoOnly ? [post.id,media,at,null] : [post.id,mediaId,at,null,null];
          rows.push(row);
          try {
            if (videoOnly) {
              const report = await get('videoAnalytics', `q=entity&entity=${enc(post.id)}&type=VIDEO_VIEW&aggregation=ALL`, {signal});
              if (!Array.isArray(report.elements) || report.elements.length > 1) throw failure('linkedin_response_invalid');
              row[3] = report.elements[0]?.value ?? null;
            } else {
              const summary = await get('socialMetadata/' + enc(post.id), '', {signal});
              const counts = summary.reactionSummaries && Object.values(summary.reactionSummaries).map(value => value?.count);
              const comments = summary.commentSummary?.count;
              if (counts?.some(n => !Number.isSafeInteger(n) || n < 0) ||
                  (comments != null && (!Number.isSafeInteger(comments) || comments < 0))) throw failure('linkedin_response_invalid');
              row[3] = counts ? counts.reduce((sum,n) => sum + n, 0) : null;
              row[4] = comments ?? null;
            }
          } catch (error) {
            readError ??= error;
            if (signal?.aborted || error?.code === 'linkedin_rate_limited') return {rows,readError};
          }
        }
        if (data.elements.length < 50) return {rows,readError};
      }
      throw failure('linkedin_response_invalid');
    },
    async campaignPerformance(since, until, signal) {
      needAds();
      const start = dateParam(new Date(since + 'T00:00Z')), end = dateParam(new Date(until + 'T00:00Z'));
      const fields = 'pivotValues,costInLocalCurrency,impressions,clicks,landingPageClicks,externalWebsiteConversions,oneClickLeads';
      const [info,data] = await Promise.all([get('adAccounts/' + account,'',{signal,auth:adsAuth}),
        get('adAnalytics',`q=analytics&pivot=CAMPAIGN&timeGranularity=ALL&dateRange=(start:${start},end:${end})&accounts=List(${enc(accountUrn)})&fields=${fields}`,{signal,auth:adsAuth})]);
      if (!/^[A-Z]{3}$/.test(info.currency) || !Array.isArray(data.elements) || data.paging?.links?.some(link=>link.rel==='next'))
        throw failure('linkedin_response_invalid');
      return data.elements.map(row => {
        const id = /^urn:li:sponsoredCampaign:(\d+)$/.exec(row.pivotValues?.[0])?.[1];
        if (!id) throw failure('linkedin_response_invalid');
        const metrics = [row.costInLocalCurrency,row.impressions,row.clicks,row.landingPageClicks,row.externalWebsiteConversions,row.oneClickLeads]
          .map(value => {
            if (value == null || value === '') return null;
            if (!/^\d+(?:\.\d+)?$/.test(String(value)) || !Number.isFinite(Number(value))) throw failure('linkedin_response_invalid');
            return Number(value);
          });
        return [id,info.currency,...metrics];
      });
    },
    async pageStatistics(start, end, signal, reportingToken, measure = 'traffic') {
      if (!org || !reportingToken) needPage();
      const query = `q=organizationalEntity&organizationalEntity=${enc(org)}&timeIntervals=(timeRange:(start:${start},end:${end}),timeGranularityType:DAY)`;
      const auth = reportingToken ? credential(reportingToken, '', '', '') : pageAuth;
      const followers = measure === 'followers';
      const data = await get(followers ? 'organizationalEntityFollowerStatistics' : 'organizationalEntityShareStatistics', query, { signal, auth });
      if (!Array.isArray(data.elements) || data.paging?.links?.some(link => link.rel === 'next')) throw failure('linkedin_response_invalid');
      return data.elements.map(row => {
        const timestamp = Number(row.timeRange?.start);
        if (row.organizationalEntity !== org || !Number.isSafeInteger(timestamp) || timestamp < start || timestamp >= end)
          throw failure('linkedin_response_invalid');
        const stats = row.totalShareStatistics;
        const measures = followers ? [row.followerGains?.organicFollowerGain,row.followerGains?.paidFollowerGain] :
          measure === 'engagement' ? [stats?.impressionCount,stats?.clickCount,stats?.likeCount,stats?.commentCount,stats?.shareCount] :
          [stats?.impressionCount,stats?.clickCount];
        const counts = measures.map((value,index) => {
          if (value == null || value === '') return null;
          // LinkedIn counts an unlike on a previously sponsored share against organic likes.
          const integer = measure === 'engagement' && index === 2 ? /^-?\d+$/ : /^\d+$/;
          if (!integer.test(String(value)) || !Number.isSafeInteger(Number(value))) throw failure('linkedin_response_invalid');
          return Number(value);
        });
        return [new Date(timestamp).toISOString().slice(0,10), ...counts];
      }).sort((a,b) => a[0].localeCompare(b[0]));
    },
    async analyticsReport({ since, until }, { signal } = {}) {
      needAds();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !/^\d{4}-\d{2}-\d{2}$/.test(until) || since > until) throw failure('linkedin_invalid_request');
      const start = dateParam(new Date(since + 'T00:00:00Z')), end = dateParam(new Date(until + 'T00:00:00Z'));
      const [accountInfo, report] = await Promise.all([
        get(`adAccounts/${account}`, '', { signal, auth: adsAuth }),
        get('adAnalytics', `q=analytics&pivot=ACCOUNT&timeGranularity=ALL&dateRange=(start:${start},end:${end})&accounts=List(${enc(accountUrn)})&fields=costInLocalCurrency,impressions,clicks,pivotValues`, { signal, auth: adsAuth }),
      ]);
      if (!/^[A-Z]{3}$/.test(accountInfo?.currency ?? '') || !Array.isArray(report?.elements) || report.elements.length > 1
        || report.paging?.links?.some(link => link.rel === 'next')) throw failure('linkedin_response_invalid');
      const row = report.elements[0];
      if (!row) return { currency: accountInfo.currency, spendCents: 0, impressions: 0, clicks: 0 };
      const values = [row.costInLocalCurrency, row.impressions, row.clicks];
      if (values.some(v => !['string', 'number'].includes(typeof v) || String(v).trim() === '' || !Number.isFinite(Number(v)) || Number(v) < 0)) throw failure('linkedin_response_invalid');
      return { currency: accountInfo.currency, spendCents: Math.round(Number(values[0]) * 100), impressions: Number(values[1]), clicks: Number(values[2]) };
    },

    /** The ad account as the daily review needs it: campaigns as ad sets, creatives as ads with their copy, two weeks of analytics. */
    async adsOverview({ signal, now = new Date(), requireComplete = false } = {}) {
      needAds();
      const until = new Date(now.getTime() - 86_400_000);
      const windows = [[new Date(until.getTime() - 6 * 86_400_000), until], [new Date(until.getTime() - 13 * 86_400_000), new Date(until.getTime() - 7 * 86_400_000)]];
      const fields = 'impressions,clicks,landingPageClicks,costInLocalCurrency,externalWebsiteConversions,oneClickLeads,approximateMemberReach,pivotValues';
      const analytics = ([start, end]) => get('adAnalytics', `q=analytics&pivot=CREATIVE&timeGranularity=ALL&dateRange=(start:${dateParam(start)},end:${dateParam(end)})&accounts=List(${enc(accountUrn)})&fields=${fields}`, { signal, auth: adsAuth });
      const [campaigns, creatives, current, previous] = await Promise.all([
        get(`adAccounts/${account}/adCampaigns`, 'q=search&search=(status:(values:List(ACTIVE,PAUSED)))&pageSize=100', { signal, auth: adsAuth }),
        get(`adAccounts/${account}/creatives`, 'q=criteria&pageSize=100', { signal, auth: adsAuth, headers: { 'X-RestLi-Method': 'FINDER' } }),
        analytics(windows[0]), analytics(windows[1]),
      ]);
      if (requireComplete && [creatives,current].some(data => !Array.isArray(data?.elements) || data.metadata?.nextPageToken || data.paging?.links?.some(link => link.rel === 'next') || data.paging?.total > data.elements.length)) throw failure('linkedin_response_invalid');
      const delivered = new Set(elements(current).filter(row => Number(row.impressions) > 0).map(row => row.pivotValues?.[0]));
      const ads = [];
      for (const creative of elements(creatives)) {
        const id = bareId(creative.id, /^urn:li:sponsoredCreative:/);
        const campaign = bareId(creative.campaign, /^urn:li:sponsoredCampaign:/);
        if (!id || !campaign) continue;
        const active = creative.intendedStatus === 'ACTIVE';
        let copy = { message: '', headline: '', description: '', link: null };
        let image = null;
        // A video ad's landing page is the post's contentLandingPage, not an article (#368). It is kept apart from `copy.link`, which the
        // daily ad review acts on, so the review still leaves video ads alone; only the Creative Director's results read it.
        let landingPage = null;
        // LinkedIn 202610+ may return the video ad's post under content.videoAd; two different references are read as none.
        const legacyReference = creative.content?.reference;
        const videoReference = creative.content?.videoAd?.reference;
        const reference = legacyReference != null && videoReference != null && legacyReference !== videoReference ? null : linkedinPost(videoReference ?? legacyReference);
        // The daily ad review reads up to 20 active ads. Reporting follows every creative with actual delivery in the window.
        const readPost = requireComplete ? delivered.has(`urn:li:sponsoredCreative:${id}`) : active && ads.filter(ad => ad.active).length < 20;
        if (reference && readPost) {
          try {
            const post = await get(`posts/${enc(reference)}`, '', { signal, auth: adsAuth });
            const article = post?.content?.article ?? {};
            copy = { message: String(post?.commentary ?? ''), headline: String(article.title ?? ''), description: String(article.description ?? ''), link: typeof article.source === 'string' ? article.source : null };
            image = imageUrn(article.thumbnail);
            landingPage = copy.link ?? (typeof post?.contentLandingPage === 'string' ? post.contentLandingPage : null);
          } catch (error) {
            // A deleted post can be absent, but a refused or interrupted read is not a healthy ad-account snapshot. Let the daily
            // review report access failures (and retry transient reads) instead of caching empty copy as a non-product ad all day.
            if (signal?.aborted || error?.transient || ['linkedin_token_invalid', 'linkedin_permission', 'linkedin_not_configured'].includes(error?.code)) throw error;
          }
        }
        ads.push({ id, name: String(creative.name ?? `Creative ${id}`), adsetId: campaign, active, createdAt: iso(creative.createdAt), imageHash: image, copy, landingPage });
      }
      const insight = row => {
        const reach = Number(row.approximateMemberReach ?? 0);
        const impressions = Number(row.impressions ?? 0);
        return { adId: bareId(row.pivotValues?.[0], /^urn:li:sponsoredCreative:/) ?? '', impressions,
          clicks: Number(row.landingPageClicks ?? row.clicks ?? 0), spendCents: money(row.costInLocalCurrency),
          frequency: reach > 0 ? impressions / reach : 0, results: Number(row.oneClickLeads ?? 0) + Number(row.externalWebsiteConversions ?? 0) };
      };
      return {
        adsets: elements(campaigns).map(item => ({ id: String(item.id ?? ''), name: String(item.name ?? ''), active: item.status === 'ACTIVE',
          dailyBudget: item.dailyBudget?.amount ? money(item.dailyBudget.amount) : null, currency: item.dailyBudget?.currencyCode ?? 'USD', objective: item.objectiveType ?? null, campaign: String(item.name ?? '') }))
          .filter(item => numeric(item.id)),
        ads, current: elements(current).map(insight).filter(row => row.adId), previous: elements(previous).map(insight).filter(row => row.adId),
      };
    },

    async pauseAd(creativeId, { signal } = {}) {
      needAds();
      const id = campaignId(creativeId);
      await call('POST', `adAccounts/${account}/creatives/${enc(`urn:li:sponsoredCreative:${id}`)}`,
        { signal, auth: adsAuth, headers: { 'X-RestLi-Method': 'PARTIAL_UPDATE' }, body: { patch: { $set: { intendedStatus: 'PAUSED' } } } });
      return { success: true };
    },
    async readAdset(id, { signal } = {}) {
      needAds();
      const data = await get(`adAccounts/${account}/adCampaigns/${campaignId(id)}`, '', { signal, auth: adsAuth });
      return { id: String(data.id ?? ''), dailyBudget: data.dailyBudget?.amount ? money(data.dailyBudget.amount) : null, currency: data.dailyBudget?.currencyCode ?? 'USD', active: data.status === 'ACTIVE' };
    },
    async setDailyBudget(id, cents, { currency = 'USD', signal } = {}) {
      needAds();
      if (!Number.isInteger(cents) || cents <= 0 || !/^[A-Z]{3}$/.test(currency)) throw failure('linkedin_invalid_request');
      const campaign = campaignId(id);
      // Generic social-budget actions must not alter the fixed-price Intel video flight.
      // Require a positive static-campaign readback for dedicated Intel before any update,
      // including stale owner-approved actions created before the video replaced the image.
      if (dedicated) {
        const saved = await get(`adAccounts/${account}/adCampaigns/${campaign}`, '', { signal, auth: adsAuth });
        if (String(saved?.id ?? '') !== campaign || saved.account !== accountUrn ||
          saved.associatedEntity !== paidOrg || saved.format !== 'STANDARD_UPDATE') throw failure('linkedin_video_budget_locked');
      }
      await call('POST', `adAccounts/${account}/adCampaigns/${campaign}`,
        { signal, auth: adsAuth, headers: { 'X-RestLi-Method': 'PARTIAL_UPDATE' }, body: { patch: { $set: { dailyBudget: { amount: (cents / 100).toFixed(2), currencyCode: currency } } } } });
      return { success: true };
    },

    /**
     * A new creative in a campaign: a sponsored-only post (not on the Page's feed) carrying the copy, the link and the image (the image
     * URN of the ad it is based on, or an approved brand image uploaded now), then the creative.
     */
    /**
     * A new campaign group and campaign, both DRAFT (not running): website visits, automated bidding, the approved daily budget, and the
     * audience: people in the United States working in Hospitals and Health Care, at manager level or above. The owner reviews the
     * targeting (a state, a matched company list) in Campaign Manager and starts it there. `endAt` (a launch the owner handed over) ends
     * both then, so they can never spend past their month.
     */
    async createCampaign({ name, dailyBudgetCents, totalBudgetCents = null, currency = 'USD', startAt, endAt = null, states = [], expectedPaidIdentity = null, audience = null }, { signal } = {}) {
      needAds();
      // Verify the dedicated account's beneficiary before any campaign write, without changing organic Page publishing.
      if (!paidOrg) throw failure('linkedin_not_configured');
      if (expectedPaidIdentity !== null && (!dedicated || expectedPaidIdentity !== paidIdentity)) throw failure('linkedin_identity_changed');
      if (dedicated && !(await client.adAccountStatus({ signal })).ready) throw failure('linkedin_account_not_ready');
      if (!Number.isInteger(dailyBudgetCents) || dailyBudgetCents < 1000 || !/^[A-Z]{3}$/.test(currency)) throw failure('linkedin_invalid_request');
      const start = Number.isFinite(Date.parse(startAt ?? '')) ? Date.parse(startAt) : Date.now() + 86_400_000;
      const end = endAt === null ? null : Date.parse(endAt);
      if (end !== null && !(Number.isFinite(end) && end > start)) throw failure('linkedin_invalid_request');
      if (totalBudgetCents !== null && (!Number.isInteger(totalBudgetCents) || totalBudgetCents < dailyBudgetCents || !Number.isFinite(end))) throw failure('linkedin_invalid_request');
      // LinkedIn's minimum initial total campaign-group budget is $100 USD, not just its $10 daily minimum.
      if (currency === 'USD' && totalBudgetCents !== null && totalBudgetCents < 10000) throw failure('linkedin_budget_minimum');
      // Limited to the roster's states (team review 2026-11-17, stage 6), each found through LinkedIn's own location lookup before anything
      // is created: a state it cannot name stops the campaign rather than letting it run nationwide.
      if (audience !== null && audience !== intelExecutiveMarketingAudience) throw failure('linkedin_audience_unresolved');
      const narrow = audience === intelExecutiveMarketingAudience;
      const locations = narrow ? null : (states.length ? await geoUrns(states, signal) : ['urn:li:geo:103644278']);
      const targetingCriteria = narrow ? await intelAudienceCriteria(states, signal) : prospectingCriteria(locations);
      if (narrow) await countIntelAudience(targetingCriteria, signal);
      const runSchedule = end === null ? { start } : { start, end };
      const group = await call('POST', `adAccounts/${account}/adCampaignGroups`, { signal, auth: adsAuth, body: {
        account: accountUrn, name: name.slice(0, 100), status: 'DRAFT', runSchedule,
        ...(totalBudgetCents === null ? {} : { totalBudget: { amount: (totalBudgetCents / 100).toFixed(2), currencyCode: currency } }) } });
      const groupId = bareId(group.id, /^urn:li:sponsoredCampaignGroup:/);
      if (!groupId) throw failure('linkedin_unconfirmed');
      const amount = (dailyBudgetCents / 100).toFixed(2);
      const campaign = await call('POST', `adAccounts/${account}/adCampaigns`, { signal, auth: adsAuth, body: {
        account: accountUrn, campaignGroup: `urn:li:sponsoredCampaignGroup:${groupId}`, associatedEntity: paidOrg,
        name: name.slice(0, 100), status: 'DRAFT', type: 'SPONSORED_UPDATES',
        objectiveType: 'WEBSITE_VISIT', format: 'STANDARD_UPDATE', costType: 'CPM', optimizationTargetType: 'MAX_CLICK', politicalIntent, dailyBudget: { amount, currencyCode: currency },
        locale: { country: 'US', language: 'en' }, audienceExpansionEnabled: false, offsiteDeliveryEnabled: false, runSchedule, targetingCriteria,
      } });
      const id = bareId(campaign.id, /^urn:li:sponsoredCampaign:/);
      if (!id) throw failure('linkedin_unconfirmed');
      return { campaignGroupId: groupId, campaignId: id };
    },

    // Read-only plan for a new December video flight. These bodies are not authorization to write:
    // the executor must reserve once, recheck inventory, and durably reconcile each provider receipt.
    async planPaidVideoDraft({ expectedPaidIdentity, states, startAt, endAt, providerSchedule = null }, { signal } = {}) {
      needAds();
      if (!dedicated || expectedPaidIdentity !== paidIdentity || expectedPaidIdentity !== '561614589:147049306') throw failure('linkedin_identity_changed');
      const { start, end } = paidVideoSchedule({ startAt, endAt, providerSchedule });
      const targetingCriteria = await intelAudienceCriteria(states, signal);
      const readiness = await client.advertisingReadiness({ signal });
      if (!readiness.ready) throw failure(readiness.code ?? 'linkedin_account_not_ready');
      if (readiness.inventory?.clear !== true) throw failure('linkedin_inventory_unread');
      if (!(await paidVideoAccountAccess({ expectedPaidIdentity, signal })).verified) throw failure('linkedin_account_role');
      const total = await countIntelAudience(targetingCriteria, signal);
      const name = 'CareMetric Intel 2026-12 video';
      const runSchedule = { start, end };
      return { audience: intelExecutiveMarketingAudience, total,
        group: { account: accountUrn, name, status: 'DRAFT', runSchedule, totalBudget: { amount: '100.00', currencyCode: 'USD' } },
        campaign: { account: accountUrn, name, associatedEntity: paidOrg, status: 'DRAFT', type: 'SPONSORED_UPDATES',
          objectiveType: 'WEBSITE_VISIT', format: 'SINGLE_VIDEO', costType: 'CPM', optimizationTargetType: 'MAX_CLICK', politicalIntent,
          dailyBudget: { amount: '10.00', currencyCode: 'USD' }, locale: { country: 'US', language: 'en' },
          audienceExpansionEnabled: false, offsiteDeliveryEnabled: false, runSchedule, targetingCriteria },
      };
    },

    // Draft-only provider mutations. Not wired to the scheduler until its durable reservation/approval
    // and one-shot checkpoint implementation is reviewed. A checkpoint MUST persist each attempted
    // write before it is sent and refuse replay; a false acknowledgement stops the sequence. Never
    // retry an uncertain provider write or release its reservation without inventory reconciliation.
    async createPaidVideoDraft({ expectedPaidIdentity, states, startAt, endAt, providerSchedule = null, videoId, checkpoint }, { signal } = {}) {
      if (typeof checkpoint !== 'function') throw failure('linkedin_video_checkpoint_required');
      const schedule = paidVideoSchedule({ startAt, endAt, providerSchedule });
      providerSchedule = schedule.amendment;
      const plan = await client.planPaidVideoDraft({ expectedPaidIdentity, states, startAt, endAt, providerSchedule }, { signal });
      const inventoryProof = providerSchedule ? await inspectPaidStartAmendment({ expectedPaidIdentity, states, originalStartAt: startAt, endAt, videoId }, { signal }) : null;
      const record = async (stage, ids = {}) => {
        if (await checkpoint({ stage, identity: expectedPaidIdentity, ...schedule.fields, ...ids }) !== true) throw failure('linkedin_video_checkpoint_required');
      };
      paidCreateStart(schedule);
      await record('group_create_attempted', inventoryProof ? { inventoryProof } : {});
      paidCreateStart(schedule);
      if (inventoryProof && Date.now() - Date.parse(inventoryProof.checkedAt) > 30_000) throw failure('linkedin_inventory_unread');
      const group = await call('POST', `adAccounts/${account}/adCampaignGroups`, { signal, auth: adsAuth, body: plan.group, allowAuthRefresh: false });
      const groupId = bareId(group.id, /^urn:li:sponsoredCampaignGroup:/);
      if (!groupId || (providerSchedule && (!/^[1-9]\d{0,29}$/.test(groupId) || groupId === amendmentBaselineGroup))) throw failure('linkedin_unconfirmed');
      await record('group_created', { campaignGroupId: groupId });
      const savedGroup = await get(`adAccounts/${account}/adCampaignGroups/${groupId}`, '', { signal, auth: adsAuth });
      if (String(savedGroup?.id ?? '') !== groupId || savedGroup.account !== accountUrn ||
        savedGroup.status !== 'DRAFT' || savedGroup.name !== plan.group.name ||
        savedGroup.runSchedule?.start !== plan.group.runSchedule.start || savedGroup.runSchedule?.end !== plan.group.runSchedule.end ||
        savedGroup.totalBudget?.currencyCode !== 'USD' || !['string', 'number'].includes(typeof savedGroup.totalBudget?.amount) ||
        Number(savedGroup.totalBudget.amount) !== 100) throw failure('linkedin_video_draft_mismatch');
      if (providerSchedule) {
        const inventory = await amendmentInventory(signal);
        if (!amendmentInventoryClear(inventory, groupId) ||
          amendmentHash({ groups: inventory.groups.rows.filter(row => row.id === amendmentBaselineGroup), campaigns: inventory.campaigns.rows }) !== inventoryProof.inventorySha256 ||
          amendmentHash(amendmentInventoryRow(savedGroup, 'adCampaignGroups')) !== amendmentHash(inventory.groups.rows.find(row => row.id === groupId)))
          throw failure('linkedin_video_inventory_conflict');
      }
      paidCreateStart(schedule);
      await record('campaign_create_attempted', { campaignGroupId: groupId });
      paidCreateStart(schedule);
      const campaign = await call('POST', `adAccounts/${account}/adCampaigns`, { signal, auth: adsAuth, body: {
        ...plan.campaign, campaignGroup: `urn:li:sponsoredCampaignGroup:${groupId}`,
      }, allowAuthRefresh: false });
      const id = bareId(campaign.id, /^urn:li:sponsoredCampaign:/);
      if (!id) throw failure('linkedin_unconfirmed');
      await record('campaign_created', { campaignGroupId: groupId, campaignId: id });
      return client.verifyPaidVideoDraft({ campaignGroupId: groupId, campaignId: id, expectedPaidIdentity, states, startAt, endAt, providerSchedule }, { signal });
    },

    // Read-only preflight for the single December video flight. No activation is authorized by this receipt.
    async verifyPaidVideoDraft({ campaignGroupId, campaignId: id, expectedPaidIdentity, states, startAt, endAt, providerSchedule = null,
      groupStatuses = ['DRAFT'], campaignStatuses = ['DRAFT'] }, { signal } = {}) {
      needAds();
      if (!dedicated || expectedPaidIdentity !== paidIdentity || expectedPaidIdentity !== '561614589:147049306') throw failure('linkedin_identity_changed');
      if ([groupStatuses, campaignStatuses].some(list => !Array.isArray(list) || !list.length || list.length > 2 || list.some(status => !['DRAFT', 'ACTIVE'].includes(status)))) throw failure('linkedin_invalid_request');
      const { start, end } = paidVideoSchedule({ startAt, endAt, providerSchedule });
      if (!numeric(String(campaignGroupId ?? '')) || !numeric(String(id ?? ''))) throw failure('linkedin_invalid_request');
      const accountStatus = await client.adAccountStatus({ signal });
      if (!accountStatus.ready || (providerSchedule && accountStatus.type !== 'BUSINESS')) throw failure('linkedin_account_not_ready');
      const criteria = await intelAudienceCriteria(states, signal);
      const expected = canonicalTargeting(criteria);
      if (!expected) throw failure('linkedin_audience_unresolved');
      const total = await countIntelAudience(criteria, signal);
      const [group, saved] = await Promise.all([
        get(`adAccounts/${account}/adCampaignGroups/${campaignGroupId}`, '', { signal, auth: adsAuth }),
        get(`adAccounts/${account}/adCampaigns/${id}`, '', { signal, auth: adsAuth }),
      ]);
      const scheduleMatches = row => row?.runSchedule?.start === start && row?.runSchedule?.end === end;
      const budgetMatches = (budget, amount) => budget?.currencyCode === 'USD' &&
        ['string', 'number'].includes(typeof budget.amount) && Number(budget.amount) === amount;
      if (String(group?.id ?? '') !== String(campaignGroupId) || group.account !== accountUrn ||
        !groupStatuses.includes(group.status) || !scheduleMatches(group) || !budgetMatches(group.totalBudget, 100) ||
        String(saved?.id ?? '') !== String(id) || saved.account !== accountUrn ||
        saved.campaignGroup !== `urn:li:sponsoredCampaignGroup:${campaignGroupId}` || saved.associatedEntity !== paidOrg ||
        !campaignStatuses.includes(saved.status) || saved.type !== 'SPONSORED_UPDATES' || saved.format !== 'SINGLE_VIDEO' ||
        saved.objectiveType !== 'WEBSITE_VISIT' || saved.costType !== 'CPM' || saved.optimizationTargetType !== 'MAX_CLICK' ||
        (saved.politicalIntent !== undefined && saved.politicalIntent !== politicalIntent) ||
        group.budgetOptimization?.budgetOptimizationStrategy != null || !scheduleMatches(saved) || !budgetMatches(saved.dailyBudget, 10) ||
        saved.audienceExpansionEnabled !== false || saved.offsiteDeliveryEnabled !== false ||
        canonicalTargeting(saved.targetingCriteria) !== expected) throw failure('linkedin_video_draft_mismatch');
      return { verified: true, campaignGroupId: String(campaignGroupId), campaignId: String(id), audience: intelExecutiveMarketingAudience, total,
        groupStatus: group.status, campaignStatus: saved.status };
    },

    // Draft-only direct-sponsored video creative. The durable caller must bind the approved
    // asset hash, provider media receipt, exact copy and destination to this same reservation.
    // LinkedIn createInline creates the sponsored-only post and its creative in one request:
    // https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-creatives
    async createPaidVideoCreativeDraft({ campaignGroupId, campaignId: id, expectedPaidIdentity, states, startAt, endAt, providerSchedule = null,
      videoId, sha256, link, cta, title, message, checkpoint }, { signal } = {}) {
      if (typeof checkpoint !== 'function') throw failure('linkedin_video_checkpoint_required');
      const schedule = paidVideoSchedule({ startAt, endAt, providerSchedule });
      providerSchedule = schedule.amendment;
      let destination;
      try { destination = new URL(link); } catch { throw failure('linkedin_invalid_request'); }
      if (destination.protocol !== 'https:' || destination.username || destination.password || destination.port ||
        !['caremetricintel.com', 'www.caremetricintel.com'].includes(destination.hostname) ||
        !linkedinVideo(videoId) || !/^[a-f0-9]{64}$/.test(sha256 ?? '') ||
        !['SIGN_UP', 'LEARN_MORE'].includes(cta) || typeof title !== 'string' || !title.trim() || title.length > 200 ||
        typeof message !== 'string' || !message.trim() || message.length > 600) throw failure('linkedin_invalid_request');
      await client.verifyPaidVideoDraft({ campaignGroupId, campaignId: id, expectedPaidIdentity, states, startAt, endAt, providerSchedule }, { signal });
      const [role, scopes, accountAccess, media] = await Promise.all([
        client.adAccountRole({ signal }), client.adTokenStatus({ signal }),
        paidVideoAccountAccess({ expectedPaidIdentity, signal }), readPaidVideo(videoId, { expectedPaidIdentity, signal }),
      ]);
      if (!role.canCreateCampaigns || !scopes.verified || !scopes.active || !scopes.canWrite || !scopes.canReport)
        throw failure('linkedin_account_not_ready');
      if (!accountAccess.verified) throw failure('linkedin_account_role');
      if (!media.ready || media.failed) throw failure('linkedin_invalid_video');
      // The dedicated test account must have no other creative, even a prior partial draft.
      const inventory = await get(`adAccounts/${account}/creatives`, 'q=criteria&pageSize=100', { signal, auth: adsAuth, headers: { 'X-RestLi-Method': 'FINDER' } });
      if (!Array.isArray(inventory?.elements) || inventory.elements.length ||
        inventory.metadata?.nextPageToken || inventory.paging?.links?.some(item => item.rel === 'next'))
        throw failure('linkedin_inventory_unread');
      const binding = { identity: expectedPaidIdentity, campaignGroupId: String(campaignGroupId), campaignId: String(id),
        ...schedule.fields, videoId, sha256, link, cta, title, message };
      const record = async (stage, extra = {}) => {
        if (await checkpoint({ ...binding, ...extra, stage }) !== true) throw failure('linkedin_video_checkpoint_required');
      };
      await record('video_creative_create_attempted');
      const created = await call('POST', `adAccounts/${account}/creatives`, { query: 'action=createInline', signal, auth: adsAuth,
        body: { creative: { campaign: `urn:li:sponsoredCampaign:${id}`, intendedStatus: 'DRAFT',
          inlineContent: { post: { author: paidOrg, commentary: littleText(message), visibility: 'PUBLIC',
            distribution: { feedDistribution: 'NONE', targetEntities: [], thirdPartyDistributionChannels: [] },
            lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: true,
            adContext: { dscAdAccount: accountUrn, dscStatus: 'ACTIVE' },
            contentLandingPage: link, contentCallToActionLabel: cta, content: { media: { id: videoId, title } },
          } },
        } },
      });
      const creativeId = bareId(created.id, /^urn:li:sponsoredCreative:/);
      if (!creativeId) throw failure('linkedin_unconfirmed');
      await record('video_creative_created', { creativeId });
      const receipt = await client.verifyPaidVideoCreative({ creativeId, campaignId: id, expectedPaidIdentity, videoId, link, cta, title, message, startAt, endAt, providerSchedule }, { signal });
      if (receipt.intendedStatus !== 'DRAFT' || receipt.serving || receipt.review !== null) throw failure('linkedin_video_creative_mismatch');
      return receipt;
    },

    // Read-only creative receipt: the creative GET points to a sponsored-only post, whose exact approved
    // video, copy and destination must be checked separately. A DRAFT has no review yet; ACTIVE alone
    // is not evidence of provider approval or delivery. Never use this receipt as an activation command.
    async verifyPaidVideoCreative({ creativeId, campaignId: id, expectedPaidIdentity, videoId, link, cta, title, message,
      startAt, endAt, providerSchedule = null }, { signal } = {}) {
      needAds();
      if (providerSchedule) paidVideoSchedule({ startAt, endAt, providerSchedule });
      if (!dedicated || expectedPaidIdentity !== paidIdentity || expectedPaidIdentity !== '561614589:147049306') throw failure('linkedin_identity_changed');
      let destination;
      try { destination = new URL(link); } catch { throw failure('linkedin_invalid_request'); }
      if (destination.protocol !== 'https:' || destination.username || destination.password ||
        !['caremetricintel.com', 'www.caremetricintel.com'].includes(destination.hostname) ||
        !numeric(String(creativeId ?? '')) || !numeric(String(id ?? '')) || !linkedinVideo(videoId) ||
        !['SIGN_UP', 'LEARN_MORE'].includes(cta) || typeof title !== 'string' || !title.trim() ||
        typeof message !== 'string' || !message.trim()) throw failure('linkedin_invalid_request');
      const urn = `urn:li:sponsoredCreative:${creativeId}`;
      const saved = await get(`adAccounts/${account}/creatives/${enc(urn)}`, '', { signal, auth: adsAuth });
      // LinkedIn 202610+ can return the enriched VideoAd instead of the legacy reference.
      // Reject contradictory references/author evidence rather than selecting an arbitrary post.
      const legacyReference = saved?.content?.reference;
      const videoReference = saved?.content?.videoAd?.reference;
      const videoAuthor = saved?.content?.videoAd?.contentAuthor;
      const reference = linkedinPost(videoReference ?? legacyReference);
      if (saved?.id !== urn || saved.account !== accountUrn || saved.campaign !== `urn:li:sponsoredCampaign:${id}` ||
        saved.isTest !== false || !['DRAFT', 'ACTIVE'].includes(saved.intendedStatus) ||
        typeof saved.isServing !== 'boolean' || !reference ||
        (legacyReference != null && videoReference != null && legacyReference !== videoReference) ||
        (videoAuthor != null && videoAuthor !== paidOrg)) throw failure('linkedin_video_creative_mismatch');
      const post = await get(`posts/${enc(reference)}`, 'viewContext=AUTHOR', { signal, auth: adsAuth });
      if (post.id !== reference || post.author !== paidOrg || post.adContext?.dscAdAccount !== accountUrn ||
        post.adContext?.dscStatus !== 'ACTIVE' || post.lifecycleState !== 'PUBLISHED' || post.visibility !== 'PUBLIC' ||
        post.distribution?.feedDistribution !== 'NONE' ||
        (post.distribution?.thirdPartyDistributionChannels != null && (!Array.isArray(post.distribution.thirdPartyDistributionChannels) || post.distribution.thirdPartyDistributionChannels.length !== 0)) ||
        post.content?.media?.id !== videoId ||
        post.content?.media?.title !== title || post.commentary !== littleText(message) ||
        post.contentLandingPage !== link || post.contentCallToActionLabel !== cta) throw failure('linkedin_video_creative_mismatch');
      const review = saved.review?.status ?? null;
      if (saved.intendedStatus === 'DRAFT' ? (review !== null || saved.isServing) :
        !['PENDING', 'APPROVED', 'REJECTED'].includes(review)) throw failure('linkedin_video_creative_mismatch');
      if (saved.isServing && review !== 'APPROVED') throw failure('linkedin_video_creative_mismatch');
      return { verified: true, creativeId: String(creativeId), postId: post.id, videoId,
        intendedStatus: saved.intendedStatus, review, serving: saved.isServing };
    },

    /** Only this release's recorded objects may occupy the dedicated account. Read-only. */
    async verifyPaidVideoInventory({ campaignGroupId, campaignId: id, creativeId, expectedPaidIdentity, startAt, endAt, providerSchedule = null }, { signal } = {}) {
      needAds();
      if (!dedicated || expectedPaidIdentity !== paidIdentity || expectedPaidIdentity !== '561614589:147049306' ||
        [campaignGroupId, id, creativeId].some(value => !numeric(String(value ?? '')))) throw failure('linkedin_identity_changed');
      if (providerSchedule) {
        paidVideoSchedule({ startAt, endAt, providerSchedule });
        if (!amendmentInventoryClear(await amendmentInventory(signal), String(campaignGroupId), String(id))) throw failure('linkedin_inventory_unread');
      } else {
        const inventory = await client.decemberFlightInventory({ signal, allowedCampaignGroupId: String(campaignGroupId), allowedCampaignId: String(id) });
        if (inventory.clear !== true) throw failure('linkedin_inventory_unread');
      }
      const creatives = await get(`adAccounts/${account}/creatives`, 'q=criteria&pageSize=100', { signal, auth: adsAuth, headers: { 'X-RestLi-Method': 'FINDER' } });
      if (!Array.isArray(creatives?.elements) || creatives.elements.length !== 1 || creatives.metadata?.nextPageToken ||
        creatives.paging?.links?.some(item => item.rel === 'next') ||
        bareId(creatives.elements[0]?.id, /^urn:li:sponsoredCreative:/) !== String(creativeId) ||
        creatives.elements[0]?.campaign !== `urn:li:sponsoredCampaign:${id}`) throw failure('linkedin_inventory_unread');
      return { clear: true };
    },

    /** Activate only exact recorded drafts after the separate owner action is approved.
     * Intent precedes each PATCH. An uncertain PATCH is reconciled only by a positive ACTIVE
     * readback; it is never reissued. The campaign remains DRAFT until the final mutation.
     */
    async activatePaidVideoRelease({ campaignGroupId, campaignId: id, creativeId, expectedPaidIdentity, states, startAt, endAt, providerSchedule = null,
      videoId, link, cta, title, message, checkpoint, stages }, { signal } = {}) {
      if (typeof checkpoint !== 'function' || !Array.isArray(stages) || !stages.includes('draft_verified')) throw failure('linkedin_video_checkpoint_required');
      const schedule = paidVideoSchedule({ startAt, endAt, providerSchedule });
      providerSchedule = schedule.amendment;
      const savedStages = new Set(stages);
      const common = { campaignGroupId: String(campaignGroupId), campaignId: String(id), creativeId: String(creativeId), videoId, expectedPaidIdentity,
        startAt, endAt, providerSchedule };
      const [accountStatus, role, scopes, accountAccess, media] = await Promise.all([
        client.adAccountStatus({ signal }), client.adAccountRole({ signal }), client.adTokenStatus({ signal }),
        paidVideoAccountAccess({ expectedPaidIdentity, signal }), readPaidVideo(videoId, { expectedPaidIdentity, signal }),
      ]);
      if (!accountStatus.ready || (providerSchedule && accountStatus.type !== 'BUSINESS') || !role.canCreateCampaigns || !scopes.verified || !scopes.active || !scopes.canWrite || !scopes.canReport) throw failure('linkedin_account_not_ready');
      if (!accountAccess.verified) throw failure('linkedin_account_role');
      if (!media.ready || media.failed) throw failure('linkedin_invalid_video');
      if (!(Date.parse(endAt) > Date.now())) throw failure('linkedin_invalid_request');
      const read = async () => {
        const flight = await client.verifyPaidVideoDraft({ ...common, states, startAt, endAt, groupStatuses: ['DRAFT', 'ACTIVE'], campaignStatuses: ['DRAFT', 'ACTIVE'] }, { signal });
        const creative = await client.verifyPaidVideoCreative({ ...common, link, cta, title, message }, { signal });
        if (creative.review === 'REJECTED') throw failure('linkedin_video_rejected');
        return { flight, creative };
      };
      await client.verifyPaidVideoInventory(common, { signal });
      let current = await read();
      const record = async (stage, reconciled = false) => {
        if (await checkpoint({ stage, identity: expectedPaidIdentity, campaignGroupId: String(campaignGroupId), campaignId: String(id),
          creativeId: String(creativeId), videoId, ...(providerSchedule ? schedule.fields : {}), ...(reconciled ? { reconciled: true } : {}) }) !== true) throw failure('linkedin_video_checkpoint_required');
        savedStages.add(stage);
      };
      const sequence = [
        { intent: 'creative_activate_attempted', done: 'creative_activated', status: () => current.creative.intendedStatus,
          path: `adAccounts/${account}/creatives/${enc(`urn:li:sponsoredCreative:${creativeId}`)}`, field: 'intendedStatus' },
        { intent: 'group_activate_attempted', done: 'group_activated', status: () => current.flight.groupStatus,
          path: `adAccounts/${account}/adCampaignGroups/${campaignGroupId}`, field: 'status' },
        { intent: 'campaign_activate_attempted', done: 'campaign_activated', status: () => current.flight.campaignStatus,
          path: `adAccounts/${account}/adCampaigns/${id}`, field: 'status' },
      ];
      for (const step of sequence) {
        if (savedStages.has(step.done)) {
          if (step.status() !== 'ACTIVE') throw failure('linkedin_video_activation_changed');
          continue;
        }
        if (savedStages.has(step.intent)) {
          if (step.status() !== 'ACTIVE') throw failure('linkedin_video_activation_unconfirmed');
          await record(step.done, true);
          continue;
        }
        if (step.status() !== 'DRAFT') throw failure('linkedin_video_activation_changed');
        // A manually changed later component is never adopted into this release silently.
        if (step.field === 'intendedStatus' && (current.flight.groupStatus !== 'DRAFT' || current.flight.campaignStatus !== 'DRAFT')) throw failure('linkedin_video_activation_changed');
        if (step.intent === 'group_activate_attempted' && current.flight.campaignStatus !== 'DRAFT') throw failure('linkedin_video_activation_changed');
        if (step.intent === 'campaign_activate_attempted') await client.verifyPaidVideoInventory(common, { signal });
        await record(step.intent);
        await call('POST', step.path, { signal, auth: adsAuth, headers: { 'X-RestLi-Method': 'PARTIAL_UPDATE' }, body: { patch: { $set: { [step.field]: 'ACTIVE' } } } });
        current = await read();
        if (step.status() !== 'ACTIVE') throw failure('linkedin_video_activation_unconfirmed');
        await record(step.done);
      }
      current = await read();
      if (current.flight.groupStatus !== 'ACTIVE' || current.flight.campaignStatus !== 'ACTIVE' || current.creative.intendedStatus !== 'ACTIVE') throw failure('linkedin_video_activation_unconfirmed');
      if (!savedStages.has('launch_verified')) await record('launch_verified');
      return { postId: current.creative.postId, review: current.creative.review, providerServing: current.creative.serving };
    },

    /** Starts a draft campaign group and campaign once the campaign's first ad is in it: the group, then the campaign. Used only for a launch the owner handed over. */
    async startCampaign({ campaignGroupId, campaignId: id, expectedPaidIdentity = null, audience = null, states = [] }, { signal } = {}) {
      needAds();
      if (!numeric(String(campaignGroupId ?? '')) || !numeric(String(id ?? ''))) throw failure('linkedin_invalid_request');
      if (expectedPaidIdentity !== null && (!dedicated || expectedPaidIdentity !== paidIdentity)) throw failure('linkedin_identity_changed');
      if (dedicated && !(await client.adAccountStatus({ signal })).ready) throw failure('linkedin_account_not_ready');
      // The closed December video flight is the only campaign that uses the Pennsylvania executive audience. An ordinary Intel
      // campaign is a static update for the roster audience; omitting that audience must not start a video campaign instead.
      if (dedicated && audience !== intelExecutiveMarketingAudience) {
        if (audience !== null) throw failure('linkedin_audience_unresolved');
        const locations = states.length ? await geoUrns(states, signal) : ['urn:li:geo:103644278'];
        const expected = canonicalTargeting(prospectingCriteria(locations));
        const saved = await get(`adAccounts/${account}/adCampaigns/${id}`, '', { signal, auth: adsAuth });
        if (!expected || String(saved?.id ?? '') !== String(id) || saved.account !== accountUrn || saved.campaignGroup !== `urn:li:sponsoredCampaignGroup:${campaignGroupId}` || saved.associatedEntity !== paidOrg || saved.status !== 'DRAFT' || saved.format !== 'STANDARD_UPDATE' || saved.audienceExpansionEnabled !== false || saved.offsiteDeliveryEnabled !== false || canonicalTargeting(saved.targetingCriteria) !== expected) throw failure('linkedin_audience_changed');
      }
      if (audience !== null) {
        if (audience !== intelExecutiveMarketingAudience) throw failure('linkedin_audience_unresolved');
        const expected = canonicalTargeting(await intelAudienceCriteria(states, signal));
        const saved = await get(`adAccounts/${account}/adCampaigns/${id}`, '', { signal, auth: adsAuth });
        if (!expected || String(saved?.id ?? '') !== String(id) || saved.account !== accountUrn || saved.campaignGroup !== `urn:li:sponsoredCampaignGroup:${campaignGroupId}` || saved.associatedEntity !== paidOrg || saved.status !== 'DRAFT' || saved.format !== 'STANDARD_UPDATE' || saved.audienceExpansionEnabled !== false || saved.offsiteDeliveryEnabled !== false || canonicalTargeting(saved.targetingCriteria) !== expected) throw failure('linkedin_audience_changed');
      }
      const active = { signal, auth: adsAuth, headers: { 'X-RestLi-Method': 'PARTIAL_UPDATE' }, body: { patch: { $set: { status: 'ACTIVE' } } } };
      await call('POST', `adAccounts/${account}/adCampaignGroups/${campaignGroupId}`, active);
      await call('POST', `adAccounts/${account}/adCampaigns/${id}`, active);
      return { started: true };
    },

    /** One lead from a LinkedIn ad click, reported to the conversion rule by a hashed email and the click ID (Conversions API). */
    async sendConversion({ conversionId, eventId, happenedAt, emailHash, liFatId }, { signal } = {}) {
      if (!/^[0-9]{3,30}$/.test(String(conversionId ?? '')) || !/^[a-f0-9]{64}$/.test(emailHash ?? '')) throw failure('linkedin_invalid_request');
      await call('POST', 'conversionEvents', { signal, auth: adsAuth, body: {
        conversion: `urn:lla:llaPartnerConversion:${conversionId}`, conversionHappenedAt: happenedAt, eventId,
        user: { userIds: [{ idType: 'SHA256_EMAIL', idValue: emailHash }, ...(liFatId ? [{ idType: 'LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID', idValue: liFatId }] : [])] },
      } });
      return { received: 1 };
    },

    async createAd({ adsetId, message, headline, description, link, imageHash = null, imageUrl = null, expectedPaidIdentity = null }, { signal } = {}) {
      needAds();
      if (!paidOrg) throw failure('linkedin_not_configured');
      if (expectedPaidIdentity !== null && (!dedicated || expectedPaidIdentity !== paidIdentity)) throw failure('linkedin_identity_changed');
      if (dedicated && !(await client.adAccountStatus({ signal })).ready) throw failure('linkedin_account_not_ready');
      const campaign = campaignId(adsetId);
      // The legacy static-ad writer must never attach an article/image to a dedicated Intel video campaign.
      // Fail before uploading an image or creating a sponsored post if the provider format/identity is unknown.
      if (dedicated) {
        const saved = await get(`adAccounts/${account}/adCampaigns/${campaign}`, '', { signal, auth: adsAuth });
        if (String(saved?.id ?? '') !== String(campaign) || saved.account !== accountUrn ||
          saved.associatedEntity !== paidOrg || saved.format !== 'STANDARD_UPDATE') throw failure('linkedin_video_draft_mismatch');
      }
      const thumbnail = imageUrn(imageHash) ?? (imageUrl ? await uploadImage(imageUrl, adsAuth, signal, paidOrg) : null);
      if (dedicated && imageUrl && !thumbnail) throw failure('linkedin_image_unavailable');
      // The sponsored-only post is the ad account's work, so it goes with the ad account's credential.
      const post = await call('POST', 'posts', { signal, auth: adsAuth, body: {
        author: paidOrg, commentary: littleText(message), visibility: 'PUBLIC',
        distribution: { feedDistribution: 'NONE', targetEntities: [], thirdPartyDistributionChannels: [] },
        content: { article: { source: link, title: headline, description, ...(thumbnail ? { thumbnail } : {}) } },
        adContext: { dscAdAccount: accountUrn, dscStatus: 'ACTIVE' }, lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: true,
      } });
      if (!linkedinPost(post.id)) throw failure('linkedin_unconfirmed');
      // The sponsored-only post exists now; if LinkedIn does not confirm the creative, the owner is asked to look before a retry.
      let creative;
      try { creative = await call('POST', `adAccounts/${account}/creatives`, { signal, auth: adsAuth, body: { campaign: `urn:li:sponsoredCampaign:${campaign}`, content: { reference: post.id }, intendedStatus: 'ACTIVE' } }); }
      catch (error) { if (signal?.aborted || error?.code === 'linkedin_unconfirmed') throw error; throw Object.assign(failure(error?.code ?? 'linkedin_invalid_request'), { postId: post.id }); }
      const id = bareId(creative.id, /^urn:li:sponsoredCreative:/);
      if (!id) throw failure('linkedin_unconfirmed');
      return { id, postId: post.id };
    },
  };
  return onceADay(client);
}

const easternDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
/**
 * The ad account read once an Eastern day (team review 2026-11-17, stage 6): the daily ad review, the weekly report and the Creative
 * Director's two weekly jobs each read the whole account (up to about 24 calls each), which on the Development tier could pass its 100
 * calls a day on a Monday. The first read of the day is kept and given to the others; a read that fails is not kept, and any change the
 * team makes to the account (a new campaign or ad, a pause, a budget) forgets it, so the next read is fresh.
 */
export function onceADay(client) {
  let kept = null;
  const forget = method => async (...args) => { kept = null; return method(...args); };
  return {
    ...client,
    async adsOverview({ signal, now = new Date(), requireComplete = false } = {}) {
      if (requireComplete) return client.adsOverview({ signal, now, requireComplete });
      const day = easternDay.format(now);
      if (kept?.day === day) return kept.overview;
      const overview = await client.adsOverview({ signal, now });
      kept = { day, overview };
      return overview;
    },
    pauseAd: forget(client.pauseAd), setDailyBudget: forget(client.setDailyBudget), createCampaign: forget(client.createCampaign),
    startCampaign: forget(client.startCampaign), createAd: forget(client.createAd),
    createPaidVideoDraft: forget(client.createPaidVideoDraft), createPaidVideoCreativeDraft: forget(client.createPaidVideoCreativeDraft),
    activatePaidVideoRelease: forget(client.activatePaidVideoRelease),
  };
}
