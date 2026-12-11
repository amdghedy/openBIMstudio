// Live check: does a fresh project's save verify cleanly, or does the stored
// checksum check fail (save state error / "checksum" toast)? Creates a new
// project, authors a wall, forces a save, and reads the save state + toasts.
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const r = { base: BASE, toasts: [] };

await page.addInitScript(() => {
  (window).__PROBE_TOASTS__ = [];
  window.addEventListener('obs-toast', (e) => {
    try { (window).__PROBE_TOASTS__.push(String(e.detail?.message ?? e.detail ?? '')); } catch { /* */ }
  });
});

try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.projects, null, { timeout: 90000 });
  await page.waitForTimeout(2500);

  await page.evaluate(() => (window).__OBS_CTX__.features.commandPalette.open());
  await page.waitForTimeout(400);
  await page.keyboard.type('New project', { delay: 25 });
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  const inp = page.locator('.obs-form-modal input').first();
  if (await inp.count()) { await inp.fill('checksum probe'); await page.keyboard.press('Enter'); }
  await page.waitForTimeout(4000);

  r.stateAfterCreate = await page.evaluate(() => (window).__OBS_CTX__.features.projects.getSaveState());
  r.projectId = await page.evaluate(() => (window).__OBS_CTX__.features.projects.getCurrentProject()?.id ?? null);

  await page.evaluate(() => (window).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [30, 0], height: 3, thickness: 0.2 }));
  await page.waitForTimeout(1500);
  r.stateAfterWall = await page.evaluate(() => (window).__OBS_CTX__.features.projects.getSaveState());

  await page.evaluate(async () => { await (window).__OBS_CTX__.features.projects.saveProject(); });
  await page.waitForTimeout(2500);
  r.stateAfterSave = await page.evaluate(() => (window).__OBS_CTX__.features.projects.getSaveState());

  // Second save: a record already carrying an integrity stamp.
  await page.evaluate(() => (window).__OBS_CTX__.features.projects.markDirty());
  await page.waitForTimeout(300);
  await page.evaluate(async () => { await (window).__OBS_CTX__.features.projects.saveProject(); });
  await page.waitForTimeout(2500);
  r.stateAfterSecondSave = await page.evaluate(() => (window).__OBS_CTX__.features.projects.getSaveState());

  r.toasts = await page.evaluate(() => (window).__PROBE_TOASTS__.slice(-20));
  r.checksumToasts = r.toasts.filter((t) => /checksum|integrity|verification/i.test(t));
} catch (e) {
  r.error = String(e);
} finally {
  console.log(JSON.stringify(r, null, 2));
  await b.close();
}
