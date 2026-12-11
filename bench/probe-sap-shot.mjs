import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
const r = {};
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.authoring?.createElementByType, null, { timeout: 90000 });
  await page.waitForTimeout(5000);
  await page.click('[data-open3d]');
  await page.waitForFunction(() => !document.querySelector('.obs-home')?.classList.contains('is-open'), null, { timeout: 20000 });
  await page.waitForTimeout(8000);
  r.homeClosed = true;
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [5, 0], height: 3, thickness: 0.2 }); });
  await page.waitForFunction(() => !!document.querySelector('.obs-ribbon__project-save'), null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(1500);
  r.pill = await page.evaluate(() => document.querySelector('.obs-ribbon__pill')?.textContent ?? null);
  await page.screenshot({ path: '/downloads/save-as-project.png' });
} catch (e) { r.error = String(e).slice(0, 200); } finally { console.log(JSON.stringify(r)); await b.close(); }
