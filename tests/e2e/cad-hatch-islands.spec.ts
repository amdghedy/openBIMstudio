import { test, expect, type Page } from '@playwright/test';

/**
 * HATCH island detection.
 *
 * A closed object inside the picked boundary is an island: the pick finds it,
 * cuts it out of the fill, and the history line names it. `HATCH ISLAND
 * IGNORE` fills over the islands instead, `OUTER` stops at the first level,
 * and the style travels in DXF group 75 so the file keeps it.
 *
 * Every pick here is a typed coordinate, so the spec does not depend on the
 * view's zoom.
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

/** Boundary-path count (91), hatch style (75) and pattern (2) for every HATCH record. */
function hatches(text: string): Array<{ paths: number; style: number; pattern: string }> {
  return dxfRecords(text)
    .filter((r) => r.type === 'HATCH')
    .map((r) => ({
      paths: Number((r.groups.get(91)?.[0] ?? '0').trim()),
      style: Number((r.groups.get(75)?.[0] ?? '0').trim()),
      pattern: (r.groups.get(2)?.[0] ?? '').trim(),
    }));
}

test('HATCH cuts out the island it finds, names it, and records the style it applied', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('button:has-text("New drawing")').first().click();
  const cmd = page.locator('[data-r=cmd]:visible').first();
  await cmd.waitFor({ timeout: 30000 });
  const hist = async () => page.locator('[data-r=cmdhist]').first().innerText();
  const run = async (c: string) => { await cmd.fill(c); await cmd.press('Enter'); await page.waitForTimeout(200); };
  const save = async (name: string): Promise<string> => {
    const [dl] = await Promise.all([page.waitForEvent('download'), run('QSAVE')]);
    const file = testInfo.outputPath(name);
    await dl.saveAs(file);
    const fs = await import('node:fs');
    return fs.readFileSync(file, 'utf8');
  };
  const pick = async (x: number, y: number) => {
    await run(`${x},${y}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  };

  // A room with a column in the middle of it.
  await run('RECTANG');
  await run('10,10');
  await run('110,70');
  await run('RECTANG');
  await run('50,30');
  await run('70,50');

  // Normal: the column is an island, cut out of the fill and named in full.
  await run('HATCH ANSI31 1 0');
  await pick(20, 20);
  await expect.poll(hist, { timeout: 15000 }).toMatch(/HATCH: ANSI31 scale 1 angle 0° — boundary from the enclosing object/);
  await expect.poll(hist, { timeout: 15000 }).toMatch(/1 island\(s\) found: depth 1 \(area 400\.0 mm\)/);
  await expect.poll(hist, { timeout: 15000 }).toMatch(/cut out — island detection Normal/);
  await page.screenshot({ path: testInfo.outputPath('hatch-islands-normal.png') });

  const normal = hatches(await save('islands-normal.dxf'));
  expect(normal.length, 'one hatch written').toBe(1);
  expect(normal[0].pattern).toBe('ANSI31');
  expect(normal[0].paths, 'outer boundary plus the island').toBe(2);
  expect(normal[0].style, 'group 75 = 0 for Normal').toBe(0);

  // The style can be asked for without changing anything.
  await run('HATCH ISLAND');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/island detection is normal/);

  // Ignore: a second room with a column, filled straight over it.
  await run('HATCH ISLAND IGNORE');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/HATCH: island detection ignore/);
  await run('RECTANG');
  await run('10,110');
  await run('110,170');
  await run('RECTANG');
  await run('50,130');
  await run('70,150');
  await run('HATCH ANSI37 1 0');
  await pick(20, 120);
  await expect.poll(hist, { timeout: 15000 }).toMatch(/filled over — island detection Ignore/);
  await page.screenshot({ path: testInfo.outputPath('hatch-islands-ignore.png') });

  const ignored = hatches(await save('islands-ignore.dxf'));
  expect(ignored.length, 'two hatches written').toBe(2);
  const second = ignored[1];
  expect(second.pattern).toBe('ANSI37');
  expect(second.paths, 'the boundary alone: the island is covered').toBe(1);
  expect(second.style, 'group 75 = 2 for Ignore').toBe(2);

  // Outer: the same room now stops at the first island.
  await run('HATCH ISLAND OUTER');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/HATCH: island detection outer/);
  await run('RECTANG');
  await run('10,210');
  await run('110,270');
  await run('RECTANG');
  await run('50,230');
  await run('70,250');
  await run('HATCH ANSI31 1 0');
  await pick(20, 220);
  await expect.poll(hist, { timeout: 15000 }).toMatch(/cut out — island detection Outer/);
  const outer = hatches(await save('islands-outer.dxf'));
  expect(outer.length, 'three hatches written').toBe(3);
  expect(outer[2].paths, 'the first level of islands is kept').toBe(2);
  expect(outer[2].style, 'group 75 = 1 for Outer').toBe(1);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
