import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const BASE = process.env.BASE;
const b64 = readFileSync('bench/fixtures/large.ifc').toString('base64');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const r = {};
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('#obs-hero-3d', { timeout: 60000 });
await page.click('#obs-hero-3d');
await page.waitForFunction(() => !!(window).__OBS_CTX__?.fragments, null, { timeout: 90000 });
await page.evaluate(({ b64 }) => {
  const bin = atob(b64); const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  const dt = new DataTransfer();
  for (let i = 0; i < 8; i++) dt.items.add(new File([arr], `w-${i + 1}.ifc`, { type: 'application/octet-stream' }));
  (window).__OBS_CTX__.rightHost.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
}, { b64 });
let box = null;
for (let i = 0; i < 200 && !box; i++) {
  box = await page.evaluate(() => {
    const ov = document.getElementById('obs-app-loader');
    const btn = ov?.querySelector('button');
    if (!ov || getComputedStyle(ov).display === 'none' || !btn) return null;
    const b = btn.getBoundingClientRect();
    return b.width > 5 ? { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) } : null;
  });
  if (!box) await page.waitForTimeout(100);
}
r.box = box;
r.probe = await page.evaluate(({ x, y }) => {
  const el = document.elementFromPoint(x, y);
  const btn = document.getElementById('obs-app-loader')?.querySelector('button');
  return { elementAtPoint: el ? `${el.tagName}.${el.className || ''}` : null, isButton: el === btn, hasOnclick: !!btn?.onclick };
}, box);
r.phasesBefore = await page.evaluate(() => ((window).__OBS_CTX__.features.importer.lastImportPhases() ?? []).length);
// Synthetic click straight on the button (tests the wiring, bypasses input delivery)
await page.evaluate(() => document.getElementById('obs-app-loader')?.querySelector('button')?.click());
await page.waitForTimeout(2500);
r.afterSynthetic = await page.evaluate(() => ({
  overlay: (() => { const ov = document.getElementById('obs-app-loader'); return ov ? getComputedStyle(ov).display : 'absent'; })(),
  phases: ((window).__OBS_CTX__.features.importer.lastImportPhases() ?? []).length,
  rows: [...document.querySelectorAll('[data-uid]')].map((x) => (x.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)).slice(0, 9),
  bodyPointerEvents: document.body.style.pointerEvents || '(unset)',
}));
console.log(JSON.stringify(r, null, 2));
await browser.close();
