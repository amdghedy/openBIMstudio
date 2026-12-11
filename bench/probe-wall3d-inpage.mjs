// Click-to-wall, measured inside the page: door click -> shell -> palette -> list -> dialog -> commit -> wall in store -> first frame with the wall.
//   node bench/probe-wall-inpage.mjs <distDir> [rate] [reps]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { chromium } from '@playwright/test';
const [dir, rate = '1', repsArg = '5'] = process.argv.slice(2);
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
p.on('dialog', (d) => d.accept());
const cdp = await ctx.newCDPSession(p);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(rate) });

const INSTALL = () => {
  const now = () => performance.now();
  const W = (window.__w = {});
  const wallCount = () => {
    try { const A = window.__OBS_CTX__.features.authoring; const els = A.getElements() || []; return els.filter((e) => e.type === 'wall').length; } catch { return -1; }
  };
  window.__wallCount = wallCount;
  const startStoreWatch = () => {
    const tick = () => {
      const n = wallCount();
      if (n > (W.baseWalls ?? 0)) {
        W.tStore = now();
        requestAnimationFrame(() => { W.tFrameStart = now(); requestAnimationFrame(() => { W.tFramePainted = now(); }); });
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target.closest('#obs-hero-3d, #obs-arc-place-btn') : null;
    if (!t) return;
    if (t.id === 'obs-2d-new') W.tClick = now();
    if (t.id === 'obs-arc-place-btn') { W.tCommitClick = now(); W.baseWalls = wallCount(); startStoreWatch(); }
  }, true);
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') W.tPalette = now();
    if (e.key === 'Enter') W.tEnter = now();
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { (W.tKeys = W.tKeys || []).push(now()); }
  }, true);
  const mo = new MutationObserver(() => {
    if (W.tClick && W.tShell == null && document.getElementById('obs-cad-shell')) W.tShell = now();
    const pal = document.getElementById('obs-command-palette');
    if (W.tPalette && W.tPaletteOpen == null && pal && pal.style.display !== 'none') W.tPaletteOpen = now();
    if (W.tEnter && W.tDialog == null && document.querySelector('#obs-arc-wall-modal')) W.tDialog = now();
  });
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
  let listMo = null;
  const attachList = () => {
    const pal = document.getElementById('obs-command-palette');
    if (!pal) return false;
    if (!listMo) {
      listMo = new MutationObserver(() => { if (W.tKeys && W.tKeys.length) W.tLists = (W.tLists || []).concat([now()]); });
      listMo.observe(pal, { childList: true, subtree: true, characterData: true });
    }
    return true;
  };
  const li = setInterval(() => { if (attachList()) clearInterval(li); }, 40);
};

const rows = [];
for (let i = 1; i <= Number(repsArg); i++) {
  const boot0 = Date.now();
  await p.goto(url, { waitUntil: 'commit' });
  await p.waitForSelector('.obs-home.is-open', { timeout: 180000 });
  await p.waitForSelector('html[data-obs-home="ready"]', { state: 'attached', timeout: 240000 });
  const bootMs = Date.now() - boot0;
  await p.evaluate(INSTALL);
  const row = { rep: i, bootMs };
  try {
    await p.evaluate(() => { document.querySelector('#obs-hero-3d').click(); });
    await p.waitForFunction(() => !!document.getElementById('obs-cad-shell'), null, { timeout: 120000 });
    await p.keyboard.press('Control+p');
    await p.waitForSelector('#obs-command-palette input', { timeout: 20000 });
    await p.keyboard.type('arc wall', { delay: 0 });
    await p.keyboard.press('Enter');
    await p.waitForSelector('#obs-arc-wall-modal', { timeout: 30000 });
    const before = await p.evaluate(() => window.__wallCount());
    await p.evaluate(() => { document.getElementById('obs-arc-place-btn').click(); });
    let after = before;
    try {
      await p.waitForFunction((n) => window.__wallCount() > n, before, { timeout: 30000 });
      after = await p.evaluate(() => window.__wallCount());
    } catch {}
    await p.waitForTimeout(500);
    const W = await p.evaluate(() => window.__w);
    const d = (a, bb) => (a != null && bb != null ? Math.round((a - bb) * 10) / 10 : null);
    Object.assign(row, {
      wallsBefore: before, wallsAfter: after,
      clickToShell: d(W.tShell, W.tClick),
      paletteToOpen: d(W.tPaletteOpen, W.tPalette),
      keyToList: (W.tLists && W.tKeys && W.tKeys.length) ? (() => { const lastKey = W.tKeys[W.tKeys.length - 1]; const after = W.tLists.filter((t) => t >= lastKey); return after.length ? Math.round((after[after.length - 1] - lastKey) * 10) / 10 : null; })() : null,
      enterToDialog: d(W.tDialog, W.tEnter),
      commitToStore: d(W.tStore, W.tCommitClick),
      storeToFrameStart: d(W.tFrameStart, W.tStore),
      storeToFramePainted: d(W.tFramePainted, W.tStore),
      stagesSum: [d(W.tShell, W.tClick), d(W.tDialog, W.tEnter), d(W.tStore, W.tCommitClick), d(W.tFramePainted, W.tStore)]
        .reduce((s, x) => s + (x || 0), 0),
      ok: after > before,
    });
    await p.screenshot({ path: `/tmp/shots/wall-inpage-r${rate}-rep${i}.png` });
    await p.evaluate(() => { document.querySelector('[data-r="nav-ext"]')?.click(); });
    await p.waitForTimeout(600);
    await p.screenshot({ path: `/tmp/shots/wall3d-zoom-r${rate}-rep${i}.png` });
    row.zoomShot = true;
  } catch (e) { row.ok = false; row.error = String(e).slice(0, 160); }
  rows.push(row);
  console.error('[rep] ' + JSON.stringify(row));
}
console.log(JSON.stringify({ rate: Number(rate), rows }, null, 1));
await b.close(); srv.close();
