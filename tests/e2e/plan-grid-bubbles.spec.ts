import { expect, test } from '@playwright/test';
import { enterWorkspaceFromLanding } from './entry';
import { openPaletteWith } from './palette';

/**
 * Grid bubbles: show/hide — a grid head is a label on the drawing, not a thing
 * in the building.
 *
 * Batch 0c removed the old "Grid bubbles: ensure all" row because it added
 * records nothing drew. The replacement draws one labelled bubble at each end
 * of every grid on the plan, from the grid element's own label, and the row is
 * the show/hide flag the drawing reads.
 *
 * Proven here on the production bundle:
 *  1. two grids produce four bubbles (both ends of each line), each with the
 *     grid's label inside it, on the plan canvas;
 *  2. the palette row hides them — every ring goes, and the toast reports the
 *     count — and running it again brings them back;
 *  3. the bubbles are annotation: the element count in the model is unchanged
 *     by drawing them.
 *
 * Not asserted here yet: the Views panel and sheet pixels. The same ring and
 * label are emitted as annotation entities by src/modules/views/generators/
 * plan.ts (pinned by tests/grid-bubbles.test.ts), but that panel's plan view
 * hides the VG "Grids" category by default, so it draws no grid label at all
 * today - a separate gap that has to close before its pixels can prove this.
 *
 * Screenshots land in ../e2e-art/ (next to the work copy, not /tmp: this VM's
 * /tmp is a small tmpfs).
 */

const GRID_FILL = '#a04a4a';
const ART = '../e2e-art';

/** Rings and labels of the grid heads currently drawn on the plan. */
async function gridHeads(page: import('@playwright/test').Page) {
  return page.evaluate((fill) => {
    const svg = document.querySelector('.obs-plan-overlay svg');
    if (!svg) return { rings: 0, labels: [] as string[] };
    const rings = [...svg.querySelectorAll('circle')].filter((c) => c.getAttribute('stroke') === fill).length;
    const labels = [...svg.querySelectorAll('text')]
      .filter((t) => t.getAttribute('fill') === fill)
      .map((t) => (t.textContent || '').trim());
    return { rings, labels };
  }, GRID_FILL);
}

test('grid bubbles: a labelled bubble at each grid end, and a show/hide row that reaches the drawing', async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));

  await page.goto('/');
  await enterWorkspaceFromLanding(page, '.obs-workspace-card[data-workspace="authoring"]');
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features?.authoring, null, { timeout: 60000 });

  // Two grids crossing at the origin, and one wall so the plan has bounds.
  await page.evaluate(async () => {
    const a = (window as any).__OBS_CTX__.features.authoring;
    a.setGrids([
      { id: 'g-a', label: 'A', start: [0, -2], end: [0, 10] },
      { id: 'g-1', label: '1', start: [-2, 0], end: [12, 0] },
    ]);
    await a.createElementByType('wall', { start: [2, 2], end: [8, 2] });
  });

  const elementCount = await page.evaluate(() => (window as any).__OBS_CTX__.features.authoring.getElements().length);
  expect(elementCount, 'the fixture wall was not created').toBeGreaterThan(0);

  // Open the plan view.
  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'View', exact: true }).click();
  // Two ribbon rows carry a "Plan" button (the View tab and the visible
  // docked strip); the first is the one that opens the plan canvas.
  await ribbon.getByRole('button', { name: 'Plan', exact: true }).first().click();
  await expect(page.locator('.obs-plan-overlay')).toBeVisible({ timeout: 15000 });
  await page.waitForFunction(
    () => document.querySelectorAll('.obs-plan-overlay svg *').length > 10,
    null, { timeout: 60000 },
  );
  await page.waitForFunction(() => {
    const text = [...document.querySelectorAll('.obs-plan-overlay div')]
      .find((el) => el.textContent === 'Generating plan…');
    return !text || getComputedStyle(text.parentElement as Element).display === 'none';
  }, null, { timeout: 60000 });

  // 1. A bubble at both ends of both grids, each carrying the grid's label.
  await expect.poll(async () => (await gridHeads(page)).rings, { timeout: 20000 })
    .toBe(4);
  const heads = await gridHeads(page);
  expect(heads.labels.sort(), `grid labels drawn: ${JSON.stringify(heads.labels)}`)
    .toEqual(['1', '1', 'A', 'A']);

  // The bubbles are annotation: drawing them adds no element to the model.
  const afterCount = await page.evaluate(() => (window as any).__OBS_CTX__.features.authoring.getElements().length);
  expect(afterCount, 'grid bubbles entered the element count').toBe(elementCount);

  const art = ART;
  await page.locator('.obs-plan-overlay').screenshot({ path: `${art}/grid-bubbles-before.png` }).catch(() => {});

  // 2. The palette row hides every bubble.
  await page.evaluate(() => {
    (window as any).__toasts = [];
    window.addEventListener('obs-toast', (e: any) => (window as any).__toasts.push(String(e.detail?.message ?? '')));
  });
  await openPaletteWith(page, 'Grid bubbles: show/hide');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await gridHeads(page)).rings, { timeout: 30000 }).toBe(0);
  const hiddenToast = await page.evaluate(() => ((window as any).__toasts as string[]).slice(-1)[0] ?? '');
  expect(hiddenToast).toContain('Grid bubbles: hidden');
  await page.locator('.obs-plan-overlay').screenshot({ path: `${art}/grid-bubbles-hidden.png` }).catch(() => {});

  // 3. And brings them back.
  await openPaletteWith(page, 'Grid bubbles: show/hide');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await gridHeads(page)).rings, { timeout: 30000 }).toBe(4);
  const shownToast = await page.evaluate(() => ((window as any).__toasts as string[]).slice(-1)[0] ?? '');
  expect(shownToast).toContain('Grid bubbles: 4 shown');

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
