// TEST-ONLY. Completes Stripe's own hosted payment-method page for the isolated Intel billing acceptance run, from a
// Railway test service whose browser traffic is not rewritten. (The acceptance runtime's egress proxy authenticates
// api.stripe.com with the Sandbox secret key, so Stripe refuses card data its hosted page sends from there.)
// It holds no Stripe key. It opens only a billing.stripe.com portal session URL handed to it by the acceptance agent
// (Ed25519-signed request, public key in BILLING_RELAY_AGENT_PUBLIC_KEY), refuses a page that is not marked Sandbox,
// types only Stripe's public test card, and waits for the portal to return to the isolated Intel test origin.
import http from 'node:http';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { chromium } from 'playwright';

if (process.env.RAILWAY_PROJECT_ID !== '62022a9b-336a-406f-be44-923d53afb6bf' ||
    process.env.RAILWAY_ENVIRONMENT_ID !== '45269b87-9682-4f0b-9ac4-d74a1ab992c2') throw new Error('wrong Railway project or environment');
const agentKey = createPublicKey({ key: Buffer.from(process.env.BILLING_RELAY_AGENT_PUBLIC_KEY ?? '', 'base64'), format: 'der', type: 'spki' });
const RETURN_ORIGIN = 'https://intel-accept-billing-sandbox.up.railway.app';
const TEST_CARD = { number: '4242424242424242', expiry: '12 / 34', cvc: '123', postalCode: '15213' };
const sha = buf => createHash('sha256').update(buf).digest('hex');
const seen = new Set();
const authorized = (req, path, body) => {
  const m = /^(\d{13})\.([A-Za-z0-9_-]{86})$/.exec(String(req.headers['x-relay-auth'] ?? ''));
  if (!m || Math.abs(Date.now() - Number(m[1])) > 60_000 || seen.has(m[0])) return false;
  const ok = verify(null, Buffer.from(`${m[1]}:POST:${path}:${sha(body)}`), agentKey, Buffer.from(m[2], 'base64url'));
  if (ok) seen.add(m[0]);
  return ok;
};
const reply = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };

async function fill(url) {
  const browser = await chromium.launch();
  const steps = [];
  let shot = null;
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await page.goto(url, { waitUntil: 'load', timeout: 60_000 });
    await page.getByText(/Sandbox|Test mode/).first().waitFor({ timeout: 30_000 }).catch(() => {});
    const text = await page.locator('body').innerText();
    if (!/\b(Sandbox|Test mode)\b/.test(text)) {
      shot = await page.screenshot({ type: 'jpeg', quality: 45 }).catch(() => null);
      throw new Error('not a Sandbox page: ' + text.replace(/\s+/g, ' ').slice(0, 200));
    }
    steps.push('opened_sandbox_portal');
    const deadline = Date.now() + 45_000, done = new Set();
    while (Date.now() < deadline && done.size < 3) {
      for (const frame of page.frames()) for (const [name, value] of Object.entries(TEST_CARD)) {
        if (done.has(name)) continue;
        const input = frame.locator(`input[name="${name}"]`).first();
        if (await input.count().catch(() => 0) && await input.isVisible().catch(() => false)) { await input.fill(value); done.add(name); }
      }
      if (done.size < 3) await page.waitForTimeout(500);
    }
    steps.push('filled:' + [...done].sort().join(','));
    for (const frame of page.frames()) {
      const link = frame.getByRole('checkbox', { name: /Save my information/i }).first();
      if (await link.count().catch(() => 0) && await link.isChecked().catch(() => false)) { await link.uncheck(); steps.push('link_unticked'); }
    }
    const before = await page.screenshot({ type: 'jpeg', quality: 45 });
    await page.getByRole('button', { name: /^(Add|Save|Update|Confirm)/ }).first().click();
    steps.push('submitted');
    await page.waitForURL(u => u.href.startsWith(RETURN_ORIGIN + '/'), { timeout: 90_000 });
    const back = new URL(page.url());
    steps.push('returned:' + back.pathname + '?' + [...back.searchParams.keys()].join(','));
    return { ok: true, steps, before_jpeg_b64: before.toString('base64') };
  } catch (error) {
    return { ok: false, steps, error: String(error?.message ?? error).slice(0, 300), ...(shot ? { before_jpeg_b64: shot.toString('base64') } : {}) };
  } finally { await browser.close(); }
}

http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/healthz') return reply(res, 200, { ok: true });
  if (path !== '/fill' || req.method !== 'POST') return reply(res, 404, {});
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  if (body.length > 4096 || !authorized(req, path, body)) return reply(res, 401, {});
  let url;
  try { url = new URL(JSON.parse(body.toString('utf8')).url); } catch { return reply(res, 400, {}); }
  if (url.origin !== 'https://billing.stripe.com' || !url.pathname.startsWith('/p/session/')) return reply(res, 400, { error: 'portal session only' });
  const result = await fill(url.href);
  console.info(JSON.stringify({ event: 'fill', ok: result.ok, steps: result.steps, error: result.error }));
  reply(res, 200, result);
}).listen(Number(process.env.PORT || 8080), '0.0.0.0', () => console.info('Card filler ready (Stripe test card only).'));
