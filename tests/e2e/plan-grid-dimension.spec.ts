import { test, expect } from '@playwright/test';

/**
 * A dimension can be set out to the grids, which is how a real plan is set out.
 *
 * The plan's boundary pick used to skip grid segments outright, so dimensioning
 * to a grid was impossible. A grid line is now a boundary whose reference names
 * the grid by id, so the dimension follows the grid rather than a coordinate.
 * This drives the real path: two grids, DIMLINEAR from the plan command line,
 * two picks, a placement, and the measurement drawn between them.
 */
test('plan: a dimension measures grid to grid', async ({ page }) => {
  test.setTimeout(150000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  const card = page.locator('.obs-workspace-card[data-workspace="authoring"]');
  await card.waitFor({ state: 'visible', timeout: 60000 });
  await card.click();
  await expect.poll(() => page.evaluate(() => !!(window as any).__OBS_CTX__?.features), { timeout: 60000 }).toBe(true);

  await page.evaluate(async () => {
    const a = (window as any).__OBS_CTX__.features.authoring;
    await a.createElementByType('wall', { start: [0, 0], end: [10, 0] });
    a.setGrids([
      { id: 'g1', label: 'A', start: [0, -4], end: [0, 10] },
      { id: 'g2', label: 'B', start: [6, -4], end: [6, 10] },
    ]);
  });
  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'View', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Plan', exact: true }).first().click();
  await expect.poll(() => page.evaluate(() => document.querySelectorAll('.obs-plan-overlay svg line').length), { timeout: 60000 }).toBeGreaterThan(10);

  const map = await page.evaluate(() => {
    const lines = [...document.querySelectorAll('.obs-plan-overlay svg line')].map((el) => {
      const r = el.getBoundingClientRect();
      return { x1: el.getAttribute('x1'), y1: el.getAttribute('y1'), x2: el.getAttribute('x2'), cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) };
    });
    const vx = (w: number) => (lines.find((l) => l.x1 === l.x2 && Number(l.x1) === w) || {}).cx;
    const wallTop = (lines.find((l) => l.y1 === '-0.1275' && l.x1 === '0') || {}).cy;
    return { x0: vx(0)!, x6: vx(6)!, row: wallTop! - 80, place: wallTop! - 160 };
  });
  expect(map.x0, 'grid A is drawn').toBeGreaterThan(0);
  expect(map.x6, 'grid B is drawn').toBeGreaterThan(map.x0);

  const footer = () => page.evaluate(() => [...document.querySelectorAll('[data-status]')]
    .map((e) => (e.textContent || '').trim()).filter(Boolean).slice(-1).join(''));
  const cmd = page.locator('input[aria-label="Plan command line"]').first();
  await cmd.fill('DIMLINEAR');
  await cmd.press('Enter');
  await expect.poll(footer, { timeout: 10000 }).toContain('pick first model boundary');

  await page.mouse.click(map.x0, map.row);
  await expect.poll(footer, { timeout: 10000 }).toContain('pick second model boundary');
  await page.mouse.click(map.x6, map.row);
  await expect.poll(footer, { timeout: 10000 }).toContain('place the dimension line');
  await page.mouse.click(Math.round((map.x0 + map.x6) / 2), map.place);
  await expect.poll(footer, { timeout: 10000 }).toContain('Linear 6000');

  const texts = await page.evaluate(() => [...document.querySelectorAll('.obs-plan-overlay svg text')]
    .map((t) => (t.textContent || '').trim()).filter((t) => /^[\d.,]+\s*(m|mm|cm)?$/.test(t)));
  expect(texts, 'the 6 m between the two grids is drawn').toContain('6000');
  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
