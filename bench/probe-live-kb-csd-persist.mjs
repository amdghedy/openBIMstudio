import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
const r = { steps: [] };
const stamp = 'QA-' + Date.now().toString().slice(-6);
const runCmd = (id) => page.evaluate((cid) => {
  const c = window.__OBS_CTX__?.features?.commandPalette?.list?.()?.find((x) => x.id === cid);
  if (!c) return 'missing';
  try { c.run(); } catch (e) { return 'err ' + String(e).slice(0, 110); }
  return 'ran';
}, id);
const boot = async () => {
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(3000);
};
const profileName = () => page.evaluate(() => document.querySelector('#obs-kb-name')?.value ?? null);
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await boot();

  // Edit the project's CSD rule profile header and save it into the project.
  r.steps.push({ openPanel: await runCmd('mep.csdRuleProfile') });
  await page.waitForSelector('#obs-kb-name', { timeout: 20000 });
  r.before = await profileName();
  await page.fill('#obs-kb-name', stamp);
  await page.click('#obs-kb-save-meta');
  await page.waitForTimeout(1200);
  r.saved = await profileName();
  await page.click('#obs-kb-close');
  r.steps.push({ save: await runCmd('project.save') });
  await page.waitForTimeout(3000);

  // Reload the page: the project must come back with the edited profile.
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await boot();
  r.afterReload = {
    heroVisible: await page.evaluate(() => { const h = document.querySelector('#obs-hero-3d'); return !!h && h.getBoundingClientRect().width > 0; }),
    hasFragments: await page.evaluate(() => !!window.__OBS_CTX__?.fragments),
  };
  r.steps.push({ reopen: await runCmd('mep.csdRuleProfile') });
  await page.waitForSelector('#obs-kb-name', { timeout: 20000 });
  r.afterReload.name = await profileName();
  await page.screenshot({ path: '/downloads/kb-csd-persist.png' });
  r.checks = {
    editedInSession: r.saved === stamp,
    projectRestored: r.afterReload.heroVisible === false && r.afterReload.hasFragments === true,
    survivedReload: r.afterReload.name === stamp,
    wasNotAlreadyTheValue: r.before !== stamp,
  };
} catch (e) { r.error = String(e).slice(0, 350); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
