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

  step('level');
  out.level = await page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    try { A.setLevel(0); } catch (e) { return { err: String(e).slice(0, 80) }; }
    const L = A.getLevels ? A.getLevels() : [];
    return { n: L.length, first: L[0] };
  });
  step('wall');
  await page.evaluate(() => window.__OBS_CTX__.features.authoring.setAuthoringTool('wall'));
  await page.mouse.click(650, 430);
  await page.waitForTimeout(600);
  await page.mouse.click(760, 500);
  await page.waitForTimeout(900);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  step('curve');
  out.curve = await page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    const walls = (A.getElements() || []).filter((e) => e.type === 'wall' && e.params && e.params.start && e.params.end);
    if (!walls.length) return { ok: false, reason: 'no wall' };
    const w = walls[walls.length - 1];
    const before = JSON.parse(JSON.stringify(w.params));
    const levels = A.getLevels ? A.getLevels() : [];
    for (const [k, v] of Object.entries({ arcHeight: 0.3515, elevation: 0, height: 3, thickness: 0.2 })) {
      const r = A.applyElementParamChange(w.id, k, v);
      if (!r || !r.ok) return { ok: false, key: k, reason: r && r.reason, before };
    }
    if (levels.length && w.levelId) { /* keep */ }
    try { A.rebuildAuthored(); } catch { /* */ }
    const after = (A.getElements() || []).find((e) => e.id === w.id);
    const s = after.params.start, e2 = after.params.end;
    return {
      ok: true, id: w.id, before, after: after.params, levels,
      chord: +Math.hypot(e2[0] - s[0], e2[1] - s[1]).toFixed(4),
      levelId: after.levelId ?? null,
    };
  });

  step('plan');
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
  out.overlay = box;
  if (box) {
    await page.mouse.dblclick(box.x + box.w / 2, box.y + box.h / 2);
    await page.waitForTimeout(1800);
  }

  step('read');
  out.svg = await page.evaluate(() => {
    const svg = document.querySelector('.obs-plan-overlay svg');
    if (!svg) return { ok: false, reason: 'no svg' };
    const paths = [...svg.querySelectorAll('path')].map((p) => p.getAttribute('d') || '');
    const arcs = paths.filter((d) => /A\s*[-\d.]+/.test(d));
    const segs = [...svg.querySelectorAll('line,polygon,polyline')].map((n) =>
      n.tagName === 'line'
        ? { t: 'line', len: +Math.hypot(+(n.getAttribute('x2') || 0) - +(n.getAttribute('x1') || 0), +(n.getAttribute('y2') || 0) - +(n.getAttribute('y1') || 0)).toFixed(3) }
        : { t: n.tagName, pts: (n.getAttribute('points') || '').slice(0, 40) },
    );
    const midLen = segs.filter((s) => s.t === 'line' && s.len > 0.05 && s.len < 500);
    return {
      ok: true, paths: paths.length, arcs: arcs.length,
      arcSample: arcs.slice(0, 3).map((d) => d.slice(0, 120)),
      totalSegs: segs.length, midLenCount: midLen.length, midLenSample: midLen.slice(0, 8),
      polygons: segs.filter((s) => s.t === 'polygon').length,
    };
  });
  await page.screenshot({ path: '/downloads/arc-plan-p6.png', clip: box ? { x: box.x, y: box.y, width: box.w, height: box.h } : undefined });
  step('done');
  writeFileSync('/tmp/wk/arc-probe-out.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1).slice(0, 3000));
} catch (e) {
  out.error = String(e).slice(0, 400);
  writeFileSync('/tmp/wk/arc-probe-out.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1).slice(0, 2000));
} finally { await b.close(); }
