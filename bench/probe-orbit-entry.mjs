// Does the two-part entry contract hold in the real app: a click at 1.5 s is acknowledged, then entered at ready?
//   node bench/probe-entry-ack.mjs <distDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { chromium } from '@playwright/test';
const [dir] = process.argv.slice(2);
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
const out = [];
for (const mode of ['queued-during-boot', 'click-at-ready']) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  const row = { mode };
  await p.goto(url, { waitUntil: 'commit' });
  const hero = p.locator('#obs-hero-3d');
  await hero.waitFor({ state: 'visible', timeout: 90000 });
  if (mode === 'click-at-ready') await p.waitForFunction(() => document.documentElement.dataset.obsHome === 'ready', undefined, { timeout: 120000 });
  row.readyAtClick = await p.evaluate(() => document.documentElement.dataset.obsHome === 'ready');
  const t0 = Date.now();
  await hero.click();
  // what the old spec does: canvas + controls, then drag immediately
  await p.waitForFunction(() => !!document.querySelector('canvas') && !!window.__OBS_CTX__?.world?.camera?.controls, undefined, { timeout: 120000 });
  row.msToCanvasControls = Date.now() - t0;
  row.homeOpenAtDrag = (await p.locator('.obs-home.is-open').count()) > 0;
  await p.evaluate(() => { window.__OBS_CTX__.world.camera.three.up.set(0, 0, -1); });
  const box = await p.locator('canvas').first().boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await p.mouse.move(cx, cy); await p.keyboard.down('Shift'); await p.mouse.down();
  await p.mouse.move(cx + 240, cy + 90, { steps: 40 }); await p.mouse.up(); await p.keyboard.up('Shift');
  await p.waitForTimeout(200);
  row.upAfterDragEarly = await p.evaluate(() => { const u = window.__OBS_CTX__.world.camera.three.up; return [u.x, u.y, u.z]; });
  // same drag once the app is ready and home closed
  await p.waitForFunction(() => document.documentElement.dataset.obsHome === 'ready', undefined, { timeout: 120000 });
  await p.waitForFunction(() => !document.querySelector('.obs-home.is-open'), undefined, { timeout: 30000 });
  await p.evaluate(() => { window.__OBS_CTX__.world.camera.three.up.set(0, 0, -1); });
  await p.mouse.move(cx, cy); await p.keyboard.down('Shift'); await p.mouse.down();
  await p.mouse.move(cx + 240, cy + 90, { steps: 40 }); await p.mouse.up(); await p.keyboard.up('Shift');
  await p.waitForTimeout(200);
  row.upAfterDragAtReady = await p.evaluate(() => { const u = window.__OBS_CTX__.world.camera.three.up; return [u.x, u.y, u.z]; });
  out.push(row); await ctx.close();
}
console.log(JSON.stringify(out, null, 1));
await b.close(); srv.close();
