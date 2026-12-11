import { chromium } from '@playwright/test';
const url = process.argv[2] || 'http://127.0.0.1:3000/';
const file = process.argv[3] || '/tmp/ifcbig/big-200mb.ifc';
const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--js-flags=--max-old-space-size=6144'] });
const page = await b.newPage({ viewport: { width: 1400, height: 950 } });
const logs = [];
page.on('console', (m) => { const t = m.text(); if (/importer|ifc-split|part |splitting|convert|FRAG|mesh limit|skipped/i.test(t)) logs.push(t.slice(0, 220)); });
page.on('pageerror', (e) => logs.push('PAGEERROR ' + String(e).slice(0, 200)));
const r = { phases: [] };
try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.importer?.loadIfcFiles, null, { timeout: 120000 });
  await page.waitForTimeout(6000);
  await page.evaluate(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'probe-ifc'; document.body.appendChild(i); });
  await page.setInputFiles('#probe-ifc', file);
  r.sizeMB = await page.evaluate(() => { const i = document.getElementById('probe-ifc'); return i.files[0].size / 1048576; });
  const t0 = Date.now();
  await page.evaluate(() => { const i = document.getElementById('probe-ifc'); window.__OBS_CTX__.features.importer.loadIfcFiles(i.files); });
  r.safeMb = await page.evaluate(() => { try { return window.__OBS_CTX__.features.importer.maxSafeDirectIfcMB?.() ?? null; } catch { return null; } });
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(5000);
    const snap = await page.evaluate(() => ({
      models: window.__OBS_CTX__?.features?.importer?.listRegisteredModels?.()?.length ?? null,
      phases: window.__OBS_CTX__?.features?.importer?.lastImportPhases?.()?.map((p) => ({ file: p.file, mb: Math.round(p.sizeMB || 0), ms: Math.round(p.elapsedMs || 0), timedOut: !!p.timedOut, elements: p.elements })) ?? null,
      rows: [...document.querySelectorAll('[class*="task"], [class*="queue"]')].map((e) => (e.textContent || '').trim().slice(0, 120)).filter((x) => x && /MB|part|link|convert|done|fail/i.test(x)).slice(0, 4),
    })).catch(() => null);
    r.phases.push({ at: Math.round((Date.now() - t0) / 1000), ...snap });
    const done = snap?.phases?.length ? snap.phases.some((p) => p.ms > 0) : false;
    if (done && i > 2) break;
  }
  r.logs = logs.slice(-25);
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 2)); await b.close(); }
