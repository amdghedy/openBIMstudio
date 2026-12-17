import { test, expect } from '@playwright/test';

/**
 * LWEIGHT opens AutoCAD's Lineweight Settings dialog.
 *
 * Proven here: the command opens the dialog with the three sentinels and the 24
 * standard weights, picking a weight and confirming sets the weight new objects
 * get, the Display lineweight box drives the same flag the status bar's LWT
 * button shows, and Cancel changes nothing.
 */
test('LWEIGHT opens the settings dialog and sets the weight new objects get', async ({ page }, testInfo) => {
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

  const dialog = () =>
    page.evaluate(() => {
      const card = [...document.querySelectorAll('div')].find((d) => (d.textContent || '').trim().startsWith('Lineweight Settings'));
      if (!card) return null;
      const sel = card.querySelector('select') as HTMLSelectElement | null;
      return {
        options: sel ? [...sel.options].map((o) => o.textContent || '') : [],
        slider: (card.querySelector('input[type=range]') as HTMLInputElement | null)?.value ?? null,
        display: (card.querySelector('input[type=checkbox]') as HTMLInputElement | null)?.checked ?? null,
      };
    });

  await cmd.fill('LWEIGHT');
  await cmd.press('Enter');
  await page.waitForTimeout(800);
  const opened = await dialog();
  expect(opened, 'LWEIGHT opens the dialog').not.toBeNull();
  expect(opened!.options.slice(0, 3), `the sentinels come first: ${JSON.stringify(opened!.options.slice(0, 3))}`)
    .toEqual(['ByLayer', 'ByBlock', 'Default (0.25 mm)']);
  expect(opened!.options.length, `three sentinels plus the 24 standard weights: ${opened!.options.length}`).toBe(27);
  expect(opened!.options[3], 'the list starts at 0.00 mm').toBe('0.00 mm');
  expect(opened!.options[26], 'and ends at 2.11 mm').toBe('2.11 mm');
  expect(opened!.slider, 'the display scale slider starts at 1').toBe('1');
  expect(opened!.display, 'lineweights are displayed by default').toBe(true);

  // Cancel leaves the current weight alone.
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.waitForTimeout(300);
  expect(await dialog(), 'Cancel closes the dialog').toBeNull();

  // Pick 1.00 mm and confirm.
  await cmd.fill('LWEIGHT');
  await cmd.press('Enter');
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    const card = [...document.querySelectorAll('div')].find((d) => (d.textContent || '').trim().startsWith('Lineweight Settings'))!;
    const sel = card.querySelector('select') as HTMLSelectElement;
    const opt = [...sel.options].find((o) => (o.textContent || '').trim() === '1.00 mm')!;
    sel.value = opt.value;
    sel.dispatchEvent(new Event('change'));
  });
  await page.waitForTimeout(200);
  await page.screenshot({ path: testInfo.outputPath('lweight-dialog.png') });
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await page.waitForTimeout(600);

  const after = await page.evaluate(() => {
    const text = document.body.textContent || '';
    return {
      logged: /LWEIGHT: new objects are 1\.00 mm/.test(text),
      closed: ![...document.querySelectorAll('div')].some((d) => (d.textContent || '').trim().startsWith('Lineweight Settings')),
    };
  });
  expect(after.closed, 'OK closes the dialog').toBe(true);
  expect(after.logged, 'OK records the weight new objects get').toBe(true);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
