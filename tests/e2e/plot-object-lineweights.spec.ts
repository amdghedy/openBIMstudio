import { test, expect } from '@playwright/test';

/**
 * The Plot dialog's "Plot object lineweights" box.
 *
 * Proven here: PLOT opens with the box present and checked (AutoCAD's default,
 * and the reason today's plots carry object weights), unchecking it is
 * remembered when the dialog is reopened, and checking it again round-trips.
 * The width the flag produces in the vector output is pinned by the node test
 * in tests/cad-layout-plot-a20.test.cjs, which reads the collected geometry.
 */
test('the Plot dialog carries the object lineweights box and remembers it', async ({ page }) => {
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

  const box = () =>
    page.evaluate(() => {
      const el = document.querySelector('[data-p=objlw]') as HTMLInputElement | null;
      if (!el) return null;
      const label = el.closest('label');
      return { checked: el.checked, label: (label?.textContent || '').replace(/\s+/g, ' ').trim() };
    });
  const closeDialog = async () => {
    await page.locator('[data-p=cancel]').click();
    await page.waitForTimeout(400);
  };
  const openDialog = async () => {
    await cmd.fill('PLOT');
    await cmd.press('Enter');
    await page.waitForTimeout(800);
  };

  await openDialog();
  const first = await box();
  expect(first, 'PLOT shows the object lineweights box').not.toBeNull();
  expect(first!.checked, 'it is checked by default, so plots carry object weights').toBe(true);
  expect(first!.label, 'the row reads as AutoCAD labels it').toContain('Plot object lineweights');
  await closeDialog();

  // Uncheck it, then plot: the choice is persisted with the lineweight settings.
  await openDialog();
  await page.locator('[data-p=objlw]').uncheck();
  await page.waitForTimeout(150);
  await page.locator('[data-p=vector]').click();
  await page.waitForTimeout(1500);

  await openDialog();
  const second = await box();
  expect(second, 'PLOT reopens').not.toBeNull();
  expect(second!.checked, 'the unchecked choice was remembered').toBe(false);

  // Put it back, so the setting this test leaves behind is the shipped default.
  // The box is persisted by plotting, not by Cancel, so plot with it checked.
  await page.locator('[data-p=objlw]').check();
  await page.waitForTimeout(150);
  await page.locator('[data-p=vector]').click();
  await page.waitForTimeout(1500);
  await openDialog();
  const third = await box();
  expect(third!.checked, 'and checking it again round-trips').toBe(true);
  await closeDialog();

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
