import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { HttpError, transaction, withSession } from './sms-auth.mjs';
import { settingsCatalog, settingInput } from './hub-settings.mjs';
import { socialConfig } from './agents/social/index.mjs';
import { metaClient } from './agents/social/meta.mjs';
import { adAccountRoles, linkedinClient } from './agents/social/linkedin.mjs';

export const socialConnectionsFeature = 'platform.social-connections.v1';
export const connectionFields = {
  meta: { pageId: 'social.meta_page_id', instagramId: 'social.instagram_id', adAccountId: 'social.meta_ad_account_id' },
  linkedin: { organizationId: 'social.linkedin_organization_id', adAccountId: 'social.linkedin_ad_account_id', clientId: 'social.linkedin_client_id', adsClientId: 'social.linkedin_ads_client_id' },
};
const secretFields = {
  meta: { token: 'HUB_META_ACCESS_TOKEN' },
  linkedin: { token: 'HUB_LINKEDIN_ACCESS_TOKEN', refreshToken: 'HUB_LINKEDIN_REFRESH_TOKEN', clientSecret: 'HUB_LINKEDIN_CLIENT_SECRET',
    adsToken: 'HUB_LINKEDIN_ADS_ACCESS_TOKEN', adsRefreshToken: 'HUB_LINKEDIN_ADS_REFRESH_TOKEN', adsClientSecret: 'HUB_LINKEDIN_ADS_CLIENT_SECRET',
    // The founder's own profile ("Share on LinkedIn"): posts the owner approves one by one (20261113220000_founder_posts.sql).
    memberToken: 'HUB_LINKEDIN_MEMBER_ACCESS_TOKEN' },
};
// Secrets added after a connection may have been saved: a stored set without them still opens, and reads them as empty.
const laterSecrets = { meta: [], linkedin: ['memberToken'] };
// When each LinkedIn renewal (refresh) token runs out, as Connect LinkedIn learned it from LinkedIn. Sealed with the secrets but never one:
// not an environment variable, not shown as a saved credential, not accepted from the form. Empty until a connection records it.
const renewalFields = { meta: [], linkedin: ['renewalExpiresAt', 'adsRenewalExpiresAt'] };
/**
 * Connect LinkedIn (owner, 2026-12-18: "get it right finally"). Each of the Hub's two LinkedIn apps is authorized by signing in, with
 * the full permission list the Hub needs, and LinkedIn returns to the address already registered on that app. A token missing a required
 * permission is refused, never saved: every token made by hand before this lacked rw_organization_admin, so Page statistics were denied.
 */
export const linkedinApps = {
  page: { label: 'Company Page', client: 'social.linkedin_client_id', secret: 'clientSecret', token: 'token', refresh: 'refreshToken',
    renewal: 'renewalExpiresAt', callback: '/api/integrations/linkedin-page/callback',
    // Only what the Hub uses: an extra scope the app lacks makes LinkedIn refuse the whole sign-in (r_organization_followers is restricted).
    scopes: ['r_organization_social', 'w_organization_social', 'rw_organization_admin', 'r_organization_social_feed', 'w_organization_social_feed'],
    required: ['r_organization_social', 'w_organization_social', 'rw_organization_admin'] },
  ads: { label: 'advertising', client: 'social.linkedin_ads_client_id', secret: 'adsClientSecret', token: 'adsToken', refresh: 'adsRefreshToken',
    renewal: 'adsRenewalExpiresAt', callback: '/api/integrations/linkedin/callback',
    scopes: ['r_ads', 'rw_ads', 'r_ads_reporting', 'r_organization_social', 'w_organization_social', 'rw_conversions'],
    required: ['r_ads', 'rw_ads', 'r_ads_reporting'] },
};
export const linkedinStateCookie = '__Host-caremetric_linkedin_state';
const linkedinStateSeconds = 600;
const linkedinCode = /^[A-Za-z0-9._~-]{1,2048}$/;
const linkedinState = /^[A-Za-z0-9_-]{16,128}$/;
const linkedinClientId = /^[A-Za-z0-9]{8,40}$/;
/** Which app a LinkedIn return address belongs to, or null. */
export function linkedinCallbackApp(path) {
  return Object.entries(linkedinApps).find(([, app]) => app.callback === path)?.[0] ?? null;
}
/**
 * Where a LinkedIn return goes: the Settings callback page, which posts the code back with the owner's session and the state cookie (a
 * strict cookie is not sent on LinkedIn's cross-site redirect). Only values in LinkedIn's own formats are passed on.
 */
