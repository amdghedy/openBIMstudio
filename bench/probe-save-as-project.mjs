import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
const r = {};
const btn = () => page.evaluate(() => {
  const el = document.querySelector('.obs-ribbon__project-save');
  return { present: !!el, text: el?.textContent ?? null, project: !!window.__OBS_CTX__?.features?.projects?.getCurrentProject?.() };
});
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.authoring?.createElementByType, null, { timeout: 90000 });
  await page.waitForTimeout(6000);
  // The app boots on the landing screen; the ribbon exists once a workspace is entered.
  await page.evaluate(() => { (document.querySelector("[data-open3d]"))?.click(); });
  await page.waitForTimeout(9000);
  r.ribbon = await page.evaluate(() => !!document.querySelector('.obs-ribbon__pill'));
  r.empty = await btn();
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [5, 0], height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(4000);
  r.afterWall = await btn();
  await page.screenshot({ path: '/downloads/save-as-project.png' });
  await page.evaluate(() => { document.querySelector('.obs-ribbon__project-save')?.click(); });
  await page.waitForTimeout(6000);
  r.afterClick = await btn();
  r.projectName = await page.evaluate(() => window.__OBS_CTX__?.features?.projects?.getCurrentProject?.()?.name ?? null);
  r.elements = await page.evaluate(() => window.__OBS_CTX__?.features?.authoring?.getElements?.()?.length ?? null);
} catch (e) { r.error = String(e).slice(0, 200); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
