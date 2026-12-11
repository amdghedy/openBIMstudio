import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
const URL = process.env.PROBE_URL || 'http://localhost:4173/';
const b = await chromium.launch({ args: ['--use-gl=swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const out = {};
const step = (m) => console.error('[step] ' + m);
try {
  await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-open3d]', { timeout: 120000 });
  await page.evaluate(() => document.querySelector('[data-open3d]').click());
  await page.waitForFunction(() => { const h = document.querySelector('.obs-home'); return !h || !h.classList.contains('is-open'); }, null, { timeout: 90000 });
  await page.waitForSelector('.obs-ribbon', { timeout: 90000 });
  await page.waitForTimeout(1500);
  step('ribbon');
  out.buttons = await page.evaluate(() => [...document.querySelectorAll('.obs-ribbon button')].map((b) => (b.textContent || '').trim()).filter((t) => t && t.length < 22).slice(0, 60));
  await page.locator('.obs-ribbon button', { hasText: /^Architecture$/ }).first().click();
  await page.waitForTimeout(1200);
  out.buttons2 = await page.evaluate(() => [...document.querySelectorAll('.obs-ribbon button')].map((b) => (b.textContent || '').trim()).filter((t) => t && t.length < 24));
  const wallBtn = page.locator('.obs-ribbon button', { hasText: /^Wall$/ }).first();
  out.wallBtn = await wallBtn.count();
  if (out.wallBtn) { await wallBtn.click(); await page.waitForTimeout(800); }
  out.tool = await page.evaluate(() => { try { return window.__OBS_CTX__.features.authoring.getActiveTool(); } catch { return null; } });
  step('draw');
  await page.mouse.click(640, 430); await page.waitForTimeout(700);
  await page.mouse.click(760, 500); await page.waitForTimeout(1000);
  await page.keyboard.press('Escape'); await page.waitForTimeout(600);
  out.el = await page.evaluate(() => {
    const A = window.__OBS_CTX__.features.authoring;
    return (A.getElements() || []).filter((e) => e.type === 'wall').map((e) => ({ id: e.id, params: e.params, levelId: e.levelId ?? null }));
  });
  out.status3d = await page.evaluate(() => (document.body.textContent || '').match(/\d+ authored[^|]{0,40}/)?.[0] || null);
  step('plan');
  await page.keyboard.press('Control+p');
  await page.waitForSelector('#obs-command-palette input', { timeout: 20000 });
  await page.fill('#obs-command-palette input', 'Floor Plan');
  await page.waitForTimeout(900);
  try { await page.locator('#obs-command-palette >> text=Floor Plan').first().click({ timeout: 4000 }); }
  catch { await page.keyboard.press('Enter'); }
  await page.waitForTimeout(4500);
  const box = await page.evaluate(() => { const o = document.querySelector('.obs-plan-overlay'); if (!o) return null; const r = o.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; });
  out.box = box;
  if (box && box.w > 10) { await page.mouse.dblclick(box.x + box.w / 2, box.y + box.h / 2); await page.waitForTimeout(1800); }
  out.plan = await page.evaluate(() => {
    const s = document.querySelector('.obs-plan-overlay svg');
    if (!s) return null;
    const paths = [...s.querySelectorAll('path')].map((p) => p.getAttribute('d') || '');
    return { paths: paths.length, arcs: paths.filter((d) => /A\s*[-\d.]+/.test(d)).length, lines: s.querySelectorAll('line').length, polys: s.querySelectorAll('polygon').length };
  });
  await page.screenshot({ path: '/downloads/arc-p9-plan.png' });
  step('done');
  writeFileSync('/tmp/wk/arc-p9.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ wallBtn: out.wallBtn, tool: out.tool, el: out.el, status3d: out.status3d, plan: out.plan, box: out.box, buttons2: out.buttons2 }, null, 1).slice(0, 3000));
} catch (e) { out.error = String(e).slice(0, 300); writeFileSync('/tmp/wk/arc-p9.json', JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 1).slice(0, 2000)); } finally { await b.close(); }
