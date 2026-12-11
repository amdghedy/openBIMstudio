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
const snap = (label) => page.evaluate((l) => {
  const proj = window.__OBS_CTX__?.features?.projects;
  const doc = proj && proj.getCurrentProject ? proj.getCurrentProject() : null;
  const kb = window.__OBS_CTX__?.features?.kbCsdRulesPanel;
  return {
    label: l,
    docId: doc && doc.id,
    docHasKb: !!(doc && doc.kbCsdProfile),
    docKbName: (doc && doc.kbCsdProfile && doc.kbCsdProfile.name) || null,
    moduleName: kb && kb.getProfile ? kb.getProfile().name : null,
    dirty: proj && proj.isDirty ? proj.isDirty() : null,
  };
}, label);
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(3500);
  r.before = await snap('before');
  await runCmd('mep.csdRuleProfile');
  await page.waitForSelector('#obs-kb-name', { timeout: 20000 });
  const stamp = 'QA-' + Date.now().toString().slice(-6);
  await page.fill('#obs-kb-name', stamp);
  await page.click('#obs-kb-save-meta');
  await page.waitForTimeout(800);
  r.stamp = stamp;
  r.afterHeaderClick = await snap('afterHeaderClick');
  await page.click('#obs-kb-close');
  await runCmd('project.save');
  await page.waitForTimeout(3500);
  r.afterSave = await snap('afterSave');
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(4500);
  r.afterReload = await snap('afterReload');
  await runCmd('mep.csdRuleProfile');
  await page.waitForSelector('#obs-kb-name', { timeout: 20000 });
  r.panelValue = await page.evaluate(() => document.querySelector('#obs-kb-name')?.value ?? null);
} catch (e) { r.error = String(e).slice(0, 250); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
