import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('[data-open3d]', { timeout: 90000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 60000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 60000 });
  await page.waitForTimeout(2500);
  console.log(JSON.stringify(await page.evaluate(() => {
    const keys = ["obs.session.plandims.v1", "obs.session.plananno.v1", "obs.session.planregions.v1", "obs.session.levels.v1"];
    const out = {};
    for (const k of keys) { const v = localStorage.getItem(k); out[k] = v ? { len: v.length, head: v.slice(0, 80) } : null; }
    return { mirrors: out, hasButton: !!document.querySelector('.obs-ribbon__project-save') };
  }), null, 1));
} catch (e) { console.log(JSON.stringify({ error: String(e).slice(0, 200) })); } finally { await b.close(); }
