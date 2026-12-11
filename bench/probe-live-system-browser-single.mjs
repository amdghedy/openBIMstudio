// Live check for #513: after an IFC import the page must hold exactly ONE
// #obs-system-browser panel, and that panel must be the one holding the tree.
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
    if (handle.refresh) await handle.refresh().catch(() => {});
    await new Promise((res) => setTimeout(res, 3000));
    const panels = [...document.querySelectorAll('#obs-system-browser')];
    const byId = document.getElementById('obs-system-browser');
    return {
      count: panels.length,
      byIdIsLive: !!byId && byId.style.display !== 'none',
      byIdHostChildren: byId?.lastElementChild ? byId.lastElementChild.childElementCount : -1,
      byIdText: (byId?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 300),
      hasBlock: (byId?.textContent ?? '').includes('Reconstructed connectivity'),
    };
  });
  await page.locator('#obs-system-browser:visible').first().screenshot({ path: '/downloads/system-browser-single.png', timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = e instanceof Error ? e.message : String(e);
}
console.log(JSON.stringify(r, null, 2));
await b.close();
