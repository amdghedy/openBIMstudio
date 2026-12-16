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
    const texts = [...panel.querySelectorAll('svg text')].map((n) => (n.textContent || '').trim()).filter(Boolean);
    return {
      hasTitle: texts.includes('Keynote Legend'),
      headers: ['No.', 'Keynote', 'Qty'].every((h) => texts.includes(h)),
      hasCode: texts.includes('05 10 00.A'),
      hasCount: texts.includes('1'),
      sample: texts.slice(0, 14),
    };
  });
  expect(table.error, `sheets panel readable: ${JSON.stringify(table)}`).toBeUndefined();
  expect(table.hasTitle, `the legend table title draws: ${JSON.stringify(table)}`).toBe(true);
  expect(table.headers, `the table has its header row: ${JSON.stringify(table)}`).toBe(true);
  expect(table.hasCode, `the tagged keynote is listed: ${JSON.stringify(table)}`).toBe(true);
  expect(table.hasCount, `the count column carries the tag count: ${JSON.stringify(table)}`).toBe(true);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
