import { test, expect, type Page } from '@playwright/test';

/**
 * A fresh standard pack is printable, and an empty sheet is refused.
 *
 * The pack used to create six sheets with nothing on them, so Publish PDF wrote
 * a blank page with no warning. Now the plan sheet carries the level plan
 * viewport, the other sheets say what belongs on them, and a sheet with nothing
 * at all is refused by name instead of exporting a blank.
 */

async function openPack(page: Page): Promise<void> {
  await page.keyboard.press('Control+p');
  const pal = page.locator('#obs-command-palette');
  await pal.waitFor({ state: 'visible', timeout: 15000 });
  const pin = pal.locator('input');
  await pin.fill('');
  await pin.pressSequentially('sheets standard pack');
  await page.waitForTimeout(600);
  await pin.press('Enter');
  await page.waitForTimeout(2500);
}

async function openPanel(page: Page): Promise<void> {
  await page.evaluate(() => { (window as any).__OBS_CTX__.features.sheets2dPanel?.open?.(); });
  await page.locator('#obs-sheets-2d-panel').waitFor({ state: 'visible', timeout: 20000 });
  // A leftover modal would swallow a real click on the toolbar.
  await page.evaluate(() => { document.querySelectorAll('.obs-form-modal-overlay').forEach((o) => o.remove()); });
}

/** Sheet options as [value, label] pairs, so a sheet can be picked by number. */
async function sheetOptions(page: Page): Promise<Array<[string, string]>> {
  return page.evaluate(() => {
    const sel = document.querySelector('#obs-sheets-2d-panel select') as HTMLSelectElement | null;
    return [...(sel?.options ?? [])].map((o) => [o.value, (o.textContent || '').trim()] as [string, string]);
  });
}

async function clickToolbar(page: Page, label: string): Promise<void> {
  await page.evaluate((text) => {
    const panel = document.querySelector('#obs-sheets-2d-panel');
    const b = [...(panel?.querySelectorAll('button') ?? [])].find((x) => (x.textContent || '').trim() === text);
    b?.click();
  }, label);
}

test('the standard pack fills its sheets, and an empty sheet is refused', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('.obs-workspace-card[data-workspace="authoring"]').click();
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features?.authoring, null, { timeout: 90000 });
  await page.evaluate(() => {
    (window as any).__toasts = [];
    window.addEventListener('obs-toast', (e: any) => (window as any).__toasts.push(String(e.detail?.message ?? e.detail ?? "")));
  });
  await page.evaluate(async () => {
    const a = (window as any).__OBS_CTX__.features.authoring;
    a.setGrids([{ id: 'g-a', label: 'A', start: [0, -2], end: [0, 10] }, { id: 'g-1', label: '1', start: [-2, 0], end: [12, 0] }]);
    await a.createElementByType('wall', { start: [2, 2], end: [8, 2] });
    await a.createElementByType('wall', { start: [2, 2], end: [2, 7] });
    await a.createElementByType('wall', { start: [8, 2], end: [8, 7] });
    await a.createElementByType('wall', { start: [2, 7], end: [8, 7] });
  });

  await openPack(page);
  await openPanel(page);

  // Select A-101 in the panel's own sheet list, the way a user does.
  const planRow = page.locator('#obs-sheets-2d-panel').locator('text=/A-101/').first();
  expect(await planRow.count(), 'A-101 is in the panel sheet list').toBe(1);
  await planRow.click();
  await page.waitForTimeout(900);
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), clickToolbar(page, 'Publish PDF')]);
  const pdf = testInfo.outputPath('pack-a101.pdf');
  await dl.saveAs(pdf);
  const fs = await import('node:fs');
  const planBytes = fs.statSync(pdf).size;
  await page.screenshot({ path: testInfo.outputPath('pack-a101.png') });

  // The cover carries only its note; the plan sheet must carry more than that,
  // which is the difference between a title block and a drawing.
  const coverRow = page.locator('#obs-sheets-2d-panel').locator('text=/A-001/').first();
  await coverRow.click();
  await page.waitForTimeout(900);
  const [dlCover] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), clickToolbar(page, 'Publish PDF')]);
  const cover = testInfo.outputPath('pack-a001.pdf');
  await dlCover.saveAs(cover);
  const coverBytes = fs.statSync(cover).size;
  expect(planBytes, `A-101 (${planBytes} bytes) carries a drawing, the cover note alone is ${coverBytes} bytes`).toBeGreaterThan(coverBytes * 1.2);

  // Back to the plan sheet for the refusal half.
  await planRow.click();
  await page.waitForTimeout(700);

  // A sheet with nothing on it is refused by name, and no file is written.
  await clickToolbar(page, '+ Sheet');
  await page.waitForTimeout(1200);
  await page.evaluate(() => { (window as any).__toasts = []; });
  let downloaded = false;
  page.once('download', () => { downloaded = true; });
  await clickToolbar(page, 'Publish PDF');
  await page.waitForTimeout(1200);
  const toasts: string[] = await page.evaluate(() => (window as any).__toasts ?? []);
  expect(toasts.join(' | '), `refusal toast: ${toasts.join(' | ')}`).toMatch(/nothing on it/);
  expect(downloaded, 'no PDF is written for an empty sheet').toBe(false);
  await page.screenshot({ path: testInfo.outputPath('pack-refusal.png') });

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
