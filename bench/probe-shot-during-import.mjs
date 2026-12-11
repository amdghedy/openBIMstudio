import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const BASE = process.env.BASE;
const OUT = process.env.OUT ?? '/downloads';
const COPIES = Number(process.env.COPIES ?? 12);
const b64 = readFileSync('bench/fixtures/large.ifc').toString('base64');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const r = { shots: [] };
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('#obs-hero-3d', { timeout: 60000 });
await page.click('#obs-hero-3d');
await page.waitForFunction(() => !!(window).__OBS_CTX__?.fragments, null, { timeout: 90000 });
await page.evaluate(({ b64, copies }) => {
  const bin = atob(b64); const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  const dt = new DataTransfer();
  for (let i = 0; i < copies; i++) dt.items.add(new File([arr], `shot-${i + 1}.ifc`, { type: 'application/octet-stream' }));
  (window).__OBS_CTX__.rightHost.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
}, { b64, copies: COPIES });
for (let i = 1; i <= 4; i++) {
  const t = Date.now();
  const st = await page.evaluate(() => {
    const ov = document.getElementById('obs-app-loader');
    const btn = ov?.querySelector('button');
    const rect = btn?.getBoundingClientRect();
    return {
      display: ov ? getComputedStyle(ov).display : 'absent',
      overlayBox: ov ? (() => { const b = ov.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; })() : null,
      btnDisplay: btn ? getComputedStyle(btn).display : null,
      btnVis: btn ? getComputedStyle(btn).visibility : null,
      btnBox: rect ? [Math.round(rect.width), Math.round(rect.height), Math.round(rect.x), Math.round(rect.y)] : null,
      text: (ov?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
      phases: ((window).__OBS_CTX__?.features?.importer?.lastImportPhases?.() ?? []).length,
    };
  });
  r.shots.push({ i, ms: Date.now() - t, ...st });
  await page.screenshot({ path: `${OUT}/during-import-${i}.png`, timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1200);
}
console.log(JSON.stringify(r, null, 2));
await browser.close();
