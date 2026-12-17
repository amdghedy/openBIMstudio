import { test, expect } from '@playwright/test';

/**
 * Keynote legend: the table a numbered plan needs, scoped to the sheet it sits on.
 *
 * Proven here: with a keynote tagged in the model, the "Sheets: keynote legend"
 * command places a legend viewport on the sheet on screen, and that viewport
 * draws the table (title, header, the keynote's code and how many tags use it).
 * Before this the legend view kind existed in the views module and no generator
 * rendered it.
 */
test('the keynote legend command places a table on the sheet and lists the tag', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || '')));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('.obs-workspace-card[data-workspace="authoring"]').click();
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features?.authoring, null, { timeout: 90000 });

  const wallId = await page.evaluate(async () => {
    const a = (window as any).__OBS_CTX__.features.authoring;
    await a.createElementByType('wall', { start: [2, 2], end: [8, 2] });
    const id = await a.createElementByType('wall', { start: [2, 7], end: [8, 7] });
    return String(id);
  });
  await page.evaluate((id) => {
    (window as any).__OBS_CTX__.features.keynotes.assign({
      elementId: id, viewId: null, code: '05 10 00.A', offsetMm: [1200, 1200], leader: true,
    });
  }, wallId);

  const runCommand = async (text: string) => {
    await page.keyboard.press('Control+p');
    const pal = page.locator('#obs-command-palette');
    await pal.waitFor({ state: 'visible', timeout: 20000 });
    await pal.locator('input').fill('');
    await pal.locator('input').pressSequentially(text);
    await page.waitForTimeout(700);
    await pal.locator('input').press('Enter');
    await page.waitForTimeout(2500);
  };

  // A legend lists the keynotes of the sheet it sits on, so there has to be a
  // sheet on screen before the command can place one.
  await runCommand('sheets standard pack');
  await page.evaluate(() => { (window as any).__OBS_CTX__.features.sheets2dPanel?.open?.(); });
  await page.locator('#obs-sheets-2d-panel').waitFor({ state: 'visible', timeout: 25000 });
  await page.waitForTimeout(1500);

  await runCommand('sheets keynote legend');
  await page.waitForTimeout(3000);
  await page.screenshot({ path: testInfo.outputPath('keynote-legend.png') });

  const table = await page.evaluate(() => {
    const panel = document.querySelector('#obs-sheets-2d-panel');
    if (!panel) return { error: 'no sheets panel' };
    const nodes = [...panel.querySelectorAll('svg text')].map((n) => ({
      text: (n.textContent || '').trim(),
      y: Math.round(Number(n.getAttribute('y')) * 1000) / 1000,
    }));
    const texts = nodes.map((n) => n.text).filter(Boolean);
    const codeRows = nodes.filter((n) => /^\d\d \d\d \d\d/.test(n.text));
    // The table has to land inside the sheet, not off the edge of its viewport:
    // the scene used to keep the empty-scene default box, so the viewport framed
    // the wrong extent and only a corner of the table was on the sheet.
    const sheetSvg = panel.querySelector('svg');
    const sheetRect = sheetSvg ? sheetSvg.getBoundingClientRect() : null;
    const inside = sheetRect
      ? [...panel.querySelectorAll('svg text')]
          .filter((n) => ['Keynote Legend', 'No.', 'Keynote', 'Qty'].includes((n.textContent || '').trim()))
          .every((n) => {
            const r = n.getBoundingClientRect();
            return r.left >= sheetRect.left - 2 && r.right <= sheetRect.right + 2 &&
              r.top >= sheetRect.top - 2 && r.bottom <= sheetRect.bottom + 2;
          })
      : false;
    return {
      hasTitle: texts.includes('Keynote Legend'),
      headers: ['No.', 'Keynote', 'Qty'].every((h) => texts.includes(h)),
      hasCode: texts.includes('05 10 00.A'),
      hasCount: texts.includes('1'),
      // A legend prints at paper size, so its rows are distinct lines on the
      // sheet. Content-fitting the viewport scaled the table down and the rows
      // landed on one another, which no text-content check would have caught.
      rowYs: codeRows.map((n) => n.y),
      insideSheet: inside,
      scaleCaption: texts.find((t) => /^Keynote Legend · 1:/.test(t)) ?? '',
      sample: texts.slice(0, 14),
    };
  });
  expect(table.error, `sheets panel readable: ${JSON.stringify(table)}`).toBeUndefined();
  expect(table.hasTitle, `the legend table title draws: ${JSON.stringify(table)}`).toBe(true);
  expect(table.headers, `the table has its header row: ${JSON.stringify(table)}`).toBe(true);
  expect(table.hasCode, `the tagged keynote is listed: ${JSON.stringify(table)}`).toBe(true);
  expect(table.hasCount, `the count column carries the tag count: ${JSON.stringify(table)}`).toBe(true);
  expect(table.rowYs.length, `the legend lists its rows: ${JSON.stringify(table)}`).toBeGreaterThan(0);
  expect(new Set(table.rowYs).size, `each row sits on its own line: ${JSON.stringify(table)}`).toBe(table.rowYs.length);
  expect(table.scaleCaption, `the legend prints at paper scale: ${JSON.stringify(table)}`).toContain('1:1');
  expect(table.insideSheet, `the table sits inside the sheet: ${JSON.stringify(table)}`).toBe(true);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});

