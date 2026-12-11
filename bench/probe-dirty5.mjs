import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
const snap = () => page.evaluate(() => {
  const p = window.__OBS_CTX__?.features?.projects;
  const doc = p?.getCurrentProject?.() ?? null;
  return {
    dirty: p?.isDirty?.() ?? null,
    state: p?.getSaveState?.()?.state ?? null,
    pill: [...document.querySelectorAll('.obs-ribbon__project-status')].map((e) => (e.textContent || '').trim()),
    name: [...document.querySelectorAll('.obs-ribbon__project-name')].map((e) => (e.textContent || '').trim()),
    elements: Array.isArray(doc?.elements) ? doc.elements.length : null,
    bimStores: doc?.bimStores?.data ? Object.keys(doc.bimStores.data).length : null,
  };
});
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('[data-open3d]', { timeout: 90000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 60000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [5, 0], height: 3, thickness: 0.2 }); });
  await page.waitForFunction(() => !!document.querySelector('.obs-ribbon__project-save'), null, { timeout: 30000 });
  await page.evaluate(() => document.querySelector('.obs-ribbon__project-save')?.click());
  await page.waitForFunction(() => window.__OBS_CTX__?.features?.projects?.getSaveState?.()?.state === 'saved', null, { timeout: 45000 });
  const atSaved = await snap();
  await page.waitForTimeout(300); const t300 = await snap();
  await page.waitForTimeout(900); const t1200 = await snap();
  await page.waitForTimeout(1300); const t2500 = await snap();
  await page.screenshot({ path: '/downloads/adopt-saved-pill.png' });
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 4], end: [5, 4], height: 3, thickness: 0.2 }); });
  await page.waitForTimeout(600);
  const afterEdit = await snap();
  await page.screenshot({ path: '/downloads/adopt-after-edit.png' });
  console.log(JSON.stringify({ atSaved, t300, t1200, t2500, afterEdit }, null, 1));
} catch (e) { console.log(JSON.stringify({ error: String(e).slice(0, 300) })); } finally { await b.close(); }
