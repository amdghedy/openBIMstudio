import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const BASE = process.env.BASE;
const OUT = process.env.OUT ?? '/downloads';
const COPIES = Number(process.env.COPIES ?? 12);
const b64 = readFileSync('bench/fixtures/large.ifc').toString('base64');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const r = {};
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('#obs-hero-3d', { timeout: 60000 });
await page.click('#obs-hero-3d');
await page.waitForFunction(() => !!(window).__OBS_CTX__?.fragments, null, { timeout: 90000 });
await page.evaluate(({ b64, copies }) => {
  const bin = atob(b64); const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  const dt = new DataTransfer();
  for (let i = 0; i < copies; i++) dt.items.add(new File([arr], `cancel-${i + 1}.ifc`, { type: 'application/octet-stream' }));
  (window).__OBS_CTX__.rightHost.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
}, { b64, copies: COPIES });
// Wait for the overlay + a real button box, then click it with a raw mouse event
// (Playwright's actionability loop starves while the import saturates the thread).
let box = null;
const t0 = Date.now();
while (Date.now() - t0 < 40000) {
  box = await page.evaluate(() => {
    const ov = document.getElementById('obs-app-loader');
    const btn = ov?.querySelector('button');
    if (!ov || getComputedStyle(ov).display === 'none' || !btn) return null;
    const b = btn.getBoundingClientRect();
    if (b.width < 5) return null;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2, text: btn.textContent.trim(), label: (ov.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 70) };
  });
  if (box) break;
  await page.waitForTimeout(100);
}
r.button = box;
r.foundAfterMs = Date.now() - t0;
if (box) {
  await page.screenshot({ path: `${OUT}/cancel-1-before-click.png`, timeout: 20000 }).catch(() => {});
  await page.mouse.click(box.x, box.y);
  r.clickedAt = Date.now() - t0;
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/cancel-2-after-click.png`, timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1500);
}
r.final = await page.evaluate(() => ({
  overlay: (() => { const ov = document.getElementById('obs-app-loader'); return ov ? getComputedStyle(ov).display : 'absent'; })(),
  fragments: (window).__OBS_CTX__?.fragments?.list?.size ?? null,
  phases: ((window).__OBS_CTX__?.features?.importer?.lastImportPhases?.() ?? []).length,
  rows: [...document.querySelectorAll('[data-uid]')].map((x) => (x.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 46)).slice(0, 14),
  bodyPointerEvents: document.body.style.pointerEvents || '(unset)',
  cursor: document.documentElement.style.cursor || '(unset)',
}));
console.log(JSON.stringify(r, null, 2));
await browser.close();
