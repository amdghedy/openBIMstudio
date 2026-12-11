import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
const r = {};
const snap = () => page.evaluate(() => ({
  saves: document.querySelectorAll('.obs-ribbon__project-save').length,
  status: [...document.querySelectorAll('.obs-ribbon__project-status')].map((e) => e.textContent),
  names: [...document.querySelectorAll('.obs-ribbon__project-name')].map((e) => e.textContent),
  project: window.__OBS_CTX__?.features?.projects?.getCurrentProject?.()?.name ?? null,
  elements: window.__OBS_CTX__?.features?.authoring?.getElements?.()?.length ?? null,
}));
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.authoring?.createElementByType, null, { timeout: 90000 });
  await page.waitForTimeout(5000);
  await page.evaluate(() => { (document.querySelector("[data-open3d]"))?.click(); });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1500);
  r.emptySession = await snap();
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [5, 0], height: 3, thickness: 0.2 }); });
  // The pill refreshes on the authoring-change tick; wait for the offer instead of guessing.
  await page.waitForFunction(() => !!document.querySelector('.obs-ribbon__project-save'), null, { timeout: 30000 }).catch(() => {});
  r.withWork = await snap();
  await page.screenshot({ path: '/downloads/save-as-project-deployed.png' });
  await page.evaluate(() => { document.querySelector('.obs-ribbon__project-save')?.click(); });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.projects?.getCurrentProject?.(), null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(4000);
  r.afterSave = await snap();
  await page.screenshot({ path: '/downloads/save-as-project-deployed-after.png' });
} catch (e) { r.error = String(e).slice(0, 200); } finally { console.log(JSON.stringify(r, null, 1)); await b.close(); }
