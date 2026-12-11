import { chromium } from '@playwright/test';
const ctx = await chromium.launchPersistentContext('/tmp/obs-profile-dirty', { args: ['--use-gl=swiftshader'], viewport: { width: 1280, height: 900 } });
const page = ctx.pages()[0] || await ctx.newPage();
const r = {};
const snap = () => page.evaluate(() => {
  const p = window.__OBS_CTX__?.features?.projects;
  const doc = p?.getCurrentProject?.();
  return {
    dirty: p?.isDirty?.(),
    saveState: p?.getSaveState?.(),
    marker: localStorage.getItem('obs.session.unsaved'),
    bimStores: !!doc?.bimStores,
    docKeys: doc ? Object.keys(doc).length : null,
  };
});
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.projects, null, { timeout: 180000 });
  await page.waitForTimeout(18000);
  await page.evaluate(async () => { await window.__OBS_CTX__.features.projects.createProject({ name: 'Dirty probe' }); });
  await page.waitForTimeout(2500);
  r.afterCreate = await snap();
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0,0], end: [5,0], height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(2000);
  r.afterEdit = await snap();
  await page.evaluate(async () => { await window.__OBS_CTX__.features.projects.saveProject(true); });
  await page.waitForTimeout(4000);
  r.afterSave = await snap();
  await page.waitForTimeout(12000);
  r.afterWait = await snap();
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 2)); await ctx.close(); }
