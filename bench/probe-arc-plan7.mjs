import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
const URL = process.env.PROBE_URL || 'http://localhost:4173/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
const step = (m) => console.error('[step] ' + m + ' ' + new Date().toISOString().slice(11, 19));

const openPlan = async () => {
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Floor Plan');
  await page.waitForTimeout(900);
  try { await page.locator('#obs-command-palette >> text=Floor Plan').first().click({ timeout: 4000 }); }
  catch { await page.keyboard.press('Enter'); }
  await page.waitForTimeout(4500);
  const box = await page.evaluate(() => {
    const o = document.querySelector('.obs-plan-overlay');
    if (!o) return null;
    const r = o.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  if (box) { await page.mouse.dblclick(box.x + box.w / 2, box.y + box.h / 2); await page.waitForTimeout(1500); }
  return box;
};
const readPlan = () => page.evaluate(() => {
  const svgs = [...document.querySelectorAll('.obs-plan-overlay svg')];
  const all = svgs.map((s, i) => {
    const paths = [...s.querySelectorAll('path')].map((p) => p.getAttribute('d') || '');
    return {
      i, paths: paths.length,
      arcs: paths.filter((d) => /A\s*[-\d.]+/.test(d)).length,
      arcSample: paths.filter((d) => /A\s*[-\d.]+/.test(d)).slice(0, 2).map((d) => d.slice(0, 90)),
      lines: s.querySelectorAll('line').length,
      polygons: s.querySelectorAll('polygon').length,
    };
  });
  const status = (document.querySelector('.obs-plan-overlay') || {}).textContent || '';
  return { svgCount: svgs.length, all, footer: status.slice(0, 120) };
});

try {
  step('goto');
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1500);

  step('wall');
  out.wall = await page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    try { A.setLevel(0); } catch { /* */ }
    A.setAuthoringTool('wall');
    return true;
  });
  await page.mouse.click(650, 430);
  await page.waitForTimeout(700);
  await page.mouse.click(760, 500);
  await page.waitForTimeout(1000);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  out.before = await page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    const w = (A.getElements() || []).filter((e) => e.type === 'wall').pop();
    return w ? { id: w.id, params: w.params, levelId: w.levelId ?? null } : null;
  });

  step('plan-straight');
  const box = await openPlan();
  out.straight = await readPlan();
  if (box) await page.screenshot({ path: '/downloads/arc-p7-straight.png', clip: { x: box.x, y: box.y, width: box.w, height: box.h } });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1200);

  step('curve');
  out.curve = await page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    const w = (A.getElements() || []).filter((e) => e.type === 'wall').pop();
    if (!w) return { ok: false };
    const r = A.applyElementParamChange(w.id, 'arcHeight', 0.3515);
    const after = (A.getElements() || []).find((e) => e.id === w.id);
    return { ok: !!(r && r.ok), reason: r && r.reason, arcHeight: after && after.params.arcHeight };
  });

  step('plan-curved');
  const box2 = await openPlan();
  out.curved = await readPlan();
  if (box2) await page.screenshot({ path: '/downloads/arc-p7-curved.png', clip: { x: box2.x, y: box2.y, width: box2.w, height: box2.h } });
  step('done');
  writeFileSync('/tmp/wk/arc-p7.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1).slice(0, 3500));
} catch (e) {
  out.error = String(e).slice(0, 300);
  writeFileSync('/tmp/wk/arc-p7.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1).slice(0, 2500));
} finally { await b.close(); }
