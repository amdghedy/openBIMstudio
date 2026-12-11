// After placing a wall from the 2D shell: is it anywhere on screen, does anything tell the person where it went?
//   node bench/probe-wall-visible.mjs <distDir> [rate]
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
p.on('dialog', (d) => d.accept());
const cdp = await ctx.newCDPSession(p);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(rate) });
await p.goto(url, { waitUntil: 'commit' });
await p.waitForSelector('.obs-home.is-open', { timeout: 180000 });
await p.waitForSelector('html[data-obs-home="ready"]', { state: 'attached', timeout: 240000 });
// capture every toast the app emits from here on
await p.evaluate(() => {
  window.__toasts = [];
  window.addEventListener('obs-toast', (e) => { try { window.__toasts.push(String(e.detail && e.detail.message || '')); } catch {} });
});
await p.evaluate(() => { document.querySelector('#obs-2d-new').click(); });
await p.waitForFunction(() => !!document.getElementById('obs-cad-shell'), null, { timeout: 120000 });
await p.waitForTimeout(800);
await p.keyboard.press('Control+p');
await p.waitForSelector('#obs-command-palette input', { timeout: 20000 });
await p.keyboard.type('arc wall', { delay: 0 });
await p.keyboard.press('Enter');
await p.waitForSelector('#obs-arc-wall-modal', { timeout: 30000 });
const before = await p.evaluate(() => {
  try { const A = window.__OBS_CTX__.features.authoring; return (A.getElements() || []).filter((e) => e.type === 'wall').length; } catch { return -1; }
});
await p.evaluate(() => { document.getElementById('obs-arc-place-btn').click(); });
await p.waitForTimeout(2500);
const out = await p.evaluate((beforeWalls) => {
  const res = { beforeWalls, toasts: window.__toasts || [], commandLine: '', walls: null, scene: null, activeView: null, canvasPixels: null };
  try {
    const A = window.__OBS_CTX__.features.authoring;
    const walls = (A.getElements() || []).filter((e) => e.type === 'wall');
    res.walls = walls.map((w) => ({ id: w.id, start: w.params && w.params.start, end: w.params && w.params.end }));
  } catch (e) { res.wallsError = String(e).slice(0, 120); }
  try {
    const c = window.__OBS_CTX__;
    const reg = c.grid?.three || c.scene?.three || c.three;
    const root = reg?.scene || reg;
    let meshes = 0; const named = [];
    const walk = (o) => {
      if (!o) return;
      if (o.isMesh) { meshes++; const u = o.userData || {}; const id = u.elementId || u.id || u.wallId; if (id) named.push(String(id)); }
      (o.children || []).forEach(walk);
    };
    walk(root);
    res.scene = { meshes, elementIds: named.slice(0, 20), hasRoot: !!root };
  } catch (e) { res.sceneError = String(e).slice(0, 120); }
  const cl = document.querySelector('.obs-cad-shell .cadcli, .obs-cad-shell [class*=cmdline], .obs-cad-shell [class*=command]');
  res.commandLine = cl ? (cl.textContent || '').replace(/\s+/g, ' ').trim().slice(-400) : null;
  const toastHost = document.querySelector('.obs-toast-host');
  res.toastHostText = toastHost ? (toastHost.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 300) : null;
  // which canvas is on screen, and is any of it drawn?
  const cvs = Array.from(document.querySelectorAll('.obs-cad-shell canvas')).map((c) => {
    const r = c.getBoundingClientRect();
    let nonBlank = null;
    try {
      const g = c.getContext('2d');
      if (g) { const d = g.getImageData(0, 0, Math.min(c.width, 400), Math.min(c.height, 400)).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) n++; nonBlank = n; }
    } catch {}
    return { w: Math.round(r.width), h: Math.round(r.height), nonBlankPixels: nonBlank };
  });
  res.canvases = cvs;
  return res;
}, before);
await p.screenshot({ path: `/tmp/shots/wall-visible-r${rate}.png` });
console.log(JSON.stringify(out, null, 1));
// Does the wall survive into the 3D platform, and is it visible there?
const after3d = {};
try {
  await p.reload({ waitUntil: 'commit' });
  await p.waitForSelector('.obs-home.is-open', { timeout: 180000 });
  await p.waitForSelector('html[data-obs-home="ready"]', { state: 'attached', timeout: 240000 });
  await p.evaluate(() => { document.querySelector('#obs-hero-3d').click(); });
  await p.waitForFunction(() => !document.querySelector('.obs-home')?.classList.contains('is-open'), null, { timeout: 90000 });
  await p.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await p.waitForTimeout(4000);
  after3d.diag = await p.evaluate(() => {
    const r = { walls: null, meshes: null, elementIds: [] };
    try { const A = window.__OBS_CTX__.features.authoring; r.walls = (A.getElements() || []).filter((e) => e.type === 'wall').map((w) => w.id); } catch (e) { r.wallsError = String(e).slice(0, 120); }
    try {
      const c = window.__OBS_CTX__; const reg = c.grid?.three || c.scene?.three || c.three; const root = reg?.scene || reg;
      let n = 0; const walk = (o) => { if (!o) return; if (o.isMesh) { n++; const u = o.userData || {}; const id = u.elementId || u.id || u.wallId; if (id) r.elementIds.push(String(id)); } (o.children || []).forEach(walk); };
      walk(root); r.meshes = n;
    } catch (e) { r.sceneError = String(e).slice(0, 120); }
    return r;
  });
  await p.screenshot({ path: '/tmp/shots/wall-visible-3d.png' });
} catch (e) { after3d.error = String(e).slice(0, 200); }
console.log(JSON.stringify({ after3d }, null, 1));

await b.close(); srv.close();
