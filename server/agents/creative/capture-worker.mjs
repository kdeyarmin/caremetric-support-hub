/**
 * A separate, opt-in browser capture worker. Do not run this in the Hub web
 * service or against production. Recipes and demo-only browser state are
 * provisioned by the deployment operator, not supplied by a browser request.
 */
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const captureLimit = 30 * 1024 * 1024;
const idPattern = /^[a-z0-9][a-z0-9-]{0,59}$/;
const privateHost = hostname => ['localhost', '127.0.0.1', '[::1]'].includes(hostname) || /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.railway\.internal$/.test(hostname);
const fail = message => new Error(message);
export function privateOrigin(raw) {
  let url;
  try { url = new URL(raw); } catch { throw fail('A private demo or worker origin is required.'); }
  if (!['http:', 'https:'].includes(url.protocol) || !privateHost(url.hostname) || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw fail('Only an exact private, isolated origin is accepted.');
  return url.origin;
}
const shortText = (s, max = 100) => typeof s === 'string' && s.trim().length && s.length <= max && !/[\u0000-\u001f\u007f]/.test(s);
const routePath = path => typeof path === 'string' && /^\/[A-Za-z0-9/_-]*$/.test(path) && !path.includes('//') &&
  !/(^|\/)(login|logout|admin|billing|settings|account|reset-password|forgot-password|oauth|auth)(\/|$)/i.test(path);
const exactKeys = (value, required, optional = []) => value && typeof value === 'object' && !Array.isArray(value) &&
  required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
// Only reviewed Intel market selectors are allowed; credentials, redirects,
// arbitrary URL values and user-supplied query strings are not accepted.
const queryPatterns = Object.freeze({
  state: /^[A-Z]{2}$/, county: /^\d{5}$/,
  report: /^[a-z][a-z0-9-]{0,39}$/, setting: /^[a-z][a-z0-9_-]{0,39}$/,
  view: /^[a-z][a-z0-9_-]{0,39}$/, tab: /^[a-z][a-z0-9_-]{0,39}$/,
});
function reviewedStepPath(step) {
  if (step.query === undefined) return step.path;
  if (step.query === null || typeof step.query !== 'object' || Array.isArray(step.query))
    throw fail('Only exact reviewed market selectors are allowed.');
  const entries = Object.entries(step.query);
  if (!entries.length || entries.length > Object.keys(queryPatterns).length ||
      entries.some(([key, value]) => !Object.hasOwn(queryPatterns, key) ||
        typeof value !== 'string' || !queryPatterns[key].test(value)))
    throw fail('Only exact reviewed market selectors are allowed.');
  return step.path + '?' + new URLSearchParams(entries).toString();
}
export function validateCaptureConfig(input) {
  if (!exactKeys(input, ['origin', 'syntheticOnly', 'marker', 'recipes'], ['readPostPaths']) || input.syntheticOnly !== true || !shortText(input.marker) ||
    !Array.isArray(input.recipes) || !input.recipes.length || input.recipes.length > 20) throw fail('Use a reviewed synthetic-only demo configuration.');
  const origin = privateOrigin(input.origin);
  const seen = new Set();
  const recipes = input.recipes.map(recipe => {
    if (!exactKeys(recipe, ['id', 'label', 'product', 'steps']) || typeof recipe.id !== 'string' || !idPattern.test(recipe.id) || seen.has(recipe.id) || !shortText(recipe.label) ||
      !['caremetric-intel', 'carebase'].includes(recipe.product) || !Array.isArray(recipe.steps) || !recipe.steps.length || recipe.steps.length > 8)
      throw fail('Invalid reviewed capture recipe.');
    seen.add(recipe.id);
    let holds = 0;
    const steps = recipe.steps.map(step => {
      if (!exactKeys(step, ['path', 'heading', 'holdMs'], ['action', 'afterText', 'scrollY', 'query']) || !routePath(step.path) || !shortText(step.heading) ||
          !Number.isInteger(step.holdMs) || step.holdMs < 1200 || step.holdMs > 7000 ||
          (step.scrollY !== undefined && (!Number.isInteger(step.scrollY) || step.scrollY < 0 || step.scrollY > 1800)))
        throw fail('Invalid capture step.');
      if (step.query !== undefined && (recipe.product !== 'caremetric-intel' || !['/MarketIntelligence', '/CountyIntelligence', '/MarketBriefs', '/Competitors'].includes(step.path)))
        throw fail('Market selectors are only allowed on reviewed Intel market routes.');
      reviewedStepPath(step);
      holds += step.holdMs;
      if (step.action) {
        const a = step.action;
        if (!exactKeys(a, ['kind', 'name'], ['value']) || !['click', 'fill'].includes(a.kind) || !shortText(a.name) ||
          /password|email|phone|sign.?in|sign.?out|save|delete|submit|send|publish|purchase|invite|payment/i.test(a.name) ||
          (a.kind === 'fill' ? !shortText(a.value, 80) : a.value !== undefined) || !shortText(step.afterText))
          throw fail('Only reviewed non-destructive demo interactions are allowed.');
      }
      return step;
    });
    if (holds < 6000 || holds > 36000) throw fail('A recipe must hold its scenes for 6–36 seconds.');
    return { ...recipe, steps };
  });
  // The CareBase resident roster and its application shell require reviewed,
  // read-only SQL RPCs. Forward the real security checks to the synthetic
  // service; never fabricate their responses or bypass its authorization.
  // No arbitrary /rest, auth, function, or storage POST paths are accepted.
  const carebaseReadRpcs = [
    '/rest/v1/rpc/get_product_module_access',
    '/rest/v1/rpc/get_resident_list_summary',
    '/rest/v1/rpc/get_my_mfa_policy',
    '/rest/v1/rpc/get_my_mfa_status',
    '/rest/v1/rpc/identity_assurance_is_current',
    '/rest/v1/rpc/get_current_idle_session_lock',
  ];
  const carebaseOnly = recipes.every(recipe => recipe.product === 'carebase');
  const readPostPaths = input.readPostPaths ?? [];
  if (!Array.isArray(readPostPaths) || readPostPaths.length > 20 ||
      readPostPaths.some(p => !routePath(p) || !(p.startsWith('/api/') || (carebaseOnly && carebaseReadRpcs.includes(p))))) throw fail('Only exact reviewed read-only demo API paths are allowed.');
  return { origin, marker: input.marker, recipes, readPostPaths };
}

/** Same isolated origin only. POST is limited to explicitly reviewed read RPCs
 * on a disposable synthetic service; no credentials or external requests. */
export function allowedCaptureRequest(config, url, method) {
  try {
    const target = new URL(url);
    return target.origin === config.origin &&
      (['GET', 'HEAD'].includes(method) || (method === 'POST' && config.readPostPaths.includes(target.pathname) && !target.search));
  } catch { return false; }
}

/** Browser library is injected for testability and installed only in the isolated worker. */
export async function captureRecipe({ chromium, config, recipeId, storageState, signal }) {
  const recipe = config.recipes.find(r => r.id === recipeId);
  if (!recipe) throw fail('Unknown recipe.');
  signal?.throwIfAborted();
  const folder = await mkdtemp(join(tmpdir(), 'hub-demo-capture-'));
  let browser, context;
  let cancelled = false;
  const stop = () => { cancelled = true; void browser?.close().catch(() => {}); };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    browser = await chromium.launch({ headless: true, chromiumSandbox: true, timeout: 10000 });
    if (cancelled || signal?.aborted) throw fail('Capture cancelled.');
    context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1,
      recordVideo: { dir: folder, size: { width: 1280, height: 720 } }, serviceWorkers: 'block', acceptDownloads: false,
      ...(storageState ? { storageState } : {}) });
    context.setDefaultTimeout(5000);
    // Resolve redirects without following them in the browser. Every Location
    // must stay on the isolated origin; the worker also requires network-level isolation.
    await context.route('**/*', async route => {
      if (!allowedCaptureRequest(config, route.request().url(), route.request().method())) return route.abort();
      let response;
      try {
        response = await route.fetch({ maxRedirects: 0, timeout: 10000 });
        if (response.status() >= 300 && response.status() < 400 && response.status() !== 304) {
          const location = response.headers().location;
          if (!location || !allowedCaptureRequest(config, new URL(location, route.request().url()).href, 'GET')) return await route.abort();
          // Refuse all network redirects; use a canonical fixture route in the reviewed recipe.
          return await route.abort();
        }
        return await route.fulfill({ response });
      } catch { await route.abort().catch(() => {}); }
      finally { await response?.dispose().catch(() => {}); }
    });
    if (typeof context.routeWebSocket !== 'function') throw fail('The isolated worker requires WebSocket interception support.');
    await context.routeWebSocket('**/*', socket => socket.close());
    const page = await context.newPage();
    const video = page.video();
    context.on('page', popup => { if (popup !== page) void popup.close().catch(() => {}); });
    page.on('dialog', dialog => void dialog.dismiss().catch(() => {}));
    const verify = async step => {
      const actual = new URL(page.url());
      if (actual.origin !== config.origin || actual.pathname + actual.search !== reviewedStepPath(step) || actual.hash) throw fail('The demo redirected away from the reviewed route.');
      // Fixture banner and page heading must both be visible before capturing usable material.
      await page.getByText(config.marker, { exact: true }).waitFor({ state: 'visible' });
      // CareBase's shell repeats the route title outside the main workspace.
      // Require the actual main-content H1, not the header's duplicate title.
      const heading = recipe.product === 'carebase'
        ? page.getByRole('main').getByRole('heading', { name: step.heading, exact: true, level: 1 })
        : page.getByRole('heading', { name: step.heading, exact: true });
      await heading.waitFor({ state: 'visible' });
    };
    for (const step of recipe.steps) {
      signal?.throwIfAborted();
      await page.goto(config.origin + reviewedStepPath(step), { waitUntil: 'domcontentloaded', timeout: 9000 });
      await verify(step);
      if (step.action?.kind === 'click') {
        await page.getByRole('button', { name: step.action.name, exact: true }).click();
        await verify(step);
      }
      if (step.action?.kind === 'fill') {
        await page.getByRole('textbox', { name: step.action.name, exact: true }).fill(step.action.value);
        await verify(step);
      }
      if (step.afterText) await page.getByText(step.afterText, { exact: true }).waitFor({ state: 'visible' });
      if (step.scrollY) {
        // Chromium starts the mouse at (0,0). Wheel events there may hit a
        // fixed sidebar instead of the application's independently scrolling main pane.
        const viewport = page.viewportSize();
        const main = await page.locator('main, [role="main"]').first().boundingBox({ timeout: 1000 }).catch(() => null);
        const left = Math.max(0, main?.x ?? 0), top = Math.max(0, main?.y ?? 0);
        const right = Math.min(viewport.width, main ? main.x + main.width : viewport.width);
        const bottom = Math.min(viewport.height, main ? main.y + main.height : viewport.height);
        await page.mouse.move(right > left ? (left + right) / 2 : viewport.width / 2,
          bottom > top ? (top + bottom) / 2 : viewport.height / 2);
        await page.mouse.wheel(0, step.scrollY);
      }
      await page.waitForTimeout(step.holdMs);
      await verify(step);
    }
    await context.close(); context = null;
    const file = await video.path();
    if ((await stat(file)).size > captureLimit) throw fail('Capture too large.');
    signal?.throwIfAborted();
    return await readFile(file);
  } finally {
    signal?.removeEventListener('abort', stop);
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
    await rm(folder, { recursive: true, force: true });
  }
}

