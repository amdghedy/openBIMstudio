import { chromium } from '@playwright/test';
import fs from 'node:fs';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 950 }, acceptDownloads: true });
const r = {};
const panelState = () => page.evaluate(() => {
  const p = document.querySelector('.obs-sheets-panel');
  if (!p) return null;
  return { display: getComputedStyle(p).display, inline: p.style.display, html: p.innerHTML.length, tbBlocks: p.querySelectorAll('.obs-sheets__tb').length, text: (p.textContent || '').trim().slice(0, 100) };
});
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features, null, { timeout: 90000 });
  await page.waitForTimeout(12000);
  r.cmd = await page.evaluate(() => {
    const cp = window.__OBS_CTX__.features.commandPalette;
    const c = cp.list().find((x) => x.id === 'panel.sheetsPanel.toggle');
    try { c.run(); return 'ran'; } catch (e) { return 'threw: ' + String(e).slice(0, 160); }
  });
  await page.waitForTimeout(1200);
  r.afterToggle = await panelState();
  // Create the standard sheet pack through the palette so the panel has an active sheet.
  r.pack = await page.evaluate(() => {
    const cp = window.__OBS_CTX__.features.commandPalette;
    const c = cp.list().find((x) => x.id === 'rg-sheet-pack');
    try { c.run(); return 'ran'; } catch (e) { return 'threw: ' + String(e).slice(0, 160); }
  });
  await page.waitForTimeout(2500);
  r.afterPack = await panelState();
  // If the dock still will not show, reveal the panel element itself so the rendered UI can be driven.
  r.reveal = await page.evaluate(() => {
    const p = document.querySelector('.obs-sheets-panel');
    if (!p) return 'no panel';
    p.style.display = 'block';
    return getComputedStyle(p).display;
  });
  await page.waitForTimeout(600);
  r.revealed = await panelState();
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 1)); await b.close(); }
