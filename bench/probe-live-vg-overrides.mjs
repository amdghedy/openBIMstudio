// Live check for PR #484: does a VG category line colour / line weight actually
// paint in the plan view, through the dialog a user opens?
import { chromium } from '@playwright/test';
const BASE = process.env.BASE ?? 'https://openbimstudio.amdghedy.workers.dev/';
const OUT = process.env.OUT ?? '/downloads';
const COLOR = process.env.COLOR ?? '#dc2626';
const r = { base: BASE, color: COLOR };
const pageErrors = [];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)));
const strokes = () => page.evaluate(() => {
  let best = null, bestN = -1;
  const root = document.getElementById('obs-views-panel') || document;
  for (const svg of root.querySelectorAll('svg')) {
    const n = svg.querySelectorAll('line, polyline, path, polygon').length;
    if (n > bestN) { bestN = n; best = svg; }
  }
  if (!best) return { total: 0, styles: [] };
  const byColor = new Map();
  for (const e of best.querySelectorAll('line, polyline, path, polygon')) {
    const c = e.getAttribute('stroke') || getComputedStyle(e).stroke || '';
    const w = e.getAttribute('stroke-width') || getComputedStyle(e).strokeWidth || '';
    const k = `${c}|${w}`;
    byColor.set(k, (byColor.get(k) ?? 0) + 1);
  }
  return {
    total: bestN,
    svgId: best.id || best.getAttribute('class') || '(none)',
    styles: [...byColor.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
  };
});
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await page.waitForFunction(() => !!(window).__OBS_CTX__?.fragments, null, { timeout: 90000 });
  // Render a plan in the Views panel (where plan views draw).
  // Give the plan something to draw: a wall a user would have authored.
  r.wall = await page.evaluate(() => {
    const a = (window).__OBS_CTX__?.features?.authoring;
    try { return a?.createElementByType?.('wall', { start: [0, 0], end: [4, 0] }) ?? null; } catch (e) { return 'err ' + String(e).slice(0, 80); }
  });
  await page.waitForTimeout(1500);
  await page.evaluate(() => (window).__OBS_CTX__?.features?.planView?.toggle?.());
  await page.waitForTimeout(2500);
  await page.evaluate(() => (window).__OBS_CTX__?.features?.viewsPanel?.open?.());
  await page.waitForTimeout(2000);
  r.rows = await page.evaluate(() => [...document.querySelectorAll('#obs-views-panel div')]
    .map((d) => (d.textContent || '').replace(/\s+/g, ' ').trim())
    .filter((t) => /\((plan|elevation|section|3d)\)/.test(t)).slice(0, 8));
  r.rowClicked = await page.evaluate(() => {
    const row = [...document.querySelectorAll('#obs-views-panel div')]
      .find((d) => /\(plan\)/i.test((d.textContent || '')) && !d.querySelector('div'));
    if (!row) return null;
    row.click();
    return (row.textContent || '').replace(/\s+/g, ' ').trim();
  });
  await page.waitForTimeout(3500);
  r.panel = await page.evaluate(() => {
    const p = document.getElementById('obs-views-panel');
    if (!p) return 'no panel';
    return {
      html: p.innerHTML.length,
      svgs: p.querySelectorAll('svg').length,
      canvases: p.querySelectorAll('canvas').length,
      shapes: p.querySelectorAll('line, polyline, path, polygon').length,
      text: (p.innerText || '').replace(/\s+/g, ' ').slice(0, 160),
    };
  });
  r.before = await strokes();
  await page.screenshot({ path: `${OUT}/vg-1-before.png`, timeout: 20000 }).catch(() => {});

  // Open the dialog the way a user does: Views panel -> VG button.
  await page.getByRole('button', { name: 'VG', exact: true }).first().click({ timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(1200);
  r.dialog = await page.evaluate(() => !!document.getElementById('obs-vg-dialog'));
  r.rowFound = await page.evaluate(() => !!document.querySelector('#obs-vg-dialog tr[data-cat="Walls"]'));
  // Set line colour + weight on the Walls row, the way the new controls do.
  r.set = await page.evaluate((color) => {
    const tr = document.querySelector('#obs-vg-dialog tr[data-cat="Walls"]');
    if (!tr) return 'no row';
    const col = tr.querySelector('input.vg-color[data-field="lineColor"]');
    const wt = tr.querySelector('select.vg-weight');
    if (!col || !wt) return 'no controls';
    col.value = color;
    col.dispatchEvent(new Event('input', { bubbles: true }));
    wt.value = '12';
    wt.dispatchEvent(new Event('change', { bubbles: true }));
    return { color: col.value, weight: wt.value };
  }, COLOR);
  await page.locator('#obs-vg-dialog [data-act=apply]').click({ timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(2500);
  r.after = await strokes();
  r.stored = await page.evaluate(() => {
    const vg = (window).__OBS_CTX__?.features?.viewTemplates?.getEffectiveVg?.('default', null);
    return vg?.categoryOverrides?.Walls ?? null;
  });
  await page.screenshot({ path: `${OUT}/vg-2-after.png`, timeout: 20000 }).catch(() => {});
} catch (e) { r.error = String(e).slice(0, 300); r.pageErrors = pageErrors.slice(0, 5); }
finally { await browser.close(); }
console.log(JSON.stringify(r, null, 2));
