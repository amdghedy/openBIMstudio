import { chromium } from '@playwright/test';
const ctx = await chromium.launchPersistentContext('/tmp/obs-profile-fix', { args: ['--use-gl=swiftshader'], viewport: { width: 1280, height: 900 } });
const page = ctx.pages()[0] || await ctx.newPage();
const r = {};
const state = () => page.evaluate(() => ({
  marker: localStorage.getItem('obs.session.unsaved'),
  outcome: localStorage.getItem('obs.recovery.last'),
  banner: !!document.getElementById('obs-recovery-banner'),
  bannerText: document.getElementById('obs-recovery-banner')?.textContent?.slice(0, 160) || null,
  count: window.__OBS_CTX__?.features?.authoring?.getElementCount?.(),
}));
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.projects, null, { timeout: 60000 });
  await page.waitForTimeout(9000);
  await page.evaluate(async () => { await window.__OBS_CTX__.features.projects.createProject({ name: 'Marker fix probe' }); });
  await page.waitForTimeout(1500);
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0,0], end: [5,0], height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(1500);
  r.afterEdit = await state();
  await page.evaluate(async () => { await window.__OBS_CTX__.features.projects.saveProject(true); });
  await page.waitForTimeout(1500);
  r.afterSave = await state();
  await page.waitForTimeout(3000);
  r.afterWait = await state();
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 60000 });
  await page.waitForTimeout(22000); // past the boot chain incl. crash recovery + auto-reopen
  r.afterReload = await state();
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 2)); await ctx.close(); }
