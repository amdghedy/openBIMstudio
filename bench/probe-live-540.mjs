import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
const out = {};
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('[data-open3d]', { timeout: 90000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 60000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [5, 0], height: 3, thickness: 0.2 }); });
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 3], end: [5, 3], height: 3, thickness: 0.2 }); });
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'project brief');
  await page.waitForTimeout(500);
  out.palette = await page.evaluate(() => [...document.querySelectorAll('#obs-command-palette li, #obs-command-palette [role=option], #obs-command-palette .obs-palette__row')].slice(0, 3).map(e => (e.textContent || '').replace(/\s+/g, ' ').trim()));
  await page.keyboard.press('Enter');
  await page.waitForSelector('#obs-project-brief-modal', { timeout: 20000 });
  await page.waitForFunction(() => { const t = document.querySelector('#obs-brief-text'); return t && !/Reading the project/.test(t.textContent || ''); }, null, { timeout: 20000 });
  out.brief = await page.evaluate(() => (document.querySelector('#obs-brief-text')?.textContent || '').trim());
  await page.screenshot({ path: '/downloads/live-540-brief.png' });
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 300); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
