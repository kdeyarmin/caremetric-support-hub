/**
 * Microsoft Advertising, connected by signing in (owner, 2026-12-18: "Yes" to a Connect Microsoft Advertising button). Before it the
 * marketing reports read Microsoft only from four Railway variables, one a refresh token someone had to make by hand and paste, and it
 * lapsed after 90 days unused. Now:
 *
 * 1. Settings → Paid ads holds the app registration's client id and the customer id (not secrets). The owner pastes the developer
 *    token once on the Microsoft Advertising card, and chooses Connect.
 * 2. `start` (a POST from the card) makes a state and a PKCE verifier, seals them with a hash of the owner's session into a strict
 *    cookie (ten minutes), and answers Microsoft's sign-in address. The browser goes there; Microsoft sends it back to the Hub's
 *    /admin/microsoft-ads/callback page with a code.
 * 3. That page POSTs the code and state to `finish` (same origin, so the strict session and state cookies go with it). `finish` checks
 *    the state, the session and the expiry, redeems the code with the verifier (and the client secret only when HUB_MSADS_CLIENT_SECRET
 *    is set: a "Mobile and desktop" redirect needs none), and saves the refresh token sealed (private.save_ad_connection, which needs a
 *    current owner session and writes an audit event).
 * 4. The reports' reader (`access`) opens it, and each time Microsoft hands back a new refresh token it is stored over the revision
 *    read (private.rotate_ad_connection), so the connection stays alive while the reports run.
 *
 * Secrets are sealed by the application with HUB_SOCIAL_CREDENTIALS_KEY (AES-256-GCM, its own associated data); the database never
 * sees them in the clear and no answer returns them. The Railway variables still work while nothing is connected here.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { HttpError, transaction, withSession } from '../sms-auth.mjs';

export const microsoftConnectionFeature = 'platform.ads.microsoft-connection.v1';
export const microsoftStateCookie = '__Host-caremetric_msads_state';
export const microsoftCallbackPath = '/admin/microsoft-ads/callback';
export const microsoftScope = 'https://ads.microsoft.com/msads.manage offline_access';
const authorizeUrl = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize';
const tokenUrl = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
const stateSeconds = 600;
const clientIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const customerIdPattern = /^[1-9]\d{0,14}$/;
const unavailable = () => new HttpError(503, 'Microsoft Advertising connection storage is unavailable. Refresh and try again.');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const digest = value => createHash('sha256').update(String(value)).digest('base64url');
const b64 = bytes => Buffer.from(bytes).toString('base64url');

function keyBytes(key) {
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/i.test(key)) throw unavailable();
  return Buffer.from(key, 'hex');
}
/** `value` (a plain object) sealed under `purpose`: v1.<nonce>.<tag>.<data>, the social connections' format. */
export function sealMicrosoft(purpose, value, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBytes(key), iv);
  cipher.setAAD(Buffer.from(`caremetric-ads:v1:microsoft:${purpose}`));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return ['v1', b64(iv), b64(cipher.getAuthTag()), b64(encrypted)].join('.');
}
/** The object `sealMicrosoft` sealed for `purpose`, or null when the value is missing, altered, or sealed for something else. */
export function openMicrosoft(purpose, sealed, key) {
  try {
    if (typeof sealed !== 'string' || sealed.length > 16384 || !/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(sealed)) return null;
    const [, nonce, tag, data] = sealed.split('.').map((part, i) => (i ? Buffer.from(part, 'base64url') : part));
    if (nonce.length !== 12 || tag.length !== 16) return null;
    const decipher = createDecipheriv('aes-256-gcm', keyBytes(key), nonce);
    decipher.setAAD(Buffer.from(`caremetric-ads:v1:microsoft:${purpose}`));
    decipher.setAuthTag(tag);
    const value = JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8'));
    return object(value) ? value : null;
  } catch { return null; }
}
/**
 * The sealed state cookie from a Cookie header, or null. The session cookies' reader (readCookie) takes only a 43-character token, so it
 * never returned this longer, dot-separated value and every callback read as expired (Codex review of #514). Same rule otherwise: the
 * cookie must appear exactly once, and the value must be the sealed format and bounded.
 */
export function readMicrosoftStateCookie(header) {
  const values = String(header || '').split(';').map(part => part.trim()).filter(part => part.startsWith(`${microsoftStateCookie}=`));
  if (values.length !== 1) return null;
  const value = values[0].slice(microsoftStateCookie.length + 1);
  return value.length <= 4096 && /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value) ? value : null;
}
const sameText = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const secretProblem = value => typeof value !== 'string' || value.length < 8 || value.length > 4096 || /\s|[\u0000-\u001f\u007f]/.test(value);

