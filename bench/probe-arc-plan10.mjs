import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
const URL = process.env.PROBE_URL || 'http://localhost:4173/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
const readPlan = () => page.evaluate(() => {
  const s = document.querySelector('.obs-plan-overlay svg');
  if (!s) return null;
  const paths = [...s.querySelectorAll('path')].map((p) => p.getAttribute('d') || '');
  const lines = [...s.querySelectorAll('line')].length;
  const polys = [...s.querySelectorAll('polygon')].length;
  const foot = (document.body.textContent || '').match(/\d+ authored[^|]{0,60}/)?.[0] || null;
  return { paths: paths.length, arcs: paths.filter((d) => /A\s*[-\d.]+/.test(d)).length, lines, polys, foot };
});
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1500);
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Floor Plan');
  await page.waitForTimeout(900);
  try { await page.locator('#obs-command-palette >> text=Floor Plan').first().click({ timeout: 4000 }); }
  catch { await page.keyboard.press('Enter'); }
  await page.waitForTimeout(4500);
  const box = await page.evaluate(() => { const o = document.querySelector('.obs-plan-overlay'); const r = o.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; });
  out.box = box;
  out.empty = await readPlan();
  // Draw a wall inside the plan panel with its own command.
  await page.mouse.click(box.x + box.w / 2, box.y + box.h / 2);
  await page.waitForTimeout(400);
  await page.keyboard.type('WA');
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  out.mode = await page.evaluate(() => (document.body.textContent || '').match(/[^.]{0,40}(click|Specify|point)[^.]{0,40}/i)?.[0] || null);
  await page.mouse.click(box.x + 400, box.y + 300);
  await page.waitForTimeout(700);
  await page.mouse.click(box.x + 700, box.y + 300);
  await page.waitForTimeout(1500);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1200);
  out.after = await readPlan();
  out.els = await page.evaluate(() => (window.__OBS_CTX__.features.authoring.getElements() || []).filter((e) => e.type === 'wall').map((e) => ({ levelId: e.levelId ?? null, start: e.params.start, end: e.params.end })));
  await page.screenshot({ path: '/downloads/arc-p10-plan-wall.png' });
  writeFileSync('/tmp/wk/arc-p10.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1).slice(0, 2000));
} catch (e) { out.error = String(e).slice(0, 300); writeFileSync('/tmp/wk/arc-p10.json', JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 1).slice(0, 1500)); } finally { await b.close(); }