export function linkedinCallbackLocation(app, params) {
  const next = new URLSearchParams({ app });
  const code = params.get('code'), state = params.get('state'), error = params.get('error');
  if (error) next.set('error', /^[a-z_]{1,64}$/.test(error) ? error : 'invalid_request');
  else if (code && state && linkedinCode.test(code) && linkedinState.test(state)) { next.set('code', code); next.set('state', state); }
  else next.set('error', 'invalid_request');
  return `/admin/linkedin/callback?${next}`;
}
/** The sealed state cookie from a Cookie header, or null: exactly once, sealed format, bounded. */
export function readLinkedinStateCookie(header) {
  const values = String(header || '').split(';').map(part => part.trim()).filter(part => part.startsWith(`${linkedinStateCookie}=`));
  if (values.length !== 1) return null;
  const value = values[0].slice(linkedinStateCookie.length + 1);
  return value.length <= 2048 && /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value) ? value : null;
}
const sha256 = text => createHash('sha256').update(String(text)).digest('base64url');
const sameText = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const providers = Object.keys(connectionFields);
const accountSettings = new Set(Object.values(connectionFields).flatMap(Object.values));
const variables = Object.values(secretFields).flatMap(Object.values);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => object(value) && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const catalog = new Map(settingsCatalog.map(entry => [entry.key, entry]));
const unavailable = () => new HttpError(503, 'Social connection storage is unavailable. Refresh and try again.');

function keyBytes(key) {
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/i.test(key)) throw unavailable();
  return Buffer.from(key, 'hex');
}
export function sealConnection(provider, value, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBytes(key), iv);
  cipher.setAAD(Buffer.from(`caremetric-social:v1:${provider}`));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
}
export function openConnection(provider, ciphertext, key) {
  try {
    if (typeof ciphertext !== 'string' || ciphertext.length > 90000 || !/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(ciphertext)) throw unavailable();
    const [, nonce, tag, data] = ciphertext.split('.').map((part, i) => i ? Buffer.from(part, 'base64url') : part);
    if (nonce.length !== 12 || tag.length !== 16) throw unavailable();
    const cipher = createDecipheriv('aes-256-gcm', keyBytes(key), nonce);
    cipher.setAAD(Buffer.from(`caremetric-social:v1:${provider}`)); cipher.setAuthTag(tag);
    const value = JSON.parse(Buffer.concat([cipher.update(data), cipher.final()]).toString('utf8'));
    const keys = Object.keys(secretFields[provider]);
    const renewals = renewalFields[provider];
    if (!object(value) || Object.keys(value).some(key => !keys.includes(key) && !renewals.includes(key)) || keys.some(key => !Object.hasOwn(value, key) && !laterSecrets[provider].includes(key))
      || Object.values(value).some(item => typeof item !== 'string' || item.length > 8192)) throw unavailable();
    return { ...Object.fromEntries(keys.map(key => [key, value[key] ?? ''])),
      ...Object.fromEntries(renewals.filter(key => typeof value[key] === 'string' && Number.isFinite(Date.parse(value[key]))).map(key => [key, value[key]])) };
  } catch { throw unavailable(); }
}

