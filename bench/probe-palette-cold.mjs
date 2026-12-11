// First open of a dialog on a fresh page: how much of it is a module fetch?
//   node bench/probe-palette-cold.mjs <distDir> [rate]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { chromium } from '@playwright/test';
const [dir, rate = '4'] = process.argv.slice(2);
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
const results = [];
for (const cmd of ['arc wall', 'export: views to cad']) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  p.on('dialog', (d) => d.accept());
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(rate) });
  const row = { rate: Number(rate), cmd };
  await p.goto(url, { waitUntil: 'commit' });
  await p.waitForSelector('.obs-home.is-open', { timeout: 120000 });
  await p.waitForSelector('html[data-obs-home="ready"]', { state: 'attached', timeout: 180000 });
  await p.evaluate(() => document.querySelector('#obs-hero-3d').click());
  await p.waitForFunction(() => !document.querySelector('.obs-home')?.classList.contains('is-open'), null, { timeout: 90000 });
  await p.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await p.waitForTimeout(2000);
  await p.evaluate(() => {
    window.__m = { enterToNodeMs: null, nodeToPaintMs: null };
    let tEnter = 0, tNode = 0;
    window.addEventListener('keydown', (e) => { if (e.key === 'Enter') tEnter = performance.now(); }, true);
    const mo = new MutationObserver(() => {
      if (!tEnter || window.__m.enterToNodeMs !== null) return;
      const dlg = document.querySelector('#obs-arc-wall-modal, #obs-export-cad, .obs-form-modal-overlay');
      if (dlg) {
        tNode = performance.now();
        window.__m.enterToNodeMs = Math.round(tNode - tEnter);
        requestAnimationFrame(() => { window.__m.nodeToPaintMs = Math.round(performance.now() - tNode); });
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
  });
  await p.keyboard.press('Control+p');
  await p.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await p.waitForTimeout(200);
  await p.keyboard.type(cmd, { delay: 0 });
  await p.waitForTimeout(300);
  const tBefore = await p.evaluate(() => performance.now());
  await p.keyboard.press('Enter');
  await p.waitForSelector('#obs-arc-wall-modal, #obs-export-cad, .obs-form-modal-overlay', { timeout: 40000 });
  await p.waitForTimeout(400);
  Object.assign(row, await p.evaluate((t0) => {
    const res = performance.getEntriesByType('resource').filter((r) => r.startTime > t0).map((r) => ({ name: (r.name.split('/').pop() || '').slice(0, 40), start: Math.round(r.startTime - t0), dur: Math.round(r.duration), size: r.transferSize }));
    return { ...window.__m, resources: res };
  }, tBefore));
  results.push(row);
  console.log(JSON.stringify(row));
  await ctx.close();
}
console.log(JSON.stringify({ rate: Number(rate), summary: results.map((r) => ({ cmd: r.cmd, node: r.enterToNodeMs, paint: r.nodeToPaintMs, fetches: r.resources.length })) }));
await b.close(); srv.close();