export function microsoftConnection({ pool, settings, features, env = process.env, fetchImpl = fetch, publicOrigin, now = () => Date.now(),
  session = (token, work) => withSession(pool, token, work),
  read = () => transaction(pool, async db => (await db.query("select private.ad_connection_value('microsoft') as result")).rows[0].result) }) {
  const declared = () => features?.has?.(microsoftConnectionFeature) === true;
  const key = () => env.HUB_SOCIAL_CREDENTIALS_KEY;
  const redirectUri = () => new URL(microsoftCallbackPath, publicOrigin).toString();
  // The client id and customer id: Settings → Paid ads, else the Railway variables the reports read before (copied by hub-settings).
  const clientId = () => { const value = settings?.get?.('ads.microsoft_client_id'); return typeof value === 'string' && clientIdPattern.test(value) ? value : null; };
  const customerId = () => { const value = settings?.get?.('ads.microsoft_customer_id'); return typeof value === 'string' && customerIdPattern.test(value) ? value : null; };

  async function stored() {
    if (!declared()) return null;
    const row = await read();
    if (!object(row)) throw unavailable();
    if (row.ciphertext === null) return { revision: row.revision, secrets: null, connectedAt: row.connectedAt ?? null, rotatedAt: row.rotatedAt ?? null };
    const secrets = openMicrosoft('connection', row.ciphertext, key());
    if (!secrets || typeof secrets.refreshToken !== 'string' || typeof secrets.developerToken !== 'string') throw unavailable();
    return { revision: row.revision, secrets, connectedAt: row.connectedAt ?? null, rotatedAt: row.rotatedAt ?? null };
  }
  const authorized = (token, command, work) => session(token, async db => {
    await db.query(command ? 'select hub.authorize_app_command()' : 'select hub.authorize_app_admin()');
    await db.query('reset role');
    return work(db);
  });

  /** What the card shows: whether each piece is in place, never a secret. */
  async function status(token) {
    const current = await authorized(token, false, async db => (await db.query("select private.ad_connection_value('microsoft') as result")).rows[0].result);
    return { available: declared() && /^[a-f0-9]{64}$/i.test(key() ?? ''), redirectUri: redirectUri(), clientId: clientId(), customerId: customerId(),
      connected: Boolean(current?.ciphertext), connectedAt: current?.connectedAt ?? null, rotatedAt: current?.rotatedAt ?? null,
      clientSecret: Boolean(env.HUB_MSADS_CLIENT_SECRET) };
  }

  /** The sign-in address, and the sealed state cookie bound to this owner's session. */
  async function start(token, input) {
    if (!object(input) || typeof input.developerToken !== 'string') throw new HttpError(400, 'Invalid Microsoft Advertising request.');
    if (!declared()) throw unavailable();
    keyBytes(key());
    await authorized(token, true, async () => {});
    if (!clientId()) throw new HttpError(409, 'Enter the app registration’s client ID in Settings → Paid ads first.');
    if (!customerId()) throw new HttpError(409, 'Enter the Microsoft Advertising customer ID in Settings → Paid ads first.');
    const developerToken = input.developerToken.trim();
    // Blank keeps the developer token already saved; the first connection needs one.
    const current = developerToken ? null : await stored();
    const keep = current?.secrets?.developerToken ?? '';
    if (developerToken ? secretProblem(developerToken) : !keep) throw new HttpError(400, 'Paste the full developer token from the Microsoft Advertising Developer Portal.');
    const state = b64(randomBytes(32));
    const verifier = b64(randomBytes(48));
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const sealed = sealMicrosoft('state', { state, verifier, session: digest(token), expires: now() + stateSeconds * 1000,
      developerToken: developerToken || null }, key());
    const url = new URL(authorizeUrl);
    for (const [name, value] of Object.entries({ client_id: clientId(), response_type: 'code', redirect_uri: redirectUri(), response_mode: 'query',
      scope: microsoftScope, state, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account' })) url.searchParams.set(name, value);
    return { url: url.toString(), cookie: sealed, seconds: stateSeconds };
  }

  /** Redeems Microsoft's code for the refresh token and saves it sealed with the developer token. */
  async function finish(token, input, stateCookie) {
    if (!object(input) || typeof input.code !== 'string' || typeof input.state !== 'string' || input.code.length > 4096 || input.state.length > 200)
      throw new HttpError(400, 'Invalid Microsoft Advertising sign-in.');
    if (!declared()) throw unavailable();
    await authorized(token, true, async () => {});
    const pending = openMicrosoft('state', stateCookie, key());
    if (!pending || !sameText(pending.state, input.state) || !sameText(pending.session, digest(token)) || !(pending.expires > now()))
      throw new HttpError(409, 'This sign-in expired or started in another session. Choose Connect again.');
    const developerToken = pending.developerToken || (await stored())?.secrets?.developerToken;
    if (!developerToken) throw new HttpError(409, 'Paste the developer token and choose Connect again.');
    const body = new URLSearchParams({ client_id: clientId() ?? '', grant_type: 'authorization_code', code: input.code, redirect_uri: redirectUri(),
      code_verifier: pending.verifier, scope: microsoftScope });
    if (env.HUB_MSADS_CLIENT_SECRET) body.set('client_secret', env.HUB_MSADS_CLIENT_SECRET);
    let grant;
    try {
      const response = await fetchImpl(tokenUrl, { method: 'POST', redirect: 'error', body, signal: AbortSignal.timeout(20000) });
      grant = await response.json().catch(() => null);
      if (!response.ok) {
        // Microsoft's error code only (AADSTS…), never its text, which can echo what was sent.
        const code = /AADSTS\d{5,6}/.exec(String(grant?.error_description ?? ''))?.[0] ?? String(grant?.error ?? response.status).slice(0, 40);
        throw new HttpError(502, `Microsoft refused the sign-in (${code}). Check the client ID, the redirect address and, for a Web redirect, HUB_MSADS_CLIENT_SECRET.`);
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(503, 'Microsoft could not be reached. Try again.');
    }
    if (typeof grant?.refresh_token !== 'string' || secretProblem(grant.refresh_token))
      throw new HttpError(502, 'Microsoft returned no refresh token. Make sure the sign-in asked for offline access, then connect again.');
    const sealed = sealMicrosoft('connection', { refreshToken: grant.refresh_token, developerToken }, key());
    await authorized(token, true, db => db.query("select private.save_ad_connection('microsoft', $1)", [sealed]));
    return { connected: true };
  }

  async function disconnect(token) {
    if (!declared()) throw unavailable();
    await authorized(token, true, db => db.query("select private.save_ad_connection('microsoft', null)"));
    return { connected: false };
  }

  /**
   * What the reports' reader signs in with: the connection when one is saved, else the Railway variables, else null. `rotate` stores a
   * refresh token Microsoft handed back, over the revision read; a reconnect since then wins.
   */
  async function access() {
    const current = await stored().catch(() => null);
    if (current?.secrets && clientId() && customerId()) {
      return { clientId: clientId(), clientSecret: env.HUB_MSADS_CLIENT_SECRET || '', refreshToken: current.secrets.refreshToken,
        developerToken: current.secrets.developerToken, customerId: customerId(),
        rotate: async refreshToken => {
          if (secretProblem(refreshToken) || refreshToken === current.secrets.refreshToken) return false;
          const sealed = sealMicrosoft('connection', { ...current.secrets, refreshToken }, key());
          return transaction(pool, async db => (await db.query("select private.rotate_ad_connection('microsoft', $1, $2) as rotated", [current.revision, sealed])).rows[0].rotated === true);
        } };
    }
    const { HUB_MSADS_CLIENT_ID: legacyClient, HUB_MSADS_CLIENT_SECRET: secret, HUB_MSADS_REFRESH_TOKEN: refresh, HUB_MSADS_DEVELOPER_TOKEN: developer,
      HUB_MSADS_CUSTOMER_ID: legacyCustomer } = env;
    const client = clientId() ?? legacyClient, customer = customerId() ?? legacyCustomer;
    if (!client || !refresh || !developer || !customer) return null;
    return { clientId: client, clientSecret: secret || '', refreshToken: refresh, developerToken: developer, customerId: customer, rotate: null };
  }

  async function admin(token, input) {
    if (object(input) && input.action === 'status' && Object.keys(input).length === 1) return status(token);
    if (object(input) && input.action === 'start' && Object.keys(input).length === 2) return start(token, input);
    if (object(input) && input.action === 'disconnect' && Object.keys(input).length === 1) return disconnect(token);
    throw new HttpError(400, 'Invalid Microsoft Advertising request.');
  }
  return { admin, status, start, finish, disconnect, access, redirectUri };
}
