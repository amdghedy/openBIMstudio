import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1200, height: 800 } });
const r = {};
const runCmd = (id) => page.evaluate((cid) => {
  const c = (window.__OBS_CTX__?.features?.commandPalette?.list?.() || []).find((x) => x.id === cid);
  if (!c) return 'missing';
  try { c.run(); } catch (e) { return 'err ' + String(e).slice(0, 120); }
  return 'ran';
}, id);
const readHeader = () => page.evaluate(() => {
  const name = document.querySelector('#obs-kb-name');
  const stats = document.querySelector('[data-kb-stats]');
  return {
    open: !!document.querySelector('#obs-kb-csd-modal'),
    name: name ? name.value : null,
    jur: document.querySelector('#obs-kb-jur')?.value ?? null,
    rev: document.querySelector('#obs-kb-rev')?.value ?? null,
    stats: stats ? stats.textContent.replace(/\s+/g, ' ').trim().slice(0, 120) : null,
    mirror: (() => { try { const raw = localStorage.getItem('obs.kb-csd-profile.v1'); return raw ? JSON.parse(raw).name + ' / ' + JSON.parse(raw).revision : null; } catch { return 'err'; } })(),
    project: (() => { try { const c = window.__OBS_CTX__.features.projects.getCurrentProject(); return c ? c.name : null; } catch { return 'err'; } })(),
  };
});
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(3000);
  await page.locator('#obs-hero-3d').click({ timeout: 30000 });
  await page.waitForTimeout(3000);
  r.opened = await runCmd('mep.csdRuleProfile');
  await page.waitForSelector('#obs-kb-name', { timeout: 20000 });
  r.before = await readHeader();
  await page.fill('#obs-kb-name', 'Cairo site standards 2026');
  await page.fill('#obs-kb-jur', 'Cairo');
  await page.fill('#obs-kb-rev', 'B2');
  await page.click('#obs-kb-save-meta');
  await page.waitForTimeout(900);
  r.afterSave = await readHeader();
  await page.screenshot({ path: '/downloads/kb-csd-saved.png' });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(5000);
  await runCmd('mep.csdRuleProfile');
  await page.waitForSelector('#obs-kb-name', { timeout: 20000 });
  r.afterReload = await readHeader();
  await page.screenshot({ path: '/downloads/kb-csd-after-reload.png' });
  r.survived = r.afterReload.name === 'Cairo site standards 2026' && r.afterReload.rev === 'B2';
} catch (e) { r.error = String(e).slice(0, 250); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
