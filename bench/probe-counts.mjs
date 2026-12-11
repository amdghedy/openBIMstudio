import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
try {
  await page.goto('https://openbimstudio.amdghedy.workers.dev/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('[data-open3d]', { timeout: 90000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 60000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 60000 });
  await page.waitForTimeout(2500);
  console.log(JSON.stringify(await page.evaluate(() => {
    const a = window.__OBS_CTX__.features.authoring;
    return {
      elements: a.getElements?.()?.length ?? null,
      levels: (a.getLevels?.() ?? []).map((l) => ({ name: l.name, elevation: l.elevation })),
      grids: (a.getGrids?.() ?? []).map((g) => g.name ?? g.id),
      mirrors: Object.keys(localStorage).filter((k) => k.startsWith("obs.session")),
    };
  }), null, 1));
} catch (e) { console.log(JSON.stringify({ error: String(e).slice(0, 200) })); } finally { await b.close(); }
