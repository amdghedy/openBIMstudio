import { chromium } from '@playwright/test';
const URL = 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
const out = {};
const snap = () => page.evaluate(() => {
  const p = window.__OBS_CTX__?.features?.projects;
  const doc = p?.getCurrentProject?.() ?? null;
  return {
    dirty: p?.isDirty?.() ?? null,
    state: p?.getSaveState?.()?.state ?? null,
    pill: [...document.querySelectorAll('.obs-ribbon__project-status')].map(e => (e.textContent || '').trim()),
    name: [...document.querySelectorAll('.obs-ribbon__project-name')].map(e => (e.textContent || '').trim()),
    elements: Array.isArray(doc?.elements) ? doc.elements.length : null,
  };
});
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(2000);
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [6, 0], height: 3, thickness: 0.2 }); });
  await page.waitForFunction(() => !!document.querySelector('.obs-ribbon__project-save'), null, { timeout: 30000 });
  out.before = await snap();
  await page.evaluate(() => document.querySelector('.obs-ribbon__project-save').click());
  await page.waitForFunction(() => window.__OBS_CTX__?.features?.projects?.getSaveState?.()?.state === 'saved', null, { timeout: 60000 });
  out.atSaved = await snap();
  await page.waitForTimeout(3000);
  out.settled = await snap();
  await page.screenshot({ path: '/downloads/live-538-saved.png' });
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 5], end: [6, 5], height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(1200);
  out.afterEdit = await snap();
  await page.screenshot({ path: '/downloads/live-538-after-edit.png' });
  console.log(JSON.stringify(out, null, 1));
} catch (e) {
  out.error = String(e).slice(0, 400);
  console.log(JSON.stringify(out, null, 1));
} finally { await b.close(); }
