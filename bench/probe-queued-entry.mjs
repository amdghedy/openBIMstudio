// Does a click taken while the engine is still booting enter the workspace when ready fires?
//   node bench/probe-queued-entry.mjs <distDir> [rate]
// Rep 1 clicks the authoring card during boot, rep 2 clicks the hero 3D CTA during boot,
// rep 3 is the control: wait for ready, then click the card. Success = .obs-home loses is-open.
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
fs.mkdirSync('/tmp/shots', { recursive: true });

const readState = (p, sel) => p.evaluate((s) => {
  const home = document.querySelector('.obs-home');
  const note = document.querySelector('[data-home-booting-note]');
  const el = s ? document.querySelector(s) : null;
  const cs = el ? getComputedStyle(el) : null;
  return {
    ready: document.documentElement.dataset.obsHome || null,
    booting: home ? home.hasAttribute('data-booting') : null,
    failed: home ? home.hasAttribute('data-boot-failed') : null,
    homeOpen: home ? home.classList.contains('is-open') : null,
    note: note ? note.textContent : null,
    queued: el ? el.hasAttribute('data-entry-queued') : null,
    opacity: cs ? cs.opacity : null,
    pointerEvents: cs ? cs.pointerEvents : null,
  };
}, sel);

const cases = [
  { name: 'card-during-boot', sel: '.obs-workspace-card[data-workspace="authoring"]', duringBoot: true },
  { name: 'hero3d-during-boot', sel: '#obs-hero-3d', duringBoot: true },
  { name: 'card-after-ready', sel: '.obs-workspace-card[data-workspace="authoring"]', duringBoot: false },
];
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
for (const c of cases) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  p.on('dialog', (d) => d.accept());
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(rate) });
  const t0 = Date.now();
  await p.goto(url, { waitUntil: 'commit' });
  await p.waitForSelector('.obs-home.is-open', { timeout: 180000 });
  await p.waitForSelector(c.sel, { state: 'visible', timeout: 180000 });
  if (!c.duringBoot) {
    await p.waitForSelector('html[data-obs-home="ready"]', { state: 'attached', timeout: 180000 });
  }
  const pre = await readState(p, c.sel);
  await p.evaluate((s) => document.querySelector(s).scrollIntoView({ block: 'center' }), c.sel);
  await p.waitForTimeout(250);
  const box = await p.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, c.sel);
  const tClick = Date.now() - t0;
  await p.mouse.click(box.x, box.y);
  await p.waitForTimeout(300);
  const justAfter = await readState(p, c.sel);
  await p.screenshot({ path: `/tmp/shots/queued-${c.name}.png` });
  let enteredMs = null;
  try {
    await p.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: Number(process.env.ENTRY_TIMEOUT || 90000) });
    enteredMs = Date.now() - t0;
  } catch { enteredMs = null; }
  await p.screenshot({ path: `/tmp/shots/queued-${c.name}-after.png` });
  console.log(JSON.stringify({ case: c.name, clickMs: tClick, pre, justAfter, enteredMs, entered: enteredMs !== null }));
  await ctx.close();
}
await b.close(); srv.close();
