import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { normalizePhone } from './sms-provider.mjs';

export const sessionCookie = '__Host-caremetric_session';
export const challengeCookie = '__Host-caremetric_challenge';
/** A browser that has signed in to an account before (private.signin_devices): held only to its own sign-in limits. */
export const deviceCookie = '__Host-caremetric_device';
export const deviceCookieSeconds = 180 * 24 * 60 * 60;

/**
 * Who a sign-in request counts against: its address, with an IPv6 address grouped by its /64, which one person controls whole
 * (review of November 29, 2026, sign-in 1). An IPv4 address written as IPv6 (::ffff:203.0.113.7) is the IPv4 address.
 */
export function clientBucket(address) {
  const value = String(address || 'unknown').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(value);
  if (mapped) return mapped[1];
  if (!value.includes(':')) return value;
  const [head, tail = ''] = value.split('::');
  const left = head ? head.split(':') : [], right = value.includes('::') && tail ? tail.split(':') : [];
  if (!value.includes('::') && left.length !== 8) return value;
  const groups = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups.slice(0, 4).map(group => (group.replace(/^0+(?=.)/, '') || '0')).join(':')}::/64`;
}

/** The live session a step-up confirms, with its account's current number, or 401. */
async function stepUpSession(db, sessionToken) {
  const { rows: [session] } = await db.query(`select s.id,s.user_id,s.identity_version,i.phone_e164 from private.sms_sessions s
    join private.sms_identities i on i.user_id=s.user_id and i.identity_version=s.identity_version and i.revoked_at is null
    where s.token_hash=$1 and s.revoked_at is null and s.expires_at>now()`, [digest(sessionToken)]);
  if (!session) throw new HttpError(401, 'Sign in to continue.');
  return session;
}

/** The SQLSTATE hub.authorize_app_command raises for a password session that hasn't confirmed a text code yet. */
export const STEP_UP_SQLSTATE = 'P4031';
export const stepUpMessage = 'Confirm it\'s you with a text code to make this change.';
/** The step-up refusal as the server answers it: 403 step_up_required, which the pages answer with a code dialog. */
export const stepUpRequired = () => Object.assign(new HttpError(403, stepUpMessage, 'step_up_required'), { publicMessage: stepUpMessage });

/** Whether `deviceToken` is a known device of `userId` (private.signin_devices). */
export async function knownDevice(db, deviceToken, userId) {
  if (!deviceToken || !userId || !/^[A-Za-z0-9_-]{43}$/.test(deviceToken)) return false;
  const { rows } = await db.query('select 1 from private.signin_devices where token_hash=$1 and user_id=$2', [digest(deviceToken), userId]);
  return rows.length > 0;
}

/**
 * After a sign-in: the session's browser becomes (or stays) a known device of its account. Returns the device token for the
 * cookie: the one the browser sent when it is already this account's, else a new one.
 */
export async function rememberDevice(pool, sessionToken, deviceToken) {
  const { rows: [session] } = await pool.query('select user_id from private.sms_sessions where token_hash=$1 and revoked_at is null', [digest(sessionToken)]);
  if (!session) return null;
  if (await knownDevice(pool, deviceToken, session.user_id)) {
    await pool.query('update private.signin_devices set last_used_at=now() where token_hash=$1', [digest(deviceToken)]);
    return deviceToken;
  }
  const value = token();
  await pool.query('insert into private.signin_devices(token_hash,user_id) values($1,$2)', [digest(value), session.user_id]);
  return value;
}
export const digest = value => createHash('sha256').update(value).digest('hex');
export const token = () => randomBytes(32).toString('base64url');
export const cookie = (name, value, seconds) => `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${seconds}`;
export function readCookie(header, name) {
  const values = (header || '').split(';').map(part => part.trim()).filter(part => part.startsWith(`${name}=`));
  if (values.length !== 1) return null;
  const value = values[0].slice(name.length + 1);
  return /^[a-zA-Z0-9_-]{43}$/.test(value) ? value : null;
}
export class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
export async function transaction(pool, operation) {
  const connection = await pool.connect();
  try {
    await connection.query('begin');
    await connection.query("set local statement_timeout='12s'");
    const result = await operation(connection);
    await connection.query('commit');
    return result;
  } catch (error) {
    await connection.query('rollback').catch(() => {});
    throw error;
  } finally { connection.release(); }
}

/**
 * The least time a refused code takes to answer. A registered number's verify waits for its send and asks the provider; an
 * unregistered one has nothing to ask and answered at once, so the timing said which numbers are registered, which `start` is
 * careful never to (review of November 29, 2026, sign-in 3). Every refusal now takes at least this long.
 */
export const refusedVerifyFloorMs = 1500;

export function smsAuth({ pool, provider, log = console, refusedFloorMs = refusedVerifyFloorMs, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  // Codes in flight, by challenge: a verify for one waits for its send to be recorded (in this process).
  const deliveries = new Map();
  // The text is sent after the challenge is committed and outside the global lock, so a registered and an unregistered number
  // get the same answer at the same speed, and a slow provider never holds up other sign-ins. A failed send is not reported to
  // the requester (that would say the number is registered); they ask again after the 60-second wait.
  const deliver = (id, phone) => {
    const delivery = (async () => {
      try {
        const providerId = await provider.send(phone);
        await pool.query('update private.sms_challenges set provider_id=$2 where id=$1 and consumed_at is null', [id, providerId]);
      } catch {
        log.warn?.('An SMS sign-in code could not be sent; the requester can ask again.');
      }
    })().finally(() => deliveries.delete(id));
    deliveries.set(id, delivery);
  };
  return {
    async start(rawPhone, clientAddress, deviceToken = null) {
      const phone = normalizePhone(rawPhone);
      if (!phone) throw new HttpError(400, 'Enter a mobile number with country code.');
      const browserToken = token();
      const id = randomUUID();
      const phoneHash = digest(phone);
      const clientHash = digest(clientBucket(clientAddress));
      const registered = await transaction(pool, async db => {
        // Global + per-number persisted limits also cover restarts and multiple replicas. The global cap guards real
        // sends, so requests for unregistered numbers (which send nothing) cannot use it up and lock the owner out;
        // those stay bounded per visitor and per number.
        await db.query("select pg_advisory_xact_lock(hashtextextended('hub_sms_start',0))");
        const { rows: [identity] } = await db.query('select * from private.usable_sms_identity($1)', [phone]);
        // Each requester has its own limits on a number (five codes in 15 minutes, one a minute). The shared ones (the number's
        // ten, and the hundred texts of everyone's) let a stranger keep the owner from signing in, so a browser that has signed in
        // to this account before is held only to its own (review of November 29, 2026, sign-in 1).
        const known = await knownDevice(db, deviceToken, identity?.user_id);
        const { rows: [limits] } = await db.query(`select
          count(*) filter(where user_id is not null) as total,
          count(*) filter(where phone_hash=$1) as phone_count,
          count(*) filter(where phone_hash=$1 and client_hash=$2) as requester_count,
          count(*) filter(where client_hash=$2) as client_count,
          count(*) filter(where phone_hash=$1 and client_hash=$2 and created_at>now()-interval '60 seconds') as recent
          from private.sms_challenges where created_at>now()-interval '15 minutes'`, [phoneHash, clientHash]);
        if (Number(limits.requester_count) >= 5 || Number(limits.client_count) >= 30 || Number(limits.recent) > 0
          || (!known && (Number(limits.total) >= 100 || Number(limits.phone_count) >= 10))) {
          throw new HttpError(429, 'Please wait before requesting another code.');
        }
        // A new code leaves the number's other codes as they are: each is checked against its own verification, so a stranger's
        // request no longer voids the code the owner is about to type. Each still takes five tries and lasts ten minutes.
        await db.query(`insert into private.sms_challenges(id,user_id,identity_version,phone_hash,client_hash,browser_hash)
          values($1,$2,$3,$4,$5,$6)`, [id, identity?.user_id ?? null, identity?.identity_version ?? null, phoneHash, clientHash, digest(browserToken)]);
        return Boolean(identity);
      });
      // Unknown numbers receive the same response without creating a user or sending SMS.
      if (registered) deliver(id, phone);
      return { id, browserToken };
    },
    async verify(id, browserToken, code, previousSession) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || '') || !browserToken || !/^[0-9]{6}$/.test(code || '')) {
        throw new HttpError(400, 'The code could not be verified. Request a new code.');
      }
      const started = Date.now();
      await deliveries.get(id);
      const result = await transaction(pool, async db => {
        const { rows: [challenge] } = await db.query(`select c.*,i.phone_e164 from private.sms_challenges c
          left join private.sms_identities i on i.user_id=c.user_id and i.identity_version=c.identity_version and i.revoked_at is null
          where c.id=$1 and c.browser_hash=$2 and c.consumed_at is null and c.expires_at>now() and c.attempts<5
          for update of c`, [id, digest(browserToken)]);
        if (!challenge) return null;
        await db.query('update private.sms_challenges set attempts=attempts+1 where id=$1', [id]);
        let accepted = false;
        if (challenge.provider_id && challenge.phone_e164) {
          try { accepted = await provider.verify(challenge.provider_id, challenge.phone_e164, code); } catch { /* No credentials or code in error output. */ }
        }
        if (!accepted) return null;
        const { rows: [identity] } = await db.query('select * from private.usable_sms_identity($1)', [challenge.phone_e164]);
        if (!identity || identity.user_id!==challenge.user_id || identity.identity_version!==challenge.identity_version) return null;
        await db.query('update private.sms_identities set verified_at=coalesce(verified_at,now()) where user_id=$1 and identity_version=$2', [challenge.user_id,challenge.identity_version]);
        await db.query('update private.sms_challenges set consumed_at=now() where id=$1', [id]);
        const sessionToken = token();
        const sessionId = randomUUID();
        await db.query(`insert into private.sms_sessions(id,token_hash,user_id,identity_version,expires_at)
          values($1,$2,$3,$4,now()+interval '8 hours')`, [sessionId, digest(sessionToken), challenge.user_id, challenge.identity_version]);
        if (previousSession) await db.query('update private.sms_sessions set revoked_at=now() where token_hash=$1', [digest(previousSession)]);
        return sessionToken;
      });
      if (!result) {
        const left = refusedFloorMs - (Date.now() - started);
        if (left > 0) await wait(left);
        throw new HttpError(401, 'The code is incorrect, expired, or already used.');
      }
      return result;
    },
    rememberDevice: (sessionToken, deviceToken) => rememberDevice(pool, sessionToken, deviceToken),
    /**
     * Texts a code to the signed-in person's own number, to confirm the session before its first owner command (owner decision,
     * November 29, 2026: a password session runs commands once it has confirmed a text code; hub.authorize_app_command). The
     * requester's own limits apply; the shared ones don't, because the session is already signed in.
     */
    async stepUpStart(sessionToken, clientAddress) {
      if (!sessionToken) throw new HttpError(401, 'Sign in to continue.');
      const browserToken = token();
      const id = randomUUID();
      const clientHash = digest(clientBucket(clientAddress));
      const phone = await transaction(pool, async db => {
        await db.query("select pg_advisory_xact_lock(hashtextextended('hub_sms_start',0))");
        const session = await stepUpSession(db, sessionToken);
        const phoneHash = digest(session.phone_e164);
        const { rows: [limits] } = await db.query(`select
          count(*) filter(where phone_hash=$1 and client_hash=$2) as requester_count,
          count(*) filter(where phone_hash=$1 and client_hash=$2 and created_at>now()-interval '60 seconds') as recent
          from private.sms_challenges where created_at>now()-interval '15 minutes'`, [phoneHash, clientHash]);
        if (Number(limits.requester_count) >= 5 || Number(limits.recent) > 0) throw new HttpError(429, 'Please wait before requesting another code.');
        await db.query(`insert into private.sms_challenges(id,user_id,identity_version,phone_hash,client_hash,browser_hash)
          values($1,$2,$3,$4,$5,$6)`, [id, session.user_id, session.identity_version, phoneHash, clientHash, digest(browserToken)]);
        return session.phone_e164;
      });
      deliver(id, phone);
      return { id, browserToken, phoneEnding: phone.slice(-4) };
    },
    /** Confirms the session with the code stepUpStart sent: it may run owner commands for the rest of its eight hours. */
    async stepUpVerify(sessionToken, id, browserToken, code) {
      if (!sessionToken) throw new HttpError(401, 'Sign in to continue.');
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || '') || !browserToken || !/^[0-9]{6}$/.test(code || '')) {
        throw new HttpError(400, 'Enter the six-digit code from the text.');
      }
      const started = Date.now();
      await deliveries.get(id);
      const confirmed = await transaction(pool, async db => {
        const session = await stepUpSession(db, sessionToken);
        const { rows: [challenge] } = await db.query(`select c.* from private.sms_challenges c
          where c.id=$1 and c.browser_hash=$2 and c.user_id=$3 and c.identity_version=$4
            and c.consumed_at is null and c.expires_at>now() and c.attempts<5 for update`, [id, digest(browserToken), session.user_id, session.identity_version]);
        if (!challenge) return false;
        await db.query('update private.sms_challenges set attempts=attempts+1 where id=$1', [id]);
        let accepted = false;
        if (challenge.provider_id) {
          try { accepted = await provider.verify(challenge.provider_id, session.phone_e164, code); } catch { /* No credentials or code in error output. */ }
        }
        if (!accepted) return false;
        await db.query('update private.sms_challenges set consumed_at=now() where id=$1', [id]);
        await db.query('update private.sms_sessions set stepped_up_at=now() where id=$1 and revoked_at is null', [session.id]);
        return true;
      });
      if (!confirmed) {
        const left = refusedFloorMs - (Date.now() - started);
        if (left > 0) await wait(left);
        // 422, not 401: the person is still signed in, and only this code was wrong.
        throw new HttpError(422, 'The code is incorrect, expired, or already used. Request a new code.');
      }
      return { confirmed: true };
    },
    async logout(sessionToken) {
      if (sessionToken) await pool.query('update private.sms_sessions set revoked_at=now() where token_hash=$1', [digest(sessionToken)]);
    },
  };
}

/** The Hub is private to its owner, the platform administrator. Every check rereads the database, so revoking access takes effect on the next request. */
export function ownerAccess(pool) {
  return { allows: token => withSession(pool, token, async db => { await db.query('select hub.authorize_app_admin()'); return true; }).catch(error => {
    // Only an answer about this sign-in means "not the owner": a missing, expired or revoked session (401 / 28000) or one without
    // owner permission (42501). A busy or unreachable database is an outage: it must not sign the owner out or call the Hub private.
    if ((error instanceof HttpError && [401, 403].includes(error.status)) || ['28000', '42501'].includes(error?.code)) return false;
    throw error;
  }) };
}

export async function withSession(pool, sessionToken, operation, required = true, options = {}) {
  // A command a password session can't run yet comes back as one answer every module passes through (an HttpError).
  return withSessionTransaction(pool, sessionToken, operation, required, options).catch(error => {
    if (error?.code === STEP_UP_SQLSTATE) throw stepUpRequired();
    throw error;
  });
}
async function withSessionTransaction(pool, sessionToken, operation, required, { confirmed: readConfirmed = false } = {}) {
  return transaction(pool, async db => {
    let session = null;
    if (sessionToken) {
      const result = await db.query(`select s.id,s.user_id,s.auth_method from private.sms_sessions s
        join private.sms_identities i on i.user_id=s.user_id and i.identity_version=s.identity_version
        where s.token_hash=$1 and s.revoked_at is null and s.expires_at>now() and i.revoked_at is null
          and (s.auth_method='sms' or exists(select 1 from private.password_credentials c
            where c.user_id=s.user_id and c.identity_version=s.identity_version and c.credential_version=s.credential_version))`, [digest(sessionToken)]);
      session = result.rows[0] ?? null;
    }
    if (!session && required) throw new HttpError(401, 'Sign in to continue.');
    // Whether the session may run owner commands now (20261129135000_command_step_up.sql), read as the server before the role
    // changes, and on its own so a database without the column still answers.
    if (session && readConfirmed) {
      session.confirmed = (session.auth_method ?? 'sms') === 'sms';
      if (!session.confirmed) {
        await db.query('savepoint step_up');
        try { session.confirmed = Boolean((await db.query('select stepped_up_at from private.sms_sessions where id=$1', [session.id])).rows[0]?.stepped_up_at); }
        catch { await db.query('rollback to savepoint step_up'); }
      }
    }
    await db.query(session ? 'set local role authenticated' : 'set local role anon');
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(session
      ? { sub: session.user_id, role: 'authenticated', sms_session_id: session.id, amr: [{ method: session.auth_method ?? 'sms' }] }
      : { role: 'anon' })]);
    return operation(db, session);
  });
}
