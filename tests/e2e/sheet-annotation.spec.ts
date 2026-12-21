import { expect, test } from '@playwright/test';

/**
 * A composed sheet carries the annotation layer's two halves.
 *
 * The plan generator puts grid bubble rings, bubble labels and matchlines on
 * the scene's annotation layer; buildAnnotationLayer puts dimensions, tags and
 * notes on the same layer. Every sheet composer used to assign the second over
 * the first, so a published sheet showed the walls, the grid lines, the scale
 * bar and the titleblock, and nothing else: no bubbles, no matchline. The
 * bubbles had been missing since #817 and nothing noticed, because no test ever
 * composed a sheet with a bubble on it.
 *
 * This asserts the COMPOSED SHEET, not the scene: it builds a plan with two
 * grids and a matchline, places a plan viewport on a sheet, exports that sheet
 * as SVG, and reads the exported file.
 */

const BUBBLE_COLOR = '#a04a4a';
const MATCHLINE_COLOR = '#7c2d12';

test('a sheet exported from a plan with grids and a matchline carries both', async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));

  await page.goto('/');
  await page.waitForFunction(() => document.documentElement.dataset.obsHome === 'ready', null, { timeout: 60000 });
  const card = page.locator('.obs-workspace-card[data-workspace="authoring"]');
  await card.waitFor({ state: 'visible', timeout: 60000 });
  await card.click();
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features, null, { timeout: 60000 });

  // Two walls, two grids with bubbles, and ML-1.
  await page.evaluate(async () => {
    const a = (window as any).__OBS_CTX__.features.authoring;
    await a.createElementByType('wall', { start: [0, 0], end: [10, 0] });
    await a.createElementByType('wall', { start: [0, 6], end: [10, 6] });
    a.setGrids([
      { id: 'g-a', label: 'A', start: [0, -2], end: [0, 10] },
      { id: 'g-1', label: '1', start: [-2, 0], end: [12, 0] },
    ]);
  });

  // The plan has to be open for the matchline to be placed and drawn.
  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'View', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Plan', exact: true }).first().click();
  await page.waitForFunction(() => document.querySelectorAll('.obs-plan-overlay svg *').length > 10, null, { timeout: 60000 });

  await page.keyboard.press('Control+p');
  const palette = page.locator('#obs-command-palette input');
  await palette.waitFor({ state: 'visible', timeout: 20000 });
  await palette.fill('Matchline: create ML-1');
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1500);
  if (await palette.isVisible().catch(() => false)) await page.keyboard.press('Escape');

  // The plan draws both: bubbles at the grid ends and the matchline with A/B.
  const onPlan = await page.evaluate((colors) => {
    const svg = document.querySelector('.obs-plan-overlay svg');
    if (!svg) return null;
    const texts = [...svg.querySelectorAll('text')].map((t) => (t.textContent || '').trim());
    return {
      bubbles: [...svg.querySelectorAll('circle')].filter((c) => c.getAttribute('stroke') === colors.bubble).length,
      matchline: [...svg.querySelectorAll('polyline')].filter((p) => p.getAttribute('stroke') === colors.matchline).length,
      labels: texts.filter((t) => /^[AB1]$/.test(t)),
    };
  }, { bubble: BUBBLE_COLOR, matchline: MATCHLINE_COLOR });
  expect(onPlan, 'the plan overlay is not there').not.toBeNull();
  expect(onPlan!.bubbles, 'the plan draws no grid bubbles').toBeGreaterThan(0);
  expect(onPlan!.matchline, 'the plan draws no matchline').toBe(1);

  // A sheet with a plan viewport, exported as SVG.
  await ribbon.getByRole('button', { name: 'Output', exact: true }).click();
  await page.waitForTimeout(300);
  await ribbon.locator('button[aria-label="Sheets"]').first().click();
  await page.waitForTimeout(800);
  await page.locator('[data-act="new"]').first().click();
  await page.waitForTimeout(800);
  await page.locator('[data-act="add-vp"]').first().click();
  await page.waitForTimeout(800);
  // The placed viewport's caption on the live sheet states its scale.
  await expect(page.locator('#obs-sheets-2d-panel svg').first()).toContainText('1:100');

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60000 }),
    page.locator('[data-act="export"]').first().click(),
  ]);
  const file = test.info().outputPath('sheet.svg');
  await download.saveAs(file);
  const fs = await import('node:fs');
  const svg = fs.readFileSync(file, 'utf8');

  // The composed sheet carries the generator's half of the annotation layer.
  const circles = (svg.match(new RegExp(`stroke="${BUBBLE_COLOR}"`, 'g')) || []).length;
  expect(circles, 'the exported sheet has no grid bubble rings').toBeGreaterThan(0);
  const matchlines = (svg.match(new RegExp(`stroke="${MATCHLINE_COLOR}"`, 'g')) || []).length;
  expect(matchlines, 'the exported sheet has no matchline').toBeGreaterThan(0);
  for (const label of ['A', 'B', '1']) {
    expect(svg, `the exported sheet has no "${label}" label`).toContain(`>${label}<`);
  }
  // And the model and the furniture are still there, so this is a sheet and not
  // a pile of annotations.
  // The caption is `<view name> · 1:<scale>`. It used to be pinned to the
  // literal "Plan View", the name the plan view had before plans were named
  // after their level, so the assertion failed on a caption that was there.
  expect(svg, 'the sheet lost its viewport caption').toContain('· 1:100');
  expect(svg, 'the sheet lost its scale bar or titleblock').toMatch(/A-001|Sheet 1/);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
