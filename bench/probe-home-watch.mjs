// Fine-grained watch of the landing screen between 4 s and 10 s: what moves, and why.
//   node bench/probe-home-watch.mjs <distDir> [rate]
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
  const r = (s) => { const e = q(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.height), Math.round(b.top)]; };
  const home = q('.obs-home'); const note = q('[data-home-booting-note]');
  return {
    booting: home.hasAttribute('data-booting'), failed: home.hasAttribute('data-boot-failed'), ready: document.documentElement.dataset.obsHome || null,
    homeW: home.clientWidth, homeScroll: home.scrollHeight,
    note: note ? { pos: getComputedStyle(note).position, h: Math.round(note.getBoundingClientRect().height), y: Math.round(note.getBoundingClientRect().top), n: note.textContent.length } : null,
    rootFs: getComputedStyle(document.documentElement).fontSize,
    fontUi: getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim().slice(0, 28),
    fontSans: getComputedStyle(document.documentElement).getPropertyValue('--font-sans').trim().slice(0, 28),
    sheets: [...document.styleSheets].map((x) => (x.href || 'inline').split('/').pop().slice(0, 24)).join(','),
    h2: (() => { const e = q('.obs-zone--2d h2'); if (!e) return null; const c = getComputedStyle(e); return [c.fontSize, c.fontFamily.slice(0, 22), Math.round(e.getBoundingClientRect().height)]; })(),
    p2: (() => { const e = q('.obs-zone--2d .obs-zone__head p'); if (!e) return null; const c = getComputedStyle(e); return [c.fontSize, Math.round(e.getBoundingClientRect().height)]; })(),
    col2: r('.obs-zone--2d'), col3: r('.obs-zone--3d'), zones: r('section.obs-zones'), hero: r('.obs-home__hero'), head2d: r('.obs-zone--2d .obs-zone__head'),
  };
});
let prev = null;
for (let k = 0; k < 200; k++) {
  const s = await sample(); const key = JSON.stringify(s);
  if (key !== prev) { console.log(JSON.stringify({ t: Date.now() - t0, ...s })); prev = key; }
  if (s.ready === 'ready' && k > 4) break;
  await p.waitForTimeout(50);
}
await b.close(); srv.close();
