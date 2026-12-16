import { test, expect, type Page } from '@playwright/test';

/**
 * GRADIENT fills a picked boundary with a colour ramp, and the ramp survives
 * the file: a gradient that renders but comes back as a flat solid is a lie in
 * the file, so the saved DXF is the assertion here.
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

function gradients(text: string): Array<{ flag: number; name: string; angle: number; colours: number[] }> {
  return dxfRecords(text)
    .filter((r) => r.type === 'HATCH')
    .map((r) => ({
      flag: Number((r.groups.get(450)?.[0] ?? '0').trim()),
      name: (r.groups.get(463)?.[0] ?? '').trim(),
      angle: Number((r.groups.get(460)?.[0] ?? '0').trim()),
      colours: (r.groups.get(421) ?? []).map((v) => Number(v.trim())),
    }));
}

test('GRADIENT fills the boundary with a ramp and writes the ramp to the file', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack || e)));
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  await page.locator('button:has-text("New drawing")').first().click();
  const cmd = page.locator('[data-r=cmd]:visible').first();
  await cmd.waitFor({ timeout: 30000 });
  const hist = async () => page.locator('[data-r=cmdhist]').first().innerText();
  const run = async (line: string) => { await cmd.fill(line); await cmd.press('Enter'); await page.waitForTimeout(250); };

  await run('RECTANG');
  await run('10,10');
  await run('110,70');

  await run('GRADIENT LINEAR #1d4ed8 #f59e0b 45');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/GRADIENT: LINEAR #1d4ed8 → #f59e0b angle 45° — pick inside an enclosed area/);

  await run('60,40');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/HATCH: gradient LINEAR #1d4ed8 → #f59e0b angle 45° — boundary from the enclosing object, area 6000\.0 mm/);
  await page.keyboard.press('Escape');
  await page.screenshot({ path: testInfo.outputPath('gradient-linear.png') });

  const [dl] = await Promise.all([page.waitForEvent('download'), run('QSAVE')]);
  const file = testInfo.outputPath('gradient.dxf');
  await dl.saveAs(file);
  const fs = await import('node:fs');
  const saved = gradients(fs.readFileSync(file, 'utf8'));
  expect(saved.length, 'one hatch written').toBe(1);
  expect(saved[0].flag, 'group 450 marks a gradient').toBe(1);
  expect(saved[0].name, 'group 463 carries the type').toBe('LINEAR');
  expect(Math.abs(saved[0].angle - Math.PI / 4) < 1e-6, `group 460 angle in radians, got ${saved[0].angle}`).toBe(true);
  expect(saved[0].colours.length, 'two stop colours').toBe(2);
  expect(saved[0].colours).toEqual([0x1d4ed8, 0xf59e0b]);

  // A pattern pick goes back to a pattern: the two fills never mix silently.
  await run('HATCH ANSI31 1 0');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/HATCH: ANSI31 scale 1 angle 0°/);

  expect(errors, `page errors: ${errors.join('\n')}`).toEqual([]);
});
