import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1200, height: 800 } });
const r = {};
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.commandPalette, null, { timeout: 90000 });
  await page.waitForTimeout(3000);
  r.heroButtons = await page.evaluate(() => [...document.querySelectorAll('#obs-hero-3d, #obs-hero-2d, #obs-hero-bim, #obs-hero-new, #obs-hero-open, [id^="obs-hero"]')].map((e) => ({ id: e.id, text: (e.textContent || '').trim().slice(0, 60), visible: !!(e.offsetParent || e.getClientRects().length) })));
  r.projectCmds = await page.evaluate(() => {
    const l = window.__OBS_CTX__?.features?.commandPalette?.list?.() || [];
    return l.filter((c) => /project|file/i.test(c.id + ' ' + (c.title || ''))).map((c) => ({ id: c.id, title: c.title }));
  });
  r.projectApi = await page.evaluate(() => Object.keys(window.__OBS_CTX__?.features?.projects || {}));
  r.lsKeys = await page.evaluate(() => Object.keys(localStorage).slice(0, 40));
  r.currentBefore = await page.evaluate(() => {
    const p = window.__OBS_CTX__?.features?.projects;
    try { const c = p?.getCurrentProject?.(); return c ? { id: c.id, name: c.name } : null; } catch (e) { return 'err ' + e; }
  });
  // click hero 3d, then re-check current project through ctx and through the live app
  await page.locator('#obs-hero-3d').click({ timeout: 30000 });
  await page.waitForTimeout(3500);
  r.currentAfterHero = await page.evaluate(() => {
    const p = window.__OBS_CTX__?.features?.projects;
    try { const c = p?.getCurrentProject?.(); return c ? { id: c.id, name: c.name } : null; } catch (e) { return 'err ' + e; }
  });
  r.ctxSame = await page.evaluate(() => {
    const a = window.__OBS_CTX__;
    return { keys: Object.keys(a).slice(0, 20), hasCtx2: !!window.__OBS_CTX2__, title: document.title };
  });
  // does the app show a project name anywhere in the UI?
  r.uiProjectName = await page.evaluate(() => {
    const el = document.querySelector('#obs-project-name, [class*="project-name"], [data-role="project-name"]');
    return el ? el.textContent.trim().slice(0, 60) : null;
  });
  r.toasts = await page.evaluate(() => [...document.querySelectorAll('[class*="toast"]')].map((e) => e.textContent.trim()).filter(Boolean).slice(0, 4));
} catch (e) { r.error = String(e).slice(0, 250); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
