import { chromium } from '@playwright/test';
const ctx = await chromium.launchPersistentContext('/tmp/obs-profile-banner-local', { args: ['--use-gl=swiftshader'], viewport: { width: 1280, height: 900 } });
const page = ctx.pages()[0] || await ctx.newPage();
const r = {};
const snap = () => page.evaluate(() => {
  const p = window.__OBS_CTX__?.features?.projects;
  return {
    dirty: p?.isDirty?.(),
    state: p?.getSaveState?.()?.state,
    marker: !!localStorage.getItem('obs.session.unsaved'),
    banner: !!document.getElementById('obs-recovery-banner'),
    bannerText: (document.getElementById('obs-recovery-banner')?.textContent || '').replace(/\s+/g, ' ').slice(0, 90) || null,
  };
});
const boot = async () => {
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.projects, null, { timeout: 90000 });
  await page.waitForTimeout(14000);
};
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await boot();
  await page.evaluate(async () => { await window.__OBS_CTX__.features.projects.createProject({ name: 'Banner local' }); });
  await page.waitForTimeout(2000);
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0,0], end: [5,0], height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(2000);
  r.afterEdit = await snap();
  await page.evaluate(async () => { await window.__OBS_CTX__.features.projects.saveProject(true); });
  await page.waitForTimeout(3000);
  r.afterSave = await snap();
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await boot();
  r.cleanReload = await snap();
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0,3], end: [5,3], height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(2500);
  r.beforeCrash = await snap();
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await boot();
  r.crashReload = await snap();
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 2)); await ctx.close(); }
