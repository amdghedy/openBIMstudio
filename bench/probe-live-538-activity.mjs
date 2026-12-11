import { chromium } from '@playwright/test';
const URL = 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
const out = {};
const snap = () => page.evaluate(() => {
  const p = window.__OBS_CTX__?.features?.projects;
  return {
    dirty: p?.isDirty?.() ?? null,
    state: p?.getSaveState?.()?.state ?? null,
    pill: [...document.querySelectorAll('.obs-ribbon__project-status')].map(e => (e.textContent || '').trim()),
    name: [...document.querySelectorAll('.obs-ribbon__project-name')].map(e => (e.textContent || '').trim()),
  };
});
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(2000);

  // ---- #538: adopt -> SAVED, stays SAVED
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [6, 0], height: 3, thickness: 0.2 }); });
  await page.waitForFunction(() => !!document.querySelector('.obs-ribbon__project-save'), null, { timeout: 30000 });
  await page.evaluate(() => document.querySelector('.obs-ribbon__project-save').click());
  await page.waitForFunction(() => window.__OBS_CTX__?.features?.projects?.getSaveState?.()?.state === 'saved', null, { timeout: 60000 });
  out.atSaved = await snap();
  await page.waitForTimeout(3000);
  out.settled = await snap();
  await page.screenshot({ path: '/downloads/live-538-saved.png' });

  // ---- #539: a real edit after the save -> a Model row in the activity log
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 5], end: [6, 5], height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(4000);
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'activity');
  await page.waitForTimeout(600);
  out.paletteTop = await page.evaluate(() => [...document.querySelectorAll('#obs-command-palette li, #obs-command-palette [role=option], #obs-command-palette .obs-palette__row')].slice(0, 4).map(e => (e.textContent || '').trim()));
  await page.keyboard.press('Enter');
  await page.waitForSelector('#obs-activity-modal', { timeout: 20000 });
  await page.waitForTimeout(500);
  out.activity = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#obs-act-rows > *')].map(e => (e.textContent || '').replace(/\s+/g, ' ').trim());
    return { rowCount: rows.length, rows: rows.slice(0, 8) };
  });
  await page.screenshot({ path: '/downloads/live-536-539-activity.png' });
  console.log(JSON.stringify(out, null, 1));
} catch (e) {
  out.error = String(e).slice(0, 400);
  console.log(JSON.stringify(out, null, 1));
} finally { await b.close(); }
