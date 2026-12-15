import { test, expect, type Page } from '@playwright/test';
import { openPaletteWith } from './palette';

/**
 * DIMLINEAR — the number on the dimension, the number in the history log and
 * the number in the Measurements panel are one value, for picks that differ
 * in height, in both orders.
 *
 * Two defects this pins, both seen on the served build:
 *  1. The stray measurement overlay a dimension command leaves on the canvas
 *     used to print the point-to-point distance while the dimension itself
 *     printed the linear one (100.00 on the dimension, 133.21 in yellow next
 *     to the same picks). The overlay now carries the dimension's own text.
 *  2. DIMLINEAR took max(dx, dy) instead of the direction of the dimension
 *     line, so a horizontal dimension between picks that differ more in
 *     height read and drew the vertical distance. The axis now comes from
 *     where the third pick put the dimension line, exactly as AutoCAD does.
 *
 * Same two picks, two placements, two different correct readings:
 *  - picks (0,0)-(88,100), dimension line above at (44,112) → 88.00 mm
 *  - picks (0,0)-(88,100), dimension line to the right at (160,50) → 100.00 mm
 * The saved DXF must carry those same texts, and reopening the file must keep
 * them (the direction is recovered from the saved dimension-line location).
 */

type Affine = { sx: number; ox: number; sy: number; oy: number };

function dxfRecords(text: string): { type: string; groups: Map<number, string[]> }[] {
  const lines = text.split(/\r?\n/);
  const recs: { type: string; groups: Map<number, string[]> }[] = [];
  let cur: { type: string; groups: Map<number, string[]> } | null = null;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    const val = lines[i + 1];
    if (code === 0) {
      cur = { type: val.trim(), groups: new Map() };
      recs.push(cur);
    } else if (cur) {
      const arr = cur.groups.get(code) ?? [];
      arr.push(val);
      cur.groups.set(code, arr);
    }
  }
  return recs;
}
function recStr(r: { groups: Map<number, string[]> }, code: number, nth = 0): string | undefined {
  return r.groups.get(code)?.[nth];
}

/** DIMENSION records in the ENTITIES section of a saved DXF. */
function modelDimensions(text: string): { type: string; groups: Map<number, string[]> }[] {
  const recs = dxfRecords(text);
  let inEntities = false;
  const out: { type: string; groups: Map<number, string[]> }[] = [];
  for (const r of recs) {
    if (r.type === 'SECTION') { inEntities = recStr(r, 2) === 'ENTITIES'; continue; }
    if (r.type === 'ENDSEC') { inEntities = false; continue; }
    if (inEntities && r.type === 'DIMENSION') out.push(r);
  }
  return out;
}

test('DIMLINEAR: drawn text, history and panel agree, and the axis follows the dimension line', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('#obs-hero-3d').click({ timeout: 30000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__), { timeout: 30000 }).toBe(true);
  await openPaletteWith(page, 'Drawing Editor');
  await page.keyboard.press('Enter');
  await expect(page.locator('.obs-cad-shell, .obs-cad-viewer').first()).toBeVisible({ timeout: 30000 });

  const cmd = page.locator('[data-r=cmd]').first();
  const run = async (c: string) => { await cmd.fill(c); await cmd.press('Enter'); await page.waitForTimeout(120); };
  const hist = async () => page.locator('[data-r=cmdhist]').first().innerText();
  const meas = async () => page.locator('[data-r=meas]').first().innerText();
  const setToggle = async (sel: string, on: boolean) => {
    const btn = page.locator(sel);
    if (!(await btn.count())) return;
    const active = await btn.evaluate((el) => el.classList.contains('active'));
    if (active !== on) await btn.click();
  };
  // Free-point picks: no snapping of any kind may move the typed coordinates.
  await setToggle('[data-s=snap]', false);
  await setToggle('[data-s=polar]', false);
  await setToggle('[data-s=otrack]', false);

  const saveDxf = async (name: string): Promise<string> => {
    const [download] = await Promise.all([page.waitForEvent('download'), run('QSAVE')]);
    const file = testInfo.outputPath(name);
    await download.saveAs(file);
    const fs = await import('node:fs');
    return fs.readFileSync(file, 'utf8');
  };

  // ── 1. Horizontal: dimension line above the picks, so dx is the reading ──
  for (const s of ['DIMLINEAR', '0,0', '88,100', '44,112']) await run(s);
  await expect.poll(meas, { timeout: 15000 }).toContain('88.00 mm');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/DIMLINEAR: 88\.00 mm/);

  // ── 2. Vertical: same picks, dimension line to the right, so dy is the reading ──
  for (const s of ['DIMLINEAR', '0,0', '88,100', '160,50']) await run(s);
  await expect.poll(meas, { timeout: 15000 }).toContain('100.00 mm');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/DIMLINEAR: 100\.00 mm/);
  const panel = await meas();
  expect(panel).toContain('88.00 mm');
  expect(panel).toContain('100.00 mm');

  await run('ZOOM');
  await run('E');
  await page.waitForTimeout(400);
  await page.screenshot({ path: testInfo.outputPath('dimlinear-both.png') });

  // ── 3. The saved DXF carries the same two texts, in the same order ──
  const saved = await saveDxf('dimlinear.dxf');
  const dims = modelDimensions(saved);
  expect(dims.length, 'two DIMENSION records survive the save').toBe(2);
  const texts = dims.map((d) => (recStr(d, 1) ?? '').trim());
  expect(texts).toEqual(['88.00 mm', '100.00 mm']);

  // ── 4. Reopening keeps both readings: the direction rides on the record ──
  await page.locator('[data-r=importfile]').first().setInputFiles(testInfo.outputPath('dimlinear.dxf'));
  await expect.poll(async () => (await hist()).includes('dimlinear.dxf'), { timeout: 20000 }).toBe(true);
  await page.waitForTimeout(600);
  const reopened = await saveDxf('dimlinear-reopened.dxf');
  const reopenedDims = modelDimensions(reopened);
  expect(reopenedDims.length, 'both dimensions survive a reopen').toBe(2);
  expect(reopenedDims.map((d) => (recStr(d, 1) ?? '').trim())).toEqual(['88.00 mm', '100.00 mm']);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
