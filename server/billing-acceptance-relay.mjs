// TEST-ONLY public relay for the isolated Intel billing acceptance run. Never deploy to production.
//
// Stripe and the isolated Intel deployment call this public HTTPS service. It holds NO Stripe key, NO webhook
// signing secret and NO Hub credential. It forwards each allowed request, byte for byte, through an authenticated
// long-poll tunnel to the acceptance Hub receiver (server/billing-acceptance-entry.mjs) that runs in the isolated test
// runtime holding the Sandbox credential, and answers with that receiver's exact status and body. The receiver alone
// verifies Stripe's signature over the unchanged raw body and the synthetic application key.
//
// The tunnel agent proves itself with an Ed25519 signature; only its PUBLIC key is configured here
// (BILLING_RELAY_AGENT_PUBLIC_KEY, base64 SPKI DER). Nothing here logs a body or a header value.
import http from 'node:http';
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';

const fail = message => { throw new Error('Billing relay refused: ' + message); };
if (process.env.RAILWAY_PROJECT_ID !== '62022a9b-336a-406f-be44-923d53afb6bf' ||
    process.env.RAILWAY_ENVIRONMENT_ID !== '45269b87-9682-4f0b-9ac4-d74a1ab992c2') fail('wrong Railway project or environment');
for (const name of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'HUB_DATABASE_URL', 'BILLING_ACCEPTANCE_STRIPE_KEY', 'BILLING_ACCEPTANCE_WEBHOOK_SECRET'])
  if (process.env[name]) fail('credentials must never be configured on the relay');
let agentKey;
try { agentKey = createPublicKey({ key: Buffer.from(process.env.BILLING_RELAY_AGENT_PUBLIC_KEY ?? '', 'base64'), format: 'der', type: 'spki' }); }
catch { fail('agent public key required'); }
if (agentKey.asymmetricKeyType !== 'ed25519') fail('Ed25519 agent key required');

const PUBLIC_ROUTES = new Set(['/api/webhooks/stripe', '/api/apps/entitlements', '/api/apps/trials', '/api/apps/portal',
  '/api/apps/billing', '/api/apps/addons', '/api/apps/usage']);
const FORWARDED = ['content-type', 'stripe-signature', 'authorization'];
const MAX_BODY = 1_000_000, MAX_PENDING = 50, ANSWER_MS = 25_000, POLL_MS = 25_000, SKEW_MS = 60_000;
const queue = [];            // requests waiting for the agent
const pending = new Map();   // id -> { res, timer }
const waiters = [];          // agent long-polls waiting for a request
const seen = new Map();      // signature replay guard
const stats = { forwarded: 0, answered: 0, timeouts: 0, refused: 0 };

const sha = buf => createHash('sha256').update(buf).digest('hex');
const end = (res, status, body = '', type = 'application/json') => {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
};
async function read(req, limit) {
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw Object.assign(new Error('large'), { status: 413 }); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
function agentAuthorized(req, path, body) {
  const header = String(req.headers['x-relay-auth'] ?? '');
  const match = /^(\d{13})\.([A-Za-z0-9_-]{86})$/.exec(header);
  if (!match || Math.abs(Date.now() - Number(match[1])) > SKEW_MS || seen.has(header)) return false;
  const ok = verify(null, Buffer.from(`${match[1]}:${req.method}:${path}:${sha(body)}`), agentKey, Buffer.from(match[2], 'base64url'));
  if (ok) { seen.set(header, Date.now() + SKEW_MS * 2); for (const [k, t] of seen) if (t < Date.now()) seen.delete(k); }
  return ok;
}
function dispatch() {
  while (queue.length && waiters.length) {
    const job = queue.shift(), waiter = waiters.shift();
    clearTimeout(waiter.timer);
    end(waiter.res, 200, JSON.stringify(job));
  }
}

const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://relay.invalid'); } catch { return end(res, 400); }
  const path = url.pathname, started = Date.now();
  try {
    if (path === '/healthz' && req.method === 'GET') return end(res, 200, JSON.stringify({ ok: true, pending: pending.size, queued: queue.length, agents: waiters.length, stats }));
    if (path === '/__tunnel/next' && req.method === 'POST') {
      const body = await read(req, 1024);
      if (!agentAuthorized(req, path, body)) { stats.refused++; return end(res, 401); }
      const waiter = { res, timer: setTimeout(() => { const i = waiters.indexOf(waiter); if (i >= 0) waiters.splice(i, 1); end(res, 204); }, POLL_MS) };
      req.on('close', () => { const i = waiters.indexOf(waiter); if (i >= 0) { waiters.splice(i, 1); clearTimeout(waiter.timer); } });
      waiters.push(waiter); dispatch(); return;
    }
    if (path === '/__tunnel/reply' && req.method === 'POST') {
      const body = await read(req, MAX_BODY * 2);
      if (!agentAuthorized(req, path, body)) { stats.refused++; return end(res, 401); }
      const reply = JSON.parse(body.toString('utf8'));
      const entry = pending.get(reply.id);
      if (!entry) return end(res, 404);
      pending.delete(reply.id); clearTimeout(entry.timer);
      const status = Number.isInteger(reply.status) && reply.status >= 200 && reply.status <= 599 ? reply.status : 502;
      end(entry.res, status, Buffer.from(String(reply.body_b64 ?? ''), 'base64'), String(reply.content_type || 'application/json'));
      stats.answered++;
      console.info(JSON.stringify({ event: 'answered', path: entry.path, status, ms: Date.now() - entry.started }));
      return end(res, 204);
    }
    if (!PUBLIC_ROUTES.has(path) || req.method !== 'POST' || url.search) return end(res, 404);
    if (pending.size >= MAX_PENDING) return end(res, 503, JSON.stringify({ error: 'busy' }));
    const raw = await read(req, MAX_BODY);
    const id = randomUUID();
    const headers = {};
    for (const name of FORWARDED) if (typeof req.headers[name] === 'string') headers[name] = req.headers[name];
    const timer = setTimeout(() => {
      if (!pending.delete(id)) return;
      const i = queue.findIndex(job => job.id === id); if (i >= 0) queue.splice(i, 1);
      stats.timeouts++; end(res, 504, JSON.stringify({ error: 'receiver_unavailable' }));
      console.info(JSON.stringify({ event: 'timeout', path }));
    }, ANSWER_MS);
    pending.set(id, { res, timer, path, started });
    queue.push({ id, method: 'POST', path, headers, body_b64: raw.toString('base64'), body_sha256: sha(raw), received_at: new Date().toISOString() });
    stats.forwarded++; dispatch();
  } catch (error) {
    end(res, error?.status === 413 ? 413 : 400);
  }
});
server.requestTimeout = 60_000;
server.listen(Number(process.env.PORT || 8080), '0.0.0.0', () => console.info('Billing acceptance relay ready (no credentials held).'));
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close(() => process.exit(0)));
