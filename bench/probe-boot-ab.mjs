// Local A/B of boot timing: node bench/probe-boot-ab.mjs <distDir> <reps> <cpuRate> <latencyMs>
// Fresh browser + context per rep (cold). Measures goto -> landing visible, and goto -> ready.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { chromium } from '@playwright/test';
const [dir, reps = '5', rate = '4', lat = '40'] = process.argv.slice(2);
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
const landing = [], ready = [];
for (let i = 0; i < Number(reps); i++) {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
  const c = await b.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const p = await c.newPage();
  const cdp = await c.newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(rate) });
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: Number(lat), downloadThroughput: 5 * 1024 * 1024, uploadThroughput: 1024 * 1024 });
  const t0 = Date.now();
  await p.goto(url, { waitUntil: 'commit' });
  await p.waitForSelector('.obs-home.is-open', { state: 'visible', timeout: 180000 });
  const tl = Date.now() - t0;
  let tr;
  try {
    await p.waitForSelector('html[data-obs-home="ready"], .obs-ribbon', { state: 'attached', timeout: 180000 });
    // old builds have no data-obs-home: ready == the ribbon has mounted (last shell step)
    if (await p.evaluate(() => document.documentElement.dataset.obsHome === undefined)) {
      await p.waitForSelector('.obs-workspace-card[data-workspace="authoring"]', { timeout: 180000 });
    } else await p.waitForSelector('html[data-obs-home="ready"]', { state: 'attached', timeout: 180000 });
  } catch (e) { console.log('ready wait failed', String(e).slice(0, 80)); }
  tr = Date.now() - t0;
  landing.push(tl); ready.push(tr);
  console.log(JSON.stringify({ rep: i + 1, landingMs: tl, readyMs: tr }));
  await b.close();
}
const med = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
console.log(JSON.stringify({ dir, reps: landing.length, cpu: rate, latencyMs: lat, landing, ready, medianLanding: med(landing), medianReady: med(ready) }));
srv.close();
