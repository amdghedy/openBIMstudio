import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
const URL = process.env.PROBE_URL || 'http://localhost:4173/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
const step = (m) => console.error('[step] ' + m + ' ' + new Date().toISOString().slice(11, 19));
try {
  step('goto');
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1500);

  step('wall-tool');
  await page.evaluate(() => window.__OBS_CTX__.features.authoring.setAuthoringTool('wall'));
  await page.mouse.click(650, 430);
  await page.waitForTimeout(600);
  await page.mouse.click(1000, 430);
  await page.waitForTimeout(900);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  step('curve-it');
  out.curve = await page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    const walls = (A.getElements() || []).filter((e) => e.type === 'wall' && e.params.start && e.params.end);
    if (!walls.length) return { ok: false, reason: 'no wall' };
    const w = walls[walls.length - 1];
    const r = A.applyElementParamChange(w.id, 'arcHeight', 0.3515);
    try { A.rebuildAuthored(); } catch { /* */ }
    const after = (A.getElements() || []).find((e) => e.id === w.id);
    const s = after.params.start, e = after.params.end;
    return {
      ok: !!(r && r.ok), reason: r && r.reason, id: w.id,
      start: s, end: e, arcHeight: after.params.arcHeight,
      chord: +Math.hypot(e[0] - s[0], e[1] - s[1]).toFixed(4),
    };
  });

  step('plan');
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Floor Plan');
  await page.waitForTimeout(900);
  try { await page.locator('#obs-command-palette >> text=Floor Plan').first().click({ timeout: 4000 }); }
  catch { await page.keyboard.press('Enter'); }
  await page.waitForTimeout(4000);

  step('shot3d');
  await page.screenshot({ path: '/downloads/arc-plan-local-3d.png' });
  step('fit');
  const box = await page.evaluate(() => {
    const o = document.querySelector('.obs-plan-overlay');
    if (!o) return null;
    const r = o.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  out.overlay = box;
  if (box) {
    await page.mouse.dblclick(box.x + box.w / 2, box.y + box.h / 2);
    await page.waitForTimeout(1500);
  }

  step('read');
  out.svg = await page.evaluate(() => {
    const root = document.querySelector('.obs-plan-overlay');
    const svg = root && root.querySelector('svg');
    if (!svg) return { ok: false, reason: 'no plan svg' };
    const paths = [...svg.querySelectorAll('path')];
    const arcs = paths
      .map((p) => p.getAttribute('d') || '')
      .filter((d) => /A\s*[-\d.]+/.test(d));
    const radii = [...new Set(arcs.map((d) => { const m = d.match(/A\s*([-\d.]+)/); return m ? +(+m[1]).toFixed(3) : null; }))];
    const lines = [...svg.querySelectorAll('line')].map((l) => {
      const n = (k) => +(+(l.getAttribute(k) || 0)).toFixed(3);
      return { x1: n('x1'), y1: n('y1'), x2: n('x2'), y2: n('y2') };
    });
    // A straight chord would be one line about the chord length, at the wall's ends.
    const long = lines.filter((l) => Math.hypot(l.x2 - l.x1, l.y2 - l.y1) > 0.9);
    return {
      ok: true, paths: paths.length, arcs: arcs.length, radii,
      arcSample: arcs.slice(0, 4).map((d) => d.slice(0, 110)),
      lines: lines.length, longLines: long.slice(0, 6),
    };
  });
  await page.screenshot({ path: '/downloads/arc-plan-local-full.png' });
  if (box) {
    await page.screenshot({
      path: '/downloads/arc-plan-local.png',
      clip: { x: box.x, y: box.y, width: box.w, height: box.h },
    });
  }
  step('done');
  writeFileSync('/tmp/wk/arc-probe-out.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify({curve: out.curve, svg: out.svg && {paths: out.svg.paths, arcs: out.svg.arcs, radii: out.svg.radii, lines: out.svg.lines, arcSample: out.svg.arcSample}, error: out.error}));
} catch (e) { out.error = String(e).slice(0, 400); writeFileSync('/tmp/wk/arc-probe-out.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify({curve: out.curve, svg: out.svg && {paths: out.svg.paths, arcs: out.svg.arcs, radii: out.svg.radii, lines: out.svg.lines, arcSample: out.svg.arcSample}, error: out.error})); } finally { await b.close(); }
