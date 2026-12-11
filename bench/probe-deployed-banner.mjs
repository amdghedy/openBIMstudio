import { chromium } from '@playwright/test';
const ctx = await chromium.launchPersistentContext('/tmp/obs-profile-banner', { args: ['--use-gl=swiftshader'], viewport: { width: 1280, height: 900 } });
const page = ctx.pages()[0] || await ctx.newPage();
const r = {};
const state = () => page.evaluate(() => ({
  marker: localStorage.getItem('obs.session.unsaved'),
  outcome: localStorage.getItem('obs.recovery.last'),
  banner: !!document.getElementById('obs-recovery-banner'),
  bannerText: document.getElementById('obs-recovery-banner')?.textContent?.slice(0, 200) || null,
  count: window.__OBS_CTX__?.features?.authoring?.getElementCount?.(),
}));
const boot = async () => {
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.projects, null, { timeout: 180000 });
  await page.waitForTimeout(20000);
};
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await boot();
  await page.evaluate(async () => { await window.__OBS_CTX__.features.projects.createProject({ name: 'Banner probe' }); });
  await page.waitForTimeout(2000);
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0,0], end: [5,0], height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(2000);
  r.afterEdit = await state();
  await page.evaluate(async () => { await window.__OBS_CTX__.features.projects.saveProject(true); });
  await page.waitForTimeout(3000);
  r.afterSave = await state();
  // A: clean save then reload -> no banner expected
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
  await boot();
  r.cleanReload = await state();
  // B: unsaved work (a real crash leaves the marker behind) then reload -> banner expected
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0,3], end: [5,3], height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(2500);
  r.beforeCrashReload = await state();
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
  await boot();
  r.crashReload = await state();
  await page.screenshot({ path: '/downloads/deployed-banner-check.png' }).catch(() => {});
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 2)); await ctx.close(); }
