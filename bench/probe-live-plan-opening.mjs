// #489 live check: a wall opening must cut the PLAN drawing, not only the 3D
// wall. Builds a wall, places a hosted opening through the real dialog, then
// reads the plan SVG: the wall's side lines must stop at the opening and two
// jambs must close the gap.
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 900 } });
const r = { base: BASE };

// Coverage of the wall's own side lines across the plan, expressed as a
// fraction of the wall's total drawn length. A hole in the middle shows up as
// an empty band around 0.4-0.6 and as two short jambs there.
const readPlan = () => page.evaluate(() => {
  // The plan panel's SVG has no id: it is the one carrying the most plan lines.
  const svgs = [...document.querySelectorAll('svg')];
  const svg = svgs.sort((a, b) => b.querySelectorAll('line').length - a.querySelectorAll('line').length)[0] || null;
  if (!svg || svg.querySelectorAll('line').length < 4) return { svg: false, svgCount: svgs.length, bestLines: svg ? svg.querySelectorAll('line').length : 0 };
  if (!svg) return { svg: false };
  const lines = [...svg.querySelectorAll('line')].map((l) => ({
    x1: +l.getAttribute('x1'), y1: +l.getAttribute('y1'),
    x2: +l.getAttribute('x2'), y2: +l.getAttribute('y2'),
  })).filter((l) => Number.isFinite(l.x1) && Number.isFinite(l.y1));
  const horiz = lines.filter((l) => Math.abs(l.y1 - l.y2) < 0.75 && Math.abs(l.x2 - l.x1) > 1);
  const vert = lines.filter((l) => Math.abs(l.x1 - l.x2) < 0.75 && Math.abs(l.y2 - l.y1) > 1);
  if (!horiz.length) return { svg: true, lines: lines.length, horiz: 0 };
  const minX = Math.min(...horiz.map((l) => Math.min(l.x1, l.x2)));
  const maxX = Math.max(...horiz.map((l) => Math.max(l.x1, l.x2)));
  const span = maxX - minX || 1;
  const bands = Array.from({ length: 20 }, (_, i) => {
    const a = minX + span * (i / 20), bnd = minX + span * ((i + 1) / 20);
    const cover = horiz.some((l) => Math.min(l.x1, l.x2) <= a + 0.5 && Math.max(l.x1, l.x2) >= bnd - 0.5);
    return cover ? 1 : 0;
  });
  const mid = bands.slice(7, 13).reduce((a, v) => a + v, 0); // fractions 0.35-0.65
  const jambs = vert.filter((l) => {
    const f = (l.x1 - minX) / span;
    return f > 0.3 && f < 0.7 && Math.abs(l.y2 - l.y1) < 40;
  }).length;
  return { svg: true, lines: lines.length, horiz: horiz.length, vert: vert.length, wallSpanPx: Math.round(span), midCoverageBands: mid, jambLines: jambs };
});

