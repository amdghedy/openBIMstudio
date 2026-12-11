// With a saved project, how tall is the recent-projects row at first paint vs after?
//   node bench/probe-home-card-height.mjs <distDir> [rate]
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
const cdp = await ctx.newCDPSession(p);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(rate) });

// 1) create one project so the recent-projects grid has a real card
await p.goto(url, { waitUntil: 'commit' });
await p.waitForSelector('.obs-home.is-open', { timeout: 180000 });
await p.waitForSelector('html[data-obs-home="ready"]', { state: 'attached', timeout: 180000 });
await p.fill('#obs-new-name', 'Layout probe');
await p.click('#obs-create-project');
await p.waitForFunction(() => !document.querySelector('.obs-home')?.classList.contains('is-open'), null, { timeout: 120000 });
await p.waitForTimeout(4000);

// 2) reload: first paint with a card, then the settled state
const sample = () => p.evaluate(() => {
  const q = (s) => document.querySelector(s);
  const h = (s) => { const e = q(s); return e ? Math.round(e.getBoundingClientRect().height) : null; };
  const grid = q('#obs-grid');
  const card = q('#obs-grid .obs-card');
  return { zones: h('section.obs-zones'), grid: h('#obs-grid'), card: card ? Math.round(card.getBoundingClientRect().height) : null,
    kids: grid ? grid.children.length : null, stats3d: h('#obs-3d-stats'), note: h('[data-home-booting-note]'),
    cardY: h('.obs-workspace-card[data-workspace="authoring"]'), ready: document.documentElement.dataset.obsHome || null };
});
await p.goto(url, { waitUntil: 'commit' });
await p.waitForSelector('.obs-home.is-open', { timeout: 180000 });
const rows = []; let prev = null;
for (let k = 0; k < 60; k++) {
  const s = await sample(); const key = JSON.stringify(s);
  if (key !== prev) { rows.push({ t: k * 150, ...s }); prev = key; }
  if (s.ready === 'ready' && s.card) break;
  await p.waitForTimeout(150);
}
console.log(JSON.stringify(rows, null, 1));
await p.screenshot({ path: '/tmp/shots/grid-with-card.png' });
await b.close(); srv.close();