/** Accept the numeric Page id, LinkedIn organization URN or numeric admin URL. Never fetch a pasted URL. */
export function connectionValue(provider, field, value) {
  if (typeof value !== 'string' || value.length > 1000) throw new HttpError(400, 'Enter an account ID or supported Page link.');
  let text = value.trim();
  if (((provider === 'linkedin' && field === 'organizationId') || (provider === 'meta' && field === 'pageId')) && /^[^\s/@]+@[^\s/@]+$/.test(text)) {
    throw new HttpError(400, provider === 'linkedin'
      ? 'That looks like an email address. Enter the Company Page’s numeric ID or admin link. Your LinkedIn email and password are only for signing in to LinkedIn.'
      : 'That looks like an email address. Enter the Facebook Page’s numeric ID. Your Facebook email and password are only for signing in to Facebook.');
  }
  if (provider === 'linkedin' && field === 'organizationId') {
    text = text.replace(/^urn:li:organization:/, '');
    if (/^https:\/\//i.test(text)) {
      let url; try { url = new URL(text); } catch { /* Invalid URL is rejected by the setting validator. */ }
      if (url && ['www.linkedin.com', 'linkedin.com'].includes(url.hostname) && !url.username && !url.password && !url.port) {
        text = /^\/company\/(\d{1,30})(?:\/|$)/.exec(url.pathname)?.[1] ?? text;
      }
    }
  }
  if (provider === 'meta' && field === 'pageId' && /^https:\/\//i.test(text)) {
    let url; try { url = new URL(text); } catch { /* See validator below. */ }
    if (url && ['facebook.com', 'www.facebook.com', 'm.facebook.com'].includes(url.hostname) && !url.username && !url.password && !url.port && url.pathname === '/profile.php') text = url.searchParams.get('id') ?? text;
  }
  return settingInput(catalog.get(connectionFields[provider][field]), text);
}

// What the ads person's role on a LinkedIn ad account allows: only a Campaign manager, Account manager or Billing admin creates campaigns.
const roleMessage = account => ({ role, canCreateCampaigns }) => {
  const where = /^[0-9]{1,30}$/.test(String(account ?? '')) ? ` ${account}` : '';
  if (!role) return { ok: false, message: `Ad account role: the person who authorized the advertising connection has no role on ad account${where}. In Campaign Manager → Account settings → Manage access, add them as a Campaign manager or Account manager, then reconnect.` };
  if (!canCreateCampaigns) return { ok: false, message: `Ad account role: ${adAccountRoles[role]} on ad account${where}, which cannot create campaigns. In Campaign Manager → Account settings → Manage access, make them a Campaign manager or Account manager.` };
  return { ok: true, message: `Ad account role: ${adAccountRoles[role]} on ad account${where}, which can create campaigns.` };
};

const accountTypeMessage = account => status => {
  const where = /^[0-9]{1,30}$/.test(String(account ?? '')) ? ` ${account}` : '';
  if (status.accountMatches !== true || status.organizationMatches === false) {
    return { ok: false, message: `Ad account type is unknown: LinkedIn did not confirm the configured identity for account${where}.` };
  }
  if (!['BUSINESS', 'ENTERPRISE'].includes(status.type)) {
    return { ok: false, message: `Ad account type is unknown: LinkedIn did not return a recognized type for account${where}.` };
  }
  return { ok: true, message: `Ad account type: ${status.type} for account${where}. This read does not verify campaign creation permission.` };
};

const tokenStatusMessage = status => {
  if (!status.verified) return { ok: false, message: status.reason === 'app_credentials_missing'
    ? 'Advertising token scopes not verified: enter the advertising app’s client ID and client secret in Settings → Social media. Do not replace a working Page token.'
    : 'Advertising token scopes not verified: LinkedIn did not confirm the token introspection request. Verify the advertising app’s credentials and API access.' };
  if (!status.active) return { ok: false, message: 'The advertising token is inactive or belongs to another app. Reauthorize the advertising app, not the Page app.' };
  if (!status.canWrite || !status.canReport) return { ok: false, message: `The advertising token is active but lacks ${[!status.canWrite && 'rw_ads', !status.canReport && 'r_ads_reporting'].filter(Boolean).join(' and ')}. Request the missing advertising permissions on the correct app.` };
  return { ok: true, message: 'Advertising token is active and includes rw_ads and r_ads_reporting. Provider approval, billing, and delivery still require separate verification.' };
};

