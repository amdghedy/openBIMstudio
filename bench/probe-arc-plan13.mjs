import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
const URL = process.env.PROBE_URL || 'http://localhost:4173/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
const openPlan = async () => {
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Floor Plan');
  await page.waitForTimeout(900);
  try { await page.locator('#obs-command-palette >> text=Floor Plan').first().click({ timeout: 4000 }); }
  catch { await page.keyboard.press('Enter'); }
  await page.waitForTimeout(4000);
  return page.evaluate(() => { const o = document.querySelector('.obs-plan-overlay'); const r = o.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; });
};
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1500);
  let box = await openPlan();
  // wall in the plan, 300 px long at 1:100 -> 3 m
  await page.mouse.click(box.x + box.w / 2 - 150, box.y + 330);
  await page.waitForTimeout(400);
  await page.keyboard.type('WA');
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  await page.mouse.click(box.x + box.w / 2 - 150, box.y + 330);
  await page.waitForTimeout(700);
  await page.mouse.click(box.x + box.w / 2 + 150, box.y + 330);
  await page.waitForTimeout(1600);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1000);
  out.before = await page.evaluate(() => (window.__OBS_CTX__.features.authoring.getElements() || []).filter((e) => e.type === 'wall').map((e) => ({ id: e.id, levelId: e.levelId ?? null, start: e.params.start, end: e.params.end })));
  // zoom in on the wall so the arc is legible at the same zoom for both shots
  await page.mouse.move(box.x + box.w / 2, box.y + 330);
  for (let i = 0; i < 7; i++) { await page.mouse.wheel(0, -240); await page.waitForTimeout(160); }
  await page.waitForTimeout(1200);
  await page.screenshot({ path: '/downloads/arc-p13-straight.png' });
  // curve it
  out.curve = await page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    const w = (A.getElements() || []).filter((e) => e.type === 'wall').pop();
    if (!w) return { ok: false };
    const r = A.applyElementParamChange(w.id, 'arcHeight', 0.3515);
    return { ok: !!(r && r.ok), reason: r && r.reason, id: w.id };
  });
  // regenerate through the view properties: toggle Display Model off and on
  out.regen = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('input[type=checkbox]')];
    const target = boxes.find((i) => /Display Model/i.test((i.closest('div') || {}).textContent || ''));
    if (!target) return { ok: false, n: boxes.length };
    target.click();
    return { ok: true };
  });
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('input[type=checkbox]')];
    const target = boxes.find((i) => /Display Model/i.test((i.closest('div') || {}).textContent || ''));
    if (target) target.click();
  });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: '/downloads/arc-p12-curved.png', clip: { x: box.x, y: box.y + 150, width: box.w, height: 420 } });
  await page.screenshot({ path: '/downloads/arc-p12-full.png' });
  writeFileSync('/tmp/wk/arc-p13.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1).slice(0, 1200));
} catch (e) { out.error = String(e).slice(0, 300); writeFileSync('/tmp/wk/arc-p13.json', JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 1).slice(0, 1200)); } finally { await b.close(); }
