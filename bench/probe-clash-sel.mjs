import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'http://127.0.0.1:3000/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1200);
  out.r = await page.evaluate(() => {
    const c = window.__OBS_CTX__.features.clash;
    const keys = Object.keys(c).filter((k) => /select|swap|clear|set/i.test(k));
    c.setSelections(['model-a::1', 'model-a::2'], ['model-b::7']);
    const s1 = c.createScenario('probe-set');
    c.swapSelections?.();
    const s2 = c.createScenario('probe-swap');
    c.clearSelectionA?.();
    const s3 = c.createScenario('probe-clear');
    return { keys, set: [s1.selectionA, s1.selectionB], swapped: [s2.selectionA, s2.selectionB], cleared: [s3.selectionA, s3.selectionB] };
  });
} catch (e) { out.error = String(e && e.message || e).slice(0, 200); }
console.log(JSON.stringify(out, null, 1).slice(0, 1500));
await b.close();
