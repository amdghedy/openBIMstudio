import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'http://localhost:4173/';
const SHOT = process.env.SHOT || '/downloads/live-arc-3d.png';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
const measure = (id) => page.evaluate((id) => {
  const c = window.__OBS_CTX__;
  const A = c.features.authoring;
  const w = (A.getElements() || []).find((e) => e.id === id);
  if (!w) return { ok: false, reason: 'no wall' };
  let root = (c.world && c.world.scene && c.world.scene.three) || (c.grid && c.grid.three);
  if (root && root.scene) root = root.scene;
  if (!root || !root.traverse) return { ok: false, reason: 'no three root' };
  const [ax, az] = w.params.start;
  const [bx, bz] = w.params.end;
  const L = Math.hypot(bx - ax, bz - az);
  const ux = (bx - ax) / L, uz = (bz - az) / L;
  const nx = -uz, nz = ux;
  let meshes = 0, verts = 0, maxPerp = 0, maxAlong = 0;
  root.traverse((o) => {
    if (!o.userData || o.userData.elementId !== id) return;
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
        if (along > maxAlong) maxAlong = along;
      }
    });
  });
  return { ok: true, id, arcHeight: w.params.arcHeight ?? null, chord: +L.toFixed(4), verts, meshes, maxPerp: +maxPerp.toFixed(4), maxAlong: +maxAlong.toFixed(4) };
}, id);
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
  await drawWall(430);
  out.set = await page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    const walls = (A.getElements() || []).filter((e) => e.type === 'wall');
    if (walls.length < 2) return { ok: false, n: walls.length };
    const [a, bb] = walls.slice(-2);
    const half = 0.8485281374238570;
    A.applyElementParamChange(a.id, 'start', [-half, 0]);
    A.applyElementParamChange(a.id, 'end', [half, 0]);
    A.applyElementParamChange(bb.id, 'start', [-half, 4]);
    A.applyElementParamChange(bb.id, 'end', [half, 4]);
    A.applyElementParamChange(bb.id, 'arcHeight', 0.3514718625761429);
    return { ok: true, straight: a.id, curved: bb.id };
  });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1200);
  out.overlayClosed = await page.evaluate(() => {
    const ov = document.querySelector('.obs-plan-overlay');
    if (!ov) return 'gone';
    ov.style.display = 'none';
    return 'hidden';
  });
  await page.waitForTimeout(2000);
  out.backTo3d = await page.evaluate(() => {
    const els = [...document.querySelectorAll('button,div,span')].filter((e) => /^3D MODEL$/i.test((e.textContent || '').trim()) && e.children.length === 0);
    if (!els.length) return 'no-3d-tab';
    els[els.length - 1].click();
    return 'clicked-3d-tab';
  });
  await page.waitForTimeout(2500);
  const planVisible = () => page.evaluate(() => { const o = document.querySelector('.obs-plan-overlay'); return !!o && getComputedStyle(o).display !== 'none'; });
  out.overlayStill = await planVisible();
  if (out.overlayStill) { await page.keyboard.press('Escape'); await page.waitForTimeout(1500); out.overlayStill = await planVisible(); }
  if (out.overlayStill) {
    await page.evaluate(() => { const o = document.querySelector('.obs-plan-overlay'); if (o) o.style.display = 'none'; });
    await page.waitForTimeout(1200);
    out.overlayStill = await planVisible();
  }
  out.cube = await page.evaluate(() => {
    const els = [...document.querySelectorAll('div,span,button')].filter((e) => (e.textContent || '').trim() === 'TOP' && e.children.length === 0);
    if (!els.length) return { ok: false, n: 0 };
    els[0].click();
    return { ok: true, n: els.length };
  });
  await page.waitForTimeout(2500);
  out.fit = await page.evaluate(() => {
    const c = window.__OBS_CTX__;
    let r = 'no-fitAll';
    try { c.cam.fitAll(); r = 'fitAll'; } catch (e) { /* */ }
    try {
      const cam = c.world.camera.three;
      cam.position.set(0, 8, 2);
      cam.up.set(0, 0, -1);
      cam.lookAt(0, 0, 2);
      cam.updateProjectionMatrix();
      const rend = c.world.renderer && c.world.renderer.three;
      if (rend && rend.render) { rend.render(c.world.scene.three, cam); r += '+render'; }
    } catch (e) { r += '+camerr'; }
    return r;
  });
  await page.waitForTimeout(2000);
  if (out.set && out.set.ok) {
    out.straightMesh = await measure(out.set.straight);
    out.curvedMesh = await measure(out.set.curved);
  }
  await page.screenshot({ path: SHOT });
  out.shot = SHOT;
} catch (e) {
  out.error = String(e && e.message || e).slice(0, 300);
  try { await page.screenshot({ path: SHOT }); } catch {}
}
console.log(JSON.stringify(out, null, 1));
await b.close();
