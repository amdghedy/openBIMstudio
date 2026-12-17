import { test, expect } from '@playwright/test';

/**
 * Place tag: the panel says what the next step is, and an armed keynote
 * survives opening the plan.
 *
 * The verifier's finding: with no keynote file loaded the Place tag button was
 * disabled and swallowed the click, and a keynote armed before the plan opened
 * was lost when the plan opened, so the next wall click only selected the wall.
 */
test('Place tag answers a missing precondition, then arms the plan across opening it', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || '')));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('.obs-workspace-card[data-workspace="authoring"]').click();
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features, null, { timeout: 90000 });
  await page.evaluate(() => {
    (window as any).__toasts = [];
    window.addEventListener('obs-toast', (e) => (window as any).__toasts.push((e as CustomEvent).detail));
  });

  // A room to tag: the plan draws these walls, and the tag attaches to one.
  await page.evaluate(async () => {
    const a = (window as any).__OBS_CTX__.features.authoring;
    await a.createElementByType('wall', { start: [2, 2], end: [8, 2] });
    await a.createElementByType('wall', { start: [2, 7], end: [8, 7] });
    await a.createElementByType('wall', { start: [2, 2], end: [2, 7] });
    await a.createElementByType('wall', { start: [8, 2], end: [8, 7] });
  });
  await page.evaluate(() => (window as any).__OBS_CTX__.features.keynotesPanel.open());
  const panel = page.locator('#obs-keynotes-panel');
  await expect(panel, 'the keynotes panel opens').toBeVisible();

  // No keynote file yet: the click answers instead of doing nothing.
  await panel.locator('button[data-act="place"]').click();
  await page.waitForTimeout(400);
  const noFile = await page.evaluate(() => (window as any).__toasts.map((t: any) => t.message).join(' | '));
  expect(noFile, `the button answers a missing file: ${noFile}`).toContain('Load a keynote file first');
  await expect(panel, 'and the panel states the sequence').toContainText('Step 1: load a keynote file');

  // Load the file through the panel's own input, then pick a code.
  await panel.locator('#obs-kn-file').setInputFiles({
    name: 'keynotes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('05 10 00.A\tStructural Steel\n09 21 00\tGypsum Board\n', 'utf8'),
  });
  await page.waitForTimeout(700);
  await panel.locator('#obs-kn-search').fill('steel');
  await page.waitForTimeout(400);
  await panel.locator('.obs-kn-row').first().click();
  await page.waitForTimeout(300);
  await expect(panel.locator('button[data-act="place"]'), 'Place tag names the code it will use').toContainText('05 10 00.A');

  // Arm the plan BEFORE opening it, then open it without re-arming.
  await panel.locator('button[data-act="place"]').click();
  await page.waitForTimeout(400);
  const armed = await page.evaluate(() => (window as any).__toasts.map((t: any) => t.message).join(' | '));
  expect(armed, `the arm is confirmed: ${armed}`).toContain('Click an element to attach keynote 05 10 00.A');

  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'View', exact: true }).click();
  await ribbon.getByRole('button', { name: 'Plan', exact: true }).first().click();
  await page.locator('.obs-plan-overlay').waitFor({ timeout: 20000 });
  await page.waitForTimeout(3000);

  const wallLine = page.locator('.obs-plan-overlay svg line[stroke="#111827"]').first();
  const box = await wallLine.boundingBox();
  expect(box, 'a wall line is on screen to click').not.toBeNull();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: testInfo.outputPath('keynotes-place-tag.png') });

  const drawn = await page.evaluate(() => {
    const svg = document.querySelector('.obs-plan-overlay svg');
    const tags = [...(svg ? svg.querySelectorAll('[data-obs-keynote-tag]') : [])];
    const labels = [...(svg ? svg.querySelectorAll('[data-obs-keynote-label]') : [])].map((n) => (n.textContent || '').trim());
    const assignments = (window as any).__OBS_CTX__.features.keynotes.getAssignments(null);
    return { tags: tags.length, labels, assignments: assignments.length, code: assignments[0]?.code };
  });
  expect(drawn.assignments, `the click after opening the plan attached the armed keynote: ${JSON.stringify(drawn)}`).toBe(1);
  expect(drawn.code, 'and it is the code the panel named').toBe('05 10 00.A');
  expect(drawn.tags, `the bubble draws: ${JSON.stringify(drawn)}`).toBe(1);
  expect(drawn.labels, `the bubble carries tag 1: ${JSON.stringify(drawn)}`).toEqual(['1']);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
