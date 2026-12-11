// After removing the duplicate doors: which showcase CTAs remain, and where?
//   node bench/probe-home-ctas.mjs <distDir> [rate]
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
fs.mkdirSync('/tmp/shots', { recursive: true });
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
const p = await ctx.newPage();
const cdp = await ctx.newCDPSession(p);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(rate) });
await p.goto(url, { waitUntil: 'commit' });
await p.waitForSelector('.obs-home.is-open', { timeout: 120000 });
await p.waitForSelector('html[data-obs-home="ready"]', { state: 'attached', timeout: 180000 });
const out = await p.evaluate(() => {
  const ctas = [...document.querySelectorAll('.obs-page__cta')].map((b) => {
    const page = b.closest('.obs-page');
    const r = b.getBoundingClientRect();
    return { text: b.textContent.trim(), attrs: [...b.attributes].map((a) => a.name).filter((n) => n.startsWith('data-')), page: page?.className, y: Math.round(r.top + window.scrollY) };
  });
  const doors = ['#obs-hero-2d', '#obs-hero-3d', '#obs-2d-new', '#obs-create-project'].map((s) => {
    const e = document.querySelector(s); const r = e.getBoundingClientRect();
    return { s, y: Math.round(r.top), visible: r.top >= 0 && r.bottom <= window.innerHeight };
  });
  return { ctas, doors };
});
console.log(JSON.stringify(out, null, 1));
await p.evaluate(() => { const e = document.querySelectorAll('.obs-page')[0]; if (e) e.scrollIntoView({ block: 'end' }); });
await p.waitForTimeout(400);
await p.screenshot({ path: '/tmp/shots/ctas-2d-page.png' });
await b.close(); srv.close();
