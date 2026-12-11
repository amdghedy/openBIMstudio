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
  await page.waitForTimeout(1500);
  const ids = await page.evaluate(async () => {
    const A = window.__OBS_CTX__.features.authoring;
    const w1 = await A.createElementByType('wall', { start: [0, 0], end: [4, 0] });
    const w2 = await A.createElementByType('wall', { start: [0, 0.1], end: [4, 0.1] });
    const p1 = await A.createElementByType('pipe', { start: [0, 0], end: [4, 0] }).catch(() => null);
    return { w1, w2, p1 };
  });
  out.ids = ids;
  await page.waitForTimeout(2500);
  out.run = await page.evaluate(async (ids) => {
    const c = window.__OBS_CTX__.features.clash;
    c.setSelectionA({ authored: new Set([ids.w1]) });
    c.setSelectionB({ authored: new Set([ids.w2]) });
    c.setMethod?.('hard');
    try { await c.run(); } catch (e) { return { err: String(e).slice(0, 160) }; }
    await new Promise((r) => setTimeout(r, 4000));
    const list = c.listClashes?.() ?? [];
    return { count: list.length, sample: list.slice(0, 2).map((x) => ({ a: x.aId ?? x.a, b: x.bId ?? x.b, kind: x.kind })) };
  }, ids);
} catch (e) { out.error = String(e && e.message || e).slice(0, 200); }
console.log(JSON.stringify(out, null, 1).slice(0, 1500));
await b.close();
