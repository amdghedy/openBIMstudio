// The decisive check: one authored duct (so the tree renders at all) plus the
// imported MEP model. Does the "Reconstructed connectivity (IFC)" block appear,
// and what does it say?
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const IFC_PATH = new URL('../tests/fixtures/ifc-corpus/mep-model.ifc', import.meta.url).pathname;
const text = readFileSync(IFC_PATH, 'latin1');

const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const errs = [];
page.on('pageerror', (e) => errs.push(String(e && e.message ? e.message : e).slice(0, 300)));
const r = { base: BASE };
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.importer, null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  await page.evaluate(async (t) => {
    const ctx = (window).__OBS_CTX__;
    await ctx.features.authoring.createElementByType('duct', { start: [0, 0], end: [8, 0], elevation: 3, thickness: 0.5, height: 0.3 });
    await ctx.features.importer.loadIfcFiles([new File([t], 'mep-model.ifc', { type: 'application/octet-stream' })]);
  }, text);
  await page.waitForFunction(() => ((window).__OBS_CTX__?.fragments?.list?.size ?? 0) > 0, null, { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(3000);
  r.out = await page.evaluate(async () => {
    const ctx = (window).__OBS_CTX__;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const handle = ctx.features.systemBrowser;
    handle.show();
    await sleep(1200);
    const panel = document.getElementById('obs-system-browser');
    const btn = panel?.querySelector('button');
    if (btn) btn.click();
    await sleep(5000);
    const t = (panel?.textContent ?? '').replace(/\s+/g, ' ').trim();
    return {
      fragments: [...ctx.fragments.list.keys()],
      authored: ctx.features.authoring.getElements().length,
      hasBlock: t.includes('Reconstructed connectivity'),
      hasImported: t.includes('Imported (IFC)'),
      hasUnconnectedRow: t.includes('Unconnected MEP elements'),
      text: t.slice(0, 900),
    };
  });
  r.pageErrors = errs;
  await page.screenshot({ path: '/downloads/ifc-reconstruction.png', timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = e instanceof Error ? e.message : String(e);
}
console.log(JSON.stringify(r, null, 2));
await b.close();
