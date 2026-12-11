import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
const snap = () => page.evaluate(() => ({
  saves: document.querySelectorAll('.obs-ribbon__project-save').length,
  status: [...document.querySelectorAll('.obs-ribbon__project-status')].map((e) => e.textContent),
  names: [...document.querySelectorAll('.obs-ribbon__project-name')].map((e) => e.textContent),
  project: window.__OBS_CTX__?.features?.projects?.getCurrentProject?.()?.name ?? null,
}));
await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.authoring?.createElementByType, null, { timeout: 90000 });
await page.waitForTimeout(5000);
await page.evaluate(() => { (document.querySelector("[data-open3d]"))?.click(); });
await page.waitForTimeout(9000);
await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [5, 0], height: 3, thickness: 0.2 }); });
await page.waitForTimeout(4000);
await page.evaluate(() => { document.querySelector('.obs-ribbon__project-save')?.click(); });
await page.waitForTimeout(6000);
console.log('afterClick:', JSON.stringify(await snap()));
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(22000);
console.log('afterReload:', JSON.stringify(await snap()));
await b.close();
