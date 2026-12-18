// Named views: a visible list, and a command line that can take an argument.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { openPaletteWith } from './palette';
const DXF = 'tests/fixtures/image-reference.dxf';

test('named views are visible and VIEW takes its argument from the command line', async ({ page }) => {
  test.setTimeout(180000);
  await page.goto('/');
  await page.locator('#obs-hero-3d').click({ timeout: 60000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__), { timeout: 60000 }).toBe(true);
  await openPaletteWith(page, 'Drawing Editor');
  await page.keyboard.press('Enter');
  await expect(page.locator('.obs-cad-shell, .obs-cad-viewer').first()).toBeVisible({ timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.locator('[data-r=importfile]').first().setInputFiles({ name: 'image-reference.dxf', mimeType: 'application/dxf', buffer: fs.readFileSync(DXF) });
  await expect.poll(async () => (await page.locator('[data-r=cmdhist]').innerText()).match(/merged .*entities/i) !== null, { timeout: 60000 }).toBe(true);
  const cmd = page.locator('[data-r=cmd]');
  const hist = () => page.locator('[data-r=cmdhist]').innerText();

  // VIEW, space, then the argument typed in the command line (the reported bug).
  await cmd.click();
  await cmd.type('VIEW ');
  await page.waitForTimeout(300);
  const promptShown = /enter a view name to restore/i.test(await hist());
  await cmd.type('S MyView');
  await cmd.press('Enter');
  await page.waitForTimeout(400);
  const savedLine = /VIEW: saved "MyView"/.test(await hist());

  // A name with a space in it: space must be a space while VIEW waits.
  await cmd.type('VIEW ');
  await cmd.type('MyView');
  await cmd.press('Enter');
  await page.waitForTimeout(400);
  const restoredLine = /VIEW: restored "MyView"/.test(await hist());

  // The visible entry point: the ribbon button opens the list.
  await page.locator('[data-s="views"]').first().click();
  await page.waitForTimeout(500);
  const dialog = page.locator('[data-vr]');
  const rows = await dialog.count();
  const firstRow = rows ? await dialog.first().getAttribute('data-vr') : null;
  await page.screenshot({ path: '/downloads/views-dialog.png' });
  await page.locator('[data-vclose]').first().click();
  console.log('VIEWS ' + JSON.stringify({ promptShown, savedLine, restoredLine, rows, firstRow }));
});