const safeToken = token => typeof token === 'string' && /^[A-Za-z0-9_-]{32,200}$/.test(token);
const equalToken = (provided, secret) => typeof provided === 'string' && /^[\x20-\x7e]+$/.test(provided) && provided.length === secret.length && timingSafeEqual(Buffer.from(provided), Buffer.from(secret));

export function captureWorker({ config: raw, token, chromium, storageState }) {
  if (!safeToken(token)) throw fail('A separate capture worker token is required.');
  const config = validateCaptureConfig(raw);
  let busy = false;
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const json = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (!equalToken(req.headers.authorization, 'Bearer ' + token)) return json(401, { error: 'Unauthorized' });
    if (req.method === 'GET' && req.url === '/recipes') return json(200, { recipes: config.recipes.map(({ id, label, product }) => ({ id, label, product })) });
    if (req.method !== 'POST' || req.url !== '/capture' || req.headers['content-type'] !== 'application/json') return json(404, { error: 'Unavailable' });
    if (busy) return json(409, { error: 'A capture is already running.' });
    busy = true;
    const disconnected = new AbortController();
    const cancel = () => { if (!res.writableEnded) disconnected.abort(); };
    res.on('close', cancel);
    const signal = AbortSignal.any([disconnected.signal, AbortSignal.timeout(90000)]);
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 1024) throw fail('Invalid capture request.'); chunks.push(chunk); }
      const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!exactKeys(request, ['recipeId']) || typeof request.recipeId !== 'string' || !idPattern.test(request.recipeId) || !config.recipes.some(r => r.id === request.recipeId))
        return json(400, { error: 'Choose a reviewed recipe.' });
      const bytes = await captureRecipe({ chromium, config, recipeId: request.recipeId, storageState, signal });
      if (!res.destroyed) { res.writeHead(200, { 'Content-Type': 'video/webm', 'Content-Length': bytes.length }); res.end(bytes); }
    } catch {
      if (!res.destroyed && !res.headersSent) json(422, { error: 'The isolated demo could not be recorded.' });
    } finally { busy = false; res.removeListener('close', cancel); }
  });
}

// Standalone worker process, never automatically started by the Hub.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.SCREEN_SYNTHETIC_ONLY !== 'true' || !process.env.SCREEN_DEMO_RECIPE_FILE)
    throw fail('Explicit synthetic-only worker configuration is required.');
  const config = JSON.parse(await readFile(process.env.SCREEN_DEMO_RECIPE_FILE, 'utf8'));
  const { chromium } = await import('playwright');
  const server = captureWorker({ config, token: process.env.SCREEN_WORKER_TOKEN, chromium, storageState: process.env.SCREEN_DEMO_STORAGE_STATE || undefined });
  server.requestTimeout = 100000;
  server.headersTimeout = 10000;
  server.listen(Number(process.env.PORT || 8091), process.env.SCREEN_WORKER_BIND || '127.0.0.1');
}
