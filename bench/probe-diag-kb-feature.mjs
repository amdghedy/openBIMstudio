import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1200, height: 800 } });
const r = {};
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features, null, { timeout: 90000 });
  await page.waitForTimeout(4000);
  r.featureKeys = await page.evaluate(() => Object.keys(window.__OBS_CTX__.features).filter((k) => /kb|csd/i.test(k)));
  r.hasKbCsd = await page.evaluate(() => typeof window.__OBS_CTX__.features.kbCsdRulesPanel);
  r.projectDocKeys = await page.evaluate(() => {
    const p = window.__OBS_CTX__?.features?.projects;
    return p ? Object.keys(p).slice(0, 15) : null;
  });
} catch (e) { r.error = String(e).slice(0, 200); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
