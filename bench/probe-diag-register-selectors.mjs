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
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  r.pack = await runCmd('rg-sheet-pack');
  await page.waitForTimeout(1200);
  r.openReg = await runCmd('drawings.register');
  await page.waitForSelector('#obs-drawing-register-modal tbody tr', { timeout: 20000 });
  r.regRow = await page.evaluate(() => {
    const tr = document.querySelector('#obs-drawing-register-modal tbody tr');
    return { cells: tr.children.length, texts: [...tr.children].map((c) => c.textContent.trim().slice(0, 18)) };
  });
  await page.click('#obs-reg-close-btn');
  await page.waitForTimeout(300);
  r.openSheets = await runCmd('panel.sheetsPanel.toggle');
  await page.waitForSelector('.obs-sheets-panel .obs-sheets__row[data-id]', { timeout: 20000 });
  r.sheetRows = await page.evaluate(() => [...document.querySelectorAll('.obs-sheets-panel .obs-sheets__row[data-id]')].map((e) => e.textContent.trim().slice(0, 24)));
  r.hasAddVp = await page.evaluate(() => !!document.querySelector('.obs-sheets-panel .obs-sheets__add-vp'));
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
