import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 950 } });
const r = { t: [] };
const state = () => page.evaluate(() => ({
  ribbon: !!document.querySelector('.obs-ribbon'),
  open3d: !!document.querySelector('[data-open3d]'),
  home: !!document.querySelector('.obs-home'),
  sheetsPanelHtml: (document.querySelector('.obs-sheets-panel')?.innerHTML || '').length,
}));
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'load', timeout: 60000 });
  for (const ms of [5000, 10000, 15000, 20000, 25000, 30000]) {
    await page.waitForTimeout(5000);
    r.t.push({ at: ms, ...(await state()) });
    if (r.t[r.t.length - 1].ribbon || r.t[r.t.length - 1].open3d) break;
  }
} catch (e) { r.error = String(e).slice(0, 200); } finally { console.log(JSON.stringify(r, null, 1)); await b.close(); }
