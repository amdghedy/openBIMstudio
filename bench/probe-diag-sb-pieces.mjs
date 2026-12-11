// Call the pieces renderImportedSection uses, in order, and report which one
// throws after an import: the fragment iteration, getItemsOfCategories, the
// importer's mepReconstructions accessor, or the model-key comparison.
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
  await page.evaluate(async (t) => {
    const ctx = (window).__OBS_CTX__;
    await ctx.features.importer.loadIfcFiles([new File([t], 'mep-model.ifc', { type: 'application/octet-stream' })]);
  }, text);
  await page.waitForFunction(() => ((window).__OBS_CTX__?.fragments?.list?.size ?? 0) > 0, null, { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(2000);

  r.checks = await page.evaluate(async () => {
    const ctx = (window).__OBS_CTX__;
    const out = {};
    try { out.fragmentKeys = [...ctx.fragments.list.keys()]; } catch (e) { out.fragmentKeysError = String(e && e.message); }
    try {
      for (const [, model] of ctx.fragments.list) {
        try {
          const cats = await model.getItemsOfCategories([/.+/]);
          out.categories = Object.keys(cats ?? {}).slice(0, 6);
          out.categoryCount = Object.keys(cats ?? {}).length;
        } catch (e) { out.categoriesError = String(e && e.message ? e.message : e); }
      }
    } catch (e) { out.iterationError = String(e && e.message); }
    try {
      const recs = ctx.features.importer.mepReconstructions();
      out.recons = recs.map((x) => ({ modelId: x.modelId, clusters: x.reconstruction.clusters.length }));
    } catch (e) { out.reconsError = String(e && e.message ? e.message : e); }
    try {
      const loaded = new Set([...ctx.fragments.list.keys()].map((k) => String(k)));
      out.match = (ctx.features.importer.mepReconstructions() ?? []).filter((x) => x.modelId && loaded.has(String(x.modelId))).length;
    } catch (e) { out.matchError = String(e && e.message ? e.message : e); }
    return out;
  });
} catch (e) {
  r.error = e instanceof Error ? e.message : String(e);
}
console.log(JSON.stringify(r, null, 2));
await b.close();
