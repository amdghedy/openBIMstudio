// App-side palette timings, measured inside the page (no Playwright round trips in the numbers).
//   node bench/probe-palette-inpage.mjs <distDir> [rate]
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

await p.evaluate(() => {
  window.__m = { paletteOpenMs: null, keyToPaintMs: [], enterToDialogMs: null };
  const now = () => performance.now();
  let tPalette = 0, tEnter = 0;
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') tPalette = now();
    if (e.key === 'Enter') tEnter = now();
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) window.__k0 = now();
  }, true);
  const bodyMo = new MutationObserver(() => {
    const pal = document.getElementById('obs-command-palette');
    if (tPalette && pal && pal.style.display !== 'none' && window.__m.paletteOpenMs === null) {
      window.__m.paletteOpenMs = Math.round(now() - tPalette);
    }
    if (tEnter && window.__m.enterToDialogMs === null) {
      const dlg = document.querySelector('#obs-arc-wall-modal, #obs-export-cad, .obs-form-modal-overlay');
      if (dlg) window.__m.enterToDialogMs = Math.round(now() - tEnter);
    }
  });
  bodyMo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
  // watch the list itself for repaints after a character
  const listMo = new MutationObserver(() => {
    if (window.__k0) { window.__m.keyToPaintMs.push(Math.round(now() - window.__k0)); window.__k0 = 0; }
  });
  const attachList = () => {
    const pal = document.getElementById('obs-command-palette');
    if (pal) { listMo.observe(pal, { childList: true, subtree: true, characterData: true }); return true; }
    return false;
  };
  if (!attachList()) {
    const t = setInterval(() => { if (attachList()) clearInterval(t); }, 50);
  }
});

const rows = [];
for (let i = 1; i <= 5; i++) {
  await p.evaluate(() => { document.getElementById('obs-arc-wall-modal')?.remove(); window.__m = { paletteOpenMs: null, keyToPaintMs: [], enterToDialogMs: null }; });
  await p.keyboard.press('Control+p');
  await p.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await p.waitForTimeout(120);
  await p.keyboard.type('arc wall', { delay: 0 });
  await p.waitForTimeout(120);
  await p.keyboard.press('Enter');
  await p.waitForSelector('#obs-arc-wall-modal', { timeout: 20000 });
  const m = await p.evaluate(() => window.__m);
  rows.push({ rep: i, ...m });
  await p.keyboard.press('Escape');
  await p.evaluate(() => { document.getElementById('obs-arc-wall-modal')?.remove(); document.getElementById('obs-command-palette')?.style.setProperty('display', 'none'); });
  await p.waitForTimeout(120);
}
console.log(JSON.stringify({ rate: Number(rate), rows }, null, 1));
await b.close(); srv.close();
