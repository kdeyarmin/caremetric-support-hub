/** Actual Chromium + worker HTTP + local video encoding; no production data or credentials. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { captureWorker } from '../../server/agents/creative/capture-worker.mjs';
import { captureClient } from '../../server/agents/creative/capture-client.mjs';
import { renderScreenClip } from '../../server/agents/creative/screen-editor.mjs';
import { mp4Info } from '../../server/agents/creative/mp4.mjs';
import { ffmpegPath } from '../../server/agents/creative/video.mjs';

const token = randomBytes(32).toString('base64url');
const servers = [];
const listen = async server => {
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
};
const folder = await mkdtemp(join(tmpdir(), 'hub-screen-browser-'));
let outsideRequests = 0, reads = 0, unsafeWrites = 0, scrollReads = 0;
try {
  const outside = await listen(createServer((_, res) => { outsideRequests++; res.end('must not be requested'); }));
  const demo = await listen(createServer(async (req, res) => {
    if (req.url === '/api/demo/scroll' && req.method === 'POST') {
      scrollReads++;
      for await (const chunk of req) { void chunk; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end('{}');
    }
    if (req.url === '/api/demo/search' && req.method === 'POST') {
      reads++;
      for await (const chunk of req) { void chunk; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ label: 'Synthetic results ready' }));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { unsafeWrites++; res.writeHead(405); return res.end(); }
    if (req.url === '/escape') { res.writeHead(302, { Location: outside + '/secret' }); return res.end(); }
    if (req.url === '/unmarked') {
      res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<h1>Dashboard</h1>');
    }
    if (req.url === '/carebase-roster' || req.url === '/carebase-shell-only') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      const content = req.url === '/carebase-roster'
        ? '<h1>Residents</h1><p>Fictional roster ready</p>'
        : '<p>Workspace unavailable</p>';
      return res.end('<!doctype html><html><body><p>Synthetic demo</p><header><h2>Residents</h2></header><main>' + content + '</main></body></html>');
    }
    if (req.url !== '/Dashboard' && req.url !== '/MarketIntelligence?state=OH') { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Disposable fixture</title><style>
      body{font:24px Arial;background:#101116;color:white;margin:0;overflow:hidden} main{position:fixed;left:280px;right:0;top:50px;bottom:0;overflow:auto;padding:20px} aside{position:fixed;inset:0 auto 0 0;width:260px} .marker{position:fixed;top:0;right:20px;z-index:2;margin:4px}
      section{background:#252936;padding:24px} button{font:inherit;padding:12px}
      .marker{color:#ff7a45}
    </style></head><body><p class="marker">Synthetic demo</p><aside>Fixed navigation</aside><main><h1>Dashboard</h1>
      <section><p>Example healthcare market</p><button>Show comparison</button>
      <p id="results">Comparison not loaded</p></section><div style="height:1200px">More fictional results</div></main>
      <img src="${outside}/secret" alt=""><script>
      document.querySelector('main').addEventListener('scroll',()=>fetch('/api/demo/scroll',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).catch(()=>{}),{once:true});
      document.querySelector('button').onclick=async()=>{
        fetch('/api/demo/unsafe',{method:'POST'}).catch(()=>{});
        fetch('${outside}/outside').catch(()=>{});
        const result=await fetch('/api/demo/search',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).then(r=>r.json());
        document.querySelector('#results').textContent=result.label;
      };
      </script></body></html>`);
  }));
  const recipes = [
    { id: 'good', label: 'Synthetic dashboard', product: 'caremetric-intel', steps: [
      { path: '/MarketIntelligence', query: { state: 'OH' }, heading: 'Dashboard', holdMs: 6500, scrollY: 350, action: { kind: 'click', name: 'Show comparison' }, afterText: 'Synthetic results ready' }] },
    { id: 'unmarked', label: 'Missing marker', product: 'caremetric-intel', steps: [
      { path: '/unmarked', heading: 'Dashboard', holdMs: 6000 }] },
    { id: 'redirect', label: 'Redirect refusal', product: 'caremetric-intel', steps: [
      { path: '/escape', heading: 'Dashboard', holdMs: 6000 }] },
  ];
  // This process contains only synthetic fixtures. Preserve the worker's generic
  // HTTP errors, but print browser startup diagnostics in this disposable CI job.
  const diagnosticChromium = { launch: async options => {
    try { return await chromium.launch(options); }
    catch (error) { console.error('Synthetic Chromium startup failed:', error.message); throw error; }
  } };
  const worker = captureWorker({ token, chromium: diagnosticChromium, config: { origin: demo, marker: 'Synthetic demo', syntheticOnly: true,
    recipes, readPostPaths: ['/api/demo/search', '/api/demo/scroll'] } });
  const origin = await listen(worker);
  const client = captureClient({ origin, token });
  assert.equal((await fetch(origin + '/recipes')).status, 401);
  assert.equal((await client.recipes()).length, 3);
  const recording = await client.capture('good');
  assert.equal(recording.contentType, 'video/webm');
  assert.equal(reads, 1);
  assert.equal(scrollReads, 1, 'Wheel event must reach the independently scrolling main pane');
  assert.equal(outsideRequests, 0);
  assert.equal(unsafeWrites, 0);
  const result = await renderScreenClip({ bytes: recording.bytes, options: {
    product: 'caremetric-intel', format: 'landscape', start: 0, end: 6, zoom: 1, focus: 'center',
    title: 'Compare healthcare markets', cta: 'Learn more', captionLines: ['Compare healthcare markets.'], narrate: false, attested: true,
  } });
  assert.deepEqual(mp4Info(result.bytes), { width: 1920, height: 1080, durationSeconds: 11 });
  const output = join(folder, 'review.mp4');
  await writeFile(output, result.bytes);
  const ffmpeg = await ffmpegPath();
  const decoded = spawnSync(ffmpeg, ['-v', 'error', '-i', output, '-map', '0:v:0', '-f', 'null', '-'], { timeout: 30000 });
  assert.equal(decoded.status, 0, 'Encoded MP4 must decode completely');
  await assert.rejects(client.capture('unmarked'));
  await assert.rejects(client.capture('redirect'));
  assert.equal(outsideRequests, 0);
  assert.equal(unsafeWrites, 0);
  const carebaseOrigin = await listen(captureWorker({ token, chromium: diagnosticChromium, config: {
    origin: demo, marker: 'Synthetic demo', syntheticOnly: true,
    recipes: [
      { id: 'carebase-roster', label: 'Synthetic CareBase roster', product: 'carebase', steps: [
        { path: '/carebase-roster', heading: 'Residents', afterText: 'Fictional roster ready', holdMs: 6000 }] },
      { id: 'carebase-shell-only', label: 'Missing workspace', product: 'carebase', steps: [
        { path: '/carebase-shell-only', heading: 'Residents', holdMs: 6000 }] },
    ], readPostPaths: [],
  } }));
  const carebaseClient = captureClient({ origin: carebaseOrigin, token });
  const carebaseRecording = await carebaseClient.capture('carebase-roster');
  assert.equal(carebaseRecording.contentType, 'video/webm', 'Repeated header title must not prevent a real workspace capture');
  await assert.rejects(carebaseClient.capture('carebase-shell-only'), 'Header-only title must not satisfy the workspace heading gate');
  console.log('PASS: real Chromium WebM capture, reviewed click/read and main-pane scroll, external request and write refusal, missing marker/redirect refusal, CareBase duplicate-title and header-only checks, branded MP4 encode and full decode.');
} finally {
  await Promise.all(servers.map(server => new Promise(resolve => {
    server.closeAllConnections();
    server.close(resolve);
  })));
  await rm(folder, { recursive: true, force: true });
}
