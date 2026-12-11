import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const ctxb = await b.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctxb.newPage();
const r = { steps: [] };
const runCmd = (id) => page.evaluate((cid) => {
  const c = window.__OBS_CTX__?.features?.commandPalette?.list?.()?.find((x) => x.id === cid);
  if (!c) return 'missing';
  try { c.run(); } catch (e) { return 'err ' + String(e).slice(0, 100); }
  return 'ran';
}, id);
const rows = () => page.evaluate(() =>
  [...document.querySelectorAll('#obs-drawing-register-modal tbody tr')].map((tr) => ({
    no: tr.children[0]?.textContent?.trim(), rev: tr.children[5]?.textContent?.trim(), currency: tr.children[7]?.textContent?.trim(),
  })));
const boot = async () => {
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(3000);
};
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await boot();
  r.steps.push({ pack: await runCmd('rg-sheet-pack') });
  await page.waitForTimeout(1000);
  r.steps.push({ reg: await runCmd('drawings.register') });
  await page.waitForSelector('#obs-drawing-register-modal tbody tr', { timeout: 20000 });
  await page.click('#obs-reg-bump-all');
  await page.waitForTimeout(1200);
  r.beforeSave = await rows();
  await page.click('#obs-reg-close-btn');
  r.steps.push({ save: await runCmd('project.save') });
  await page.waitForTimeout(3000);

  // Reload and see whether the project (and the revisions) come back.
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await boot();
  r.afterReload = {
    heroVisible: await page.evaluate(() => { const h = document.querySelector('#obs-hero-3d'); return !!h && h.getBoundingClientRect().width > 0; }),
    hasFragments: await page.evaluate(() => !!window.__OBS_CTX__?.fragments),
  };
  r.steps.push({ regAfter: await runCmd('drawings.register') });
  await page.waitForSelector('#obs-drawing-register-modal tbody tr', { timeout: 20000 });
  r.afterReload.rows = await rows();
  await page.screenshot({ path: '/downloads/sheet-revision-persist.png' });
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
