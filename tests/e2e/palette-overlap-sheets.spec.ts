// The floating CAD Tools palette must not sit on top of a docked panel.
//
// Live sweep 2026-12-08: with the Sheets panel open, the palette covered the
// right-hand part of the sheet list, so rows under it could not be clicked.
// The palette is a fixed overlay on the same right edge the docked panels use.
//
// Proves, through the real UI only, in both orders:
//  1. Palette after the panel: the two rectangles do not overlap, and a click
//     at the right edge of the Sheets panel does not land on the palette.
//  2. Panel after the palette: same, once the panel opens under it.
import { test, expect, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  // The 3D boot kicks off asset loads; do not wait on them here.
  await page.locator('#obs-hero-3d').click({ timeout: 60000, noWaitAfter: true });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__), { timeout: 30000 }).toBe(true);
}

async function openSheets(page: Page): Promise<void> {
  // Output -> New Sheet: the ribbon path a person takes to the sheets panel.
  await page.getByRole('button', { name: 'Output', exact: true }).first().click();
  await page.locator('.obs-ribbon button').filter({ hasText: 'New Sheet' }).first().click();
  await expect(page.locator('.obs-sheets')).toBeVisible({ timeout: 30000 });
}

async function openCadPalette(page: Page): Promise<void> {
  // The CAD compatibility module boots in a later phase (critical-gaps-boot),
  // so wait for the feature to exist before using its shortcut.
  await expect
    .poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.features?.cad), { timeout: 40000 })
    .toBe(true);
  // Ctrl+Shift+D is the palette command's own shortcut (src/features/cad-compatibility.ts).
  await page.keyboard.press('Control+Shift+d');
  await expect(page.locator('#obs-cad-panel')).toBeVisible({ timeout: 15000 });
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const cad = document.getElementById('obs-cad-panel')!.getBoundingClientRect();
    // The Sheets panel is a body-level fixed side panel, not a dockable one.
    const dock = document.querySelector('.obs-sheets-panel') as HTMLElement;
    const sp = dock.getBoundingClientRect();
    const w = Math.min(cad.right, sp.right) - Math.max(cad.left, sp.left);
    const h = Math.min(cad.bottom, sp.bottom) - Math.max(cad.top, sp.top);
    const x = sp.right - 12;
    const y = sp.top + 60;
    const hit = document.elementFromPoint(x, y);
    return {
      overlapW: Math.round(w),
      overlapH: Math.round(h),
      hitInCad: !!(hit && hit.closest('#obs-cad-panel')),
      sheets: { left: Math.round(sp.left), right: Math.round(sp.right), top: Math.round(sp.top) },
      cad: { left: Math.round(cad.left), right: Math.round(cad.right), top: Math.round(cad.top) },
    };
  });
}

test('palette opens clear of an already-open Sheets panel', async ({ page }) => {
  test.setTimeout(180000);
  await boot(page);
  await openSheets(page);
  await openCadPalette(page);
  const m = await measure(page);
  expect(m.overlapW <= 0 || m.overlapH <= 0, JSON.stringify(m)).toBe(true);
  expect(m.hitInCad, JSON.stringify(m)).toBe(false);
});

test('palette moves clear when the Sheets panel opens under it', async ({ page }) => {
  test.setTimeout(180000);
  await boot(page);
  await openCadPalette(page);
  await openSheets(page);
  await expect
    .poll(async () => {
      const m = await measure(page);
      return m.overlapW <= 0 || m.overlapH <= 0;
    }, { timeout: 5000 })
    .toBe(true);
  const m = await measure(page);
  expect(m.hitInCad, JSON.stringify(m)).toBe(false);
});
