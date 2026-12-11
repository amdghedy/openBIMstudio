// Does Manage Links -> Unload actually free the model? Import a real IFC,
// record the renderer's GPU counters and the streaming budget's chunks, press
// Unload, and record them again.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const IFC = process.env.IFC ?? 'bench/fixtures/large.ifc';
const OUT = process.env.OUT ?? '/downloads';
const name = IFC.split('/').pop();
const b64 = readFileSync(IFC).toString('base64');
const r = { base: BASE, file: name };
const mem = (page) => page.evaluate(() => {
  const c = (window).__OBS_CTX__;
  const r3 = c?.world?.renderer?.three ?? c?.world?.renderer;
  const info = r3?.info?.memory ?? null;
  let chunks = null;
  try { const b = c?.features?.memoryBudget ?? c?.memoryBudget; chunks = b?.chunks?.()?.length ?? b?.getChunks?.()?.length ?? null; } catch { /* */ }
  return {
    geometries: info?.geometries ?? null,
    textures: info?.textures ?? null,
    models: c?.fragments?.list?.size ?? null,
    chunks,
    heapMb: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
  };
});
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.fragments, null, { timeout: 90000 });
  r.beforeImport = await mem(page);
  const b = b64;
  await page.evaluate(({ b64, name }) => {
    const bin = atob(b64); const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    dt.items.add(new File([arr], name, { type: 'application/octet-stream' }));
    (window).__OBS_CTX__.rightHost.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, { b64: b, name });
  // Wait for the model to land in the scene.
  for (let i = 0; i < 300; i++) {
    const s = await page.evaluate(() => (window).__OBS_CTX__?.fragments?.list?.size ?? 0);
    if (s > 0) break;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(2000);
  r.afterImport = await mem(page);
  await page.screenshot({ path: `${OUT}/unload-1-loaded.png`, timeout: 20000 }).catch(() => {});

  // The Manage Links panel (the same panel the ribbon opens).
  await page.evaluate(() => {
    const ml = (window).__OBS_CTX__?.features?.manageLinks;
    if (ml?.open) ml.open();
    else if (typeof ml === 'function') ml();
  });
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${OUT}/unload-2-panel.png`, timeout: 20000 }).catch(() => {});
  const btn = page.locator('button', { hasText: /^Unload$/ }).first();
  r.unloadVisible = await btn.isVisible().catch(() => false);
  if (r.unloadVisible) { await btn.click({ timeout: 30000 }); await page.waitForTimeout(3000); }
  r.afterUnload = await mem(page);
  await page.screenshot({ path: `${OUT}/unload-3-after.png`, timeout: 20000 }).catch(() => {});
} catch (e) { r.fatal = String(e).slice(0, 300); }
finally { console.log(JSON.stringify(r, null, 2)); await browser.close(); }
