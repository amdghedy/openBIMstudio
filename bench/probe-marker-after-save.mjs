import { chromium } from '@playwright/test';
const ctx = await chromium.launchPersistentContext('/tmp/obs-profile-marker', { args: ['--use-gl=swiftshader'], viewport: { width: 1280, height: 900 } });
const page = ctx.pages()[0] || await ctx.newPage();
const r = {};
const marker = () => page.evaluate(() => ({ raw: localStorage.getItem('obs.session.unsaved'), last: localStorage.getItem('obs.projects.lastId'), outcome: localStorage.getItem('obs.recovery.last') }));
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.projects, null, { timeout: 60000 });
  await page.evaluate(async () => { await window.__OBS_CTX__.features.projects.createProject({ name: 'Marker probe' }); });
  await page.waitForTimeout(1500);
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0,0], end: [5,0], height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(1500);
  r.afterEdit = await marker();
  r.dirtyAfterEdit = await page.evaluate(() => window.__OBS_CTX__.features.projects.isDirty());
  await page.evaluate(async () => { await window.__OBS_CTX__.features.projects.saveProject(true); });
  await page.waitForTimeout(800);
  r.afterSave = await marker();
  r.dirtyAfterSave = await page.evaluate(() => window.__OBS_CTX__.features.projects.isDirty());
  await page.waitForTimeout(5000);
  r.afterWait = await marker();
  r.dirtyAfterWait = await page.evaluate(() => window.__OBS_CTX__.features.projects.isDirty());
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 2)); await ctx.close(); }
