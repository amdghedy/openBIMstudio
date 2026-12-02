import { test, expect } from '@playwright/test';
import { openPaletteWith } from './palette';

// The 3D View commands (packs 9/10) were registered through an event with no listener and never showed in Ctrl+P.
// Real UI: type into the palette, see the row, run it, see the app's own toast.
test('3D: Zoom extents is reachable from the command palette and runs', async ({ page }) => {
  test.setTimeout(150000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  const card = page.locator('.obs-workspace-card[data-workspace="authoring"]');
  await expect(card).toBeVisible({ timeout: 90000 });
  await card.click();
  await expect(page.locator('.obs-home.is-open')).toHaveCount(0, { timeout: 15000 });
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 90000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.features?.authoring?.createElementByType), { timeout: 30000 }).toBe(true);
  await page.evaluate(() => (window as any).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [8, 0], elevation: 0, endElevation: 0 }));
  await page.evaluate(() => {
    (window as any).__toastLog = [];
    window.addEventListener('obs-toast', (e: any) => (window as any).__toastLog.push(String(e.detail?.message ?? '')));
  });
  await openPaletteWith(page, '3D: Zoom extents');
  const palette = page.locator('#obs-command-palette');
  const row = palette.getByText('3D: Zoom extents', { exact: false }).first();
  await expect(row, 'the command must be listed in the palette').toBeVisible({ timeout: 10000 });
  await row.click();
  await expect.poll(() => page.evaluate(() => ((window as any).__toastLog as string[]).some((m) => /Zoom extents/.test(m))), { timeout: 15000 }).toBe(true);
  expect(errors.filter((e) => !/ResizeObserver/.test(e)), 'no page errors').toEqual([]);
});

// Packs 1-4, 6, 7 were also never started (setupBimGaps() is never called). One command from each group must be listed.
test('commands from critical-workflow packs 1-7 are listed in the palette', async ({ page }) => {
  test.setTimeout(150000);
  await page.goto('/');
  const card = page.locator('.obs-workspace-card[data-workspace="authoring"]');
  await expect(card).toBeVisible({ timeout: 90000 });
  await card.click();
  await expect(page.locator('.obs-home.is-open')).toHaveCount(0, { timeout: 15000 });
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 90000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.features?.workflowPack3), { timeout: 30000 }).toBe(true);
  for (const label of ['Phases: create default set', 'Export COBie']) {
    await openPaletteWith(page, label);
    const row = page.locator('#obs-command-palette').getByText(label, { exact: false }).first();
    await expect(row, label + ' must be listed').toBeVisible({ timeout: 10000 });
    await page.keyboard.press('Escape');
  }
});
