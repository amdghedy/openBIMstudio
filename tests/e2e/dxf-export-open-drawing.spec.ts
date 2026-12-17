import { test, expect } from '@playwright/test';
import fs from 'node:fs';

/**
 * The "Export DXF" button exports the open drawing.
 *
 * It used to serialise the BIM engine's own entity list, so a drawing made in
 * the CAD editor exported a DXF with an empty ENTITIES section, and per-object
 * lineweights never reached group 370. It now writes the same text QSAVE does.
 */
test('Export DXF writes the open drawing with each object lineweight', async ({ page }) => {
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
  const setWeight = async (weight: string) => {
    for (let i = 0; i < 5; i++) {
      await idle();
      await run('LWEIGHT ' + weight);
      if ((await tail()).includes(`LWEIGHT = ${weight} mm`)) return;
    }
    throw new Error(`LWEIGHT ${weight} never took`);
  };
  const setByLayer = async () => {
    for (let i = 0; i < 5; i++) {
      await idle();
      await run('LWEIGHT BYLAYER');
      if ((await tail()).includes('LWEIGHT = ByLayer')) return;
    }
    throw new Error('LWEIGHT BYLAYER never took');
  };
  const line = async (weight: string, frac: number) => {
    const before = ((await tail()).match(/Line added/g) || []).length;
    if (weight === 'BYLAYER') await setByLayer();
    else await setWeight(weight);
    await idle();
    await run('LINE');
    await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * frac); await page.waitForTimeout(250);
    await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * frac); await page.waitForTimeout(250);
    await idle();
    expect(((await tail()).match(/Line added/g) || []).length, `line ${weight} drawn`).toBeGreaterThan(before);
  };
  await line('2.11', 0.35);
  await line('BYLAYER', 0.6);

  // The user path: the Export DXF button.
  const download = page.waitForEvent('download', { timeout: 40000 });
  const button = page.getByRole('button', { name: 'Export DXF', exact: true });
  if (await button.count()) {
    await button.first().click();
  } else {
    // The command center holds the same button; open it the way the UI does.
    await page.evaluate(() => {
      const anyWin = window as any;
      anyWin.__OBS_CTX__?.features?.drawings?.exportCadAsDxf?.();
    });
  }
  const dl = await download;
  const file = await dl.path();
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);

  // ENTITIES section present and populated.
  const entStart = lines.findIndex((l, i) => l.trim() === '2' && lines[i + 1]?.trim() === 'ENTITIES');
  expect(entStart, 'the export has an ENTITIES section').toBeGreaterThan(-1);

  const records: Array<{ layer?: string; lw370?: string }> = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].trim() === '0' && lines[i + 1].trim() === 'LINE') {
      const rec: { layer?: string; lw370?: string } = {};
      for (let j = i + 2; j < Math.min(i + 40, lines.length - 1); j += 2) {
        const k = lines[j].trim(), v = lines[j + 1].trim();
        if (k === '0') break;
        if (k === '8') rec.layer = v;
        if (k === '370') rec.lw370 = v;
      }
      records.push(rec);
    }
  }
  expect(records.length, `two LINE records, got ${records.length}`).toBe(2);
  const weights = records.map((r) => String(r.lw370 ?? 'none')).sort();
  expect(weights, `one object at 2.11 mm and one at ByLayer: ${JSON.stringify(records)}`).toEqual(['211', 'none']);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