const failureMessage = (code, advertising = false) => {
  if (/token_invalid$/.test(code)) {
    const provider = code.startsWith('linkedin_') ? 'LinkedIn' : 'Meta';
    return `${provider} rejected the access token. It may be invalid, expired or revoked. Follow step 4 of the ${provider} setup instructions to generate a replacement ${provider === 'LinkedIn' ? 'in OAuth Token Tools' : 'under Business Suite → Settings → Users → System users'}, then save it here. Your sign-in password cannot be used as an access token.`;
  }
  if (advertising && /permission$/.test(code)) return code.startsWith('linkedin_')
    ? 'LinkedIn denied advertising access. Check Advertising API approval, the ad account assignment for a Development app, account roles, and r_ads, rw_ads, r_ads_reporting, r_organization_social and w_organization_social. Conversion reporting also needs Conversions API approval and rw_conversions. A Page connection alone does not establish ad access.'
    : 'Meta denied advertising access. Check the system user’s ad account assignment, ads_read and ads_management permissions, and the app’s Marketing API access. A Page connection alone does not establish ad access.';
  if (/permission$/.test(code)) return code.startsWith('linkedin_')
    ? 'LinkedIn denied access. Check your app’s Community Management API approval, the token’s permissions, and that the person who authorized it is an administrator of this Company Page. See setup steps 2–4.'
    : 'Meta denied access. Check that the system user has both the Page and app assigned, and that the token includes the app’s approved Page permissions. See setup steps 2–4.';
  if (/rate_limited$/.test(code)) return 'The provider is limiting requests. Try the connection check again later.';
  if (/invalid_request$/.test(code)) return 'The provider could not read this account. Check the numeric account ID, app access and API version.';
  return 'The provider could not be reached or the check did not finish. Your saved details are unchanged; try again.';
};

