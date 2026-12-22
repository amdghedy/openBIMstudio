import { test, expect } from '@playwright/test';
import { openPaletteWith } from './palette';

/**
 * DIMEDIT and DIMTEDIT change the annotation's text, not its geometry.
 *
 * AutoCAD keeps the measurement and stores a text override beside it, so
 * DIMEDIT H brings the measured value back; position, rotation and anchor are
 * overrides too. The saved DXF is the evidence: a dimension exports as a
 * DIMENSION entity carrying its text, so an override that reaches the record
 * reaches the file.
 */

const cmd = '[data-r=cmd]:visible';

async function type(page: import('@playwright/test').Page, line: string) {
  const c = page.locator(cmd).first();
  await c.fill(line);
  await c.press('Enter');
  await page.waitForTimeout(200);
}

async function dxf(page: import('@playwright/test').Page): Promise<string> {
  return page.evaluate(() => {
    const f = (window as any).__OBS_CTX__.features;
    const r = f.cadDxfText();
    return typeof r === 'string' ? r : (r && (r.text || r.dxf)) || '';
  });
}

test('DIMEDIT sets, rotates and clears the text; DIMTEDIT re-anchors it', async ({ page }) => {
  test.setTimeout(240000);
  page.on('pageerror', (e) => console.log('PAGEERROR: ' + String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__), { timeout: 60000 }).toBe(true);
  await openPaletteWith(page, 'Drawing Editor');
  await page.keyboard.press('Enter');
  await expect(page.locator('.obs-cad-shell, .obs-cad-viewer').first()).toBeVisible({ timeout: 60000 });
  await expect(page.locator(cmd).first()).toBeVisible({ timeout: 60000 });

  // A linear dimension, then select it.
  await type(page, 'DIMLINEAR');
  await type(page, '0,0');
  await type(page, '100,0');
  await type(page, '50,10');
  await type(page, 'QSELECT ALL');

  expect(await dxf(page)).not.toContain('2x100');

  await type(page, 'DIMEDIT N 2x100');
  await expect.poll(async () => (await dxf(page)).includes('2x100'), { timeout: 15000 }).toBe(true);

  await type(page, 'DIMEDIT R 30');
  await expect.poll(async () => (await dxf(page)).includes('\n50\n30\n'), { timeout: 15000 }).toBe(true);

  await type(page, 'DIMEDIT H');
  await expect.poll(async () => (await dxf(page)).includes('2x100'), { timeout: 15000 }).toBe(false);
  expect(await dxf(page)).not.toContain('\n50\n30\n');

  await type(page, 'QSELECT ALL');
  await type(page, 'DIMTEDIT L');
  await expect.poll(async () => {
    const text = await page.locator('[data-r=cmdhist]').first().innerText();
    return /DIMTEDIT: text of 1 dimension\(s\) set left\./.test(text);
  }, { timeout: 15000 }).toBe(true);
});
