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
  await page.waitForTimeout(2000);
  out.keys = await page.evaluate(() => Object.keys(window.__OBS_CTX__ || {}));
  out.sub = await page.evaluate(() => {
    const c = window.__OBS_CTX__; const o = {};
    for (const k of Object.keys(c || {})) { const v = c[k]; if (v && typeof v === 'object') o[k] = Object.keys(v).slice(0, 12); }
    return o;
  });
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Floor Plan');
  await page.waitForTimeout(900);
  try { await page.locator('#obs-command-palette >> text=Floor Plan').first().click({ timeout: 4000 }); }
  catch { await page.keyboard.press('Enter'); }
  await page.waitForTimeout(4000);
  const box = await page.evaluate(() => { const o = document.querySelector('.obs-plan-overlay'); const r = o.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; });
  await page.mouse.click(box.x + box.w / 2, box.y + 330);
  await page.waitForTimeout(350);
  await page.keyboard.type('WA');
  await page.waitForTimeout(250);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  await page.mouse.click(box.x + box.w / 2 - 100, box.y + 330);
  await page.waitForTimeout(600);
  await page.mouse.click(box.x + box.w / 2 + 100, box.y + 330);
  await page.waitForTimeout(1400);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1200);
  const probeMesh = () => page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    const walls = (A.getElements() || []).filter((e) => e.type === 'wall');
    const w = walls[walls.length - 1];
    const id = w && w.id;
    const c = window.__OBS_CTX__;
    const meshes = c.world && c.world.meshes;
    let scene = null;
    if (meshes) {
      const m = meshes.get ? meshes.get(id) : null;
      if (m) scene = m;
      if (!scene && meshes.meshes && meshes.meshes.get) scene = meshes.meshes.get(id);
    }
    let found = null;
    if (scene) scene.traverse((o) => { if (!found && o.userData && o.userData.elementId === id) found = o; });
    let info = null;
    if (found) {
      let minY = Infinity, maxY = -Infinity, n = 0, maxAbsZ = 0, maxAbsX = 0;
      found.traverse((o) => {
        const g = o.geometry;
        if (!g || !g.attributes || !g.attributes.position) return;
        const pos = g.attributes.position;
        n += pos.count;
        for (let i = 0; i < pos.count; i++) {
          const y = pos.getY(i); if (y < minY) minY = y; if (y > maxY) maxY = y;
          const z = Math.abs(pos.getZ(i)); if (z > maxAbsZ) maxAbsZ = z;
          const x = Math.abs(pos.getX(i)); if (x > maxAbsX) maxAbsX = x;
        }
      });
      info = { vertices: n, minY: +minY.toFixed(4), maxY: +maxY.toFixed(4), maxAbsZ: +maxAbsZ.toFixed(4), maxAbsX: +maxAbsX.toFixed(4), type: found.type };
    }
    return {
      id, sceneFound: !!scene, info, params: w && w.params,
      meshesKind: meshes ? Object.prototype.toString.call(meshes) : null,
      meshesKeys: meshes && meshes.get ? (() => { try { return [...meshes.keys()].slice(0, 5); } catch { return null; } })() : Object.keys(meshes || {}).slice(0, 5),
    };
  });
  out.straight = await probeMesh();
  out.curve = await page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    const w = (A.getElements() || []).filter((e) => e.type === 'wall').pop();
    const r = A.applyElementParamChange(w.id, 'arcHeight', 0.3514718625761429);
    return { ok: !!(r && r.ok), reason: r && r.reason };
  });
  await page.waitForTimeout(2500);
  out.after = await probeMesh();
  writeFileSync('/tmp/wk/arc-3d3.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ keys: out.keys.slice(0,20), straight: out.straight, curve: out.curve, after: out.after, error: out.error }, null, 1).slice(0, 2500));
} catch (e) { out.error = String(e).slice(0, 300); writeFileSync('/tmp/wk/arc-3d3.json', JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 1).slice(0, 2000)); } finally { await b.close(); }
