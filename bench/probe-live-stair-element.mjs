// Live check: "Place Stair (Straight)" must create a real authored element
// that survives save + reload, not a loose scene mesh.
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
const r = { base: BASE };
const els = () => page.evaluate(() => {
  const a = (window).__OBS_CTX__?.features?.authoring;
  const list = a?.getElements?.() ?? [];
  return list.map((e) => ({ id: e.id, type: e.type, name: e.name }));
});

await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.locator('#obs-hero-3d').click({ timeout: 30000 });
await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, { timeout: 60000 });
await page.waitForTimeout(2500);

// new project so save/reload has something to restore
await page.evaluate(() => (window).__OBS_CTX__.features.commandPalette.open());
await page.waitForTimeout(400);
await page.keyboard.type('New project', { delay: 25 });
await page.waitForTimeout(500);
await page.keyboard.press('Enter');
await page.waitForTimeout(900);
const inp = page.locator('.obs-form-modal input').first();
if (await inp.count()) { await inp.fill('probe stair'); await page.keyboard.press('Enter'); }
// wait for the project transition to settle before touching the model
for (let i = 0; i < 60; i++) {
  const busy = await page.evaluate(() => (window).__OBS_CTX__?.features?.projects?.isTransitioning?.() ?? false);
  if (!busy) break;
  await page.waitForTimeout(500);
}
r.projectId = await page.evaluate(() => localStorage.getItem('obs.projects.lastId'));
await page.waitForTimeout(1500);

// the real palette command a user runs
await page.evaluate(() => {
  const cp = (window).__OBS_CTX__.features.commandPalette;
  const cmd = (cp.list?.() ?? []).find((c) => c.id === 'compatibility.stair.straight');
  cmd.run();
});
await page.waitForTimeout(1200);
// the M2 tool places on two clicks in the 3D viewport
const box = await page.locator('canvas').first().boundingBox();
if (box) {
  await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.55);
  await page.waitForTimeout(400);
  await page.mouse.click(box.x + box.width * 0.62, box.y + box.height * 0.55);
  await page.waitForTimeout(2500);
}
r.afterPlace = await els();

await page.keyboard.press('Control+s');
// wait until the save really finished, not just started
for (let i = 0; i < 40; i++) {
  r.saveState = await page.evaluate(() => (window).__OBS_CTX__?.features?.projects?.getSaveState?.()?.state ?? null);
  if (r.saveState === 'saved' || r.saveState === 'error') break;
  await page.waitForTimeout(500);
}
await page.reload();
await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, { timeout: 90000 });
for (let i = 0; i < 60; i++) {
  const pid = await page.evaluate(() => (window).__OBS_CTX__?.features?.projects?.getCurrentProject?.()?.id ?? null);
  if (pid) break;
  await page.waitForTimeout(500);
}
r.reopenedProject = await page.evaluate(() => (window).__OBS_CTX__?.features?.projects?.getCurrentProject?.()?.id ?? null);
await page.waitForTimeout(3000);
r.afterReload = await els();
r.stairSurvived = r.afterReload.some((e) => e.type === 'stairs');
console.log(JSON.stringify(r, null, 2));
await b.close();
