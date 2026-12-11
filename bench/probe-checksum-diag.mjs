import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1280, height: 900 } });
const logs = [];
page.on('console', (m) => { const t = m.text(); if (/integrity|checksum|\[dbg\]/i.test(t)) logs.push(t.slice(0, 700)); });
await page.addInitScript(() => { window.__OBS_DEBUG_INTEGRITY = true; });
const r = {};
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.projects, null, { timeout: 60000 });
  r.create = await page.evaluate(async () => {
    try { await window.__OBS_CTX__.features.projects.createProject({ name: 'Diag' }); return 'ok'; }
    catch (e) { return 'ERR ' + String((e && e.message) || e).slice(0, 160); }
  });
  await page.waitForTimeout(800);
  r.logs = logs;
} catch (e) { r.error = String(e).slice(0, 200); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
