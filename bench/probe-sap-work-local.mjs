import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('[data-open3d]', { timeout: 90000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 60000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 60000 });
  await page.waitForTimeout(2000);
  const before = await page.evaluate(() => !!document.querySelector('.obs-ribbon__project-save'));
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [5, 0], height: 3, thickness: 0.2 }); });
  await page.waitForFunction(() => !!document.querySelector('.obs-ribbon__project-save'), null, { timeout: 30000 }).catch(() => {});
  const after = await page.evaluate(() => {
    const btn = document.querySelector('.obs-ribbon__project-save');
    return btn ? { text: btn.textContent.trim(), visible: !!btn.offsetParent } : null;
  });
  console.log(JSON.stringify({ emptySessionButton: before, withWall: after }, null, 1));
} catch (e) { console.log(JSON.stringify({ error: String(e).slice(0, 200) })); } finally { await b.close(); }
