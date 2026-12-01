import { test, expect, type Page } from '@playwright/test';

// Real-browser proof that a command toast follows the project length unit:
// the BIM Command Center "Zoom Extents" button says "span 28 ft"-style text in an imperial project, and keeps metres in a metric one.
// Run: npx playwright test tests/e2e/units-toast.spec.ts --project=chromium

async function enterAuthoring(page: Page): Promise<void> {
  await page.goto('/');
  const card = page.locator('.obs-workspace-card[data-workspace="authoring"]');
  await expect(card).toBeVisible({ timeout: 90000 });
  await card.click();
  await expect(page.locator('.obs-home.is-open')).toHaveCount(0, { timeout: 15000 });
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 90000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.features?.authoring?.createElementByType), { timeout: 30000 }).toBe(true);
}

async function zoomExtentsToast(page: Page): Promise<string> {
  await page.evaluate(() => {
    (window as any).__toastLog = [];
    if (!(window as any).__toastHooked) {
      (window as any).__toastHooked = true;
      window.addEventListener('obs-toast', (e: any) => (window as any).__toastLog.push(String(e.detail?.message ?? '')));
    }
  });
  // Real UI: the BIM Command Center panel's "Zoom Extents" button (the palette has no such entry).
  await page.evaluate(() => (window as any).__OBS_CTX__.features.bimToolbox.open());
  const btn = page.locator('#obs-bim-toolbox').getByRole('button', { name: 'Zoom Extents', exact: true });
  await expect(btn).toBeVisible({ timeout: 15000 });
  await btn.click();
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.features?.authoring?.createElementByType), { timeout: 30000 }).toBe(true);
}

async function zoomExtentsToast(page: Page): Promise<string> {
  await page.evaluate(() => {
    (window as any).__toastLog = [];
    if (!(window as any).__toastHooked) {
      (window as any).__toastHooked = true;
      window.addEventListener('obs-toast', (e: any) => (window as any).__toastLog.push(String(e.detail?.message ?? '')));
    }
  });
  await openPaletteWith(page, 'Zoom extents');
  const palette = page.locator('#obs-command-palette');
  const row = palette.getByText('3D: Zoom extents', { exact: false }).first();
  await expect(row).toBeVisible({ timeout: 10000 });
  await row.click();
  await expect.poll(() => page.evaluate(() => ((window as any).__toastLog as string[]).find((m) => /Zoom extents/.test(m)) ?? ''), { timeout: 15000 }).not.toBe('');
  return page.evaluate(() => ((window as any).__toastLog as string[]).find((m) => /Zoom extents/.test(m)) as string);
}

test('Zoom extents toast shows feet in an imperial project and metres in a metric one', async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await enterAuthoring(page);
  const id = await page.evaluate(() => (window as any).__OBS_CTX__.features.authoring.createElementByType('wall', { start: [0, 0], end: [8, 0], elevation: 0, endElevation: 0 }));
  expect(id, 'a wall is needed so Zoom extents has geometry').toBeTruthy();

  await page.evaluate(() => (window as any).__OBS_CTX__.features.units.setSystem('imperial-ft'));
  const imperial = await zoomExtentsToast(page);
  expect(imperial, 'imperial toast must carry feet: ' + imperial).toMatch(/ft|'/);
  expect(imperial, 'imperial toast must not end in a metre figure: ' + imperial).not.toMatch(/\d\s?m$/);

  await page.evaluate(() => (window as any).__OBS_CTX__.features.units.setSystem('metric-m'));
  const metric = await zoomExtentsToast(page);
  expect(metric, 'metric toast keeps metres: ' + metric).toMatch(/\d\s?m$/);

  expect(errors.filter((e) => !/ResizeObserver/.test(e)), 'no page errors').toEqual([]);
});
