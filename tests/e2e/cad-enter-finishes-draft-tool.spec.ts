import { test, expect } from '@playwright/test';
import { openPaletteWith } from './palette';

/**
 * Enter at the command line finishes the active draft tool.
 *
 * The prompt for LINE, PLINE, TRACE and SKETCH says "Enter to finish", but with
 * the focus in the command input Enter ran repeatLastCommand and replayed the
 * last typed point ("Repeat: 200,100"), so the tool never completed for a
 * drafter who types rather than clicks. AutoCAD ends the command from the
 * command line.
 *
 * This drives Enter from the command input itself, not from the canvas, and
 * checks the drawing afterwards.
 */

const cmd = '[data-r=cmd]:visible';
const hist = '[data-r=cmdhist]:visible';

async function type(page: import('@playwright/test').Page, line: string) {
  const c = page.locator(cmd).first();
  await c.fill(line);
  await c.press('Enter');
  await page.waitForTimeout(150);
}

/** Enter with the focus in the (empty) command input. */
async function enterAtCommandLine(page: import('@playwright/test').Page) {
  const c = page.locator(cmd).first();
  await c.fill('');
  await c.press('Enter');
  await page.waitForTimeout(300);
}

async function dxf(page: import('@playwright/test').Page): Promise<string> {
  return page.evaluate(() => {
    const f = (window as any).__OBS_CTX__.features;
    const r = f.cadDxfText();
    return typeof r === 'string' ? r : (r && (r.text || r.dxf)) || '';
  });
}

const entities = (dxfText: string) => (dxfText.split('ENTITIES')[1] || '');

test('Enter in the command input finishes LINE, PLINE and TRACE', async ({ page }) => {
  test.setTimeout(240000);
  page.on('pageerror', (e) => console.log('PAGEERROR: ' + String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__), { timeout: 60000 }).toBe(true);
  await openPaletteWith(page, 'Drawing Editor');
  await page.keyboard.press('Enter');
  await expect(page.locator('.obs-cad-shell, .obs-cad-viewer').first()).toBeVisible({ timeout: 60000 });
  await expect(page.locator(cmd).first()).toBeVisible({ timeout: 60000 });

  // LINE: two points, then Enter at the command line. One line, and the tool is
  // finished, so a further typed point cannot extend it.
  await type(page, 'LINE');
  await type(page, '0,0');
  await type(page, '200,100');
  await enterAtCommandLine(page);
  await type(page, '300,300');
  const afterLine = entities(await dxf(page));
  expect((afterLine.match(/^LINE$/gm) || []).length).toBe(1);
  await expect(page.locator(hist).first()).not.toContainText('Repeat: 200,100');

  // PLINE: three points then Enter at the command line commits the polyline.
  await type(page, 'PLINE');
  await type(page, '0,200');
  await type(page, '100,200');
  await type(page, '100,300');
  await enterAtCommandLine(page);
  const afterPline = entities(await dxf(page));
  expect((afterPline.match(/^LWPOLYLINE$/gm) || []).length).toBe(1);

  // TRACE: width, two points, then Enter at the command line fills the band.
  await type(page, 'TRACE 5');
  await type(page, '0,400');
  await type(page, '200,400');
  await enterAtCommandLine(page);
  const afterTrace = entities(await dxf(page));
  expect(afterTrace).toContain('SOLID');
  expect(afterTrace).toContain('HATCH');

  // And the repeat behaviour is still there when no tool is active.
  await enterAtCommandLine(page);
  await expect(page.locator(hist).first()).toContainText('Repeat:');
});
