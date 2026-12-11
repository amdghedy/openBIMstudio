// Live check for the sheet viewport fit (Feature Status id sheets-views-pdf):
// does a viewport fit its content tightly, and does its caption carry the
// effective scale? Opens the Sheets 2D panel, creates a sheet, adds a viewport.
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const r = { base: BASE, toasts: [] };
await page.addInitScript(() => {
  (window).__PROBE_TOASTS__ = [];
  window.addEventListener('obs-toast', (e) => { try { (window).__PROBE_TOASTS__.push(String(e.detail?.message ?? e.detail ?? '')); } catch { /* */ } });
});
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.sheets2dPanel, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  r.step = await page.evaluate(async () => {
    const panel = (window).__OBS_CTX__.features.sheets2dPanel;
    panel.open();
    await new Promise((res) => setTimeout(res, 700));
    const btn = (label) => [...document.querySelectorAll('button')].find((x) => (x.textContent ?? '').trim() === label);
    const out = {};
    if (!document.querySelector('[data-viewport-border]')) {
      const plusSheet = btn('+ Sheet');
      if (!plusSheet) return { ok: false, why: 'no + Sheet button' };
      plusSheet.click();
      await new Promise((res) => setTimeout(res, 1200));
      out.madeSheet = true;
    }
    const plusVp = btn('+ Viewport');
    if (!plusVp) return { ok: false, why: 'no + Viewport button', out };
    plusVp.click();
    await new Promise((res) => setTimeout(res, 1500));
    const borders = [...document.querySelectorAll('[data-viewport-border]')];
    const texts = [...document.querySelectorAll('svg text')].map((t) => (t.textContent ?? '').trim());
    const scaleTexts = [...new Set(texts.filter((t) => /^1:\d+/.test(t)))];
    const fitControls = [...new Set([...document.querySelectorAll('select,button,label')].map((x) => (x.textContent ?? '').trim()).filter((t) => /fit|paper scale/i.test(t)))];
    return {
      ok: true, out,
      viewportBorders: borders.length,
      borderBox: borders[0]?.getAttribute('width') ? { w: borders[0].getAttribute('width'), h: borders[0].getAttribute('height') } : null,
      scaleTexts: scaleTexts.slice(0, 6),
      fitControls: fitControls.slice(0, 8),
      captionSample: texts.filter((t) => /Plan|Section|Elevation/.test(t)).slice(0, 6),
      viewportCount: (document.body.textContent ?? '').match(/\d+ viewport\(s\)/)?.[0] ?? null,
    };
  });
  await page.waitForTimeout(700);
  r.toasts = await page.evaluate(() => (window).__PROBE_TOASTS__.slice(-4));
  await page.screenshot({ path: '/downloads/sheet-fit.png', timeout: 20000 }).catch(() => {});
} catch (e) { r.error = String(e); }
finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
