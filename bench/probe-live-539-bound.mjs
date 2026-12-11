import { chromium } from '@playwright/test';
const URL = 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
const out = {};
const rows = () => page.evaluate(() => [...document.querySelectorAll('#obs-act-rows > *')].map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim()));
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(2000);
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [6, 0], height: 3, thickness: 0.2 }); });
  await page.waitForFunction(() => !!document.querySelector('.obs-ribbon__project-save'), null, { timeout: 30000 });
  await page.evaluate(() => document.querySelector('.obs-ribbon__project-save').click());
  await page.waitForFunction(() => window.__OBS_CTX__?.features?.projects?.getSaveState?.()?.state === 'saved', null, { timeout: 60000 });
  await page.waitForTimeout(1500);

  // burst: five walls in one go -> one Model row expected
  await page.evaluate(() => {
    for (let i = 0; i < 5; i++) {
      window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 8 + i * 2], end: [6, 8 + i * 2], height: 3, thickness: 0.2 });
    }
  });
  await page.waitForTimeout(5000);
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'activity log');
  await page.waitForTimeout(600);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#obs-activity-modal', { timeout: 20000 });
  await page.waitForTimeout(800);
  out.afterBurst = await rows();
  out.modelRowsAfterBurst = (await rows()).filter((r) => /Model edited/.test(r)).length;

  // close the panel, wait out the 60 s window, edit again -> a second Model row
  await page.keyboard.press('Escape');
  await page.waitForTimeout(63000);
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 30], end: [6, 30], height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(5000);
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'activity log');
  await page.waitForTimeout(600);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#obs-activity-modal', { timeout: 20000 });
  await page.waitForTimeout(800);
  out.afterWindow = await rows();
  out.modelRowsAfterWindow = (await rows()).filter((r) => /Model edited/.test(r)).length;
  await page.screenshot({ path: '/downloads/live-539-bound.png' });
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 300); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
