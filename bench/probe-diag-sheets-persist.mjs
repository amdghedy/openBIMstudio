import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1200, height: 800 } });
const r = {};
const runCmd = (id) => page.evaluate((cid) => {
  const c = window.__OBS_CTX__?.features?.commandPalette?.list?.()?.find((x) => x.id === cid);
  if (!c) return 'missing';
  try { c.run(); } catch (e) { return 'err ' + String(e).slice(0, 90); }
  return 'ran';
}, id);
const sheetCount = () => page.evaluate(() => {
  const cp = window.__OBS_CTX__?.features?.commandPalette;
  const reg = cp && cp.list ? cp.list().find((x) => x.id === 'drawings.register') : null;
  return document.querySelectorAll('#obs-drawing-register-modal tbody tr').length;
});
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(3500);
  r.pack = await runCmd('rg-sheet-pack');
  await page.waitForTimeout(1200);
  await runCmd('drawings.register');
  await page.waitForSelector('#obs-drawing-register-modal tbody tr', { timeout: 20000 });
  r.sheetsBeforeSave = await sheetCount();
  await page.click('#obs-reg-close-btn');
  r.save = await runCmd('project.save');
  await page.waitForTimeout(3500);
  r.toasts = await page.evaluate(() => [...document.querySelectorAll('[class*="toast"]')].map((e) => e.textContent.trim()).filter(Boolean).slice(0, 4));
  r.saveState = await page.evaluate(() => {
    const p = window.__OBS_CTX__?.features?.projects;
    return p && p.getSaveState ? p.getSaveState() : null;
  });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(4500);
  await runCmd('drawings.register');
  await page.waitForSelector('#obs-drawing-register-modal tbody tr', { timeout: 20000 });
  r.sheetsAfterReload = await sheetCount();
  r.sheetNumbersAfterReload = await page.evaluate(() => [...document.querySelectorAll('#obs-drawing-register-modal tbody tr')].map((tr) => tr.children[0].textContent.trim()));
} catch (e) { r.error = String(e).slice(0, 250); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
