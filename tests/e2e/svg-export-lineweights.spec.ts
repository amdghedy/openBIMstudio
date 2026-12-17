import { test, expect } from '@playwright/test';
import fs from 'node:fs';

/**
 * SVG export keeps each object's lineweight.
 *
 * The export used to write one stroke width for every entity, so a drawing with
 * a 2.11 mm line and a 0.13 mm line came out flat. It now writes each object's
 * own weight (object, else layer) through the same pixel curve the canvas uses.
 */
test('SVG export writes each object at its own lineweight', async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || '')));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('.obs-workspace-card[data-workspace="authoring"]').click();
  await page.waitForFunction(() => !!(window as any).__OBS_CTX__?.features, null, { timeout: 90000 });

  const ribbon = page.locator('.obs-ribbon');
  await ribbon.getByRole('button', { name: 'File', exact: true }).click();
  await ribbon.getByRole('button', { name: 'New Drawing', exact: true }).first().click();
  const cmd = page.locator('[data-r=cmd]').first();
  await cmd.waitFor({ timeout: 60000 });
  await page.waitForTimeout(1200);

  const canvas = page.locator('#obs-cad-shell canvas').first();
  const box = await canvas.boundingBox();
  const tail = () => page.evaluate(() => (document.querySelector('#obs-cad-shell')?.innerText || '').replace(/\s+/g, ' '));
  const run = async (l: string) => { await page.evaluate((x) => window.__OBS_CTX__.features.cadRun(x), l); await page.waitForTimeout(420); };
  const idle = async () => { for (let i = 0; i < 3; i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(280); } };
  // LWEIGHT only takes while the command line is idle: after a LINE the editor
  // still waits for the next point, and a typed command lands in that prompt.
  // So set the weight with retries and refuse to draw until the log confirms it.
  const setWeight = async (weight: string) => {
    for (let i = 0; i < 5; i++) {
      await idle();
      await run('LWEIGHT ' + weight);
      if ((await tail()).includes(`LWEIGHT = ${weight} mm`)) return;
    }
    throw new Error(`LWEIGHT ${weight} never took: ${(await tail()).slice(-160)}`);
  };
  const line = async (weight: string, frac: number) => {
    const before = ((await tail()).match(/Line added/g) || []).length;
    await setWeight(weight);
    await idle();
    await run('LINE');
    await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * frac); await page.waitForTimeout(250);
    await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * frac); await page.waitForTimeout(250);
    await idle();
    expect(((await tail()).match(/Line added/g) || []).length, `line at ${weight} drawn`).toBeGreaterThan(before);
  };
  await line('0.13', 0.30);
  await line('2.11', 0.62);

  const download = page.waitForEvent('download', { timeout: 30000 });
  await run('EXPORTSVG');
  const dl = await download;
  const file = await dl.path();
  const svg = fs.readFileSync(file, 'utf8');
  const widths = [...svg.matchAll(/stroke-width="([0-9.]+)"/g)].map((m) => Number(m[1]));
  const unique = [...new Set(widths)].sort((a, b) => a - b);
  expect(unique.length, `the export carries more than one stroke width: ${JSON.stringify(unique)}`).toBeGreaterThan(1);
  expect(unique[0], `the thin line exports near its 0.13 mm weight: ${JSON.stringify(unique)}`).toBeLessThan(2);
  expect(unique[unique.length - 1], `the heavy line exports near its 2.11 mm weight: ${JSON.stringify(unique)}`).toBeGreaterThan(4);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
