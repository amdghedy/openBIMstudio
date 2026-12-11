// Live check for #512 with a real IFC that has geometry: import
// tests/fixtures/ifc-corpus/mep-model.ifc through the app's own import path,
// wait for the fragment model to load, open the System Browser and read the
// "Reconstructed connectivity (IFC)" block. This fixture carries MEP segments
// but no IfcRelConnectsPorts, so the block must show 0 networks and the
// unconnected MEP elements it found — the honest outcome, not a fake network.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const IFC_PATH = process.env.IFC_PATH ?? new URL('../tests/fixtures/ifc-corpus/mep-model.ifc', import.meta.url).pathname;
const text = readFileSync(IFC_PATH, 'latin1');

const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e && e.message ? e.message : e).slice(0, 300)));
const r = { base: BASE, file: IFC_PATH.split('/').pop() };
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.importer, null, { timeout: 90000 });
  await page.waitForTimeout(1500);

  r.started = await page.evaluate(async (ifcText) => {
    const ctx = (window).__OBS_CTX__;
    const file = new File([ifcText], 'mep-model.ifc', { type: 'application/octet-stream' });
    try { await ctx.features.importer.loadIfcFiles([file]); return true; } catch (e) { return String(e && e.message ? e.message : e); }
  }, text);

  r.loaded = await page
    .waitForFunction(() => ((window).__OBS_CTX__?.fragments?.list?.size ?? 0) > 0, null, { timeout: 120000 })
    .then(() => true)
    .catch(() => false);
  await page.waitForTimeout(3000);

  r.step = await page.evaluate(async () => {
    const ctx = (window).__OBS_CTX__;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const handle = ctx.features.systemBrowser;
    handle.show();
    await sleep(1500);
    await handle.refresh();
    await sleep(4000);
    const panel = document.getElementById('obs-system-browser');
    const text = (panel?.textContent ?? '').replace(/\s+/g, ' ').trim();
    return {
      fragments: [...ctx.fragments.list.keys()],
      recons: (ctx.features.importer.mepReconstructions?.() ?? []).map((x) => ({
        modelId: x.modelId,
        clusters: x.reconstruction.clusters.length,
        mepElements: x.reconstruction.counts.mepElements,
        unconnected: x.reconstruction.unconnected.length,
        diagnostics: x.reconstruction.diagnostics.slice(0, 2),
      })),
      hasBlock: text.includes('Reconstructed connectivity'),
      hasUnconnectedRow: text.includes('Unconnected MEP elements'),
      subtitle: (text.match(/Imported \(IFC\)(.*?)(Network|Air|Water|Electrical|Undetermined|No MEP)/) ?? [])[1]?.trim() ?? null,
      excerpt: text.slice(0, 900),
    };
  });
  r.pageErrors = errors;
  await page.screenshot({ path: '/downloads/ifc-reconstruction.png', timeout: 20000 }).catch(() => {});
} catch (e) {
  r.error = e instanceof Error ? e.message : String(e);
}
console.log(JSON.stringify(r, null, 2));
await b.close();
