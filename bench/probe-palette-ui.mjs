import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { chromium } from '@playwright/test';
const dir = '/tmp/dist-defer';
const types = { '.js':'text/javascript', '.css':'text/css', '.html':'text/html', '.json':'application/json', '.wasm':'application/wasm', '.svg':'image/svg+xml' };
const srv = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.join(dir, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res); });
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] }); const c = await b.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' }); const p = await c.newPage();
let done14 = false; p.on('console', m => { if (/✓ critical-workflow-pack-14/.test(m.text())) done14 = true; });
await p.goto(`http://127.0.0.1:${srv.address().port}/`, { waitUntil: 'commit' });
await p.waitForSelector('html[data-obs-home="ready"]', { state: 'attached', timeout: 100000 });
await p.locator('.obs-workspace-card[data-workspace="authoring"]').click();
await p.waitForSelector('.obs-home.is-open', { state: 'hidden', timeout: 20000 });
await p.keyboard.press('Control+p');
await p.waitForTimeout(400);
const early = { loadingNote: await p.locator('[data-palette-loading]').count(), done14 };
await p.screenshot({ path: '/tmp/shots/palette-early.png' });
console.log('EARLY', JSON.stringify(early));
await p.keyboard.press('Escape');
const dl = Date.now() + 60000; while (!done14 && Date.now() < dl) await p.waitForTimeout(500);
await p.waitForTimeout(1000);
await p.keyboard.press('Control+p'); await p.waitForTimeout(300);
const inputSel = 'input[placeholder*="ommand" i], input[type="text"]:visible';
for (const q of ['Schedule: doors', 'isolate', 'section box', 'Sheets: create', 'zoom', 'Room: place']) {
  await p.keyboard.press('Control+a'); await p.keyboard.type(q); await p.waitForTimeout(250);
  const n = await p.evaluate(() => document.querySelectorAll('#obs-cmd-palette [style*="cursor"], .obs-palette div').length).catch(() => -1);
  const txt = await p.evaluate(() => { const rows = [...document.querySelectorAll('div')].filter(d => d.onclick && d.textContent && d.children.length); return rows.slice(0, 3).map(r => r.firstElementChild?.firstElementChild?.textContent || r.textContent.slice(0, 40)); });
  console.log('Q', q, JSON.stringify(txt));
}
await p.keyboard.press('Control+a'); await p.keyboard.type('Schedule: doors'); await p.waitForTimeout(300);
await p.screenshot({ path: '/tmp/shots/palette-after.png' });
console.log('LATE loadingNote', await p.locator('[data-palette-loading]').count());
await b.close(); srv.close();
