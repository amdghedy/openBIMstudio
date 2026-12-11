import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 950 } });
const r = {};
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features, null, { timeout: 90000 });
  await page.waitForTimeout(4000);
  await page.evaluate(() => { document.querySelector('[data-open3d]')?.click(); });
  await page.waitForTimeout(8000);
  r.cp = await page.evaluate(() => Object.keys(window.__OBS_CTX__.features.commandPalette || {}));
  r.tabs = await page.evaluate(() => [...document.querySelectorAll('[data-tab]')].map((e) => e.getAttribute('data-tab')));
  r.sheetish = await page.evaluate(() => [...document.querySelectorAll('button,[role="button"]')]
    .filter((e) => /sheet/i.test((e.getAttribute('title') || '') + ' ' + (e.textContent || '')))
    .slice(0, 12).map((e) => ({ cls: e.className, title: e.getAttribute('title'), text: (e.textContent || '').trim().slice(0, 30), vis: !!(e.offsetParent) })));
  r.ribbonSample = await page.evaluate(() => [...document.querySelectorAll('button')].filter((e)=>e.offsetParent).slice(0,25).map((e)=>({c:e.className,t:(e.getAttribute('title')||e.textContent||'').trim().slice(0,18)})));
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 1)); await b.close(); }
