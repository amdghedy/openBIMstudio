// Catch the renderTree rejection with a real loaded model: import the MEP
// fixture, open the panel, call refresh inside a try/catch and report the error
// plus what the tree host holds.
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
    await ctx.features.importer.loadIfcFiles([new File([t], 'mep-model.ifc', { type: 'application/octet-stream' })]);
  }, text);
  await page.waitForFunction(() => ((window).__OBS_CTX__?.fragments?.list?.size ?? 0) > 0, null, { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(3000);
  r.out = await page.evaluate(async () => {
    const ctx = (window).__OBS_CTX__;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const handle = ctx.features.systemBrowser;
    handle.show();
    await sleep(1000);
    const panel = document.getElementById('obs-system-browser');
    const host = panel?.lastElementChild;
    const out = { fragments: [...ctx.fragments.list.keys()], hostBefore: host ? host.childElementCount : -1 };
    try {
      await handle.refresh();
      out.refreshOk = true;
    } catch (e) {
      out.refreshError = String(e && e.message ? e.message : e);
      out.stack = String(e && e.stack ? e.stack : '').split('\n').slice(0, 8).join(' | ');
    }
    await sleep(3000);
    out.hostAfter = host ? host.childElementCount : -1;
    out.text = (panel?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
    return out;
  });
  r.pageErrors = errs;
} catch (e) {
  r.error = e instanceof Error ? e.message : String(e);
}
console.log(JSON.stringify(r, null, 2));
await b.close();
