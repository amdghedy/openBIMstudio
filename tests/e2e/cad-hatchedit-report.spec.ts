import { test, expect, type Page } from '@playwright/test';

/**
 * HATCHEDIT reports; it does not overwrite.
 *
 * A bare HATCHEDIT used to apply whatever pattern the palette last held to
 * every selected hatch, so selecting a hatch to look at it destroyed the
 * pattern the user wanted to keep. It now reports what the selection is and
 * changes nothing; `HATCHEDIT <pattern> [scale] [angle]` and `HATCHEDIT APPLY`
 * are the ways to change it, and `HATCHEDIT REMOVE` still strips it.
 *
 * Proven here: the report names the selected hatch and the saved file still
 * carries its original pattern; a selection of two different hatches is named
 * in full rather than by its first member; and the explicit form still changes
 * the file. Hatch picks and the selection window are typed or geometric rather
 * than pixel-guessed, so the spec does not depend on the view's zoom.
 */

type Rec = { type: string; groups: Map<number, string[]> };

function dxfRecords(text: string): Rec[] {
  const lines = text.split(/\r?\n/);
  const recs: Rec[] = [];
  let cur: Rec | null = null;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    const val = lines[i + 1];
    if (code === 0) { cur = { type: val.trim(), groups: new Map() }; recs.push(cur); }
    else if (cur) { const arr = cur.groups.get(code) ?? []; arr.push(val); cur.groups.set(code, arr); }
  }
  return recs;
}

function hatchSummary(text: string): Array<{ pattern: string; scale: string; angle: string }> {
  return dxfRecords(text)
    .filter((r) => r.type === 'HATCH')
    .map((r) => ({
      pattern: (r.groups.get(2)?.[0] ?? '').trim(),
      scale: (r.groups.get(41)?.[0] ?? '').trim(),
      angle: (r.groups.get(52)?.[0] ?? '').trim(),
    }));
}

/** Window-select everything on the canvas: press in a clear corner, release in the opposite one. */
async function selectAll(page: Page): Promise<void> {
  const box = await page.locator('canvas').first().boundingBox();
  if (!box) throw new Error('no canvas');
  await page.mouse.move(box.x + box.width * 0.03, box.y + box.height * 0.03);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.97, box.y + box.height * 0.97, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(400);
}

test('HATCHEDIT reports the selection and leaves it alone; the explicit form still changes it', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('button:has-text("New drawing")').first().click();
  const cmd = page.locator('[data-r=cmd]:visible').first();
  await cmd.waitFor({ timeout: 30000 });
  const hist = async () => page.locator('[data-r=cmdhist]').first().innerText();
  const run = async (c: string) => { await cmd.fill(c); await cmd.press('Enter'); await page.waitForTimeout(180); };
  const save = async (name: string): Promise<string> => {
    const [dl] = await Promise.all([page.waitForEvent('download'), run('QSAVE')]);
    const file = testInfo.outputPath(name);
    await dl.saveAs(file);
    const fs = await import('node:fs');
    return fs.readFileSync(file, 'utf8');
  };

  // One rectangle, hatched ANSI31, with the hatch pick typed rather than clicked.
  await run('RECTANG');
  await run('10,10');
  await run('110,70');
  await run('HATCH ANSI31 1 0');
  await run('60,40');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/HATCH: ANSI31 scale 1 angle 0° — boundary from the enclosing object/);
  await page.keyboard.press('Escape');
  await run('ZOOM');
  await run('E');
  await page.waitForTimeout(400);

  // The palette's stored pattern moves on without touching the drawn hatch.
  await run('HATCH ANSI37 2 45');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // Select it and ask what it is.
  await selectAll(page);
  await expect.poll(hist, { timeout: 15000 }).toMatch(/selected/);
  await run('HATCHEDIT');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/HATCHEDIT: 1 hatch — ANSI31 scale 1 angle 0°/);
  await expect.poll(hist, { timeout: 15000 }).toMatch(/Nothing changed/);
  await page.screenshot({ path: testInfo.outputPath('hatchedit-report.png') });

  // The file still says ANSI31 at scale 1: the report restyled nothing.
  const afterReport = hatchSummary(await save('hatchedit-after-report.dxf'));
  expect(afterReport.length, 'the drawing still carries its hatch').toBe(1);
  expect(afterReport[0]).toEqual({ pattern: 'ANSI31', scale: '1', angle: '0' });

  // A second hatch with a different pattern: the report names both.
  await run('RECTANG');
  await run('10,110');
  await run('110,170');
  await run('HATCH ANSI37 2 45');
  await run('60,140');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/HATCH: ANSI37 scale 2 angle 45° — boundary from the enclosing object/);
  await page.keyboard.press('Escape');
  await run('ZOOM');
  await run('E');
  await page.waitForTimeout(400);
  await selectAll(page);
  await expect.poll(hist, { timeout: 15000 }).toMatch(/selected/);
  await run('HATCHEDIT');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/HATCHEDIT: 2 hatches, ANSI31 and ANSI37/);

  // The explicit form changes them, and the file shows it.
  await run('HATCHEDIT ANSI31 1 0');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/HATCHEDIT: ANSI31 scale 1 angle 0° applied to 2 hatch\(es\)/);
  const afterApply = hatchSummary(await save('hatchedit-after-apply.dxf'));
  expect(afterApply.length).toBe(2);
  expect(afterApply.every((h) => h.pattern === 'ANSI31' && h.scale === '1' && h.angle === '0')).toBe(true);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
