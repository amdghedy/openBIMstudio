// Is the "wall shown uncut (FAILED TO CUT)" a probe artifact or a real bug?
// Draws a wall with the app's own Wall tool (canvas clicks), then hosts a door
// through the same createElementByType path the Door tool uses, and reads the
// cutter's own toasts. If a tool-drawn wall also fails to cut, every door and
// window in the app is uncut in 3D.
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
await page.addInitScript(() => {
  window.__toasts = [];
  window.addEventListener('obs-toast', (e) => window.__toasts.push(String((e.detail ?? {}).message ?? '')));
});
const r = { base: BASE };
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
  if (await inp.count()) { await inp.fill('wall tool probe'); await page.keyboard.press('Enter'); }
  for (let i = 0; i < 60; i++) {
    if (!(await page.evaluate(() => (window).__OBS_CTX__?.features?.projects?.isTransitioning?.() ?? false))) break;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(1500);

  // the real Wall tool: ribbon button, then two canvas clicks + Enter
  r.tool = await page.evaluate(() => {
    const tab = document.querySelector('[data-tab="home"]');
    tab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const btn = [...document.querySelectorAll('button')].find((x) => /^Wall$/i.test((x.textContent ?? '').trim()));
    if (!btn) return { found: false };
    btn.click();
    return { found: true, title: btn.getAttribute('title') };
  });
  await page.waitForTimeout(800);
  const box = await page.locator('canvas').first().boundingBox();
  if (box) {
    await page.mouse.click(box.x + box.width * 0.35, box.y + box.height * 0.6);
    await page.waitForTimeout(500);
    await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.6);
    await page.waitForTimeout(500);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(2500);
  }
  r.afterWall = await page.evaluate(() => ((window).__OBS_CTX__?.features?.authoring?.getElements?.() ?? [])
    .map((e) => ({ id: e.id, type: e.type, start: e.params?.start, end: e.params?.end, w: e.params?.width, h: e.params?.height, props: Object.keys(e.properties ?? {}) })));
  r.wallToasts = await page.evaluate(() => window.__toasts.slice());

  r.door = await page.evaluate(async () => {
    const a = (window).__OBS_CTX__.features.authoring;
    const wall = a.getElements().find((e) => e.type === 'wall');
    if (!wall) return { ok: false, reason: 'no wall' };
    const s = wall.params.start, e = wall.params.end;
    const mid = [(s[0] + e[0]) / 2, (s[1] + e[1]) / 2];
    const len = Math.hypot(e[0] - s[0], e[1] - s[1]);
    const id = await a.createElementByType('door', { width: 0.9, height: 2.1, sillHeight: 0, offsetAlongHost: len / 2, thickness: 0.2, doorPanel: 'swing' }, wall.id);
    return { ok: !!id, id, mid, len };
  });
  await page.waitForTimeout(2500);
  r.doorToasts = (await page.evaluate(() => window.__toasts.slice())).slice(r.wallToasts.length);
  r.verdict = {
    toolDrawnWall: r.afterWall.some((e) => e.type === 'wall'),
    doorCut: !r.doorToasts.some((t) => /could not be cut|FAILED TO CUT/i.test(t)),
  };
  await page.screenshot({ path: '/downloads/wall-tool-cut.png', timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = String(e);
} finally {
  await b.close();
}
console.log(JSON.stringify(r, null, 2));
