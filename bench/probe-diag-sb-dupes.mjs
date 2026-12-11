// Count System Browser panel elements before and after an IFC import: a second
// setup would create a duplicate panel and leave the handle pointing at the new
// one while a probe reads the old element.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const IFC_PATH = new URL('../tests/fixtures/ifc-corpus/mep-model.ifc', import.meta.url).pathname;
const text = readFileSync(IFC_PATH, 'latin1');

const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const r = { base: BASE };
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.importer, null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  r.before = await page.evaluate(() => document.querySelectorAll('#obs-system-browser').length);
  await page.evaluate(async (t) => {
    const ctx = (window).__OBS_CTX__;
    await ctx.features.importer.loadIfcFiles([new File([t], 'mep-model.ifc', { type: 'application/octet-stream' })]);
  }, text);
  await page.waitForFunction(() => ((window).__OBS_CTX__?.fragments?.list?.size ?? 0) > 0, null, { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(3000);
  r.after = await page.evaluate(async () => {
    const ctx = (window).__OBS_CTX__;
    const handle = ctx.features.systemBrowser;
    handle.show();
    await new Promise((res) => setTimeout(res, 1500));
    const panels = [...document.querySelectorAll('#obs-system-browser')].map((p, i) => ({
      i,
      display: p.style.display,
      children: p.childElementCount,
      hostChildren: p.lastElementChild ? p.lastElementChild.childElementCount : -1,
      text: (p.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 1200),
      connected: p.isConnected,
      parentId: p.parentElement?.id || p.parentElement?.className || p.parentElement?.tagName,
    }));
    const live = panels.find((p) => p.display !== 'none');
    [...document.querySelectorAll('#obs-system-browser')].forEach((p) => { if (p.style.display !== 'none') p.style.zIndex = '9999'; });
    if (live) {
      const el = [...document.querySelectorAll('#obs-system-browser')].find((p) => p.style.display !== 'none');
      const block = [...(el?.querySelectorAll('div') ?? [])].find((d) => (d.textContent ?? '').includes('Reconstructed connectivity (IFC)'));
      window.__PROBE_BLOCK__ = block ? block.parentElement.textContent.replace(/\s+/g, ' ').trim().slice(0, 600) : null;
      const b = el.getBoundingClientRect();
      window.__PROBE_RECT__ = [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)];
    }
    return { count: panels.length, panels, blockText: window.__PROBE_BLOCK__ ?? null, rect: window.__PROBE_RECT__ ?? null };
  });
  await page.locator('#obs-system-browser:visible').first().screenshot({ path: '/downloads/ifc-reconstruction.png', timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = e instanceof Error ? e.message : String(e);
}
console.log(JSON.stringify(r, null, 2));
await b.close();
