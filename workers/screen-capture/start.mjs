/** Separate private capture service. No Hub database or provider keys. */
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { captureWorker } from '../../server/agents/creative/capture-worker.mjs';

if (process.env.SCREEN_SYNTHETIC_ONLY !== 'true' || !process.env.SCREEN_DEMO_RECIPE_FILE) {
  throw new Error('Explicit synthetic-only worker configuration is required.');
}
const config = JSON.parse(await readFile(process.env.SCREEN_DEMO_RECIPE_FILE, 'utf8'));
const server = captureWorker({ config, token: process.env.SCREEN_WORKER_TOKEN, chromium,
  storageState: process.env.SCREEN_DEMO_STORAGE_STATE || undefined });
server.requestTimeout = 100000;
server.headersTimeout = 10000;
server.listen(Number(process.env.PORT || 8091), process.env.SCREEN_WORKER_BIND || '127.0.0.1');
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
  server.close(() => process.exit(0));
  server.closeAllConnections();
  setTimeout(() => process.exit(1), 10000).unref();
});
