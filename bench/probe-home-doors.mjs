// Do the two visible doors on the first screen actually work, cold, at 1440x900 and 1366x768?
//   node bench/probe-home-doors.mjs <distDir> [rate]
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

const doors = [
  { name: '2d-new', sel: '#obs-2d-new', expect: '#obs-cad-shell' },
  { name: 'create-project', sel: '#obs-create-project', expect: null },
];
for (const vp of [{ width: 1440, height: 900 }, { width: 1366, height: 768 }]) {
  for (const d of doors) {
    const ctx = await b.newContext({ viewport: vp, serviceWorkers: 'block' });
    const p = await ctx.newPage();
    p.on('dialog', (x) => x.accept());
    const cdp = await ctx.newCDPSession(p);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(rate) });
    const row = { viewport: `${vp.width}x${vp.height}`, door: d.name };
    const t0 = Date.now();
    try {
      await p.goto(url, { waitUntil: 'commit' });
      await p.waitForSelector('.obs-home.is-open', { timeout: 120000 });
      await p.waitForSelector('html[data-obs-home="ready"]', { state: 'attached', timeout: 180000 });
      row.readyMs = Date.now() - t0;
      const box = await p.evaluate((sel) => {
        const el = document.querySelector(sel); const r = el.getBoundingClientRect();
        return { top: Math.round(r.top), bottom: Math.round(r.bottom), cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2), vh: window.innerHeight, visibleNoScroll: r.top >= 0 && r.bottom <= window.innerHeight };
      }, d.sel);
      row.button = box;
      if (d.name === 'create-project') await p.fill('#obs-new-name', 'Door probe');
      const tc = Date.now();
      await p.mouse.click(box.cx, box.cy);
      if (d.expect) {
        await p.waitForFunction((s) => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none'; }, d.expect, { timeout: 60000 });
        row.opened = await p.evaluate((s) => { const e = document.querySelector(s); return { display: getComputedStyle(e).display, canvases: e.querySelectorAll('canvas').length, w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height) }; }, d.expect);
      } else {
        await p.waitForFunction(() => !document.querySelector('.obs-home')?.classList.contains('is-open'), null, { timeout: 60000 });
        row.opened = await p.evaluate(() => ({ homeOpen: document.querySelector('.obs-home')?.classList.contains('is-open'), ribbon: !!document.querySelector('.obs-ribbon') }));
      }
      row.clickToOpenMs = Date.now() - tc;
      row.ok = true;
    } catch (e) { row.ok = false; row.error = String(e).slice(0, 120); }
    await p.screenshot({ path: `/tmp/shots/door-${d.name}-${vp.width}x${vp.height}.png` });
    console.log(JSON.stringify(row));
    await ctx.close();
  }
}
await b.close(); srv.close();
