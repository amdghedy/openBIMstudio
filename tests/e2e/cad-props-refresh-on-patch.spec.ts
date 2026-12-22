import { test, expect } from '@playwright/test';
import { openPaletteWith } from './palette';

/**
 * The properties palette follows a property patch.
 *
 * CHANGE C, CHPROP and SETBYLAYER changed the entity (the saved DXF proves it)
 * but left the palette on its old markup, so a selected line read "Colour
 * ByLayer" while the drawing held ACI 5. Same class as the OOPS counter: the
 * entity changed, the panel did not hear about it.
 *
 * These assert the palette field itself, not the entity.
 */

const cmd = '[data-r=cmd]:visible';
const props = '[data-r=props]:visible';

async function type(page: import('@playwright/test').Page, line: string) {
  const c = page.locator(cmd).first();
  await c.fill(line);
  await c.press('Enter');
  await page.waitForTimeout(200);
}

/** The palette's Colour value (the cell between "Colour" and "Linetype"). */
async function colourField(page: import('@playwright/test').Page): Promise<string> {
  const text = (await page.locator(props).first().innerText()).replace(/\s+/g, ' ');
  const m = text.match(/Colour(.*?)Linetype/);
  return m ? m[1].trim() : 'NO-ROW';
}

test('CHANGE C, CHPROP and SETBYLAYER refresh the palette colour', async ({ page }) => {
  test.setTimeout(240000);
  page.on('pageerror', (e) => console.log('PAGEERROR: ' + String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__), { timeout: 60000 }).toBe(true);
  await openPaletteWith(page, 'Drawing Editor');
  await page.keyboard.press('Enter');
  await expect(page.locator('.obs-cad-shell, .obs-cad-viewer').first()).toBeVisible({ timeout: 60000 });
  await expect(page.locator(cmd).first()).toBeVisible({ timeout: 60000 });

  // One line, finished from the canvas, then selected.
  await type(page, 'LINE');
  await type(page, '0,0');
  await type(page, '200,100');
  await page.evaluate(() => {
    const c = document.querySelector('canvas');
    if (c) { c.setAttribute('tabindex', '0'); (c as HTMLElement).focus(); }
  });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  await type(page, 'QSELECT ALL');
  await expect.poll(() => colourField(page), { timeout: 15000 }).toBe('ByLayer');

  await type(page, 'CHANGE C 5');
  await expect.poll(() => colourField(page), { timeout: 15000 }).toBe('ACI 5');

  await type(page, 'CHPROP C 3');
  await expect.poll(() => colourField(page), { timeout: 15000 }).toBe('ACI 3');

  await type(page, 'SETBYLAYER');
  await expect.poll(() => colourField(page), { timeout: 15000 }).toBe('ByLayer');

  // The entity agrees with the panel: the DXF carries the last colour it showed.
  const dxfColour = await page.evaluate(() => {
    const f = (window as any).__OBS_CTX__.features;
    const r = f.cadDxfText();
    const t = typeof r === 'string' ? r : (r && (r.text || r.dxf)) || '';
    const m = (t.split('ENTITIES')[1] || '').match(/\n62\n(\d+)\n/);
    return m ? m[1] : null;
  });
  expect(dxfColour === null || dxfColour === '0').toBe(true);
});
