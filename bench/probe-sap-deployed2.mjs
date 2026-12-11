import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
const r = {};
const snap = () => page.evaluate(() => {
  const btn = document.querySelector('.obs-ribbon__project-save');
  return {
    button: btn ? { text: (btn.textContent || '').trim(), visible: !!(btn.offsetParent), display: getComputedStyle(btn).display, disabled: btn.disabled } : null,
    status: [...document.querySelectorAll('.obs-ribbon__project-status')].map((e) => (e.textContent || '').trim()),
    names: [...document.querySelectorAll('.obs-ribbon__project-name')].map((e) => (e.textContent || '').trim()),
    project: window.__OBS_CTX__?.features?.projects?.getCurrentProject?.()?.name ?? null,
    elements: window.__OBS_CTX__?.features?.authoring?.getElements?.()?.length ?? null,
  };
});
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('[data-open3d]', { timeout: 90000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 60000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 60000 });
  await page.waitForTimeout(1500);
  r.emptySession = await snap();
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [5, 0], height: 3, thickness: 0.2 }); });
  await page.waitForFunction(() => { const b = document.querySelector('.obs-ribbon__project-save'); return !!b && !!b.offsetParent; }, null, { timeout: 30000 }).catch(() => {});
  r.withWork = await snap();
  await page.evaluate(() => document.querySelector('.obs-ribbon__project-save')?.click());
  // Wait for the pill to stop saying NO PROJECT, up to 20 s (adoptSceneAsProject takes ~8 s).
  const t0 = Date.now();
  await page.waitForFunction(() => {
    const s = [...document.querySelectorAll('.obs-ribbon__project-status')].map((e) => (e.textContent || '').trim()).join('|');
    return !/NO PROJECT/.test(s);
  }, null, { timeout: 20000 }).catch(() => {});
  r.waitedMs = Date.now() - t0;
  r.afterSave = await snap();
  await page.screenshot({ path: '/downloads/sap-deployed-after.png' });
} catch (e) { r.error = String(e).slice(0, 250); } finally { console.log(JSON.stringify(r, null, 1)); await b.close(); }
