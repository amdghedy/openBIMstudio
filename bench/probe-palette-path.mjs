// The palette path a person waits through: Ctrl+P -> typeable input -> filtered list -> Enter -> dialog.
//   node bench/probe-palette-path.mjs <distDir> [rate] [reps]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { chromium } from '@playwright/test';
const [dir, rate = '1', reps = '5'] = process.argv.slice(2);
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

const out = [];
for (let i = 1; i <= Number(reps); i++) {
  const row = { rate: Number(rate), rep: i };
  await p.evaluate(() => { document.getElementById('obs-arc-wall-modal')?.remove(); });
  const t0 = Date.now();
  await p.keyboard.press('Control+p');
  // M1: the input exists and is focused, so the next keystroke goes into it
  await p.waitForFunction(() => { const el = document.querySelector('#obs-command-palette input'); return !!el && document.activeElement === el; }, null, { timeout: 30000, polling: 16 });
  row.m1PaletteReadyMs = Date.now() - t0;
  const t1 = Date.now();
  // one keystroke, then the rest: splits per-keystroke cost from the render
  await p.keyboard.type('arc', { delay: 0 });
  await p.waitForFunction(() => /arc/i.test(document.getElementById('obs-command-palette')?.textContent || ''), null, { timeout: 30000, polling: 16 });
  row.m2aOneKeyMs = Date.now() - t1;
  const t1b = Date.now();
  await p.keyboard.type(' wall', { delay: 0 });
  // M2: the filtered list shows the command
  await p.waitForFunction(() => {
    const pal = document.getElementById('obs-command-palette');
    if (!pal) return false;
    return /arc wall/i.test(pal.textContent || '');
  }, null, { timeout: 30000, polling: 16 });
  row.m2FilteredMs = Date.now() - t1;
  row.m2bRestMs = Date.now() - t1b;
  row.m2Rows = await p.evaluate(() => document.querySelectorAll('#obs-command-palette [data-command-id], #obs-command-palette li, #obs-command-palette button').length);
  const t2 = Date.now();
  await p.keyboard.press('Enter');
  await p.waitForSelector('#obs-arc-wall-modal', { timeout: 30000 });
  row.m3DialogMs = Date.now() - t2;
  row.totalMs = Date.now() - t0;
  await p.keyboard.press('Escape');
  await p.waitForTimeout(150);
  row.leftOver = await p.evaluate(() => ({ dialog: !!document.getElementById('obs-arc-wall-modal'), palette: !!document.getElementById('obs-command-palette') }));
  out.push(row);
  console.log(JSON.stringify(row));
}
const med = (k) => { const v = out.map((r) => r[k]).filter((x) => typeof x === 'number').sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
console.log(JSON.stringify({ rate: Number(rate), reps: out.length, medianM1: med('m1PaletteReadyMs'), medianM2: med('m2FilteredMs'), medianM2a: med('m2aOneKeyMs'), medianM2b: med('m2bRestMs'), medianM3: med('m3DialogMs'), medianTotal: med('totalMs') }));
await b.close(); srv.close();
