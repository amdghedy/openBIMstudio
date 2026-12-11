import { chromium } from '@playwright/test';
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
  out.tool = await page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    A.setAuthoringTool('wall');
    return A.getActiveTool();
  });
  await page.mouse.click(650, 430);
  await page.waitForTimeout(600);
  await page.mouse.click(1000, 430);
  await page.waitForTimeout(900);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  out.elements = await page.evaluate(() => {
    const els = window.__OBS_CTX__.features.authoring.getElements() || [];
    return els.map((e) => ({ id: e.id, type: e.type, start: e.params.start, end: e.params.end }));
  });

  step('curve-it');
  out.curve = await page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    const walls = (A.getElements() || []).filter((e) => e.type === 'wall' && e.params.start && e.params.end);
    if (!walls.length) return { ok: false, reason: 'no wall' };
    const w = walls[walls.length - 1];
    const r = A.applyElementParamChange(w.id, 'arcHeight', 0.3515);
    try { A.rebuildAuthored(); } catch { /* */ }
    const after = (A.getElements() || []).find((e) => e.id === w.id);
    return { ok: !!(r && r.ok), reason: r && r.reason, id: w.id, start: after && after.params.start, end: after && after.params.end, arcHeight: after && after.params.arcHeight };
  });

  step('plan');
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Floor Plan');
  await page.waitForTimeout(900);
  try { await page.locator('#obs-command-palette >> text=Floor Plan').first().click({ timeout: 4000 }); }
  catch { await page.keyboard.press('Enter'); }
  await page.waitForTimeout(4000);

  out.svg = await page.evaluate(() => {
    const svgs = [...document.querySelectorAll('svg')].filter((s) => s.querySelector('path,line'));
    const paths = [...document.querySelectorAll('svg path')];
    const withArc = paths.filter((p) => /A\s*[-\d.]+/.test(p.getAttribute('d') || ''));
    return {
      svgCount: svgs.length,
      pathCount: paths.length,
      arcPathCount: withArc.length,
      sample: withArc.slice(0, 3).map((p) => (p.getAttribute('d') || '').slice(0, 120)),
      lines: document.querySelectorAll('svg line').length,
    };
  });
  await page.screenshot({ path: '/downloads/arc-plan-probe.png' });
  step('done');
  console.log(JSON.stringify(out, null, 1));
} catch (e) { out.error = String(e).slice(0, 300); console.log(JSON.stringify(out, null, 1)); } finally { await b.close(); }
