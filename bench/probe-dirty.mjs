import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1400, height: 900 } });
const snap = () => page.evaluate(() => ({
  dirty: window.__OBS_CTX__?.features?.projects?.isDirty?.() ?? null,
  status: [...document.querySelectorAll('.obs-ribbon__project-status')].map((e) => (e.textContent || '').trim()),
  name: [...document.querySelectorAll('.obs-ribbon__project-name')].map((e) => (e.textContent || '').trim()),
  levelsAt: (() => { try { return JSON.parse(localStorage.getItem('obs.session.levels.v1') || 'null')?.at ?? null; } catch { return null; } })(),
  annoAt: (() => { try { return JSON.parse(localStorage.getItem('obs.session.plananno.v1') || 'null')?.at ?? null; } catch { return null; } })(),
  projectAt: (() => { try { const k = Object.keys(localStorage).find((x) => x.startsWith('obs.project')); return k ? k : null; } catch { return null; } })(),
}));
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('[data-open3d]', { timeout: 90000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 60000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => { window.__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [5, 0], height: 3, thickness: 0.2 }); });
  await page.waitForFunction(() => !!document.querySelector('.obs-ribbon__project-save'), null, { timeout: 30000 });
  const before = await snap();
  await page.evaluate(() => document.querySelector('.obs-ribbon__project-save')?.click());
  await page.waitForFunction(() => !!window.__OBS_CTX__?.features?.projects?.getCurrentProject?.(), null, { timeout: 30000 });
  const t0 = Date.now();
  await page.waitForTimeout(1200);
  const justSaved = await snap();
  await page.waitForTimeout(4000);
  const later = await snap();
  console.log(JSON.stringify({ before, justSaved, later, waitedMs: Date.now() - t0 }, null, 1));
} catch (e) { console.log(JSON.stringify({ error: String(e).slice(0, 200) })); } finally { await b.close(); }
