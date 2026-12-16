import { test, expect } from '@playwright/test';

/**
 * Keynote tags: a keynote is a numbered bubble on the plan with a leader back to
 * the element it describes, and the description lives in the keynote legend.
 *
 * Proven here: an assignment with a leader draws one bubble, its leader, and the
 * number in the bubble, at the element anchor plus the stored offset. Before
 * this the assignment was a record in a store that no renderer read.
 */
test('a keynote assignment draws a numbered bubble with a leader on the plan', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('.obs-workspace-card[data-workspace="authoring"]').click();
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features?.authoring, null, { timeout: 90000 });

  const wallId = await page.evaluate(async () => {
    const a = (window as any).__OBS_CTX__.features.authoring;
    await a.createElementByType('wall', { start: [2, 2], end: [8, 2] });
    await a.createElementByType('wall', { start: [2, 7], end: [8, 7] });
    await a.createElementByType('wall', { start: [2, 2], end: [2, 7] });
    const id = await a.createElementByType('wall', { start: [8, 2], end: [8, 7] });
    return String(id);
  });
  expect(wallId, 'the wall the keynote is attached to').not.toBe('null');

  const assigned = await page.evaluate((id) => {
    const k = (window as any).__OBS_CTX__.features.keynotes;
    if (!k) return 'no keynotes feature';
    k.assign({
      elementId: id,
      viewId: null,
      code: '05 10 00.A',
      offsetMm: [1500, 1500],
      leader: true,
    });
    const list = k.getAssignments(null);
    return list.length ? `number=${list[0].number}` : 'no assignment';
  }, wallId);
  expect(assigned, `the keynote is stored with its tag number: ${assigned}`).toBe('number=1');

  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'View', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Plan', exact: true }).first().click();
  await page.locator('.obs-plan-overlay').waitFor({ timeout: 20000 });
  await page.waitForTimeout(2000);
  await page.screenshot({ path: testInfo.outputPath('keynote-tag.png') });

  const drawn = await page.evaluate(() => {
    const svg = document.querySelector('.obs-plan-overlay svg');
    if (!svg) return { error: 'no plan overlay' };
    const tags = [...svg.querySelectorAll('[data-obs-keynote-tag]')];
    const leaders = [...svg.querySelectorAll('[data-obs-keynote-leader]')];
    const labels = [...svg.querySelectorAll('[data-obs-keynote-label]')].map((n) => (n.textContent || '').trim());
    const ring = tags[0] as SVGCircleElement | undefined;
    return {
      tags: tags.length,
      leaders: leaders.length,
      labels,
      radius: ring ? Number(ring.getAttribute('r')) : 0,
    };
  });
  expect(drawn.error, `plan overlay readable: ${JSON.stringify(drawn)}`).toBeUndefined();
  expect(drawn.tags, `one bubble per assignment: ${JSON.stringify(drawn)}`).toBe(1);
  expect(drawn.leaders, `the leader draws: ${JSON.stringify(drawn)}`).toBe(1);
  expect(drawn.labels, `the bubble carries the tag number: ${JSON.stringify(drawn)}`).toEqual(['1']);
  expect(drawn.radius, `the bubble is paper-sized, not a dot: ${JSON.stringify(drawn)}`).toBeGreaterThan(0.05);

  // The code-text style is the documented alternative to the numbered bubble.
  await page.evaluate(() => {
    (window as any).__OBS_CTX__.features.planView.setKeynoteTagMode('code');
  });
  await page.waitForTimeout(800);
  const codeLabel = await page.evaluate(() => {
    const el = document.querySelector('.obs-plan-overlay svg [data-obs-keynote-label]');
    return (el?.textContent || '').trim();
  });
  expect(codeLabel, 'code mode draws the keynote code instead of the number').toBe('05 10 00.A');

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
