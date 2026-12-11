// What changes height inside the 3D zone after first paint?
//   node bench/probe-home-grid.mjs <distDir> [rate]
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
const t0 = Date.now();
await p.goto(url, { waitUntil: 'commit' });
await p.waitForSelector('.obs-home.is-open', { timeout: 180000 });
const sample = () => p.evaluate(() => {
  const q = (s) => document.querySelector(s);
  const h = (s) => { const e = q(s); return e ? Math.round(e.getBoundingClientRect().height) : null; };
  const y = (s) => { const e = q(s); return e ? Math.round(e.getBoundingClientRect().top) : null; };
  const grid = q('#obs-grid');
  const col3 = q('.obs-zone--3d') || q('#obs-grid')?.closest('.obs-zone');
  return {
    zones: h('section.obs-zones'), zonesY: y('section.obs-zones'),
    grid: h('#obs-grid'), gridKids: grid ? grid.children.length : null,
    gridText: grid ? (grid.textContent || '').trim().slice(0, 40) : null,
    col3: col3 ? Math.round(col3.getBoundingClientRect().height) : null,
    col2: h('.obs-zone--2d'), hist2d: h('#obs-2d-history'), stats2d: h('#obs-2d-stats'), stats3d: h('#obs-3d-stats'), ws: h('#obs-workspaces'),
    cardY: y('.obs-workspace-card[data-workspace="authoring"]'),
    hero2dY: y('#obs-hero-2d'), hero3dY: y('#obs-hero-3d'), cta2dY: y('[data-open2d]'), cta3dY: y('[data-open3d]'),
    docH: document.documentElement.scrollHeight,
    ready: document.documentElement.dataset.obsHome || null,
  };
});
let prev = null; const t0s = Date.now(); let shot = false;
for (let k = 0; k < 50; k++) {
  const s = await sample();
  const key = JSON.stringify({ ...s, ready: s.ready });
  if (key !== prev) { console.log(JSON.stringify({ t: Date.now() - t0, ...s })); prev = key; }
  if (!shot) { shot = true; await p.screenshot({ path: '/tmp/shots/grid-first.png' }); }
  if (s.ready === 'ready') break;
  await p.waitForTimeout(150);
}
await p.screenshot({ path: '/tmp/shots/grid-final.png' });
await b.close(); srv.close();