try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.features?.authoring, null, { timeout: 90000 });
  await page.waitForTimeout(2500);

  await page.evaluate(() => (window).__OBS_CTX__.features.commandPalette.open());
  await page.waitForTimeout(400);
  await page.keyboard.type('New project', { delay: 25 });
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  const inp = page.locator('.obs-form-modal input').first();
  if (await inp.count()) { await inp.fill('plan opening probe'); await page.keyboard.press('Enter'); }
  await page.waitForTimeout(3500);

  r.wallId = await page.evaluate(() => (window).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [30, 0], height: 3, thickness: 0.2 }));
  await page.waitForTimeout(1200);

  // baseline plan: the wall drawn solid, no hole
  await page.evaluate(() => (window).__OBS_CTX__.features.planView.toggle());
  await page.waitForTimeout(4000);
  // zoom in so the wall spans real pixels: at fit-all zoom a 6 m wall is a
  // few pixels wide and a 1.2 m opening is sub-pixel.
  const mid = await page.evaluate(() => {
    const svgs = [...document.querySelectorAll('svg')];
    const svg = svgs.sort((a, b) => b.querySelectorAll('line').length - a.querySelectorAll('line').length)[0];
    if (!svg) return null;
    const r = svg.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  // the plan draws at a fixed sheet scale, so zoom in on the wall itself:
  // the wheel keeps the point under the cursor fixed, so aim at the wall.
  const wallPoint = await page.evaluate(() => {
    const svgs = [...document.querySelectorAll('svg')];
    const svg = svgs.sort((a, b) => b.querySelectorAll('line').length - a.querySelectorAll('line').length)[0];
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const lines = [...svg.querySelectorAll('line')].map((l) => ({ x1: +l.getAttribute('x1'), y1: +l.getAttribute('y1'), x2: +l.getAttribute('x2'), y2: +l.getAttribute('y2') }))
      .filter((l) => Number.isFinite(l.x1) && Math.abs(l.y1 - l.y2) < 0.75);
    if (!lines.length) return null;
    const longest = lines.sort((a, b) => Math.abs(b.x2 - b.x1) - Math.abs(a.x2 - a.x1))[0];
    return { x: rect.x + (longest.x1 + longest.x2) / 2, y: rect.y + longest.y1 };
  });
  if (wallPoint) {
    await page.mouse.move(wallPoint.x, wallPoint.y);
    for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, -300); await page.waitForTimeout(250); }
    await page.waitForTimeout(1200);
  }
  r.planBefore = await readPlan();
  // The plan draws at a fixed sheet scale (1:100 by default): switch to the
  // largest scale the ribbon offers so a 30 m wall is big enough to read.
  r.scale = await page.evaluate(() => {
    const sel = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => /1\s*:\s*\d/.test(o.textContent || '')));
    if (!sel) return null;
    const opts = [...sel.options].filter((o) => /1\s*:\s*\d/.test(o.textContent || ''));
    opts.sort((a, b) => parseFloat((a.textContent || '').split(':')[1]) - parseFloat((b.textContent || '').split(':')[1]));
    if (!opts.length) return null;
    sel.value = opts[0].value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return opts[0].textContent.trim();
  });
  await page.waitForTimeout(2500);
  r.footerBefore = await page.evaluate(() => (document.body.innerText.match(/(\d+) authored[^\n]*/) || [null, null])[0]);
  await page.screenshot({ path: '/downloads/plan-opening-before.png', timeout: 20000 }).catch(() => {});
  await page.evaluate(() => (window).__OBS_CTX__.features.planView.toggle());
  await page.waitForTimeout(1500);

  // real UI: Architecture ribbon tab -> Openings -> Hosted Opening
  r.cmd = await page.evaluate(() => {
    const tab = document.querySelector('[data-tab="architecture"]');
    if (tab) tab.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const btns = [...document.querySelectorAll('button')].filter((b) => /^Hosted Opening$/i.test((b.textContent || '').trim()));
    if (!btns.length) return { found: false, tab: !!tab };
    btns[0].click();
    return { found: true, tab: !!tab };
  });
  await page.waitForTimeout(1500);
  const nums = page.locator('.obs-form-modal input[type="number"], .obs-form-modal input:not([type])');
  const n = await nums.count();
  const vals = ['15', '3', '2.1', '0', '3'];
  for (let i = 0; i < Math.min(n, vals.length); i++) { await nums.nth(i).fill(vals[i]).catch(() => {}); }
  await page.locator('.obs-form-modal button').filter({ hasText: /Place Opening/i }).first().click({ timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(3000);
  r.elements = await page.evaluate(() => ((window).__OBS_CTX__?.features?.authoring?.getElements?.() ?? [])
    .map((e) => ({ id: e.id, type: e.type, hostId: e.hostId ?? null, w: e.params?.width, off: e.params?.offsetAlongHost })));

  // plan again: the hole must now be drawn
  await page.evaluate(() => (window).__OBS_CTX__.features.planView.toggle());
  await page.waitForTimeout(4000);
  if (wallPoint) {
    await page.mouse.move(wallPoint.x, wallPoint.y);
    for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, -300); await page.waitForTimeout(250); }
    await page.waitForTimeout(1200);
  }
  r.planAfter = await readPlan();
  r.footerAfter = await page.evaluate(() => (document.body.innerText.match(/(\d+) authored[^\n]*/) || [null, null])[0]);
  // a readable crop around the wall: at fit-all zoom the wall is ~10 px wide,
  // so clip to its band and let the caller upscale it.
  r.planShot = await page.evaluate(() => {
    const svgs = [...document.querySelectorAll('svg')];
    const svg = svgs.sort((a, b) => b.querySelectorAll('line').length - a.querySelectorAll('line').length)[0];
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const lines = [...svg.querySelectorAll('line')].map((l) => ({ x1: +l.getAttribute('x1'), y1: +l.getAttribute('y1'), x2: +l.getAttribute('x2'), y2: +l.getAttribute('y2') }))
      .filter((l) => Number.isFinite(l.x1));
    const horiz = lines.filter((l) => Math.abs(l.y1 - l.y2) < 0.75 && Math.abs(l.x2 - l.x1) > 1);
    if (!horiz.length) return null;
    const minX = Math.min(...horiz.map((l) => Math.min(l.x1, l.x2)));
    const maxX = Math.max(...horiz.map((l) => Math.max(l.x1, l.x2)));
    const ys = horiz.map((l) => l.y1);
    const y = Math.min(...ys), yMax = Math.max(...ys);
    return {
      x: rect.x + minX - 10, y: rect.y + Math.min(y, yMax) - 12,
      width: Math.max(20, maxX - minX + 20), height: Math.max(20, Math.abs(yMax - y) + 24),
    };
  });
  if (r.planShot) await page.screenshot({ path: '/downloads/plan-opening-after-crop.png', clip: r.planShot, timeout: 20000 }).catch(() => {});
  await page.screenshot({ path: '/downloads/plan-opening-after.png', timeout: 20000 }).catch(() => {});

  r.verdict = {
    openingCreated: (r.elements ?? []).some((e) => e.type === 'opening'),
    wallSideBrokenInPlan: (r.planBefore?.midCoverageBands ?? 0) >= 4 && (r.planAfter?.midCoverageBands ?? 9) <= 2,
    jambsDrawn: (r.planAfter?.jambLines ?? 0) >= (r.planBefore?.jambLines ?? 0) + 2,
  };
} catch (e) {
  r.error = String(e);
} finally {
  await b.close();
}
console.log(JSON.stringify(r, null, 2));
