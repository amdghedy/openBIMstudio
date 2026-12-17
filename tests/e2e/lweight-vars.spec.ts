import { test, expect } from '@playwright/test';

/**
 * The lineweight system variables: CELWEIGHT, LWDISPLAY, LWDEFAULT, LWUNITS.
 *
 * Proven here: each one reads its current value with no argument and takes a new
 * one when given, CELWEIGHT sets the weight new objects get (the same value the
 * LWEIGHT dialog writes), LWDISPLAY drives the flag the status bar's LWT button
 * shows, and LWDEFAULT/LWUNITS move the settings the weight list is built from.
 */
test('the lineweight variables read back and set', async ({ page }) => {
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

  const run = async (line: string) => {
    await cmd.fill(line);
    await cmd.press('Enter');
    await page.waitForTimeout(450);
  };
  const logText = () => page.evaluate(() => (document.querySelector('#obs-cad-shell')?.innerText || '').replace(/\s+/g, ' '));
  const tail = async (n = 220) => (await logText()).slice(-n);

  // CELWEIGHT reads back what new objects get, then takes a new weight.
  await run('CELWEIGHT');
  expect(await tail(), 'CELWEIGHT reads back as ByLayer on a fresh drawing').toContain('CELWEIGHT = ByLayer');
  await run('CELWEIGHT 0.35');
  expect(await tail(), 'CELWEIGHT sets the weight for new objects').toContain('CELWEIGHT = 0.35 mm');
  await run('CELWEIGHT');
  expect(await tail(), 'and reads the new weight back').toContain('CELWEIGHT = 0.35 mm');
  await run('CELWEIGHT BYLAYER');
  expect(await tail(), 'CELWEIGHT BYLAYER clears it again').toContain('CELWEIGHT = ByLayer');

  // LWDISPLAY is the same flag the status bar's LWT button shows.
  await run('LWDISPLAY');
  expect(await tail(), 'LWDISPLAY reads On by default').toContain('LWDISPLAY = On');
  await run('LWDISPLAY OFF');
  expect(await tail(), 'LWDISPLAY OFF turns the display off').toContain('LWDISPLAY = Off');
  const buttonOff = await page.evaluate(() => !!document.querySelector('[data-s=lwt]')?.className.includes('active'));
  expect(buttonOff, 'the LWT status button follows LWDISPLAY').toBe(false);
  await run('LWDISPLAY ON');
  const buttonOn = await page.evaluate(() => !!document.querySelector('[data-s=lwt]')?.className.includes('active'));
  expect(buttonOn, 'and follows it back on').toBe(true);

  // LWDEFAULT is the weight the list's Default entry stands for.
  await run('LWDEFAULT');
  expect(await tail(), 'LWDEFAULT reads the shipped default').toContain('LWDEFAULT = 0.25 mm');
  await run('LWDEFAULT 0.50');
  expect(await tail(), 'LWDEFAULT takes a standard weight').toContain('LWDEFAULT = 0.50 mm');
  await run('LWDEFAULT');
  expect(await tail(), 'and reads it back').toContain('LWDEFAULT = 0.50 mm');

  // LWUNITS switches the list between millimetres and inches.
  await run('LWUNITS');
  expect(await tail(), 'LWUNITS reads 0 (millimetres) by default').toContain('LWUNITS = 0 (millimetres)');
  await run('LWUNITS 1');
  expect(await tail(), 'LWUNITS 1 switches to inches').toContain('LWUNITS = 1 (inches)');
  await run('CELWEIGHT 0.25');
  expect(await tail(), 'the CELWEIGHT read-back follows the units').toContain('0.010"');
  await run('LWUNITS 0');
  expect(await tail(), 'and back to millimetres').toContain('LWUNITS = 0 (millimetres)');

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
