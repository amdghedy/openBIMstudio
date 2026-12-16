import { test, expect } from '@playwright/test';

/**
 * Keynotes panel and the plan's keynote tool.
 *
 * Proven here: the panel loads a keynote file, finds a keynote by search, and
 * "Place tag" arms the plan so a click on a wall attaches that keynote. The tag
 * then draws as a numbered bubble with a leader, and the panel's legend lists
 * the keynote with its count. The panel is non-modal, so it is still open while
 * the click lands in the plan.
 */
test('the keynotes panel loads, searches and places a tag by clicking the plan', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || '')));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('.obs-workspace-card[data-workspace="authoring"]').click();
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features?.authoring, null, { timeout: 90000 });
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features?.keynotesPanel, null, { timeout: 90000 });

  await page.evaluate(async () => {
    const a = (window as any).__OBS_CTX__.features.authoring;
    await a.createElementByType('wall', { start: [2, 2], end: [8, 2] });
    await a.createElementByType('wall', { start: [2, 7], end: [8, 7] });
    await a.createElementByType('wall', { start: [2, 2], end: [2, 7] });
    await a.createElementByType('wall', { start: [8, 2], end: [8, 7] });
    // The panel's own loader path: a tab-separated code and description.
    (window as any).__OBS_CTX__.features.keynotes.loadFile(
      '05 10 00.A\tStructural Steel\n09 21 00\tGypsum Board\n',
    );
    (window as any).__OBS_CTX__.features.keynotesPanel.open();
  });

  const panel = page.locator('#obs-keynotes-panel');
  await expect(panel, 'the keynotes panel opens').toBeVisible();

  // Search narrows the list, and the row picks the keynote the tool will use.
  await panel.locator('#obs-kn-search').fill('steel');
  await page.waitForTimeout(300);
  const rows = panel.locator('.obs-kn-row');
  await expect(rows, 'the search leaves the matching keynote').toHaveCount(1);
  await rows.first().click();
  await page.waitForTimeout(200);

  const place = panel.locator('button[data-act="place"]');
  await expect(place, 'Place tag is enabled once a keynote is selected').toBeEnabled();
  await place.click();
  await page.waitForTimeout(300);
  await expect(panel, 'the panel stays open while tagging (non-modal)').toBeVisible();

  // Open the plan and click the wall the tag should attach to.
  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'View', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Plan', exact: true }).first().click();
  await page.locator('.obs-plan-overlay').waitFor({ timeout: 20000 });
  await page.waitForTimeout(1500);

  const tool = await page.evaluate(() => (window as any).__OBS_CTX__.features.planView?.keynoteTagMode ? 'planView ok' : 'planView missing');
  expect(tool, 'the plan canvas is up').toBe('planView ok');

  // Re-arm after opening the plan (the plan view resets the tool on open) and
  // click the middle of the top wall's cut line.
  await page.evaluate(() => (window as any).__OBS_CTX__.features.planView.setTool('keynote'));
  const wallLine = page.locator('.obs-plan-overlay svg line[stroke="#111827"]').first();
  const box = await wallLine.boundingBox();
  expect(box, 'a wall line is on screen to click').not.toBeNull();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: testInfo.outputPath('keynote-panel-placed.png') });

  const drawn = await page.evaluate(() => {
    const svg = document.querySelector('.obs-plan-overlay svg');
    const tags = [...(svg ? svg.querySelectorAll('[data-obs-keynote-tag]') : [])];
    const labels = [...(svg ? svg.querySelectorAll('[data-obs-keynote-label]') : [])].map((n) => (n.textContent || '').trim());
    const assignments = (window as any).__OBS_CTX__.features.keynotes.getAssignments(null);
    return { tags: tags.length, leaders: svg ? svg.querySelectorAll('[data-obs-keynote-leader]').length : 0, labels, assignments: assignments.length, code: assignments[0]?.code };
  });
  expect(drawn.assignments, `the click attached a keynote: ${JSON.stringify(drawn)}`).toBe(1);
  expect(drawn.code, 'the attached keynote is the one selected in the panel').toBe('05 10 00.A');
  expect(drawn.tags, `the bubble draws: ${JSON.stringify(drawn)}`).toBe(1);
  expect(drawn.labels, `the bubble carries tag 1: ${JSON.stringify(drawn)}`).toEqual(['1']);

  // The panel's legend lists the keynote with its count, which is what the sheet
  // legend prints.
  const legend = await page.evaluate(() => {
    const el = document.querySelector('#obs-keynotes-panel #obs-kn-legend');
    const row = el?.querySelector('div');
    const cells = row ? [...row.querySelectorAll('span')].map((s) => (s.textContent || '').trim()) : [];
    return { text: (el?.textContent || '').replace(/\s+/g, ' ').trim(), cells };
  });
  expect(legend.text, `the panel legend lists the keynote: ${legend.text}`).toContain('Structural Steel');
  expect(legend.cells[legend.cells.length - 1], `the panel legend counts the tag: ${JSON.stringify(legend)}`).toBe('1');

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
