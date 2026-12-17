import { test, expect } from '@playwright/test';

/**
 * The ribbon's Assign Keynote dialog, which is the path a user clicks first.
 *
 * Proven here: with the plan already open, selecting a wall and assigning a
 * keynote through the ribbon dialog draws the tag without reopening the plan,
 * and the toast no longer claims tags are not drawn. Before this the assignment
 * was recorded and nothing reached the canvas: the plan only repainted on its
 * own events, so a store change from outside the canvas never showed.
 */
test('the ribbon Assign Keynote dialog draws the tag on the open plan', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || '')));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('.obs-workspace-card[data-workspace="authoring"]').click();
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features?.authoring, null, { timeout: 90000 });
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features?.keynotes, null, { timeout: 90000 });

  const wallId = await page.evaluate(async () => {
    const a = (window as any).__OBS_CTX__.features.authoring;
    await a.createElementByType('wall', { start: [2, 2], end: [8, 2] });
    await a.createElementByType('wall', { start: [2, 7], end: [8, 7] });
    const id = await a.createElementByType('wall', { start: [2, 2], end: [2, 7] });
    await a.createElementByType('wall', { start: [8, 2], end: [8, 7] });
    (window as any).__OBS_CTX__.features.keynotes.loadFile('05 10 00.A\tStructural Steel\n');
    return String(id);
  });

  // Open the plan FIRST: the assignment then arrives while the canvas is up,
  // which is the case that drew nothing.
  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'View', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Plan', exact: true }).first().click();
  await page.locator('.obs-plan-overlay').waitFor({ timeout: 20000 });
  await page.waitForTimeout(1500);

  await page.evaluate((id) => (window as any).__OBS_CTX__.features.authoring.setSelectedIds([id]), wallId);

  // The Keynotes group lives on the ribbon's Annotate tab.
  await ribbon.getByRole('button', { name: 'Annotate', exact: true }).first().click();
  await page.waitForTimeout(500);
  const assign = ribbon.getByRole('button', { name: 'Assign Keynote', exact: true }).first();
  await expect(assign, 'the ribbon carries the Assign Keynote button').toHaveCount(1);
  await assign.click();

  const field = page.locator('.obs-form-modal input:visible, [role=dialog] input:visible').first();
  await field.waitFor({ timeout: 20000 });
  await field.fill('05 10 00.A');
  await field.press('Enter');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: testInfo.outputPath('ribbon-assign.png') });

  const drawn = await page.evaluate(() => {
    const svg = document.querySelector('.obs-plan-overlay svg');
    const a = (window as any).__OBS_CTX__.features.keynotes.getAssignments(null);
    const toast = [...document.querySelectorAll('[class*=toast]')].map((t) => (t.textContent || '').trim()).filter(Boolean);
    return {
      assignments: a.length,
      code: a[0]?.code,
      tags: svg ? svg.querySelectorAll('[data-obs-keynote-tag]').length : 0,
      labels: [...(svg ? svg.querySelectorAll('[data-obs-keynote-label]') : [])].map((n) => (n.textContent || '').trim()),
      toast: toast.slice(-1)[0] ?? '',
    };
  });
  expect(drawn.assignments, `the dialog records the keynote: ${JSON.stringify(drawn)}`).toBe(1);
  expect(drawn.code, 'the recorded keynote is the one typed').toBe('05 10 00.A');
  expect(drawn.tags, `the tag draws on the open plan: ${JSON.stringify(drawn)}`).toBe(1);
  expect(drawn.labels, `the bubble carries tag 1: ${JSON.stringify(drawn)}`).toEqual(['1']);
  expect(drawn.toast.toLowerCase(), `the toast does not disown the tag: ${drawn.toast}`).not.toContain('not drawn');

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
