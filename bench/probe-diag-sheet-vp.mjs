import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 950 } });
const r = {};
const runCmd = (id) => page.evaluate((cid) => {
  const cp = window.__OBS_CTX__?.features?.commandPalette;
  const c = cp?.list?.()?.find((x) => x.id === cid);
  if (!c) return 'missing';
  try { c.run(); } catch (e) { return 'err ' + String(e).slice(0, 120); }
  return 'ran';
}, id);
const sheetRowText = () => page.evaluate(() => {
  const row = [...document.querySelectorAll('.obs-sheets-panel .obs-sheets__row[data-id]')].find((e) => e.textContent.includes('A-101'));
  return row ? row.textContent.replace(/\s+/g, ' ').trim() : null;
});
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  r.pack = await runCmd('rg-sheet-pack');
  await page.waitForTimeout(1200);
  let vis = false;
  for (let i = 0; i < 4 && !vis; i++) {
    vis = await page.evaluate(() => { const p = document.querySelector('.obs-sheets-panel'); return !!p && p.style.display !== 'none' && p.offsetParent !== null; });
    if (vis) break;
    r.toggle = await runCmd('panel.sheetsPanel.toggle');
    await page.waitForTimeout(800);
  }
  r.visible = vis;
  await page.waitForSelector('.obs-sheets-panel .obs-sheets__row[data-id]', { state: 'attached', timeout: 15000 });
  r.before = await sheetRowText();
  r.pick = await page.evaluate(() => {
    const row = [...document.querySelectorAll('.obs-sheets-panel .obs-sheets__row[data-id]')].find((e) => e.textContent.includes('A-101'));
    if (!row) return 'no row'; row.click(); return 'clicked';
  });
  await page.waitForTimeout(900);
  r.addVp = await page.evaluate(() => {
    const btn = document.querySelector('.obs-sheets-panel .obs-sheets__add-vp');
    if (!btn) return 'no btn'; btn.click(); return 'clicked';
  });
  await page.waitForTimeout(1200);
  r.after = await sheetRowText();
  r.toast = await page.evaluate(() => [...document.querySelectorAll('[class*="toast"], .obs-toast')].map((e) => e.textContent.trim().slice(0, 80)).slice(0, 4));
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
