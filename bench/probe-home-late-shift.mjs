// Which element changes size between 6.5 s and 8.2 s after first paint?
//   node bench/probe-home-late-shift.mjs <distDir> [rate]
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
const snap = () => p.evaluate(() => {
  const out = {};
  const walk = (el, k) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el); out[k] = { h: Math.round(r.height), y: Math.round(r.top), ff: cs.fontFamily.slice(0, 18), fs: cs.fontSize, lh: cs.lineHeight, pt: cs.paddingTop, pb: cs.paddingBottom, bw: cs.borderTopWidth, tag: el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).join('.') : '') };
    [...el.children].forEach((c, j) => walk(c, k + '.' + j));
  };
  walk(document.querySelector('.obs-home'), '0');
  return out;
});
const wait = async (ms) => { const end = Date.now() + ms; while (Date.now() < end) await p.waitForTimeout(100); };
await wait(6000);
const a = await snap(); const ta = Date.now() - t0;
await wait(2000);
const c = await snap(); const tc = Date.now() - t0;
const changed = Object.keys(a).filter((k) => !c[k] || a[k].h !== c[k].h || a[k].y !== c[k].y || a[k].ff !== c[k].ff || a[k].fs !== c[k].fs || a[k].lh !== c[k].lh || a[k].pt !== c[k].pt || a[k].pb !== c[k].pb || a[k].bw !== c[k].bw);
const leaf = changed.filter((k) => !changed.some((o) => o.startsWith(k + '.')));
console.log(JSON.stringify({ ta, tc, changedCount: changed.length, leaf: leaf.map((k) => ({ k, tag: a[k].tag, before: a[k], after: c[k] })) }, null, 1));
await b.close(); srv.close();
