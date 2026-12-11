import { chromium } from '@playwright/test';
const runs = [];
for (let i = 0; i < 3; i++) {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
  const page = await b.newPage({ viewport: { width: 1280, height: 900 } });
  const hits = [];
  page.on('console', (m) => { const t = m.text(); if (/checksum|mismatch|Autosave failed|SAVE FAILED/i.test(t)) hits.push(t.slice(0, 160)); });
  const r = { run: i + 1 };
  try {
    await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.projects, null, { timeout: 180000 });
    r.created = await page.evaluate(async () => {
      try { await window.__OBS_CTX__.features.projects.createProject({ name: 'Checksum probe' }); return 'ok'; }
      catch (e) { return 'ERR ' + String((e && e.message) || e).slice(0, 140); }
    });
    await page.waitForTimeout(2500);
    r.saveState = await page.evaluate(() => window.__OBS_CTX__.features.projects.getSaveState?.());
    r.hits = hits;
  } catch (e) { r.error = String(e).slice(0, 160); } finally { runs.push(r); await b.close(); }
}
console.log(JSON.stringify(runs, null, 2));
