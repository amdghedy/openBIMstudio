import { test, expect } from '@playwright/test';

/**
 * The Properties palette sets a per-object lineweight.
 *
 * Proven here: selecting one line offers the same weight list the LWEIGHT
 * dialog shows, choosing 0.50 mm sticks on the object, and undo takes it back
 * to ByLayer. Before this the row only reported the weight.
 */
test('the Properties palette sets and clears a per-object lineweight', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || '')));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('.obs-workspace-card[data-workspace="authoring"]').click();
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features, null, { timeout: 90000 });
  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'File', exact: true }).click();
  await ribbon.getByRole('button', { name: 'New Drawing', exact: true }).first().click();
  const cmd = page.locator('[data-r=cmd]').first();
  await cmd.waitFor({ timeout: 60000 });
  await page.waitForTimeout(1200);

  const canvas = page.locator('#obs-cad-shell canvas').first();
  const box = await canvas.boundingBox();
  expect(box, 'the drawing canvas is on screen').not.toBeNull();
  await cmd.fill('LINE');
  await cmd.press('Enter');
  await page.waitForTimeout(400);
  await page.mouse.click(box!.x + box!.width * 0.3, box!.y + box!.height * 0.4);
  await page.waitForTimeout(300);
  await page.mouse.click(box!.x + box!.width * 0.6, box!.y + box!.height * 0.4);
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  await cmd.fill('SELECT');
  await cmd.press('Enter');
  await page.mouse.click(box!.x + box!.width * 0.45, box!.y + box!.height * 0.4);
  await page.waitForTimeout(600);

  const lw = page.locator('[data-props-lw]');
  await expect(lw, 'the palette offers a lineweight list').toHaveCount(1);
  const options = await lw.evaluate((el) => [...(el as HTMLSelectElement).options].map((o) => o.textContent || ''));
  expect(options[0], `ByLayer comes first: ${JSON.stringify(options.slice(0, 3))}`).toBe('ByLayer');
  expect(options.length, 'ByLayer plus the 24 standard weights').toBe(25);

  await lw.selectOption('0.5');
  await page.waitForTimeout(600);
  await page.screenshot({ path: testInfo.outputPath('lweight-props.png') });
  expect(await page.locator('[data-props-lw]').inputValue(), 'the object keeps 0.50 mm').toBe('0.5');

  await page.keyboard.press('Control+z');
  await page.waitForTimeout(700);
  expect(await page.locator('[data-props-lw]').inputValue(), 'undo takes the object back to ByLayer').toBe('');

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