/**
 * The ribbon button named after the feature does the feature.
 *
 * "Keynote Legend" on the Annotate tab used to export a CSV ("Keynote legend
 * exported: 1 entries"), while the placement the button is named for was only
 * reachable from the palette row "Sheets: keynote legend". A control whose name
 * does not say what it does is the defect, not a missing feature: it now places
 * the legend and refuses with a reason when there is no sheet to place it on.
 * The CSV export stays in the Keynotes panel, on its own "Export CSV" control.
 */
test('the ribbon Keynote Legend button places the legend, and says why when there is no sheet', async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || '')));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('.obs-workspace-card[data-workspace="authoring"]').click();
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features?.authoring, null, { timeout: 90000 });
  await page.evaluate(() => {
    (window as any).__toasts = [];
    window.addEventListener('obs-toast', (e) => (window as any).__toasts.push((e as CustomEvent).detail));
  });

  const downloads: string[] = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));

  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'Annotate', exact: true }).click();
  const button = ribbon.getByRole('button', { name: 'Keynote Legend', exact: true });
  await expect(button, 'the Annotate tab carries the button').toBeVisible();

  // No sheet open: the button answers instead of placing a table out of sight.
  await button.click();
  await page.waitForTimeout(600);
  const refused = await page.evaluate(() => (window as any).__toasts.map((t: any) => t.message).join(' | '));
  expect(refused, `the button refuses without a sheet: ${refused}`).toContain('Open a sheet first');

  // With a sheet on screen it places the legend viewport.
  await page.keyboard.press('Control+p');
  const pal = page.locator('#obs-command-palette');
  await pal.waitFor({ state: 'visible', timeout: 20000 });
  await pal.locator('input').fill('');
  await pal.locator('input').pressSequentially('sheets standard pack');
  await page.waitForTimeout(700);
  await pal.locator('input').press('Enter');
  await page.waitForTimeout(2500);
  await page.evaluate(() => { (window as any).__OBS_CTX__.features.sheets2dPanel?.open?.(); });
  await page.locator('#obs-sheets-2d-panel').waitFor({ state: 'visible', timeout: 25000 });
  await page.waitForTimeout(1500);

  await button.click();
  await page.waitForTimeout(1200);
  const placed = await page.evaluate(() => {
    const messages = (window as any).__toasts.map((t: any) => t.message).join(' | ');
    const panel = document.querySelector('#obs-sheets-2d-panel');
    const titles = panel ? [...panel.querySelectorAll('svg text')].map((n) => (n.textContent || '').trim()) : [];
    return { messages, hasLegend: titles.includes('Keynote Legend') };
  });
  expect(placed.messages, `the button places the legend: ${placed.messages}`).toMatch(/Keynote legend (placed on this sheet|is already on this sheet)/);
  expect(placed.hasLegend, `the legend table is on the sheet: ${JSON.stringify(placed)}`).toBe(true);

  // And it no longer exports a file behind the user's back.
  expect(downloads, `the button must not download anything: ${downloads.join(', ')}`).toEqual([]);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
