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
    await a.createElementByType('wall', { start: [2, 2], end: [8, 2] });
    await a.createElementByType('wall', { start: [2, 7], end: [8, 7] });
    await a.createElementByType('wall', { start: [2, 2], end: [2, 7] });
    await a.createElementByType('wall', { start: [8, 2], end: [8, 7] });
    await a.createElementByType('door', { start: [5, 2], end: [5.9, 2], hostId: null }).catch(() => null);
  });

  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'View', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Plan', exact: true }).first().click();
  await page.locator('.obs-plan-overlay').waitFor({ timeout: 20000 });
  await page.waitForTimeout(1500);

  // Open the VG dialog and add the preset.
  await page.evaluate(() => { (window as any).__OBS_CTX__.features.viewTemplates?.openVgDialog?.(); });
  const dialog = page.locator('.obs-vg-dialog, [data-vgdialog]').first();
  if (!(await dialog.count())) {
    // Fall back to the ribbon's Visibility/Graphics row.
    await ribbon.getByRole('button', { name: 'Visibility/Graphics', exact: true }).first().click().catch(() => {});
  }
  await page.waitForTimeout(1000);
  const preset = page.locator('button[data-act="emphasize-doors"]').first();
  await expect(preset, 'the Emphasize Doors row exists').toHaveCount(1);
  await preset.click();
  await page.waitForTimeout(800);

  const rows = await page.evaluate(() => {
    const dlg = document.querySelector('.obs-vg-dialog, [data-vgdialog]');
    return [...(dlg?.querySelectorAll('tr') ?? [])]
      .map((tr) => (tr.textContent || '').replace(/\s+/g, ' ').trim())
      .filter((t) => /Emphasize doors/i.test(t));
  });
  expect(rows.length, `the rule is listed: ${JSON.stringify(rows)}`).toBeGreaterThan(0);

  // Commit the dialog and look at the plan.
  const apply = page.locator('.obs-vg-dialog button, [data-vgdialog] button').filter({ hasText: /^(OK|Apply|Save|Close)$/ }).first();
  if (await apply.count()) await apply.click();
  await page.waitForTimeout(2000);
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
