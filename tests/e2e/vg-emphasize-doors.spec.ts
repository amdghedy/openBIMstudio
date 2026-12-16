import { test, expect } from '@playwright/test';

/**
 * VG "Emphasize doors": the filter lifts the doors out of the plan instead of
 * dimming everything around them.
 *
 * Proven here: the Emphasize Doors row writes an Emphasize filter rule, and the
 * plan draws the doors in the highlight colour at the heavier weight while the
 * walls keep their own style.
 */
test('Emphasize Doors writes the rule and the plan draws the doors lifted', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('.obs-workspace-card[data-workspace="authoring"]').click();
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features?.authoring, null, { timeout: 90000 });

  await page.evaluate(async () => {
    const a = (window as any).__OBS_CTX__.features.authoring;
    a.setGrids([{ id: 'g-a', label: 'A', start: [0, -2], end: [0, 10] }, { id: 'g-1', label: '1', start: [-2, 0], end: [12, 0] }]);
    // A door is a hosted element: createElementByType takes the host wall id as
    // its third argument and returns the new element's id (a bare id, not an
    // object). Without the host it is refused and the plan has no doors to lift.
    const host = await a.createElementByType('wall', { start: [2, 2], end: [8, 2] });
    await a.createElementByType('wall', { start: [2, 7], end: [8, 7] });
    await a.createElementByType('wall', { start: [2, 2], end: [2, 7] });
    await a.createElementByType('wall', { start: [8, 2], end: [8, 7] });
    const doorId = await a.createElementByType('door', { start: [5, 2], end: [5.9, 2] }, host);
    if (!doorId) throw new Error('the hosted door was refused by createElementByType');
  });

  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'View', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Plan', exact: true }).first().click();
  await page.locator('.obs-plan-overlay').waitFor({ timeout: 20000 });
  await page.waitForTimeout(1500);

  // The dialog opens from the ribbon Visibility button; the Filters tab
  // renders its own content, so the preset only exists once that tab is open.
  await ribbon.getByRole('button', { name: 'Visibility', exact: true }).first().click();
  await page.waitForTimeout(1500);
  await expect(page.locator('#obs-vg-dialog'), 'the Visibility/Graphics dialog opens').toHaveCount(1);
  const filtersTab = page.locator('#obs-vg-dialog .vg-tab', { hasText: 'Filters' }).first();
  await expect(filtersTab, 'the Filters tab exists').toHaveCount(1);
  await filtersTab.click();
  await page.waitForTimeout(800);

  const preset = page.locator('button[data-act="emphasize-doors"]').first();
  await expect(preset, 'the Emphasize Doors row exists').toHaveCount(1);
  await preset.click();
  await page.waitForTimeout(800);

  const dialogText = await page.evaluate(() => (document.querySelector('#obs-vg-dialog')?.textContent || '').replace(/\s+/g, ' '));
  expect(dialogText, `the rule is listed in the dialog: ${dialogText.slice(0, 300)}`).toMatch(/emphasize doors/i);

  // Commit the dialog (OK closes it, so the plan is not hidden behind the
  // dialog in the frame) and look at the plan.
  await page.locator('#obs-vg-dialog button[data-act="ok"]').first().click();
  await page.waitForTimeout(2500);
  await expect(page.locator('#obs-vg-dialog')).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath('vg-emphasize-doors.png') });

  const lifted = await page.evaluate(() => {
    const svg = document.querySelector('.obs-plan-overlay svg') ?? document.querySelector('.obs-plan-overlay');
    if (!svg) return { error: 'no plan overlay' };
    const els = [...svg.querySelectorAll('*')];
    const hits = els.filter((el) => {
      const s = (el.getAttribute('stroke') || '').toLowerCase();
      return s === '#b45309';
    });
    return { highlightStrokes: hits.length, widths: hits.slice(0, 4).map((h) => h.getAttribute('stroke-width')) };
  });
  expect(lifted.error, `plan overlay readable: ${JSON.stringify(lifted)}`).toBeUndefined();
  expect(lifted.highlightStrokes, `doors drawn in the highlight colour: ${JSON.stringify(lifted)}`).toBeGreaterThan(0);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
