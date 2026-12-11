import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
const URL = process.env.PROBE_URL || 'http://localhost:4173/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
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
  await page.waitForTimeout(4000);
  const box = await page.evaluate(() => { const o = document.querySelector('.obs-plan-overlay'); const r = o.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; });
  out.box = box;
  const drawWall = async (y) => {
    await page.mouse.click(box.x + box.w / 2, box.y + y);
    await page.waitForTimeout(350);
    await page.keyboard.type('WA');
    await page.waitForTimeout(250);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(800);
    await page.mouse.click(box.x + box.w / 2 - 120, box.y + y);
    await page.waitForTimeout(600);
    await page.mouse.click(box.x + box.w / 2 + 120, box.y + y);
    await page.waitForTimeout(1200);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
  };
  await drawWall(280);
  await drawWall(420);
  out.set = await page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    const walls = (A.getElements() || []).filter((e) => e.type === 'wall');
    if (walls.length < 2) return { ok: false, n: walls.length };
    const [a, bb] = walls.slice(-2);
    const half = 0.8485281374238570; // 1.6971 / 2
    const res = {};
    res.a = [A.applyElementParamChange(a.id, 'start', [-half, 0]), A.applyElementParamChange(a.id, 'end', [half, 0])].map((r) => r && r.ok);
    res.b = [A.applyElementParamChange(bb.id, 'start', [-half, 4]), A.applyElementParamChange(bb.id, 'end', [half, 4])].map((r) => r && r.ok);
    res.curve = A.applyElementParamChange(bb.id, 'arcHeight', 0.3514718625761429);
    return { ok: true, res, ids: [a.id, bb.id] };
  });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1500);
  // fit the view to the content, no manual zooming
  await page.mouse.dblclick(box.x + box.w / 2, box.y + box.h / 2);
  await page.waitForTimeout(2000);
  await page.mouse.dblclick(box.x + box.w / 2, box.y + box.h / 2);
  await page.waitForTimeout(2000);
  out.after = await page.evaluate(() => (window.__OBS_CTX__.features.authoring.getElements() || []).filter((e) => e.type === 'wall').map((e) => ({ start: e.params.start, end: e.params.end, arcHeight: e.params.arcHeight ?? null })));
  await page.screenshot({ path: '/downloads/live-arc-plan.png' });
  out.svg = await page.evaluate(() => {
    const s = document.querySelector('.obs-plan-overlay svg');
    const paths = [...s.querySelectorAll('path')].map((p) => p.getAttribute('d') || '');
    const polys = [...s.querySelectorAll('polygon')].map((p) => (p.getAttribute('points') || '').slice(0, 50));
    const arcs = paths.filter((d) => /A\s*[-\d.]+/.test(d));
    return {
      paths: paths.length, arcs: arcs.length, arcD: arcs.slice(0, 4),
      polys: polys.length, polySample: polys.slice(0, 2),
      lines: s.querySelectorAll('line').length,
      texts: [...s.querySelectorAll('text')].map((t) => (t.textContent || '').slice(0, 20)).slice(0, 5),
    };
  });
  writeFileSync('/tmp/wk/live-arc.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1).slice(0, 1500));
} catch (e) { out.error = String(e).slice(0, 300); writeFileSync('/tmp/wk/live-arc.json', JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 1).slice(0, 1200)); } finally { await b.close(); }
