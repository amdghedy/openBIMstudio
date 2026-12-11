import { chromium } from '@playwright/test';
const URL = process.env.PROBE_URL || 'http://localhost:4173/';
const DXF = process.env.DXF || '/home/sandbox/openBIMstudio/tests/fixtures/dxf-corpus/entities_rich.dxf';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
await ctx.addInitScript(() => {
  window.__toasts = [];
  window.addEventListener('obs-toast', (e) => { try { window.__toasts.push(String((e.detail && e.detail.message) || '')); } catch { /* */ } });
});
const page = await ctx.newPage();
const out = {};
const step = (m) => console.error('[step] ' + m + ' ' + new Date().toISOString().slice(11, 19));
try {
  step('goto');
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('#obs-2d-file', { state: 'attached', timeout: 90000 });

  step('open-dxf');
  await page.locator('#obs-2d-file').setInputFiles(DXF);
  await page.waitForTimeout(9000);
  out.toasts = await page.evaluate(() => (window.__toasts || []).slice(0, 6));
  out.state = await page.evaluate(() => {
    const vis = (sel) => { const el = document.querySelector(sel); return !!el && getComputedStyle(el).display !== 'none'; };
    return {
      homeOpen: !!document.querySelector('.obs-home.is-open'),
      ribbon: vis('.obs-ribbon'),
      canvasCount: document.querySelectorAll('canvas').length,
      cadDoc: !!(window.__OBS_CTX__ && window.__OBS_CTX__.cad && window.__OBS_CTX__.cad.getModel),
      layouts: (() => { try { const d = window.__OBS_CTX__.cad?.getDoc?.() ?? window.__OBS_CTX__.cad?.doc; return d?.layouts?.map((l) => l.name) ?? null; } catch { return 'err'; } })(),
    };
  });
  await page.screenshot({ path: '/downloads/cad-load.png' });
  step('done');
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 300); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
