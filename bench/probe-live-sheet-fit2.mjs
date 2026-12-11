// Live check for the sheet viewport Fit control (#507): open the Sheets panel,
// create a sheet + viewport, select the viewport, then switch Fit from content
// to paper scale and back, reading the caption scale each time.
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const r = { base: BASE, toasts: [] };
await page.addInitScript(() => {
  window.__PROBE_TOASTS__ = [];
  window.addEventListener('obs-toast', (e) => { try { window.__PROBE_TOASTS__.push(String(e.detail?.message ?? e.detail ?? '')); } catch { /* */ } });
});
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.sheets2dPanel, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  r.step = await page.evaluate(async () => {
    const ctx = (window).__OBS_CTX__;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const panel = ctx.features.sheets2dPanel;
    panel.open();
    await sleep(700);
    const btn = (label) => [...document.querySelectorAll('button')].find((x) => (x.textContent ?? '').trim() === label);
    const out = {};
    if (!document.querySelector('[data-viewport-border]')) {
      const plusSheet = btn('+ Sheet');
      if (!plusSheet) return { ok: false, why: 'no + Sheet button' };
      plusSheet.click();
      await sleep(1200);
      out.madeSheet = true;
    }
    if (!document.querySelector('[data-viewport-border]')) {
      const plusVp = btn('+ Viewport');
      if (!plusVp) return { ok: false, why: 'no + Viewport button', out };
      plusVp.click();
      await sleep(1500);
    }
    const fitSelect = () => [...document.querySelectorAll('select')].find((s) =>
      [...s.options].some((o) => /Fit: paper scale/i.test(o.textContent ?? '')));
    out.fitSelectPresent = !!fitSelect();
    out.fitDisabledBeforeSelect = fitSelect()?.disabled ?? null;
    const border = document.querySelector('[data-viewport-border]');
    if (!border) return { ok: false, why: 'no viewport border', out };
    border.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 10, clientY: 10 }));
    border.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await sleep(800);
    const sel = fitSelect();
    out.fitDisabledAfterSelect = sel?.disabled ?? null;
    out.fitValueAfterSelect = sel?.value ?? null;
    const captions = () => [...new Set([...document.querySelectorAll('svg text')].map((t) => (t.textContent ?? '').trim()).filter((t) => /^1:\d+/.test(t)))];
    out.captionContent = captions();
    if (!sel) return { ok: false, why: 'no fit select', out };
    sel.value = 'scale';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(1200);
    out.fitValueAfterScale = fitSelect()?.value ?? null;
    out.captionScale = captions();
    const sel2 = fitSelect();
    if (sel2) { sel2.value = 'content'; sel2.dispatchEvent(new Event('change', { bubbles: true })); await sleep(1200); }
    out.fitValueAfterContent = fitSelect()?.value ?? null;
    out.captionAfterContent = captions();
    out.toasts = window.__PROBE_TOASTS__.slice(-3);
    return { ok: true, out };
  });
  await page.waitForTimeout(600);
  r.toasts = await page.evaluate(() => window.__PROBE_TOASTS__.slice(-6));
  await page.screenshot({ path: '/downloads/sheet-fit.png', timeout: 20000 }).catch(() => {});
} catch (e) { r.error = String(e); }
finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
