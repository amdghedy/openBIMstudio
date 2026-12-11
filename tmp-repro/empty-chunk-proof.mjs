// Proof harness: serve the built app, answer ONE chunk with an empty body on its
// first request, then the real file. Reports the boot health record the app
// persisted, so the same run can be compared before and after the fix.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const DIST = path.join(process.cwd(), 'dist');
const MARKER = process.env.MARKER || 'setupBimGapsWiring';
const MODE = process.env.MODE || 'empty'; // 'empty' = zero-byte body, 'abort' = dropped request
const PORT = Number(process.env.PORT || 4180);

const assets = fs.readdirSync(path.join(DIST, 'assets')).filter((f) => f.endsWith('.js'));
const target = assets.find((f) => f.startsWith(MARKER + '-'));
if (!target) { console.error('no chunk contains', MARKER); process.exit(2); }
console.log('target chunk:', target);

const types = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json',
  '.wasm': 'application/wasm', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

let servedEmpty = 0;
let requestsForTarget = 0;
let armed = false;
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const p = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = path.join(DIST, decodeURIComponent(p));
  if (p === '/assets/' + target) {
    requestsForTarget++;
    if (armed && servedEmpty === 0) {
      servedEmpty++;
      if (MODE === 'abort') { req.destroy(); return; }
      res.writeHead(200, { 'content-type': 'application/javascript', 'content-length': '0' });
      return res.end('');
    }
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(fs.readFileSync(path.join(DIST, 'index.html')));
  }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();
const fails = [];
const all = [];
page.on('console', (m) => { all.push(m.type() + ': ' + m.text().slice(0, 220)); if (m.text().includes('✗') || m.text().includes('✓ bim-gaps')) fails.push(m.text().slice(0, 160)); });
page.on('pageerror', (e) => all.push('pageerror: ' + String(e.message).slice(0, 220)));
let warmController = null;
if (process.env.WARM !== '0') {
  // Phase 1: a normal load, so the service worker installs and claims the page.
  await page.goto(`http://127.0.0.1:${PORT}/?warm=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForTimeout(15000);
  warmController = await page.evaluate(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller));
  requestsForTarget = 0;
}
armed = true;
// Phase 2: the load that gets the bad chunk, with the worker already in control.
await page.goto(`http://127.0.0.1:${PORT}/?proof=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
let health = null;
for (let k = 0; k < 90; k++) {
  try { health = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('obs.boot.health.v1') || 'null'); } catch { return null; } }); } catch {}
  if (health) break;
  await page.waitForTimeout(1000);
}
// A reload is the only thing that clears a module the browser already cached
// as empty, so watch for one and read the record the last boot left behind.
const navs = [];
page.on('framenavigated', (f) => { if (f === page.mainFrame()) navs.push(f.url().slice(0, 60)); });
const first = health;
await page.waitForTimeout(25000);
let after = null;
try { after = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('obs.boot.health.v1') || 'null'); } catch { return null; } }); } catch {}
const controlled = await page.evaluate(() => ({
  sw: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
  stalePrompt: !!document.getElementById('obs-stale-build-prompt'),
  staleKey: (() => { try { return sessionStorage.getItem('obs-stale-build-reload'); } catch { return 'n/a'; } })(),
}));
health = { first, after, navigations: navs.length };
const relevant = all.filter((l) => /✗|Cannot read|Failed to fetch|preload|dynamically|error/i.test(l) && !/✓/.test(l));
console.log(JSON.stringify({ warmController, requestsForTarget, servedEmpty, swControlled: controlled, health, bootFails: fails, log: relevant.slice(0, 25) }, null, 1));
await browser.close();
server.close();
