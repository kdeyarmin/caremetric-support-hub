// TEST-ONLY tunnel agent for the isolated Intel billing acceptance run. It runs beside the acceptance Hub receiver
// (server/billing-acceptance-entry.mjs, local mode) and long-polls the public relay (server/billing-acceptance-relay.mjs).
// Each request is passed to the receiver unchanged: the same raw bytes, the same Stripe-Signature and Authorization
// headers; the receiver's exact status and body go back. It signs its relay calls with an Ed25519 private key that never
// leaves this runtime. It records, per request, only the route, status, timing, body digest and, for Stripe events, the
// event id and type (never a body, a signature or a credential), to BILLING_TUNNEL_LOG.
import http from 'node:http';
import fs from 'node:fs';
import { createHash, createPrivateKey, sign } from 'node:crypto';

const relay = new URL(process.env.BILLING_RELAY_ORIGIN ?? '');
if (relay.protocol !== 'https:' || !relay.hostname.endsWith('.up.railway.app') || relay.pathname !== '/') throw new Error('Railway relay origin required');
const receiver = new URL(process.env.BILLING_RECEIVER_ORIGIN ?? 'http://127.0.0.1:8080');
if (receiver.protocol !== 'http:' || receiver.hostname !== '127.0.0.1') throw new Error('local receiver required');
const key = createPrivateKey(fs.readFileSync(process.env.BILLING_RELAY_AGENT_KEY_FILE ?? ''));
const logFile = process.env.BILLING_TUNNEL_LOG;
const ROUTES = /^\/api\/(webhooks\/stripe|apps\/(entitlements|trials|portal|billing|addons|usage))$/;
const sha = buf => createHash('sha256').update(buf).digest('hex');
const record = entry => { if (logFile) fs.appendFileSync(logFile, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n'); };

async function relayCall(path, body) {
  const ts = String(Date.now());
  const signature = sign(null, Buffer.from(`${ts}:POST:${path}:${sha(body)}`), key).toString('base64url');
  return fetch(new URL(path, relay), { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-relay-auth': `${ts}.${signature}` },
    signal: AbortSignal.timeout(40_000), redirect: 'error' });
}
function forward(job, raw) {
  return new Promise(resolve => {
    const headers = { 'content-length': raw.length };
    for (const name of ['content-type', 'stripe-signature', 'authorization']) if (typeof job.headers?.[name] === 'string') headers[name] = job.headers[name];
    const req = http.request(new URL(job.path, receiver), { method: 'POST', headers, timeout: 20_000 }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, content_type: res.headers['content-type'], body: Buffer.concat(chunks) }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve({ status: 502, content_type: 'application/json', body: Buffer.from('{"error":"receiver_unavailable"}') }));
    req.end(raw);
  });
}
async function worker(n) {
  for (;;) {
    try {
      const next = await relayCall('/__tunnel/next', Buffer.from('{}'));
      if (next.status === 204) continue;
      if (next.status !== 200) { record({ worker: n, relay_status: next.status }); await new Promise(r => setTimeout(r, 2000)); continue; }
      const job = await next.json();
      const raw = Buffer.from(job.body_b64, 'base64');
      if (!ROUTES.test(job.path) || sha(raw) !== job.body_sha256) {
        await relayCall('/__tunnel/reply', Buffer.from(JSON.stringify({ id: job.id, status: 400, body_b64: '' }))); continue;
      }
      const started = Date.now();
      const answer = await forward(job, raw);
      let event = null;
      if (job.path === '/api/webhooks/stripe') { try { const e = JSON.parse(raw.toString('utf8')); event = { id: e.id, type: e.type, livemode: e.livemode, created: e.created }; } catch { /* the receiver judged it */ } }
      let outcome = null;
      try { const a = JSON.parse(answer.body.toString('utf8')); outcome = { received: a.received, duplicate: a.duplicate, ignored: a.ignored, error: a.error, status: a.status, linked: a.linked, entitled: a.entitled }; } catch { /* not JSON */ }
      record({ path: job.path, relay_received_at: job.received_at, status: answer.status, ms: Date.now() - started, body_sha256: job.body_sha256,
        signed: typeof job.headers?.['stripe-signature'] === 'string', event, outcome });
      await relayCall('/__tunnel/reply', Buffer.from(JSON.stringify({ id: job.id, status: answer.status, content_type: answer.content_type, body_b64: answer.body.toString('base64') })));
    } catch (error) {
      record({ worker: n, tunnel_error: String(error?.name ?? 'error') });
      await new Promise(r => setTimeout(r, 2000));
    }
  }
}
for (let n = 0; n < Number(process.env.BILLING_TUNNEL_WORKERS || 4); n++) worker(n);
console.info('Billing acceptance tunnel agent polling the relay.');
