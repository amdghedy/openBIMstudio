import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
const URL = process.env.PROBE_URL || 'http://localhost:4173/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1500);
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Floor Plan');
  await page.waitForTimeout(900);
  try { await page.locator('#obs-command-palette >> text=Floor Plan').first().click({ timeout: 4000 }); }
  catch { await page.keyboard.press('Enter'); }
  await page.waitForTimeout(4000);
  const box = await page.evaluate(() => { const o = document.querySelector('.obs-plan-overlay'); const r = o.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; });
  out.box = box;
  const drawWall = async (y) => {
    await page.mouse.click(box.x + box.w / 2, box.y + y);
    await page.waitForTimeout(350);
    await page.keyboard.type('WA');
    await page.waitForTimeout(250);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(800);
    await page.mouse.click(box.x + box.w / 2 - 120, box.y + y);
    await page.waitForTimeout(600);
    await page.mouse.click(box.x + box.w / 2 + 120, box.y + y);
    await page.waitForTimeout(1200);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
  };
  await drawWall(280);
  await drawWall(420);
  out.set = await page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    const walls = (A.getElements() || []).filter((e) => e.type === 'wall');
    if (walls.length < 2) return { ok: false, n: walls.length };
    const [a, bb] = walls.slice(-2);
    const half = 0.8485281374238570; // 1.6971 / 2
    const res = {};
    res.a = [A.applyElementParamChange(a.id, 'start', [-half, 0]), A.applyElementParamChange(a.id, 'end', [half, 0])].map((r) => r && r.ok);
    res.b = [A.applyElementParamChange(bb.id, 'start', [-half, 4]), A.applyElementParamChange(bb.id, 'end', [half, 4])].map((r) => r && r.ok);
    res.curve = A.applyElementParamChange(bb.id, 'arcHeight', 0.3514718625761429);
    return { ok: true, res, ids: [a.id, bb.id] };
  });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1200);
  out.closed = await page.evaluate(() => {
    const o = document.querySelector('.obs-plan-overlay');
    const close = o && [...o.querySelectorAll('button')].find((b) => /close/i.test(b.getAttribute('title') || b.textContent || ''));
    if (close) { close.click(); return 'clicked'; }
    return 'no close button';
  });
  await page.waitForTimeout(2000);
  out.cam = await page.evaluate(() => {
    const c = window.__OBS_CTX__;
    const tried = [];
    let v = null;
    const cand = [c.cam.camera, c.scene && c.scene.camera, c.cam && c.cam.camera];
    for (const cam of cand) { if (cam && cam.position && cam.position.isVector3) { v = cam.position.clone(); break; } }
    if (!v) { tried.push('no vector3 found'); return tried; }
    try { v.set(0, 1, 0); c.cam.gotoDir(v); tried.push('gotoDir ok'); } catch (e) { tried.push('gotoDir: ' + String(e).slice(0, 80)); }
    try { c.cam.fitAll(); tried.push('fitAll ok'); } catch (e) { tried.push('fitAll: ' + String(e).slice(0, 80)); }
    try { c.cam.zoomBy ? (c.cam.zoomBy(1.0), tried.push('zoom ok')) : null; } catch (e) { /* */ }
    return tried;
  });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: '/downloads/arc-r12-3d-top2.png' });
  out.after = await page.evaluate(() => (window.__OBS_CTX__.features.authoring.getElements() || []).filter((e) => e.type === 'wall').map((e) => ({ start: e.params.start, end: e.params.end, arcHeight: e.params.arcHeight ?? null })));
  await page.screenshot({ path: '/downloads/arc-r12-3d-b.png' });
  writeFileSync('/tmp/wk/arc-p21.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1).slice(0, 1500));
} catch (e) { out.error = String(e).slice(0, 300); writeFileSync('/tmp/wk/arc-p21.json', JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 1).slice(0, 1200)); } finally { await b.close(); }
