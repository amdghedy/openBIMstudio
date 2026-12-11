// #488 follow-up: does the wall actually get cut? The element list says the
// opening exists; this probe watches the toast channel for the cutter's own
// verdict and compares a door on one wall with an opening on another.
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
await page.addInitScript(() => {
  window.__toasts = [];
  window.addEventListener('obs-toast', (e) => {
    const d = e.detail ?? {};
    window.__toasts.push(String(d.message ?? ''));
  });
});
const r = { base: BASE };
const toasts = () => page.evaluate(() => window.__toasts.slice());
const els = () => page.evaluate(() => ((window).__OBS_CTX__?.features?.authoring?.getElements?.() ?? [])
  .map((e) => ({ id: e.id, type: e.type, hostId: e.hostId ?? null })));

try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  await page.evaluate(() => (window).__OBS_CTX__.features.commandPalette.open());
  await page.waitForTimeout(400);
  await page.keyboard.type('New project', { delay: 25 });
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  const inp = page.locator('.obs-form-modal input').first();
  if (await inp.count()) { await inp.fill('cut probe'); await page.keyboard.press('Enter'); }
  for (let i = 0; i < 60; i++) {
    if (!(await page.evaluate(() => (window).__OBS_CTX__?.features?.projects?.isTransitioning?.() ?? false))) break;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(1500);

  // wall A gets a DOOR (the proven hosted path), wall B gets an OPENING
  r.wallA = await page.evaluate(() => (window).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [6, 0], height: 3, thickness: 0.2 }));
  await page.waitForTimeout(1200);
  r.wallB = await page.evaluate(() => (window).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 4], end: [6, 4], height: 3, thickness: 0.2 }));
  await page.waitForTimeout(1200);

  r.door = await page.evaluate(async () => {
    const a = (window).__OBS_CTX__.features.authoring;
    const wallA = a.getElements().find((e) => e.type === 'wall' && e.params?.start?.[1] === 0)?.id;
    return await a.createElementByType('door',
      { width: 0.9, height: 2.1, sillHeight: 0, offsetAlongHost: 3, thickness: 0.2, doorPanel: 'swing' }, wallA);
  });
  await page.waitForTimeout(2500);
  r.doorToasts = await toasts();

  r.opening = await page.evaluate(async () => {
    const id = await (window).__OBS_CTX__.features.authoring.createElementByType('opening',
      { width: 1.2, height: 2.1, sillHeight: 0, offsetAlongHost: 3, thickness: 0.2 },
      (window).__OBS_CTX__.features.authoring.getElements().find((e) => e.type === 'wall' && e.params?.start?.[1] === 4)?.id);
    return id;
  });
  await page.waitForTimeout(2500);
  r.allToasts = await toasts();
  r.openingToasts = r.allToasts.slice(r.doorToasts.length);
  r.elements = await els();
  r.verdict = {
    doorCut: !r.doorToasts.some((t) => /could not be cut|FAILED TO CUT/i.test(t)),
    openingCut: !r.openingToasts.some((t) => /could not be cut|FAILED TO CUT/i.test(t)),
  };
  // Frame the two walls face-on so the holes are visible, then crop the
  // viewport: the evidence is the hole, not the toast.
  await page.evaluate(() => {
    const cam = (window).__OBS_CTX__.features.camera;
    try { cam.gotoExactView('front'); } catch { /* */ }
    try { cam.fitAll(); } catch { /* */ }
  });
  await page.waitForTimeout(1500);
  const vp = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    const r = c ? c.getBoundingClientRect() : null;
    return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
  });
  if (vp) {
    await page.mouse.move(vp.x + vp.width / 2, vp.y + vp.height / 2);
    for (let i = 0; i < 2; i++) { await page.mouse.wheel(0, -300); await page.waitForTimeout(200); }
    await page.waitForTimeout(1200);
  }
  await page.screenshot({ path: '/downloads/opening-cut-compare.png', timeout: 20000 }).catch(() => {});
  if (vp) {
    await page.screenshot({ path: '/downloads/opening-cut-crop.png', clip: vp, timeout: 20000 }).catch(() => {});
  }
} catch (e) {
  r.error = String(e);
} finally {
  await b.close();
}
console.log(JSON.stringify(r, null, 2));
