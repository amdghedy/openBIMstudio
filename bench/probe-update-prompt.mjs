// Pixel proof for the "a new version is ready" bar (branch fix/sw-update-save-first).
// Serves a local production build, draws a wall (unsaved work), swaps sw.js so the
// browser installs a new worker, reloads, and reads the bar that appears.
//   node bench/probe-update-prompt.mjs
import { chromium } from '@playwright/test';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(process.env.HOME, 'openBIMstudio', 'dist');
const PORT = Number(process.env.PROBE_PORT || 4199);
const URL = `http://localhost:${PORT}/`;
const SHOTS = '/tmp/shots';

const types = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
  '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.map': 'application/json', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.ttf': 'font/ttf', '.txt': 'text/plain',
};
const srv = http.createServer((req, res) => {
  const u = decodeURIComponent((req.url || '/').split('?')[0]);
  let f = path.join(ROOT, u === '/' ? 'index.html' : u);
  try {
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(ROOT, 'index.html');
  } catch { f = path.join(ROOT, 'index.html'); }
  res.writeHead(200, { 'content-type': types[path.extname(f).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => srv.listen(PORT, r));
fs.mkdirSync(SHOTS, { recursive: true });

const out = { steps: [] };
const log = (k, v) => { out.steps.push({ k, v }); console.log(JSON.stringify({ [k]: v })); };

const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
p.on('dialog', (d) => d.accept());
try {
  await p.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await p.waitForSelector('[data-open3d]', { timeout: 120000 });
  await p.evaluate(() => document.querySelector('[data-open3d]').click());
  await p.waitForSelector('.obs-ribbon', { timeout: 120000 });
  await p.waitForTimeout(2000);
  log('enteredWorkspace', true);

  await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 60000 });
  log('swControlling', true);

  // A real authoring edit, so the app reports unsaved work: arc wall through its own dialog.
  await p.keyboard.press('Control+p');
  await p.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await p.fill('#obs-command-palette input', 'Arc Wall');
  await p.waitForTimeout(900);
  try { await p.locator('#obs-command-palette >> text=Curved / Arc Wall Tool').first().click({ timeout: 4000 }); }
  catch { await p.keyboard.press('Enter'); }
  await p.waitForSelector('#obs-arc-wall-modal', { timeout: 20000 });
  const set = async (id, v) => p.evaluate(([id, v]) => {
    const el = document.getElementById(id);
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, [id, v]);
  await set('obs-arc-radius', 1.2);
  await set('obs-arc-sweep', 90);
  await set('obs-arc-thickness', 0.2);
  await set('obs-arc-height', 3);
  await p.waitForTimeout(300);
  await p.click('#obs-arc-place-btn');
  await p.waitForTimeout(2500);
  const elementsBefore = await p.evaluate(() => (window.__OBS_CTX__.features.authoring.getElements() || []).length);
  log('elementsBefore', elementsBefore);
  await p.screenshot({ path: `${SHOTS}/upd-0-dirty-before.png` });

  // A new deploy: sw.js bytes change, the browser installs a new worker on the next update check.
  const swPath = path.join(ROOT, 'sw.js');
  fs.appendFileSync(swPath, `\n// probe swap ${Date.now()}\n`);
  await p.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await p.waitForSelector('#obs-update-ready-prompt', { state: 'visible', timeout: 90000 });
  const dirtyBar = await p.evaluate(() => {
    const bar = document.getElementById('obs-update-ready-prompt');
    const btn = bar.querySelector('[data-update-reload]');
    return { text: bar.textContent.replace(/\s+/g, ' ').trim(), button: btn?.textContent, hasLater: !!bar.querySelector('[data-update-later]') };
  });
  log('dirtyBar', dirtyBar);
  await p.screenshot({ path: `${SHOTS}/upd-1-dirty-bar.png` });

  // Click it: it must save first, then reload, and the wall must still be there.
  const nav = p.waitForEvent('framenavigated', { timeout: 90000 }).catch(() => null);
  await p.click('#obs-update-ready-prompt [data-update-reload]');
  await nav;
  await p.waitForTimeout(1500);
  await p.waitForSelector('[data-open3d]', { timeout: 120000 });
  await p.evaluate(() => document.querySelector('[data-open3d]').click());
  await p.waitForSelector('.obs-ribbon', { timeout: 120000 });
  await p.waitForTimeout(1500);
  const elementsAfter = await p.evaluate(() => (window.__OBS_CTX__.features.authoring.getElements() || []).length);
  log('elementsAfterReload', elementsAfter);
  log('wallSurvivedReload', elementsAfter >= elementsBefore && elementsBefore > 0);
  await p.screenshot({ path: `${SHOTS}/upd-2-after-reload.png` });

  // Clean case: no unsaved work, next deploy offers a plain reload.
  fs.appendFileSync(swPath, `\n// probe swap ${Date.now()}\n`);
  await p.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await p.waitForSelector('#obs-update-ready-prompt', { state: 'visible', timeout: 90000 });
  const cleanBar = await p.evaluate(() => {
    const bar = document.getElementById('obs-update-ready-prompt');
    return { text: bar.textContent.replace(/\s+/g, ' ').trim(), button: bar.querySelector('[data-update-reload]')?.textContent };
  });
  log('cleanBar', cleanBar);
  await p.screenshot({ path: `${SHOTS}/upd-3-clean-bar.png` });
} catch (e) {
  log('error', String(e && e.message ? e.message : e));
  try { await p.screenshot({ path: `${SHOTS}/upd-9-error.png` }); } catch { /* */ }
} finally {
  await b.close();
  srv.close();
}
console.log(JSON.stringify({ done: true, out }));
