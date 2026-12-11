import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 950 } });
const r = {};
const openPanel = (id) => page.evaluate((cmdId) => {
  const cp = window.__OBS_CTX__.features.commandPalette;
  const c = cp.list().find((x) => x.id === cmdId);
  if (!c) return 'missing';
  c.run(); return 'ran';
}, id);
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('[data-open3d]', { timeout: 90000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 60000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 60000 });

  r.pack = await openPanel('rg-sheet-pack');
  await page.waitForTimeout(2000);

  // Record a revision from the drawing register: that is one activity event.
  r.register = await openPanel('drawings.register');
  await page.waitForSelector('#obs-drawing-register-modal', { timeout: 15000 });
  r.bump = await page.evaluate(() => {
    const btn = document.querySelector('#obs-reg-bump-all');
    if (!btn || btn.disabled) return 'bump disabled';
    btn.click(); return 'clicked';
  });
  await page.waitForTimeout(2500);
  await page.evaluate(() => document.querySelector('#obs-reg-close-btn')?.click());

  r.activityCmd = await openPanel('project.activity');
  await page.waitForSelector('#obs-activity-modal', { timeout: 15000 });
  r.panel = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#obs-act-rows > div')];
    return {
      count: rows.length,
      text: rows.slice(0, 4).map((d) => d.textContent.replace(/\s+/g, ' ').trim().slice(0, 110)),
      actor: document.querySelector('#obs-act-actor')?.value,
      stored: (() => { try { return JSON.parse(localStorage.getItem('obs.activity.v1') || '[]').map((e) => `${e.kind}: ${e.summary}`).slice(-4); } catch { return 'parse-error'; } })(),
    };
  });
  await page.screenshot({ path: '/downloads/project-activity.png' });
} catch (e) { r.error = String(e).slice(0, 300); } finally { console.log(JSON.stringify(r, null, 1)); await b.close(); }