export function socialConnections({ pool, features, settings, env = process.env, fetchImpl = fetch, log = console, refreshMs = 30000,
  publicOrigin = () => env.HUB_PUBLIC_ORIGIN ?? '', now = () => Date.now(),
  session = (token, work) => withSession(pool, token, work),
  // One SQL statement gives credentials and account settings the same MVCC snapshot.
  read = () => transaction(pool, async db => (await db.query("select jsonb_build_object('connections', private.social_connection_values(), 'settings', private.hub_settings_values()) as result")).rows[0].result),
}) {
  const declared = features?.has(socialConnectionsFeature) === true;
  let cached = null, timer = null, refreshing = null;
  const fallback = provider => Object.fromEntries(Object.entries(secretFields[provider]).map(([field, variable]) => [field, env[variable] ?? '']));
  const decode = rows => {
    if (!Array.isArray(rows) || rows.length !== 2 || providers.some(provider => rows.filter(row => row.provider === provider).length !== 1)) throw unavailable();
    return Object.fromEntries(rows.map(row => [row.provider, { revision: row.revision,
      secrets: row.ciphertext === null ? fallback(row.provider) : openConnection(row.provider, row.ciphertext, env.HUB_SOCIAL_CREDENTIALS_KEY) }]));
  };
  // Never continue using cached/replaced credentials after a failed read or decryption.
  async function refresh() {
    if (!declared) return;
    if (!refreshing) refreshing = (async () => {
      try {
        const snapshot = await read();
        if (!object(snapshot?.settings)) throw unavailable();
        cached = { connections: decode(snapshot.connections), settings: snapshot.settings };
      } catch { cached = null; throw unavailable(); } finally { refreshing = null; }
    })();
    return refreshing;
  }
  function resolvedEnv() {
    if (!declared) return env;
    const next = { ...env };
    for (const variable of variables) next[variable] = '';
    if (cached) for (const provider of providers) for (const [field, variable] of Object.entries(secretFields[provider])) next[variable] = cached.connections[provider].secrets[field];
    return next;
  }
  // Workers consume the paired account IDs/client IDs, even if the general settings
  // cache is refreshed earlier or later. Other settings retain their usual live reader.
  function getSetting(key) {
    if (!declared || !accountSettings.has(key)) return settings.get(key);
    return cached?.settings[key] ?? catalog.get(key)?.default;
  }
  async function start() {
    if (!declared) return;
    await refresh().catch(() => log.warn?.('Social credentials unavailable; social provider access is paused until storage recovers.'));
    timer = setInterval(() => { void refresh().catch(() => log.warn?.('Social credentials unavailable; social provider access is paused until storage recovers.')); }, refreshMs);
    timer.unref?.();
  }
  function stop() { if (timer) clearInterval(timer); timer = null; }
  async function snapshot(token, command = false) {
    return session(token, async db => {
      await db.query(command ? 'select hub.authorize_app_command()' : 'select hub.authorize_app_admin()');
      if (!declared) return null;
      const values = (await db.query('select hub.get_hub_settings() as result')).rows[0].result;
      await db.query('reset role');
      const connections = decode((await db.query('select private.social_connection_values() as result')).rows[0].result);
      return { connections, values: new Map(values.map(row => [row.key, row])) };
    });
  }
  function view(state) {
    const editable = declared && /^[a-f0-9]{64}$/i.test(env.HUB_SOCIAL_CREDENTIALS_KEY ?? '');
    return { editable, message: editable ? null : 'Secure credential storage is not enabled yet. Contact the Hub administrator.',
      connections: state ? providers.map(provider => ({ provider, revision: state.connections[provider].revision,
        fields: Object.fromEntries(Object.entries(connectionFields[provider]).map(([field, key]) => [field, { value: state.values.get(key)?.value ?? '', changedAt: state.values.get(key)?.changedAt }])),
        secrets: Object.fromEntries(Object.entries(state.connections[provider].secrets).filter(([field]) => Object.hasOwn(secretFields[provider], field)).map(([field, value]) => [field, Boolean(value)])),
        ...(provider === 'linkedin' ? { renewal: Object.fromEntries(Object.entries(linkedinApps).map(([app, item]) => [app, state.connections.linkedin.secrets[item.renewal] || null])) } : {}),
      })) : [] };
  }
  async function list(token) { return view(await snapshot(token)); }

  async function save(token, input) {
    if (!exact(input, ['action','provider','revision','fields','secrets']) || !providers.includes(input.provider) || typeof input.revision !== 'string' || !uuid.test(input.revision)
      || !exact(input.fields, Object.keys(connectionFields[input.provider])) || !object(input.secrets)
      || Object.keys(input.secrets).some(key => !Object.hasOwn(secretFields[input.provider], key))) throw new HttpError(400, 'Invalid social connection.');
    if (!declared) throw unavailable();
    keyBytes(env.HUB_SOCIAL_CREDENTIALS_KEY);
    const changes = Object.entries(connectionFields[input.provider]).map(([field, key]) => {
      const item = input.fields[field];
      if (!exact(item, ['value','changedAt']) || typeof item.changedAt !== 'string' || !instant.test(item.changedAt) || !Number.isFinite(Date.parse(item.changedAt))) throw new HttpError(400, 'Refresh these account details before saving.');
      return { key, value: connectionValue(input.provider, field, item.value), changedAt: item.changedAt };
    });
    const patch = {};
    for (const [field, value] of Object.entries(input.secrets)) {
      if (value === null) { patch[field] = ''; continue; }
      if (typeof value !== 'string') throw new HttpError(400, 'Paste the token or secret as plain text.');
      const tidy = value.trim();
      if (!tidy) continue; // Blank means keep, null explicitly clears a secret.
      if (tidy.length < (field.toLowerCase().includes('token') ? 20 : 4) || tidy.length > 8192 || /\s|[\u0000-\u001f\u007f]/.test(tidy)) throw new HttpError(400, 'The token or secret is incomplete. Paste its full value without spaces.');
      patch[field] = tidy;
    }
    await session(token, async db => {
      await db.query('select hub.authorize_app_command()');
      await db.query('reset role');
      const current = decode((await db.query('select private.social_connection_values() as result')).rows[0].result);
      const secrets = { ...current[input.provider].secrets, ...patch };
      // A renewal token pasted or removed by hand is not the one Connect LinkedIn dated: its end is unknown again.
      if (input.provider === 'linkedin') for (const app of Object.values(linkedinApps)) if (Object.hasOwn(patch, app.refresh)) delete secrets[app.renewal];
      const ciphertext = sealConnection(input.provider, secrets, env.HUB_SOCIAL_CREDENTIALS_KEY);
      await db.query('select private.save_social_connection($1,$2,$3,$4::jsonb)', [input.provider, input.revision, ciphertext, JSON.stringify(changes)]);
    });
    // Do not report a committed save as failed if the next refresh has a transient failure.
    await refresh().catch(() => {});
    await settings.refresh().catch(() => {});
    return { saved: true };
  }

  async function check(token, provider) {
    const state = await snapshot(token, true);
    if (!state) throw unavailable();
    const supplied = { ...env };
    for (const [field, variable] of Object.entries(secretFields[provider])) supplied[variable] = state.connections[provider].secrets[field];
    const config = socialConfig(supplied, key => state.values.get(key)?.value ?? catalog.get(key)?.default);
    const client = provider === 'meta' ? metaClient({ ...config.meta, fetchImpl }) : linkedinClient({ ...config.linkedin, fetchImpl });
    const pageConfigured = provider === 'meta' ? client.configured.pages : client.configured.page;
    const personalProfile = provider === 'linkedin' && client.configured.member;
    if (!pageConfigured && !client.configured.ads && !personalProfile) return { ok: false, message: provider === 'linkedin'
      ? 'Save credentials for your personal profile, Company Page or ad account before checking LinkedIn.'
      : 'Save a Page or ad account ID and access token before checking the connection.' };
    const signal = AbortSignal.timeout(20000);
    // LinkedIn: the role on the ad account of the person whose token the ads connection uses (review 2026-11-19), read only.
    const roleCheck = provider === 'linkedin' && client.configured.ads && typeof client.adAccountRole === 'function';
    const checks = await Promise.all([
      ...(pageConfigured ? [{ label: 'Page', advertising: false, read: () => client.checkConnection({ signal, includeAds: false }) }] : []),
      ...(personalProfile ? [{ label: 'Personal profile', read: () => client.member({ signal }), failure: code => {
        if (code === 'linkedin_token_invalid' || code === 'linkedin_permission') {
          return 'LinkedIn refused the personal profile credential. Open Personal LinkedIn profile and authorize your own account with openid, profile and w_member_social. Save the replacement in Your personal LinkedIn access token.';
        }
        return 'The personal profile read could not be verified. Try checking the saved connection again.';
      } }] : []),
      ...(client.configured.ads ? [{ label: 'Advertising data', advertising: true, read: () => client.adsOverview({ signal }) }] : []),
      ...(provider === 'linkedin' && client.configured.ads ? [{ label: 'Ad account type', advertising: true, read: () => client.adAccountStatus({ signal }), describe: accountTypeMessage(client.ids?.account) }] : []),
      ...(roleCheck ? [{ label: 'Ad account role', advertising: true, read: () => client.adAccountRole({ signal }), describe: roleMessage(client.ids?.account) }] : []),
      ...(provider === 'linkedin' && client.configured.ads ? [{ label: 'Advertising token', advertising: true, read: () => client.adTokenStatus({ signal }), describe: tokenStatusMessage }] : []),
    ].map(async ({ label, advertising, read, describe, failure }) => {
      try { const result = await read(); return describe ? describe(result) : { ok: true, message: `${label} read access verified.` }; }
      catch (error) { return { ok: false, message: `${label}: ${failure ? failure(error?.code) : failureMessage(String(error?.code ?? ''), advertising)}` }; }
    }));
    const monthly = state.values.get('ads.monthly_budget_cents')?.value ?? catalog.get('ads.monthly_budget_cents')?.default;
    const budgetBlocked = provider === 'linkedin' && client.configured.ads && Number.isFinite(monthly) && monthly < 10000;
    const adsMissing = provider === 'linkedin' && Boolean(config.linkedin.adAccountId || config.linkedin.adsClientId) && !client.configured.ads;
    return { ok: checks.every(check => check.ok) && !budgetBlocked && !adsMissing, message: [
      ...checks.map(check => check.message),
      ...(provider === 'linkedin' && !personalProfile ? ['Personal profile posting has no saved personal token.'] : []),
      ...(!client.configured.ads ? [adsMissing ? 'Advertising is not configured: save an access token (or supported refresh credentials) for the advertising app and account. Page access does not establish advertising access.' : 'Advertising is not configured.'] : []),
      ...(budgetBlocked ? ['Paid launch blocked: the shared monthly budget is below LinkedIn’s $100 initial lifetime minimum. Adjust Settings → Paid ads only if you authorize additional spending.'] : []),
      `Publishing permission, ${roleCheck ? 'actual campaign-write permission, ' : 'campaign-write permission, '}conversion reporting and ad delivery are not verified by this read-only check. No content was published and no campaign was created or changed.`,
    ].join(' ') };
  }
  const stateAad = Buffer.from('caremetric-social:v1:linkedin-state');
  function sealState(value) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', keyBytes(env.HUB_SOCIAL_CREDENTIALS_KEY), iv);
    cipher.setAAD(stateAad);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
  }
  function openState(cookieValue) {
    try {
      if (typeof cookieValue !== 'string') return null;
      const [, nonce, tag, data] = cookieValue.split('.').map((part, i) => i ? Buffer.from(part, 'base64url') : part);
      if (nonce.length !== 12 || tag.length !== 16) return null;
      const cipher = createDecipheriv('aes-256-gcm', keyBytes(env.HUB_SOCIAL_CREDENTIALS_KEY), nonce);
      cipher.setAAD(stateAad); cipher.setAuthTag(tag);
      const value = JSON.parse(Buffer.concat([cipher.update(data), cipher.final()]).toString('utf8'));
      return exact(value, ['state', 'app', 'session', 'expires']) ? value : null;
    } catch { return null; }
  }
  const origin = () => {
    const value = typeof publicOrigin === 'function' ? publicOrigin() : publicOrigin;
    try { const url = new URL(value); if (url.protocol === 'https:' && url.origin === value.replace(/\/$/, '')) return url.origin; } catch { /* fall through */ }
    throw new HttpError(503, 'The Hub’s public address is not configured, so LinkedIn cannot return here.');
  };
  const appClient = (state, app) => {
    const item = linkedinApps[app];
    const clientId = state.values.get(item.client)?.value;
    if (typeof clientId !== 'string' || !linkedinClientId.test(clientId)) throw new HttpError(409, `Enter the LinkedIn ${item.label} app’s client ID below first.`);
    const secret = state.connections.linkedin.secrets[item.secret];
    if (!secret) throw new HttpError(409, `Save the LinkedIn ${item.label} app’s client secret below first (its Auth tab).`);
    return { clientId, secret };
  };

  /** LinkedIn's sign-in address for one app, and the sealed state cookie bound to this owner's session. */
  async function linkedinStart(token, input) {
    if (!exact(input, ['action', 'app']) || input.action !== 'start' || !Object.hasOwn(linkedinApps, input.app)) throw new HttpError(400, 'Invalid LinkedIn connection request.');
    if (!declared) throw unavailable();
    keyBytes(env.HUB_SOCIAL_CREDENTIALS_KEY);
    const state = await snapshot(token, true);
    if (!state) throw unavailable();
    const { clientId } = appClient(state, input.app);
    const app = linkedinApps[input.app];
    const nonce = randomBytes(24).toString('base64url');
    const url = new URL('https://www.linkedin.com/oauth/v2/authorization');
    url.search = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: origin() + app.callback, state: nonce, scope: app.scopes.join(' ') }).toString();
    return { url: url.toString(), seconds: linkedinStateSeconds,
      cookie: sealState({ state: nonce, app: input.app, session: sha256(token), expires: now() + linkedinStateSeconds * 1000 }) };
  }

  /** Redeems LinkedIn's code for this app, refuses a token without the required permissions, and saves it with its renewal date. */
  async function linkedinFinish(token, input, cookieValue) {
    if (!exact(input, ['action', 'app', 'code', 'state']) || input.action !== 'finish' || !Object.hasOwn(linkedinApps, input.app)
      || typeof input.code !== 'string' || !linkedinCode.test(input.code) || typeof input.state !== 'string' || !linkedinState.test(input.state)) {
      throw new HttpError(400, 'Invalid LinkedIn connection request.');
    }
    if (!declared) throw unavailable();
    keyBytes(env.HUB_SOCIAL_CREDENTIALS_KEY);
    const opened = openState(cookieValue);
    if (!opened || opened.app !== input.app || !sameText(opened.state, input.state) || !sameText(opened.session, sha256(token))
      || !Number.isFinite(opened.expires) || opened.expires < now()) {
      throw new HttpError(409, 'This LinkedIn sign-in expired or was started in another window. Choose Connect again.');
    }
    const app = linkedinApps[input.app];
    const state = await snapshot(token, true);
    if (!state) throw unavailable();
    const { clientId, secret } = appClient(state, input.app);
    let response;
    try {
      response = await fetchImpl('https://www.linkedin.com/oauth/v2/accessToken', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code: input.code, redirect_uri: origin() + app.callback, client_id: clientId, client_secret: secret }).toString() });
    } catch { throw new HttpError(502, 'LinkedIn could not be reached. Choose Connect again.'); }
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const error = typeof data?.error === 'string' ? data.error : '';
      if (error === 'invalid_client' || response.status === 401) throw new HttpError(409, `LinkedIn refused the ${app.label} app’s saved client secret. Copy the Primary Client Secret from that app’s Auth tab, save it below, and choose Connect again.`);
      if (error === 'invalid_grant' || error === 'invalid_request') throw new HttpError(409, 'LinkedIn refused the sign-in code: it can be used once, within a few minutes. Choose Connect again.');
      throw new HttpError(502, 'LinkedIn did not finish the connection. Choose Connect again.');
    }
    const access = data?.access_token;
    if (typeof access !== 'string' || access.length < 20 || access.length > 8192 || /\s/.test(access)) throw new HttpError(502, 'LinkedIn did not return a usable access token. Choose Connect again.');
    const granted = new Set(String(data?.scope ?? '').split(/[\s,]+/).filter(Boolean));
    const missing = app.required.filter(scope => !granted.has(scope));
    if (missing.length) throw new HttpError(409, `LinkedIn did not grant ${missing.join(', ')}, which the Hub needs, so nothing was saved. Check that this app has the product for it and that you approved every permission, then choose Connect again.`);
    const refreshToken = typeof data?.refresh_token === 'string' && data.refresh_token.length >= 20 && data.refresh_token.length <= 8192 && !/\s/.test(data.refresh_token) ? data.refresh_token : '';
    const refreshSeconds = Number(data?.refresh_token_expires_in);
    const renewsUntil = refreshToken && Number.isFinite(refreshSeconds) && refreshSeconds > 0 ? new Date(now() + refreshSeconds * 1000).toISOString() : null;
    await session(token, async db => {
      await db.query('select hub.authorize_app_command()');
      const values = new Map((await db.query('select hub.get_hub_settings() as result')).rows[0].result.map(row => [row.key, row]));
      await db.query('reset role');
      const rows = (await db.query('select private.social_connection_values() as result')).rows[0].result;
      const current = decode(rows);
      // The tokens belong to the client ID and secret they were redeemed with: saved beside another app's, renewal would fail later.
      if (values.get(app.client)?.value !== clientId || !sameText(current.linkedin.secrets[app.secret], secret)) {
        throw new HttpError(409, `The LinkedIn ${app.label} app’s client ID or secret changed during the sign-in, so nothing was saved. Choose Connect again.`);
      }
      // A new authorization replaces the old renewal token too: renewing the old one would bring back its old permissions.
      const secrets = { ...current.linkedin.secrets, [app.token]: access, [app.refresh]: refreshToken };
      if (renewsUntil) secrets[app.renewal] = renewsUntil; else delete secrets[app.renewal];
      const changes = Object.values(connectionFields.linkedin).map(key => ({ key, value: values.get(key)?.value ?? null, changedAt: values.get(key)?.changedAt }));
      if (changes.some(change => typeof change.changedAt !== 'string')) throw new HttpError(409, 'Refresh Settings and choose Connect again.');
      await db.query('select private.save_social_connection($1,$2,$3,$4::jsonb)',
        ['linkedin', current.linkedin.revision, sealConnection('linkedin', secrets, env.HUB_SOCIAL_CREDENTIALS_KEY), JSON.stringify(changes)]);
    });
    await refresh().catch(() => {});
    await settings?.refresh?.().catch(() => {});
    const checked = await check(token, 'linkedin').catch(() => null);
    return { connected: true, app: input.app, renewsUntil, check: checked };
  }

  async function admin(token, input) {
    if (exact(input, ['action']) && input.action === 'list') return list(token);
    if (input?.action === 'save') return save(token, input);
    if (exact(input, ['action','provider']) && input.action === 'check' && providers.includes(input.provider)) return check(token, input.provider);
    throw new HttpError(400, 'Invalid social connection request.');
  }
  /** When each LinkedIn renewal token runs out, as recorded by Connect LinkedIn (null when unknown). */
  function linkedinRenewal() {
    if (!declared || !cached) return { page: null, ads: null };
    return Object.fromEntries(Object.entries(linkedinApps).map(([app, item]) => [app, cached.connections.linkedin.secrets[item.renewal] || null]));
  }
  return { start, stop, refresh, resolvedEnv, getSetting, admin, list, save, check, linkedinStart, linkedinFinish, linkedinRenewal };
}
