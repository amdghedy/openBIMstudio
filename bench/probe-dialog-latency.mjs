// How long does a dialog take to appear after the command is chosen, and what fills that window?
//   node bench/probe-dialog-latency.mjs <distDir> [rate]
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
const CMDS = ['Arc Wall', 'Export: Views to CAD', 'Family sketch'];
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
const p = await ctx.newPage();
p.on('dialog', (d) => d.accept());
const cdp = await ctx.newCDPSession(p);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(rate) });
const t0 = Date.now();
await p.goto(url, { waitUntil: 'commit' });
await p.waitForSelector('.obs-home.is-open', { timeout: 120000 });
await p.waitForSelector('html[data-obs-home="ready"]', { state: 'attached', timeout: 180000 });
const readyMs = Date.now() - t0;
// enter the authoring workspace
await p.evaluate(() => document.querySelector('#obs-hero-3d').click());
await p.waitForFunction(() => !document.querySelector('.obs-home')?.classList.contains('is-open'), null, { timeout: 90000 });
await p.waitForSelector('.obs-ribbon', { timeout: 90000 });
await p.waitForTimeout(2000);
await p.evaluate(() => {
  window.__longTasks = [];
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__longTasks.push({ start: Math.round(e.startTime), dur: Math.round(e.duration) }); }).observe({ type: 'longtask', buffered: false });
  } catch {}
});
const rows = [];
for (const cmd of CMDS) {
  const row = { rate: Number(rate), readyMs, cmd };
  try {
    const before = await p.evaluate(() => [...document.body.children].map((e) => e.tagName + '#' + (e.id || '') + '.' + (typeof e.className === 'string' ? e.className.split(/\s+/)[0] : '')).join('|'));
    await p.keyboard.press('Control+p');
    await p.waitForSelector('#obs-command-palette input', { timeout: 20000 });
    await p.fill('#obs-command-palette input', cmd);
    await p.waitForTimeout(700);
    await p.evaluate(() => { window.__lt0 = performance.now(); window.__longTasks = []; });
    const tc = Date.now();
    await p.keyboard.press('Enter');
    let appearedMs = null, appearedNode = null;
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const now = await p.evaluate((prev) => {
        const kids = [...document.body.children].map((e) => e.tagName + '#' + (e.id || '') + '.' + (typeof e.className === 'string' ? e.className.split(/\s+/)[0] : ''));
        const added = kids.filter((k) => !prev.includes(k));
        return { added };
      }, before.split('|'));
      if (now.added.length) { appearedMs = Date.now() - tc; appearedNode = now.added.join(','); break; }
      await p.waitForTimeout(25);
    }
    row.appearedMs = appearedMs; row.node = appearedNode;
    if (appearedMs !== null) {
      // content settled: two frames with the same child count
      await p.waitForTimeout(50);
      const s = await p.evaluate((node) => {
        const el = document.body.lastElementChild;
        const lt = (window.__longTasks || []).filter((t) => t.start >= window.__lt0 - 50);
        return { childCount: el.querySelectorAll('*').length, inputs: el.querySelectorAll('input,select,textarea').length,
          longTasks: lt.length, longTaskMs: lt.reduce((a, t) => a + t.dur, 0), tSince: Math.round(performance.now() - window.__lt0) };
      }, appearedNode);
      row.content = s;
      await p.screenshot({ path: `/tmp/shots/dialog-${cmd.replace(/\W+/g, '-')}-${rate}x.png` });
    }
    row.totalMs = Date.now() - tc;
    // close: Escape, then fall back to removing the overlay
    await p.keyboard.press('Escape');
    await p.waitForTimeout(600);
    row.closed = await p.evaluate(() => document.querySelectorAll('#obs-arc-wall-modal, #obs-export-cad, .obs-form-modal-overlay').length);
    row.ok = true;
  } catch (e) { row.ok = false; row.error = String(e).slice(0, 140); }
  rows.push(row);
  console.log(JSON.stringify(row));
}
await b.close(); srv.close();
