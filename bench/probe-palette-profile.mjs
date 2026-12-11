// Where does one palette keystroke go? CPU profile of a single keypress + in-page latency.
//   node bench/probe-palette-profile.mjs <distDir> [rate]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { chromium } from '@playwright/test';
const [dir, rate = '1'] = process.argv.slice(2);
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
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
const p = await ctx.newPage();
p.on('dialog', (d) => d.accept());
const cdp = await ctx.newCDPSession(p);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(rate) });
await p.goto(url, { waitUntil: 'commit' });
await p.waitForSelector('.obs-home.is-open', { timeout: 120000 });
await p.waitForSelector('html[data-obs-home="ready"]', { state: 'attached', timeout: 180000 });
await p.evaluate(() => document.querySelector('#obs-hero-3d').click());
await p.waitForFunction(() => !document.querySelector('.obs-home')?.classList.contains('is-open'), null, { timeout: 90000 });
await p.waitForSelector('.obs-ribbon', { timeout: 90000 });
await p.waitForTimeout(2500);

await p.keyboard.press('Control+p');
await p.waitForSelector('#obs-command-palette input', { timeout: 20000 });
// instrument the input box: how long from keydown to the list having repainted
await p.evaluate(() => {
  const el = document.querySelector('#obs-command-palette input');
  window.__keys = [];
  el.addEventListener('keydown', () => { window.__k0 = performance.now(); }, true);
  const list = document.getElementById('obs-command-palette');
  const mo = new MutationObserver(() => {
    if (window.__k0) { window.__keys.push(Math.round(performance.now() - window.__k0)); window.__k0 = 0; }
  });
  mo.observe(list, { childList: true, subtree: true, characterData: true });
});
await p.keyboard.type('ar', { delay: 0 });
await p.waitForTimeout(300);

await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
await p.evaluate(() => { window.__keys = []; });
await cdp.send('Profiler.start');
await p.keyboard.type('c', { delay: 0 });
await p.waitForTimeout(400);
const { profile } = await cdp.send('Profiler.stop');
const keys = await p.evaluate(() => window.__keys);
// aggregate self time per function
const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const self = new Map();
const total = profile.samples.length;
const counts = new Map();
for (const id of profile.samples) counts.set(id, (counts.get(id) || 0) + 1);
const dt = (profile.endTime - profile.startTime) / (profile.samples.length || 1);
for (const [id, c] of counts) {
  const n = byId.get(id); if (!n) continue;
  const name = `${n.callFrame.functionName || "(anon)"} ${(n.callFrame.url || "").split("/").pop()}:${n.callFrame.lineNumber + 1}`;
  self.set(name, (self.get(name) || 0) + c * dt);
}
const top = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, us]) => ({ fn: k, ms: +(us / 1000).toFixed(1) }));
console.log(JSON.stringify({ rate: Number(rate), keyLatencyMs: keys, profileWindowMs: +((profile.endTime - profile.startTime) / 1000).toFixed(1), top }, null, 1));
await b.close(); srv.close();
