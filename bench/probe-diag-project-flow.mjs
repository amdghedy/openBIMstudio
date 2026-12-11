import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1200, height: 800 } });
const r = {};
const runCmd = (id) => page.evaluate((cid) => {
  const l = window.__OBS_CTX__?.features?.commandPalette?.list?.() || [];
  const c = l.find((x) => x.id === cid);
  if (!c) return 'missing';
  try { c.run(); } catch (e) { return 'err ' + String(e).slice(0, 120); }
  return 'ran';
}, id);
const state = () => page.evaluate(() => {
  const f = window.__OBS_CTX__?.features || {};
  const p = f.projects;
  let cur = null;
  try { const c = p?.getCurrentProject?.(); cur = c ? { id: c.id, name: c.name, elements: (c.elements || []).length } : null; } catch (e) { cur = 'err'; }
  return {
    current: cur,
    levels: (f.levels?.list?.() || []).length,
    grids: (f.grids?.list?.() || []).length,
    worldChildren: window.__OBS_CTX__?.world?.children?.length ?? null,
    uiName: document.querySelector('[class*="project-name"], #obs-project-name')?.textContent?.trim() || null,
    authoringKeys: Object.keys(f.authoring || {}).slice(0, 30),
  };
});
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  r.heroButtons = await page.evaluate(() => [...document.querySelectorAll('[id^="obs-hero"]')].map((e) => ({ id: e.id, text: (e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 70), visible: !!(e.offsetParent || e.getClientRects().length) })));
  await page.locator('#obs-hero-3d').click({ timeout: 30000 });
  await page.waitForTimeout(3000);
  r.afterHero = await state();
  // try to create a project through the palette command
  r.newCmd = await runCmd('project.new');
  await page.waitForTimeout(3000);
  r.afterNew = await state();
  r.toasts = await page.evaluate(() => [...document.querySelectorAll('[class*="toast"]')].map((e) => e.textContent.trim()).filter(Boolean).slice(0, 5));
  // what commands exist for projects?
  r.projectCmds = await page.evaluate(() => (window.__OBS_CTX__?.features?.commandPalette?.list?.() || []).filter((c) => /^project\.|^file\./.test(c.id)).map((c) => c.id));
} catch (e) { r.error = String(e).slice(0, 250); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
