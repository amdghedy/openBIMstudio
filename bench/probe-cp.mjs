import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 950 }, acceptDownloads: true });
const r = {};
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features, null, { timeout: 90000 });
  await page.waitForTimeout(5000);
  await page.evaluate(() => { document.querySelector('[data-open3d]')?.click(); });
  await page.waitForTimeout(12000);
  r.listShape = await page.evaluate(() => {
    const l = window.__OBS_CTX__.features.commandPalette.list();
    return { n: l.length, sample: l.slice(0, 3).map((c) => Object.keys(c)), sheets: l.filter((c) => /sheet/i.test(c.label || c.title || '')).slice(0, 6).map((c) => ({ id: c.id, label: c.label || c.title })) };
  });
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 1)); await b.close(); }
