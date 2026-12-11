// Isolate why edit-undo-save fails: does Ctrl+Z revert a move without an
// import in the way? WITH_IMPORT=1 adds the IFC drop first.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const WITH_IMPORT = process.env.WITH_IMPORT === '1';
const IFC = 'bench/fixtures/large.ifc';
const b64 = readFileSync(IFC).toString('base64');
const r = { base: BASE, withImport: WITH_IMPORT };
const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, null, { timeout: 90000 });
  if (WITH_IMPORT) {
    await page.evaluate(async (b64) => {
      const bin = atob(b64); const buf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      const dt = new DataTransfer();
      dt.items.add(new File([buf], 'large.ifc', { type: 'application/octet-stream' }));
      (window).__OBS_CTX__.rightHost.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, b64);
    await page.waitForFunction(() => ((window).__OBS_CTX__?.fragments?.list?.size ?? 0) >= 1, null, { timeout: 120000 });
    r.queueText = await page.evaluate(() => {
      const el = [...document.querySelectorAll('div')].find((d) => /^Queue: /.test(d.textContent || ''));
      return (el?.textContent || '').replace(/\s+/g, ' ').trim();
    });
    await page.waitForTimeout(1500);
  }
  const wallId = await page.evaluate(() => (window).__OBS_CTX__?.features?.authoring?.createElementByType?.('wall', { start: [0, 0], end: [4, 0] }));
  r.wall = !!wallId;
  const startX = () => page.evaluate((id) => {
    const el = (window).__OBS_CTX__?.features?.authoring?.getElementById?.(id);
    return el ? Number(el.params.start[0]) : null;
  }, wallId);
  await page.evaluate((id) => {
    (window).__OBS_CTX__?.features?.authoring?.transformElements?.([id], (el) => { el.params.start[0] += 5; el.params.end[0] += 5; });
  }, wallId);
  r.afterMove = await startX();
  r.undoEnabled = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((x) => /undo/i.test(x.getAttribute('title') || x.getAttribute('aria-label') || ''));
    return btn ? !btn.disabled : 'no button';
  });
  await page.evaluate(() => (document.activeElement)?.blur?.());
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(2000);
  r.afterUndo1 = await startX();
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(1500);
  r.afterUndo2 = await startX();
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(1500);
  r.afterUndo3 = await startX();
} catch (e) { r.error = String(e).slice(0, 200); } finally { await b.close(); }
console.log(JSON.stringify(r, null, 2));
