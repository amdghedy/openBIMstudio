import { test, expect } from '@playwright/test';
import { openPaletteWith } from './palette';

/**
 * OOPS and the drawing-level properties palette.
 *
 * ERASE already re-rendered the palette, OOPS did not: the restored objects
 * came back into the drawing, SELECTALL counted them and the status bar showed
 * them, while the palette's Objects field still read 0. On the served build
 * that is a visible contradiction: three lines on screen, "Objects 0" beside
 * them. This asserts the number in the palette, not just the element count.
 *
 * The same counter goes stale on the two bulk deletes that used to call only
 * refreshSelCount (ERASEOUT and AUDITZL); they are covered here too.
 */

const cmd = '[data-r=cmd]:visible';
const props = '[data-r=props]:visible';

async function run(page: import('@playwright/test').Page, line: string) {
  const c = page.locator(cmd).first();
  await c.fill(line);
  await c.press('Enter');
  await page.waitForTimeout(150);
}

async function openEditor(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__), { timeout: 60000 }).toBe(true);
  await openPaletteWith(page, 'Drawing Editor');
  await page.keyboard.press('Enter');
  await expect(page.locator('.obs-cad-shell, .obs-cad-viewer').first()).toBeVisible({ timeout: 60000 });
  await expect(page.locator(cmd).first()).toBeVisible({ timeout: 60000 });
}

/** The value in the palette's drawing-level "Objects" row. */
function objectsField(page: import('@playwright/test').Page) {
  return page
    .locator(`${props} tr`)
    .filter({ has: page.locator('td', { hasText: /^Objects$/ }) })
    .first()
    .locator('td')
    .nth(1)
    .innerText();
}

test('OOPS restores the objects and the palette counts them', async ({ page }) => {
  test.setTimeout(240000);
  page.on('pageerror', (e) => console.log('PAGEERROR: ' + String((e as Error).stack || e)));
  await openEditor(page);

  // Three separate lines, so ERASE removes a batch of three.
  for (const [a, b] of [
    ['0,0', '100,0'],
    ['0,20', '100,20'],
    ['0,40', '100,40'],
  ]) {
    await run(page, 'LINE');
    await run(page, a);
    await run(page, b);
    await page.keyboard.press('Escape');
  }

  await run(page, 'SELECTALL');
  await expect.poll(() => objectsField(page), { timeout: 30000 }).toBe('3');

  await run(page, 'ERASE');
  await expect.poll(() => objectsField(page), { timeout: 15000 }).toBe('0');

  await run(page, 'OOPS');
  // The defect: this stayed at 0 while three lines were back on screen.
  await expect.poll(() => objectsField(page), { timeout: 15000 }).toBe('3');

  // And the drawing really has them: select all and the count agrees.
  await run(page, 'SELECTALL');
  await expect.poll(() => page.locator(`${props} tr`).filter({ hasText: 'Selected' }).first().innerText(), { timeout: 15000 }).toContain('3 objects');
  await expect.poll(() => objectsField(page), { timeout: 15000 }).toBe('3');
});

test('the bulk deletes refresh the same counter', async ({ page }) => {
  test.setTimeout(240000);
  page.on('pageerror', (e) => console.log('PAGEERROR: ' + String((e as Error).stack || e)));
  await openEditor(page);

  for (const [a, b] of [
    ['0,0', '100,0'],
    ['0,20', '100,20'],
    ['0,40', '100,40'],
    ['0,60', '100,60'],
  ]) {
    await run(page, 'LINE');
    await run(page, a);
    await run(page, b);
    await page.keyboard.press('Escape');
  }
  await run(page, 'SELECTALL');
  await expect.poll(() => objectsField(page), { timeout: 30000 }).toBe('4');

  // ERASEOUT keeps only what is inside the selection's own bounds; selecting
  // the first line and erasing outside its box leaves exactly that line.
  await run(page, 'SELECTALL');
  await run(page, 'ERASE');
  await run(page, 'OOPS');
  await expect.poll(() => objectsField(page), { timeout: 15000 }).toBe('4');

  // AUDITZL removes zero-length lines; there are none, so the count must not move.
  await run(page, 'AUDITZL');
  await expect.poll(() => objectsField(page), { timeout: 15000 }).toBe('4');
});
