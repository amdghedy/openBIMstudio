import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
const URL = process.env.PROBE_URL || 'http://localhost:4173/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
const measure = () => page.evaluate(() => {
  const c = window.__OBS_CTX__;
  const A = c.features.authoring;
  const w = (A.getElements() || []).filter((e) => e.type === 'wall').pop();
  if (!w) return { ok: false, reason: 'no wall' };
  let root = c.grid && c.grid.three;
  while (root && root.parent) root = root.parent;
  if (!root) return { ok: false, reason: 'no root' };
  const [ax, az] = w.params.start, [bx, bz] = w.params.end;
  const L = Math.hypot(bx - ax, bz - az);
  const ux = (bx - ax) / L, uz = (bz - az) / L;
  const nx = -uz, nz = ux;
  let verts = 0, maxPerp = 0, minPerp = 0, maxAlong = -Infinity, minAlong = Infinity, meshes = 0;
  root.traverse((o) => {
    if (!o.userData || o.userData.elementId !== w.id) return;
    o.traverse((g) => {
      const geo = g.geometry;
      if (!geo || !geo.attributes || !geo.attributes.position) return;
      meshes++;
      g.updateWorldMatrix(true, false);
      const pos = geo.attributes.position;
      const v = new (Object.getPrototypeOf(g.position).constructor)();
      for (let i = 0; i < pos.count; i++) {
        v.set(pos.getX(i), pos.getY(i), pos.getZ(i));
        v.applyMatrix4(g.matrixWorld);
        const dx = v.x - ax, dz = v.z - az;
        const perp = dx * nx + dz * nz;
        const along = dx * ux + dz * uz;
        verts++;
        if (Math.abs(perp) > Math.abs(maxPerp)) maxPerp = perp;
        if (Math.abs(perp) < Math.abs(minPerp) || minPerp === 0) { if (Math.abs(perp) < Math.abs(minPerp) || minPerp === 0) minPerp = minPerp === 0 ? perp : (Math.abs(perp) < Math.abs(minPerp) ? perp : minPerp); }
        if (along > maxAlong) maxAlong = along;
        if (along < minAlong) minAlong = along;
      }
    });
  });
  return { ok: true, id: w.id, props: w.properties, typeId: w.typeId ?? null, arcHeight: w.params.arcHeight ?? null, chord: +L.toFixed(4), verts, meshes, maxPerp: +maxPerp.toFixed(4), maxAlong: +maxAlong.toFixed(4), minAlong: +minAlong.toFixed(4) };
});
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
  await page.mouse.click(box.x + box.w / 2, box.y + 330);
  await page.waitForTimeout(350);
  await page.keyboard.type('WA');
  await page.waitForTimeout(250);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  await page.mouse.click(box.x + box.w / 2 - 100, box.y + 330);
  await page.waitForTimeout(600);
  await page.mouse.click(box.x + box.w / 2 + 100, box.y + 330);
  await page.waitForTimeout(1500);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  out.straight = await measure();
  await page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    const w = (A.getElements() || []).filter((e) => e.type === 'wall').pop();
    return A.applyElementParamChange(w.id, 'arcHeight', 0.3514718625761429);
  });
  await page.waitForTimeout(2500);
  out.curved = await measure();
  await page.evaluate(() => { try { window.__OBS_CTX__.features.authoring.rebuildAuthored(); } catch (e) { return String(e); } });
  await page.waitForTimeout(2500);
  out.afterRebuild = await measure();
  out.cube = await page.evaluate(() => {
    const els = [...document.querySelectorAll('div,span,button')].filter((e) => (e.textContent || '').trim() === 'TOP' && e.children.length === 0);
    if (!els.length) return { ok: false, n: 0 };
    els[0].click();
    return { ok: true, n: els.length };
  });
  await page.waitForTimeout(2500);
  await page.evaluate(() => { try { window.__OBS_CTX__.cam.fitAll(); } catch (e) { /* */ } });
  await page.waitForTimeout(2000);
  await page.screenshot({ path: '/downloads/arc-3d-top.png' });
  writeFileSync('/tmp/wk/arc-mesh2.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 300); writeFileSync('/tmp/wk/arc-mesh2.json', JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 1).slice(0, 1200)); } finally { await b.close(); }
