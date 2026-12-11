// Does the two-part entry contract hold in the real app: a click at 1.5 s is acknowledged, then entered at ready?
//   node bench/probe-entry-ack.mjs <distDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { chromium } from '@playwright/test';
const [dir] = process.argv.slice(2);
const types = { '.js':'text/javascript', '.mjs':'text/javascript', '.css':'text/css', '.html':'text/html', '.json':'application/json', '.wasm':'application/wasm', '.svg':'image/svg+xml', '.webmanifest':'application/manifest+json' };
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(dir, p);
  if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'cache-control': 'public, max-age=0, must-revalidate' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${srv.address().port}/`;
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const out = [];
for (let rep = 1; rep <= 2; rep++) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  const row = { rep };
  await p.goto(url, { waitUntil: 'commit' });
  const card = p.locator('.obs-workspace-card[data-workspace="authoring"]');
  await card.waitFor({ state: 'visible', timeout: 90000 });
  const wasReady = await p.evaluate(() => document.documentElement.dataset.obsHome === 'ready');
  row.wasReady = wasReady;
  await p.evaluate(() => (document.querySelector('.obs-workspace-card[data-workspace="authoring"]')).click());
  const ack = await p.evaluate(() => {
    const note = document.querySelector('.obs-home [data-home-booting-note]');
    const ov = document.querySelector('.obs-home');
    return { note: note ? note.textContent.trim().slice(0, 80) : null, queued: ov ? ov.dataset.entryQueued ?? null : null };
  });
  row.ackNote = ack.note; row.ackQueued = ack.queued;
  const t0 = Date.now();
  await p.waitForFunction(() => ['ready', 'failed'].includes(document.documentElement.dataset.obsHome || ''), undefined, { timeout: 120000 });
  row.readyMs = Date.now() - t0;
  row.homeState = await p.evaluate(() => document.documentElement.dataset.obsHome);
  row.homeClosed = (await p.locator('.obs-home.is-open').count()) === 0;
  row.ribbon = await p.locator('.obs-ribbon').isVisible().catch(() => false);
  out.push(row);
  await ctx.close();
}
console.log(JSON.stringify(out, null, 1));
await b.close(); srv.close();
